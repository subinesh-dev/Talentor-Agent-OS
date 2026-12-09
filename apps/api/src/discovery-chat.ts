import {cloudQueueEnabled,dispatchDiscoveryQueue} from "./discovery-queue.js";
import {assertDiscoveryProvider} from "./discovery-providers.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Express } from "express";
import { audit, type Database } from "./db.js";
import { requireRole } from "./auth.js";
import { agentServerEnabled, config } from "./config.js";
import { discoveryTick } from "./discovery.js";
import { tickDiscoveryAuto } from "./discovery-auto.js";
import { fetchPublicBoard, type Input } from "./sources.js";
import { redactDiscovery, type DiscoveryTrace } from "./discovery-transport.js";
import { hostedDiscoveryConfigured, hostedDiscoveryEnabled } from "./hosted-discovery.js";
import {
  discoveryCapabilities,
  planDiscovery,
  validateSearchMessage,
  validateSearchPlan,
  type Planner,
} from "./discovery-planner.js";
const fail = (message: string, status = 409) =>
  Object.assign(new Error(message), { status });
async function event(
  db: Database,
  runId: string,
  requestId: string | null,
  provider: string,
  kind: string,
  payload: unknown,
) {
  await db.query(
    "INSERT INTO discovery_chat_events(run_id,request_id,provider,kind,payload) VALUES($1,$2,$3,$4,$5)",
    [
      runId,
      requestId,
      provider,
      kind,
      JSON.stringify(redactDiscovery(payload)),
    ],
  );
}
async function insertPlannedRequests(
  tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
  runId: string,
  plan: ReturnType<typeof validateSearchPlan>,
) {
  if (plan.clarification) return;
  for (const [position, search] of plan.searches.entries()) {
    const id = randomUUID(),
      sourceId = randomUUID();
    await tx.query(
      "INSERT INTO discovery_sources(id,provider,board,company_name,enabled,search_mode,search_keyword,company_domain,publication_window_days,provider_config) VALUES($1,$2,$3,$4,true,$5,$6,$7,$8,$9)",
      [
        sourceId,
        search.provider,
        `chat-${id}`,
        `${search.provider} · ${search.keyword}`,
        search.companyDomain ? "company_jobs" : "broad_jobs",
        search.keyword,
        search.companyDomain || null,
        search.windowDays,
        JSON.stringify({
          source: search.source,
          location: search.location,
          board: search.board || null,
          chatRunId: runId,
        }),
      ],
    );
    await tx.query(
      "INSERT INTO discovery_chat_requests(id,run_id,position,provider,source_id) VALUES($1,$2,$3,$4,$5)",
      [id, runId, position, search.provider, sourceId],
    );
  }
}

export async function enqueueDiscoveryChat(
  db: Database,
  input: unknown,
  user: { id: string; role: string },
  directPlan?: unknown,
) {
  requireRole(user.role, ["admin", "recruiter"]);
  const v = z
    .object({
      message: z.string(),
      clientKey: z.string().uuid(),
      parentId: z.string().uuid().optional(),
    })
    .strict()
    .parse(input);
  const message = validateSearchMessage(v.message);
  const validatedDirectPlan = directPlan ? validateSearchPlan(directPlan, message) : null;
  return db.transaction(async (tx) => {
    const prior = (
      await tx.query(
        "SELECT id FROM discovery_chat_runs WHERE actor=$1 AND client_key=$2",
        [user.id, v.clientKey],
      )
    ).rows[0];
    if (prior) return prior;
    if (agentServerEnabled() && process.env.TALENTOR_IMMEDIATE_MATCH_DEV === "true" &&
        !discoveryCapabilities().some(source => source.ready)) {
      throw fail("Job Discovery has no ready source. Check the provider settings before starting a search.", 503);
    }
    if (
      (
        await tx.query(
          "SELECT id FROM discovery_chat_runs WHERE actor=$1 AND status IN ('queued','planning','running','waiting')",
          [user.id],
        )
      ).rows.length
    )
      throw fail(
        "A search is already running. Wait for it to finish or stop it before sending another.",
      );
    if (
      v.parentId &&
      !(
        await tx.query(
          "SELECT id FROM discovery_chat_runs WHERE id=$1 AND actor=$2",
          [v.parentId, user.id],
        )
      ).rows.length
    )
      throw fail("Previous search was not found", 404);
    const id = randomUUID();
    await tx.query(
      "INSERT INTO discovery_chat_runs(id,actor,client_key,parent_id,message,plan,reply,status,execution_backend) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [
        id,
        user.id,
        v.clientKey,
        v.parentId || null,
        message,
        validatedDirectPlan ? JSON.stringify(validatedDirectPlan) : null,
        validatedDirectPlan ? validatedDirectPlan.reply : null,
        validatedDirectPlan ? "running" : "queued",
        cloudQueueEnabled() ? "vercel_queue" : "local_worker",
      ],
    );
    if (validatedDirectPlan) {
      await insertPlannedRequests(tx, id, validatedDirectPlan);
    }
    await audit(
      tx,
      user.id,
      "discovery.chat_queued",
      id,
      "Natural-language job search queued",
    );
    await tx.query('INSERT INTO discovery_queue_outbox(run_id) VALUES($1) ON CONFLICT DO NOTHING',[id]);
    return { id };
  });
}
export async function discoveryChatTick(
  db: Database,
  planner: Planner = planDiscovery,
  fetcher: NonNullable<Parameters<typeof discoveryTick>[1]> = fetchPublicBoard,
  targetRunId?: string,
  officeTrace?: import("@langchain/core/runnables").RunnableConfig,
) {
  const token = randomUUID();
  const run = await db.transaction(async (tx) => {
    if(targetRunId && db.mode === "postgres")await tx.query("SELECT pg_advisory_xact_lock(724023)");
    const row = (
      await tx.query(
        `SELECT * FROM discovery_chat_runs WHERE status IN ('queued','planning','running','waiting') AND next_run_at<=now() AND (lease_until IS NULL OR lease_until<now())
 AND ($1::text IS NOT NULL OR execution_backend='local_worker') AND ($1::text IS NULL OR id=$1) AND ($1::text IS NULL OR NOT EXISTS(SELECT 1 FROM discovery_chat_runs busy WHERE busy.id<>$1 AND busy.status IN ('planning','running','waiting') AND busy.lease_until>now())) ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`,[targetRunId||null],
      )
    ).rows[0];
    if (!row) return;
    await tx.query(
      "UPDATE discovery_chat_runs SET lease_token=$2,lease_until=now()+interval '120 seconds',status=$3,updated_at=now() WHERE id=$1",
      [row.id, token, row.plan ? "running" : "planning"],
    );
    return row;
  });
  if (!run) return false;
  const stillActive = async () =>
    !!(
      await db.query(
        "SELECT id FROM discovery_chat_runs WHERE id=$1 AND lease_token=$2 AND status<>'cancelled'",
        [run.id, token],
      )
    ).rows.length;
  try {
    if (!run.plan) {
      if (run.model_calls >= 2)
        throw Error(
          "The planner reached its recovery limit. Start a new search.",
        );
      await db.query(
        "UPDATE discovery_chat_runs SET model_calls=model_calls+1 WHERE id=$1 AND lease_token=$2",
        [run.id, token],
      );
      const previous = run.parent_id
        ? (
            await db.query(
              "SELECT plan,reply FROM discovery_chat_runs WHERE id=$1 AND actor=$2",
              [run.parent_id, run.actor],
            )
          ).rows[0]
        : null;
      let planned;
      try {
        planned = await planner(run.message, previous, (kind, payload) =>
          event(db, run.id, null, "gemini", kind, payload),
        );
      } catch (e) {
        await db.query(
          "INSERT INTO usage(id,provider,model,outcome) VALUES($1,'gemini',$2,'error')",
          [randomUUID(), process.env.DISCOVERY_GEMINI_MODEL || config.model],
        );
        throw e;
      }
      const plan = validateSearchPlan(planned.plan, run.message);
      await db.transaction(async (tx) => {
        const owned = (
          await tx.query(
            "SELECT id FROM discovery_chat_runs WHERE id=$1 AND lease_token=$2 AND status<>'cancelled' FOR UPDATE",
            [run.id, token],
          )
        ).rows.length;
        if (!owned) return;
        await tx.query(
          "INSERT INTO usage(id,provider,model,outcome,input_tokens,output_tokens) VALUES($1,'gemini',$2,'success',$3,$4)",
          [
            randomUUID(),
            process.env.DISCOVERY_GEMINI_MODEL || config.model,
            planned.inputTokens || null,
            planned.outputTokens || null,
          ],
        );
        await tx.query(
          "UPDATE discovery_chat_runs SET plan=$3,reply=$4,status=$5,updated_at=now() WHERE id=$1 AND lease_token=$2",
          [
            run.id,
            token,
            JSON.stringify(plan),
            plan.reply,
            plan.clarification ? "clarification" : "running",
          ],
        );
        await insertPlannedRequests(tx, run.id, plan);
      });
      await event(db, run.id, null, "gemini", "plan", plan);
      run.plan = plan;
      if (plan.clarification) return true;
    }
    if (!(await stillActive())) return true;
    const request = (
      await db.query(
        "SELECT * FROM discovery_chat_requests WHERE run_id=$1 AND status IN ('queued','running','waiting') ORDER BY position LIMIT 1",
        [run.id],
      )
    ).rows[0];
    if (request) {
      const search = run.plan.searches[request.position];
      assertDiscoveryProvider(search.provider);
      if (request.attempts >= 20)
        throw Error(
          "The provider run reached its check limit. Inspect the provider console before starting another search.",
        );
      // A crash after SQL staging must not replay a completed paid source scan.
      const source = (
        await db.query(
          "SELECT last_summary,last_run_at,scan_started_at FROM discovery_sources WHERE id=$1",
          [request.source_id],
        )
      ).rows[0];
      let summary = source.last_summary;
      const recoveredComplete =
        summary &&
        !summary.pending &&
        !summary.error &&
        source.last_run_at &&
        new Date(source.last_run_at) >= new Date(source.scan_started_at || 0);
      if (!recoveredComplete) {
        // Non-idempotent provider requests with an uncertain outcome are never reissued after recovery.
        if (request.status === "running" && request.provider !== "mindcase" && request.provider !== "mantiks") {
          await db.query(
            "UPDATE discovery_chat_requests SET status='failed',summary=$2 WHERE id=$1",
            [
              request.id,
              JSON.stringify({
                error:
                  "Previous provider outcome is uncertain. Check its console before starting another search.",
              }),
            ],
          );
          await event(db, run.id, request.id, request.provider, "error", {
            message:
              "Interrupted request was not repeated because its billing outcome is uncertain.",
          });
        } else {
          await db.query(
            "UPDATE discovery_chat_requests SET status='running',attempts=attempts+1 WHERE id=$1",
            [request.id],
          );
          const trace: DiscoveryTrace = (kind, payload) =>
            event(db, run.id, request.id, request.provider, kind, payload);
          const wrapped = async (
            input: Input,
            before?: () => Promise<void>,
            guard?: any,
            maxJobs?: number,
          ) =>
            fetcher(
              {
                ...input,
                board: search.board || input.board,
                location: search.location,
                trace,
              },
              async () => {
                const owner=await db.query("UPDATE discovery_chat_runs SET lease_until=now()+interval '120 seconds' WHERE id=$1 AND lease_token=$2 AND status<>'cancelled' AND lease_until>now() RETURNING id",[run.id,token]);
                if(!owner.rows.length)throw Error("Search stopped or its lease expired");
                await before?.();
              },
              guard,
              maxJobs,
            );
          try {
            const scanned = await discoveryTick(
              db,
              wrapped,
              true,
              search.maxJobs,
              false,
              run.actor,
              request.source_id,
              officeTrace,
            );
            if (!scanned) {
              await db.query(
                "UPDATE discovery_chat_requests SET status='waiting' WHERE id=$1",
                [request.id],
              );
              return true;
            }
            summary = (
              await db.query(
                "SELECT last_summary FROM discovery_sources WHERE id=$1",
                [request.source_id],
              )
            ).rows[0].last_summary;
            await db.query(
              "UPDATE discovery_chat_requests SET status=$2,summary=$3 WHERE id=$1 AND status<>'cancelled'",
              [
                request.id,
                summary?.pending ? "waiting" : "completed",
                JSON.stringify(summary),
              ],
            );
            await event(
              db,
              run.id,
              request.id,
              request.provider,
              summary?.pending ? "progress" : "result",
              summary,
            );
          } catch (e) {
            const message = String(
              (e as Error).message || "Provider request failed",
            ).slice(0, 400);
            const pendingMindcase =
              request.provider === "mindcase" &&
              (
                await db.query(
                  "SELECT state FROM mindcase_runs WHERE source_id=$1",
                  [request.source_id],
                )
              ).rows[0]?.state === "pending" &&
              request.attempts < 19;
            await db.query(
              "UPDATE discovery_chat_requests SET status=$2,summary=$3 WHERE id=$1 AND status<>'cancelled'",
              [
                request.id,
                pendingMindcase ? "waiting" : "failed",
                JSON.stringify({ ...(await db.query("SELECT last_summary FROM discovery_sources WHERE id=$1", [request.source_id])).rows[0]?.last_summary, error: redactDiscovery(message) }),
              ],
            );
            await event(db, run.id, request.id, request.provider, "error", {
              message,
            });
          }
        }
      } else {
        await db.query(
          "UPDATE discovery_chat_requests SET status='completed',summary=$2 WHERE id=$1",
          [request.id, JSON.stringify(summary)],
        );
        await event(
          db,
          run.id,
          request.id,
          request.provider,
          "result",
          summary,
        );
      }
    }
    const requests = (
      await db.query(
        "SELECT status,summary FROM discovery_chat_requests WHERE run_id=$1",
        [run.id],
      )
    ).rows;
    if (
      requests.some((x) => ["queued", "running", "waiting"].includes(x.status))
    ) {
      await db.query(
        "UPDATE discovery_chat_runs SET status='waiting',next_run_at=now()+interval '5 seconds' WHERE id=$1 AND lease_token=$2 AND status<>'cancelled'",
        [run.id, token],
      );
    } else {
      const count = requests.reduce(
          (n, x) => n + Number(x.summary?.staged || 0),
          0,
        ),
        errors = requests.filter((x) => x.status === "failed").length;
      const reply = `${count} new job${count === 1 ? "" : "s"} saved to Leads for review.${errors ? ` ${errors} provider request${errors === 1 ? "" : "s"} failed; see the API consoles.` : ""} Requested counts are a maximum; available unique matches may be fewer.`;
      await db.query(
        "UPDATE discovery_chat_runs SET status=$3,reply=$4 WHERE id=$1 AND lease_token=$2 AND status<>'cancelled'",
        [
          run.id,
          token,
          errors === requests.length && count === 0
            ? "failed"
            : errors
              ? "partial"
              : "completed",
          reply,
        ],
      );
      await event(db, run.id, null, "system", "complete", { message: reply });
    }
  } catch (e) {
    const message = String(
      redactDiscovery((e as Error).message || "Search failed"),
    ).slice(0, 800);
    await db.query(
      "UPDATE discovery_chat_runs SET status='failed',reply=$3 WHERE id=$1 AND lease_token=$2 AND status<>'cancelled'",
      [run.id, token, message],
    );
    await event(db, run.id, null, "system", "error", { message });
  } finally {
    await db.query(
      "UPDATE discovery_chat_runs SET lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
      [run.id, token],
    );
  }
  return true;
}
export function startDiscoveryChatWorker(db: Database) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await tickDiscoveryAuto(db).catch(() => {});
      await discoveryChatTick(db);
    } catch {
      console.error(
        "Discovery chat worker could not complete its database operation",
      );
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 2000);
  void tick();
  return () => clearInterval(timer);
}
export function discoveryChatRoutes(app: Express, db: Database) {
  const access = (role: string) => requireRole(role, ["admin", "recruiter"]);
  app.put("/api/discovery/auto", async (req,res) => {
    access(res.locals.user.role);
    const parsed=z.object({
      enabled:z.boolean().optional(),
      roles:z.array(z.string().trim().min(1).max(120)).max(25).optional(),
    }).strict().parse(req.body);
    const localWorkerEnabled = process.env.VERCEL !== "1" && process.env.WORKER_ENABLED !== "false";
    const existing = (await db.query("SELECT enabled,roles FROM discovery_auto WHERE actor=$1",[res.locals.user.id])).rows[0];
    const nextRoles = parsed.roles !== undefined
      ? [...new Set(parsed.roles)]
      : Array.isArray(existing?.roles) && existing.roles.length > 0
        ? existing.roles
        : parsed.enabled ? ["Finance Manager"] : [];
    const enabled = parsed.enabled !== undefined ? parsed.enabled : nextRoles.length > 0;
    if (enabled && !cloudQueueEnabled() && !agentServerEnabled() && !localWorkerEnabled) throw fail("Automatic search requires a hosted worker", 503);
    let saved = (
      await db.query(
        "INSERT INTO discovery_auto(actor,enabled,roles,next_run_at) VALUES($1,$2,$3::jsonb,now()) ON CONFLICT(actor) DO UPDATE SET enabled=$2,roles=$3::jsonb,next_run_at=now(),last_error=NULL RETURNING enabled,last_error,next_run_at,roles",
        [res.locals.user.id, enabled, JSON.stringify(nextRoles)],
      )
    ).rows[0];
    if (enabled && localWorkerEnabled) {
      await tickDiscoveryAuto(db).catch(() => {});
      saved = (
        await db.query(
          "SELECT enabled,last_error,next_run_at,roles FROM discovery_auto WHERE actor=$1",
          [res.locals.user.id],
        )
      ).rows[0] || saved;
    }
    res.json(saved);
  });
  app.get("/api/discovery/chat", async (_req, res) => {
    access(res.locals.user.role);
    const runs = (
      await db.query(
        "SELECT id,parent_id,message,reply,status,plan,model_calls,created_at,updated_at FROM discovery_chat_runs WHERE actor=$1 ORDER BY created_at DESC LIMIT 30",
        [res.locals.user.id],
      )
    ).rows.reverse();
    res.json({
      runs,
      auto: (await db.query("SELECT enabled,last_error,next_run_at,roles FROM discovery_auto WHERE actor=$1",[res.locals.user.id])).rows[0] || {enabled:false,next_run_at:null,roles:[]},
      capabilities: discoveryCapabilities(),
      gemini: {
        configured: hostedDiscoveryEnabled() ? hostedDiscoveryConfigured() : !!process.env.GEMINI_API_KEY,
        model: process.env.DISCOVERY_GEMINI_MODEL || config.model,
      },
      workerRequired: process.env.VERCEL === "1" && !cloudQueueEnabled(),
      execution: agentServerEnabled() ? "agent_server" : cloudQueueEnabled() ? "vercel_queue" : "local_worker",
      workerEnabled: cloudQueueEnabled() || process.env.WORKER_ENABLED !== "false",
    });
  });
  app.post("/api/discovery/chat", async (req, res) => {
    const result = await enqueueDiscoveryChat(db, req.body, res.locals.user);
    if(cloudQueueEnabled())await dispatchDiscoveryQueue(db,result.id);
    res.status(202).json(result);
  });
  app.get("/api/discovery/chat/:id/events", async (req, res) => {
    access(res.locals.user.role);
    if (
      !(
        await db.query(
          "SELECT id FROM discovery_chat_runs WHERE id=$1 AND actor=$2",
          [req.params.id, res.locals.user.id],
        )
      ).rows.length
    )
      throw fail("Search not found", 404);
    const events = (
      await db.query(
        "SELECT id,request_id,provider,kind,payload,created_at FROM discovery_chat_events WHERE run_id=$1 ORDER BY id DESC LIMIT 250",
        [req.params.id],
      )
    ).rows;
    const requests = (
      await db.query(
        "SELECT r.id,r.position,r.provider,r.status,r.attempts,r.summary,s.provider_config->>'source' AS source FROM discovery_chat_requests r LEFT JOIN discovery_sources s ON s.id=r.source_id WHERE r.run_id=$1 ORDER BY r.position",
        [req.params.id],
      )
    ).rows;
    const jobs = (
      await db.query(
        "SELECT p.id,p.data,p.retrieved_at,r.run_id,r.id AS request_id,s.provider,s.provider_config->>'source' AS source FROM discovery_chat_requests r JOIN discovery_sources s ON s.id=r.source_id JOIN discovery_proposals p ON p.source_id=s.id WHERE r.run_id=$1 AND p.status<>'rejected' ORDER BY p.retrieved_at DESC,p.id LIMIT 50",
        [req.params.id],
      )
    ).rows;
    res.json({ events: events.reverse(), requests, jobs });
  });
  app.post("/api/discovery/chat/:id/cancel", async (req, res) => {
    access(res.locals.user.role);
    await db.transaction(async (tx) => {
      const run = (
        await tx.query(
          "UPDATE discovery_chat_runs SET status='cancelled',reply='Search stopped. Requests already sent may still be billed by the provider.',updated_at=now() WHERE id=$1 AND actor=$2 AND status IN ('queued','planning','running','waiting') RETURNING id",
          [req.params.id, res.locals.user.id],
        )
      ).rows[0];
      if (!run) throw fail("Active search not found", 404);
      await tx.query(
        "UPDATE discovery_sources SET enabled=false WHERE id IN (SELECT source_id FROM discovery_chat_requests WHERE run_id=$1)",
        [run.id],
      );
      await tx.query(
        "UPDATE discovery_chat_requests SET status='cancelled' WHERE run_id=$1 AND status IN ('queued','running','waiting')",
        [run.id],
      );
      await audit(
        tx,
        res.locals.user.id,
        "discovery.chat_cancelled",
        run.id,
        "Recruiter stopped job search",
      );
    });
    res.json({ ok: true });
  });
}
