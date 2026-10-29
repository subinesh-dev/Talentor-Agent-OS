import { randomUUID } from "node:crypto";
import type { Express } from "express";
import { z } from "zod";
import { audit, type Database } from "./db.js";
import { requireRole } from "./auth.js";
import { fetchPublicBoard, type Input } from "./sources.js";
import { discoveryMetrics, recordSourceRequest } from "./discovery-metrics.js";
import { fingerprint, importJobTx, jobSchema } from "./recruitment.js";
const sourceSchema = z
  .object({
    provider: z.enum(["greenhouse", "lever", "ashby", "jsearch", "serpapi", "jooble"]),
    board: z.string().regex(/^[a-z0-9_-]{1,80}$/i),
    companyName: z.string().trim().max(200).optional(),
  })
  .strict();
const fail = (message: string, status = 409) =>
  Object.assign(new Error(message), { status });
export async function configureMonitor(
  db: Database,
  input: unknown,
  user: { id: string; role: string },
) {
  requireRole(user.role, ["admin", "recruiter"]);
  const v = z
    .object({
      enabled: z.boolean(),
      intervalMinutes: z.number().int().min(15).max(1440),
    })
    .strict()
    .parse(input);
  await db.transaction(async (tx) => {
    await tx.query(
      "UPDATE discovery_monitor SET enabled=$1,interval_minutes=$2 WHERE id=1",
      [v.enabled, v.intervalMinutes],
    );
    await audit(
      tx,
      user.id,
      "discovery.configured",
      "discovery-monitor",
      v.enabled ? "Scheduled discovery enabled" : "Scheduled discovery paused",
    );
  });
}
export async function addSource(
  db: Database,
  input: unknown,
  user: { id: string; role: string },
) {
  requireRole(user.role, ["admin", "recruiter"]);
  const v = sourceSchema.parse(input);
  const companyName =
    v.companyName && v.companyName.trim().length > 0
      ? v.companyName.trim()
      : v.provider === "jsearch"
        ? v.board.toLowerCase() === "all" || v.board.toLowerCase() === "jobs"
          ? "Multi-Platform Aggregator"
          : `Multi-Platform (${v.board.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())})`
        : v.provider === "serpapi"
          ? v.board.toLowerCase() === "all" || v.board.toLowerCase() === "jobs"
            ? "Google Jobs (SerpAPI)"
            : `Google Jobs · SerpAPI (${v.board.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())})`
          : v.provider === "jooble"
            ? v.board.toLowerCase() === "all" || v.board.toLowerCase() === "jobs"
              ? "Jooble Jobs"
              : `Jooble (${v.board.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())})`
            : v.board.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return db.transaction(async (tx) => {
    await tx.query("SELECT id FROM discovery_monitor WHERE id=1 FOR UPDATE");
    const count = (
      await tx.query("SELECT count(*)::int AS n FROM discovery_sources")
    ).rows[0].n;
    if (count >= 50)
      throw fail("Maximum 50 employer boards; disable unused sources.", 422);
    const id = randomUUID();
    const r = await tx.query(
      "INSERT INTO discovery_sources(id,provider,board,company_name) VALUES($1,$2,$3,$4) ON CONFLICT(provider,board) DO NOTHING RETURNING id",
      [id, v.provider, v.board.toLowerCase(), companyName],
    );
    if (!r.rows.length) throw fail("This board is already configured.");
    await audit(
      tx,
      user.id,
      "discovery.source_added",
      id,
      "Public employer board configured",
    );
    return { id };
  });
}
// One claimed board per tick, fixed endpoint allowlist, no model calls or executable source instructions.
export async function discoveryTick(
  db: Database,
  fetcher: (input: Input, beforeRequest?: () => Promise<void>) => Promise<any> = fetchPublicBoard,
) {
  await db.query(
    "UPDATE discovery_monitor SET worker_seen_at=now() WHERE id=1",
  );
  const token = randomUUID();
  const source = await db.transaction(async (tx) => {
    const m = (
      await tx.query(
        "SELECT enabled FROM discovery_monitor WHERE id=1 FOR UPDATE",
      )
    ).rows[0];
    if (!m.enabled) return;
    const row = (
      await tx.query(
        "SELECT * FROM discovery_sources WHERE enabled=true AND next_run_at<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY next_run_at LIMIT 1 FOR UPDATE SKIP LOCKED",
      )
    ).rows[0];
    if (!row) return;
    await tx.query(
      "UPDATE discovery_sources SET lease_token=$1,lease_until=now()+interval '120 seconds',scan_phase='fetching',scan_started_at=now() WHERE id=$2",
      [token, row.id],
    );
    await audit(
      tx,
      "discovery-worker",
      "discovery.scan_started",
      row.id,
      "Fetching published jobs from the configured public board",
    );
    return row;
  });
  if (!source) return false;
  try {
    const result = await fetcher({
      provider: source.provider,
      board: source.board,
      companyName: source.company_name,
    }, () => recordSourceRequest(db, source.provider));
    await db.query(
      "UPDATE discovery_sources SET scan_phase='validating' WHERE id=$1 AND lease_token=$2",
      [source.id, token],
    );
    await db.transaction(async (tx) => {
      const m = (
        await tx.query("SELECT * FROM discovery_monitor WHERE id=1 FOR UPDATE")
      ).rows[0];
      const current = (
        await tx.query(
          "SELECT * FROM discovery_sources WHERE id=$1 FOR UPDATE",
          [source.id],
        )
      ).rows[0];
      if (current.lease_token !== token) return;
      let staged = 0,
        duplicates = 0;
      if (m.enabled && current.enabled)
        for (const raw of result.proposals.slice(0, 500)) {
          const job = jobSchema.parse(raw),
            fp = fingerprint(job);
          if (
            (
              await tx.query("SELECT id FROM records WHERE fingerprint=$1", [
                fp,
              ])
            ).rows.length
          ) {
            duplicates++;
            continue;
          }
          const r = await tx.query(
            "INSERT INTO discovery_proposals(id,source_id,fingerprint,data) VALUES($1,$2,$3,$4) ON CONFLICT(fingerprint) DO NOTHING RETURNING id",
            [randomUUID(), source.id, fp, JSON.stringify(job)],
          );
          r.rows.length ? staged++ : duplicates++;
        }
      await tx.query(
        "UPDATE discovery_sources SET scan_phase='idle',lease_token=NULL,lease_until=NULL,failures=0,last_error=NULL,last_run_at=now(),next_run_at=now()+($1*interval '1 minute'),last_summary=$2 WHERE id=$3",
        [
          m.interval_minutes,
          JSON.stringify({
            staged,
            found: result.proposals.length,
            duplicates,
            examined: result.examined,
            skipped: result.skipped,
            invalid: result.invalid,
          }),
          source.id,
        ],
      );
      await audit(
        tx,
        "discovery-worker",
        "discovery.scanned",
        source.id,
        staged + " vacancies staged for human review",
      );
    });
  } catch {
    // Do not persist provider error bodies or untrusted text. Three short attempts, then normal cadence.
    await db.transaction(async (tx) => {
      const r = await tx.query(
        "UPDATE discovery_sources SET scan_phase='idle',lease_token=NULL,lease_until=NULL,failures=failures+1,last_run_at=now(),last_error='Source unavailable or invalid response. Check board and retry.',next_run_at=now()+(CASE WHEN failures<2 THEN power(2,failures+1) ELSE (SELECT interval_minutes FROM discovery_monitor WHERE id=1) END*interval '1 minute') WHERE id=$1 AND lease_token=$2 RETURNING id",
        [source.id, token],
      );
      if (r.rows.length)
        await audit(
          tx,
          "discovery-worker",
          "discovery.scan_failed",
          source.id,
          "Source unavailable or invalid response; retry scheduled with backoff",
        );
    });
  }
  return true;
}
export async function reviewProposal(
  db: Database,
  id: string,
  input: unknown,
  user: { id: string; role: string },
) {
  requireRole(user.role, ["admin", "recruiter"]);
  const v = z
    .object({
      decision: z.enum(["approved", "rejected"]),
      job: jobSchema.optional(),
      note: z.string().max(1000).default(""),
    })
    .strict()
    .parse(input);
  return db.transaction(async (tx) => {
    const p = (
      await tx.query(
        "SELECT * FROM discovery_proposals WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (!p) throw fail("Job proposal not found", 404);
    if (p.status !== "pending")
      throw fail("This proposal has already been reviewed.");
    let recordId: string | null = null;
    if (v.decision === "approved") {
      const job = v.job || p.data;
      if (job.sourceUrl !== p.data.sourceUrl)
        throw fail("The original source link must be preserved.", 422);
      const r = await importJobTx(tx, job, user.id);
      recordId =
        r.id ||
        (
          await tx.query("SELECT id FROM records WHERE fingerprint=$1", [
            p.fingerprint,
          ])
        ).rows[0]?.id;
      if (r.id)
        await tx.query(
          "UPDATE records SET data=data || $1::jsonb WHERE id=$2",
          [
            JSON.stringify({
              retrievedAt: p.retrieved_at,
              discoveryProposalId: p.id,
            }),
            r.id,
          ],
        );
    }
    await tx.query(
      "UPDATE discovery_proposals SET status=$1,reviewed_by=$2,reviewed_at=now(),record_id=$3,review_note=$4 WHERE id=$5",
      [v.decision, user.id, recordId, v.note, id],
    );
    await audit(
      tx,
      user.id,
      "discovery." + v.decision,
      id,
      "Human review decision recorded",
    );
    return { recordId, status: v.decision };
  });
}
export function discoveryRoutes(app: Express, db: Database) {
  app.get("/api/discovery/metrics", async (_req, res) => {
    res.json(await discoveryMetrics(db));
  });
  app.get("/api/discovery", async (req, res) => {
    const statusOnly = req.query.statusOnly === "true";
    const monitor = (
      await db.query("SELECT * FROM discovery_monitor WHERE id=1")
    ).rows[0];
    const sources = (
      await db.query(
        "SELECT id,provider,board,company_name,enabled,next_run_at,last_run_at,last_error,last_summary,failures,lease_until,scan_phase,scan_started_at FROM discovery_sources ORDER BY company_name",
      )
    ).rows;
    const executiveOnly = req.query.executive === "true";
    let proposalQuery = "SELECT * FROM discovery_proposals WHERE status='pending'";
    if (executiveOnly) {
      proposalQuery +=
        " AND (data->>'title' ~* '(chief|cxo|ceo|cto|cfo|coo|cpo|cmo|cro|cio|ciso|vp|svp|evp|director|head of|lead|partner|principal|general manager|managing director|president|executive)' OR data->>'category' ~* '(executive|leadership|management)')";
    }
    proposalQuery += " ORDER BY retrieved_at DESC LIMIT 100";
    const proposals = statusOnly
      ? []
      : (await db.query(proposalQuery)).rows;
    const counts = (
      await db.query(
        "SELECT status,count(*)::int AS count FROM discovery_proposals GROUP BY status",
      )
    ).rows;
    const executivePending = (
      await db.query(
        "SELECT count(*)::int AS count FROM discovery_proposals WHERE status='pending' AND (data->>'title' ~* '(chief|cxo|ceo|cto|cfo|coo|cpo|cmo|cro|cio|ciso|vp|svp|evp|director|head of|lead|partner|principal|general manager|managing director|president|executive)' OR data->>'category' ~* '(executive|leadership|management)')",
      )
    ).rows[0]?.count || 0;
    const activity = (
      await db.query(
        "SELECT a.id,a.action,a.detail,a.created_at,s.company_name,s.provider FROM activity a LEFT JOIN discovery_sources s ON s.id=a.entity_id WHERE a.action LIKE 'discovery.%' ORDER BY a.created_at DESC,a.id DESC LIMIT 20",
      )
    ).rows;
    res.json({
      activity,
      monitor,
      sources,
      ...(statusOnly ? {} : { proposals }),
      counts,
      executivePending,
      workerOnline:
        !!monitor.worker_seen_at &&
        Date.now() - new Date(monitor.worker_seen_at).getTime() < 90000,
    });
  });
  app.put("/api/discovery", async (req, res) => {
    await configureMonitor(db, req.body, res.locals.user);
    res.json({ ok: true });
  });
  app.post("/api/discovery/scan", async (req, res) => {
    await db.transaction(async (tx) => {
      await tx.query(
        "UPDATE discovery_sources SET failures=0,last_error=NULL,next_run_at=now() WHERE enabled=true",
      );
      await audit(
        tx,
        res.locals.user.id,
        "discovery.scan_all_requested",
        "all",
        "Immediate scan requested for all enabled sources",
      );
    });
    let scanned = false;
    try {
      scanned = !!(await discoveryTick(db));
    } catch (err: any) {
      console.error("Immediate discovery scan error:", err?.message);
    }
    res.json({ ok: true, scanned });
  });
  app.post("/api/discovery/sources", async (req, res) =>
    res.json(await addSource(db, req.body, res.locals.user)),
  );
  app.patch("/api/discovery/sources/:id", async (req, res) => {
    const v = z
      .object({
        enabled: z.boolean().optional(),
        scanNow: z.literal(true).optional(),
      })
      .strict()
      .parse(req.body);
    await db.transaction(async (tx) => {
      const r = await tx.query(
        "UPDATE discovery_sources SET enabled=COALESCE($1,enabled),failures=CASE WHEN $2 OR $1=true THEN 0 ELSE failures END,last_error=CASE WHEN $2 OR $1=true THEN NULL ELSE last_error END,next_run_at=CASE WHEN $2 THEN now() ELSE next_run_at END WHERE id=$3 RETURNING id",
        [v.enabled ?? null, v.scanNow ?? false, req.params.id],
      );
      if (!r.rows.length) throw fail("Source not found", 404);
      await audit(
        tx,
        res.locals.user.id,
        "discovery.source_changed",
        String(req.params.id),
        v.scanNow ? "Next scan requested" : "Source enabled state changed",
      );
    });
    res.json({ ok: true });
  });
  app.delete("/api/discovery/sources/:id", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    await db.transaction(async (tx) => {
      await tx.query("DELETE FROM discovery_proposals WHERE source_id=$1", [
        req.params.id,
      ]);
      const r = await tx.query(
        "DELETE FROM discovery_sources WHERE id=$1 RETURNING id, company_name",
        [req.params.id],
      );
      if (!r.rows.length) throw fail("Source not found", 404);
      await audit(
        tx,
        res.locals.user.id,
        "discovery.source_removed",
        String(req.params.id),
        `Public employer board removed: ${r.rows[0].company_name}`,
      );
    });
    res.json({ ok: true });
  });
  app.post("/api/discovery/proposals/:id/review", async (req, res) =>
    res.json(
      await reviewProposal(
        db,
        String(req.params.id),
        req.body,
        res.locals.user,
      ),
    ),
  );
}
export function startDiscoveryWorker(db: Database) {
  let stopped = false,
    busy = false;
  const run = async () => {
    if (stopped || busy) return;
    busy = true;
    try {
      await discoveryTick(db);
    } catch {
      console.error("Discovery worker could not access its schedule.");
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void run(), 15000);
  void run();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

// Real employer-board configurations, not synthetic recruitment records. Never re-enable a paused existing source.
export async function ensureDiscoverySources(db: Database) {
  await db.transaction(async (tx) => {
    await tx.query("SELECT id FROM discovery_monitor WHERE id=1 FOR UPDATE");
    if (
      (await tx.query("SELECT id FROM discovery_sources LIMIT 1")).rows.length
    )
      return;
    for (const [provider, board, company] of [
      ["greenhouse", "adyen", "Adyen"],
      ["greenhouse", "stripe", "Stripe"],
      ["ashby", "airwallex", "Airwallex"],
    ]) {
      await tx.query(
        "INSERT INTO discovery_sources(id,provider,board,company_name) VALUES($1,$2,$3,$4) ON CONFLICT(provider,board) DO NOTHING",
        [randomUUID(), provider, board, company],
      );
    }
    await audit(
      tx,
      "system",
      "discovery.starter_sources_added",
      "discovery-monitor",
      "Configured verified public boards for Adyen, Stripe and Airwallex; no vacancy or contact is assumed verified",
    );
  });
}
