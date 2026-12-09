import { discoveryOfficePhase } from "./discovery-spans.js";
import { backfillMissingJobSummaries, scanJobDrive } from "./job-drive.js";
import { processCandidateSearch, tickAutoSourcingRevisions } from "./candidate-sourcing.js";
import { normalizeInternationalPhone, normalizeLinkedInProfileUrl } from "./candidate-sourcing-profile.js";
import { ensureHostedJobOutputs, matchConfirmedJob } from "./hosted-job-outputs.js";
import { indexHostedResume } from "./hosted-resumes.js";
import {assertDiscoveryProvider} from "./discovery-providers.js";
import { listDiscoveryJobs, materializeJobLeads, moveJobToVerification } from "./discovery-jobs.js";
import { startConfirmedJobMatch } from "./confirmed-match-trigger.js";
import { randomUUID } from "node:crypto";
import { mantiksLimit } from "./providers/mantiks/discovery.js";
import { MindcaseError, type MindcaseRun } from "./providers/mindcase.js";
import { recordMindcaseSave } from "./mindcase-telemetry.js";
import { hostedDiscoveryConfigured, hostedDiscoveryEnabled } from "./hosted-discovery.js";
import type { Express } from "express";
import { z } from "zod";
import { audit, type Database } from "./db.js";
import { requireRole } from "./auth.js";
import { fetchPublicBoard, type Input, type MantiksGuard } from "./sources.js";
import { discoveryMetrics, recordSourceRequest } from "./discovery-metrics.js";
import { fingerprint, importJobTx, jobSchema } from "./recruitment.js";
import { extractPublishedContacts } from "./contact-intelligence.js";
import { detectAgencyRestrictions } from "./agency-restrictions.js";

export const sourceSchema = z
  .object({
    provider: z.enum([
      "greenhouse",
      "lever",
      "ashby",
      "mindcase",
    ]),
    board: z.string().regex(/^[a-z0-9_.-]{1,100}$/i),
    companyName: z.string().trim().max(200).nullish(),
    searchMode: z
      .enum(["company_jobs", "broad_jobs", "exact_verification"])
      .default("broad_jobs"),
    companyDomain: z.string().trim().max(200).nullish(),
    searchKeyword: z.string().trim().max(200).nullish(),
    publicationWindowDays: z.number().int().min(1).max(365).default(30),
    targetJobUrl: z.union([z.string().url(), z.literal(""), z.null()]).optional(),
    providerConfig: z.record(z.string(), z.unknown()).default({}),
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
  assertDiscoveryProvider(v.provider);
  if (v.provider === "mindcase" && v.searchMode !== "broad_jobs") throw fail("Mindcase currently supports keyword job searches. Choose Broad jobs.", 422);
  const domain = "";
  const searchMode = "broad_jobs";
  const companyName = v.companyName?.trim() || (v.provider === "mindcase" ? `Mindcase · ${v.searchKeyword || v.board}` : v.board);

  return db.transaction(async (tx) => {
    await tx.query("SELECT id FROM discovery_monitor WHERE id=1 FOR UPDATE");
    const count = (
      await tx.query("SELECT count(*)::int AS n FROM discovery_sources")
    ).rows[0].n;
    if (count >= 50)
      throw fail("Maximum 50 employer boards; disable unused sources.", 422);
    const id = randomUUID();
    const r = await tx.query(
      `INSERT INTO discovery_sources(
        id, provider, board, company_name, enabled,
        search_mode, company_domain, search_keyword, publication_window_days, target_job_url, provider_config
      ) VALUES($1,$2,$3,$4,true,$5,$6,$7,$8,$9,$10)
      ON CONFLICT(provider,board) DO NOTHING RETURNING id`,
      [
        id,
        v.provider,
        v.board.toLowerCase(),
        companyName,
        searchMode,
        domain || null,
        v.searchKeyword || null,
        v.publicationWindowDays ?? 30,
        v.targetJobUrl || null,
        JSON.stringify(v.providerConfig || {}),
      ],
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
async function runMindcaseProfileLookup(
  key: string,
  endpoint: string,
  params: Record<string, unknown>,
  logEvent: (kind: "request" | "response", payload: Record<string, unknown>) => Promise<void>,
) {
  const body = { params };
  await logEvent("request", { url: endpoint, method: "POST", body });
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
      "Idempotency-Key": randomUUID(),
    },
    signal: AbortSignal.timeout(20000),
    redirect: "error",
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    await logEvent("response", { url: endpoint, httpStatus: response.status, error: errText.slice(0, 300) });
    return [];
  }
  let payload = (await response.json()) as {
    job_id?: string;
    status?: string;
    data?: unknown[];
  };
  for (let attempt = 0; attempt < 8 && (payload.status === "running" || payload.status === "queued") && payload.job_id; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const pollUrl = `https://api.mindcase.co/v1/jobs/${encodeURIComponent(payload.job_id)}/results`;
    const pollResp = await fetch(pollUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    if (!pollResp.ok) break;
    payload = (await pollResp.json()) as typeof payload;
  }
  const rows = Array.isArray(payload.data) ? payload.data : [];
  await logEvent("response", {
    job_id: payload.job_id ?? null,
    status: payload.status ?? null,
    row_count: rows.length,
  });
  return rows;
}

async function enrichMindcaseRecruiterPhones(
  db: Database,
  staged: Array<{ proposalId: string; profileUrl: string }>,
  chatRunId?: string,
) {
  const key = process.env.MINDCASE_API_KEY?.trim();
  if (!key || !staged.length) return { checked: 0, emailsFound: 0, phonesFound: 0 };
  const linkedinUrls = Array.from(new Set(staged.map((item) => item.profileUrl))).slice(0, 25);
  if (!linkedinUrls.length) return { checked: 0, emailsFound: 0, phonesFound: 0 };
  const logEvent = async (kind: "request" | "response", payload: Record<string, unknown>) => {
    if (!chatRunId) return;
    await db
      .query(
        "INSERT INTO discovery_chat_events(run_id,request_id,provider,kind,payload) VALUES($1,$2,$3,$4,$5)",
        [chatRunId, null, "mindcase", kind, JSON.stringify(payload)],
      )
      .catch(() => {});
  };
  try {
    const emailRows = await runMindcaseProfileLookup(
      key,
      "https://api.mindcase.co/v1/data/linkedin/emails/run?wait=true&wait_timeout=15",
      { urls: linkedinUrls },
      logEvent,
    ).catch(() => []);
    const emailByUrl = new Map<string, string>();
    for (const raw of emailRows) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      const url = normalizeLinkedInProfileUrl(item.profileUrl ?? item.url);
      const email = typeof item.email === "string" ? item.email.trim() : "";
      if (url && email && !emailByUrl.has(url)) emailByUrl.set(url, email);
    }
    const phoneRows: unknown[] = process.env.DISCOVERY_PHONE_LOOKUP === "true"
      ? await (() => {
          const remainingUrlsForPhone = linkedinUrls.filter((url) => !emailByUrl.has(url));
          return remainingUrlsForPhone.length
            ? runMindcaseProfileLookup(
                key,
                "https://api.mindcase.co/v1/data/people/phone-lookup/run?wait=true&wait_timeout=15",
                { linkedinUrls: remainingUrlsForPhone },
                logEvent,
              ).catch(() => [])
            : Promise.resolve([]);
        })()
      : [];
    const phoneByUrl = new Map<string, { phone: string; phoneType?: string }>();
    for (const raw of phoneRows) {
      if (!raw || typeof raw !== "object") continue;
      const item = raw as Record<string, unknown>;
      const url = normalizeLinkedInProfileUrl(item.profileUrl);
      const phone = normalizeInternationalPhone(item.phone);
      if (url && phone && !phoneByUrl.has(url)) {
        phoneByUrl.set(url, {
          phone,
          ...(typeof item.phoneType === "string" && item.phoneType.trim()
            ? { phoneType: item.phoneType.trim().slice(0, 40) }
            : {}),
        });
      }
    }
    if (!emailByUrl.size && !phoneByUrl.size) {
      return { checked: linkedinUrls.length, emailsFound: 0, phonesFound: 0 };
    }
    for (const { proposalId, profileUrl } of staged) {
      const foundEmail = emailByUrl.get(profileUrl);
      const foundPhone = phoneByUrl.get(profileUrl);
      if (!foundEmail && !foundPhone) continue;
      const patch = JSON.stringify({
        ...(foundEmail ? { contactEmail: foundEmail } : {}),
        ...(foundPhone ? { contactPhone: foundPhone.phone } : {}),
        ...(foundPhone?.phoneType ? { contactPhoneType: foundPhone.phoneType } : {}),
      });
      await db.query(
        "UPDATE discovery_proposals SET data = data || $2::jsonb WHERE id=$1",
        [proposalId, patch],
      );
      await db.query(
        "UPDATE records SET data = data || $2::jsonb WHERE kind='job' AND data->>'discoveryProposalId'=$1",
        [proposalId, patch],
      );
    }
    return {
      checked: linkedinUrls.length,
      emailsFound: emailByUrl.size,
      phonesFound: phoneByUrl.size,
    };
  } catch {
    // Keep staged job leads intact if recruiter contact lookup fails.
    return { checked: linkedinUrls.length, emailsFound: 0, phonesFound: 0 };
  }
}

export async function discoveryTick(
  db: Database,
  fetcher: (
    input: Input,
    beforeRequest?: () => Promise<void>,
    mantiksGuard?: MantiksGuard,
    maxJobs?: number,
  ) => Promise<any> = fetchPublicBoard,
  manual = false,
  maxJobs = 10,
  autoContact = false,
  actor = "system",
  targetSourceId?: string,
  officeTrace?: import("@langchain/core/runnables").RunnableConfig,
) {
  await db.query(
    "UPDATE discovery_monitor SET worker_seen_at=now() WHERE id=1",
  );
  const token = randomUUID();
  const source = await db.transaction(async (tx) => {
    if (!manual) return;
    await tx.query("SELECT id FROM discovery_monitor WHERE id=1 FOR UPDATE");

    let row: any;
    if (targetSourceId) {
      row = (
        await tx.query(
          "SELECT * FROM discovery_sources WHERE id=$1 AND (lease_until IS NULL OR lease_until<now()) FOR UPDATE SKIP LOCKED",
          [targetSourceId],
        )
      ).rows[0];
    } else {
      row = (
        await tx.query(
          "SELECT * FROM discovery_sources WHERE enabled=true AND provider='mindcase' AND NOT (provider_config ? 'chatRunId') AND next_run_at<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY next_run_at,id LIMIT 1 FOR UPDATE SKIP LOCKED",
        )
      ).rows[0];
    }
    if (!row) return;
    assertDiscoveryProvider(row.provider);
    if (!row.enabled) return;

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

  let mantiksStaged = 0, mantiksDuplicates = 0, contactFailures = 0;
  const stagedWithProfile: Array<{ proposalId: string; profileUrl: string }> = [];
  const scanKey = source.provider_config?.chatRunId || token;
  const scanStarted = Date.now();
  try {
    if (source.provider === "mantiks" && source.provider_config?.chatRunId)
      mantiksStaged = Number((await db.query("SELECT count(*)::int AS n FROM discovery_proposals WHERE source_id=$1", [source.id])).rows[0].n);
    const mantiksGuard: MantiksGuard = {
      claim: async (id, _title, _company, sourceUrl) => db.transaction(async tx => {
        const owner=(await tx.query("SELECT id FROM discovery_sources WHERE id=$1 AND enabled=true AND lease_token=$2 AND lease_until>now() FOR UPDATE",[source.id,token])).rows[0];
        if(!owner)throw fail("Mantiks scan was cancelled or its lease expired.");
        const used=Number((await tx.query("SELECT count(*)::int AS n FROM mantiks_seen_jobs WHERE scan_key=$1 AND state IN ('attempted','received')",[scanKey])).rows[0].n);
        if(used>=Math.min(maxJobs,mantiksLimit()))return false;
        if(sourceUrl){const fp=fingerprint({sourceUrl} as any);const exists=(await tx.query("SELECT 1 FROM discovery_proposals WHERE fingerprint=$1 UNION ALL SELECT 1 FROM records WHERE kind='job' AND fingerprint=$1 LIMIT 1",[fp])).rows.length;
          if(exists)return false;
        }
        const claimed=await tx.query("INSERT INTO mantiks_seen_jobs(job_id,state,source_id,scan_key) VALUES($1,'attempted',$2,$3) ON CONFLICT(job_id) DO UPDATE SET state='attempted',source_id=EXCLUDED.source_id,scan_key=EXCLUDED.scan_key,updated_at=now() WHERE mantiks_seen_jobs.state='legacy_match' RETURNING job_id",[id,source.id,scanKey]);
        return !!claimed.rows.length;
      }),
      remaining: async () => Math.max(0,Math.min(maxJobs,mantiksLimit())-Number((await db.query("SELECT count(*)::int AS n FROM mantiks_seen_jobs WHERE scan_key=$1 AND state IN ('attempted','received')",[scanKey])).rows[0].n)),
      received: async (id, url, job) => {
        const proposalId = await db.transaction(async (tx) => {
          const active = (
            await tx.query(
              "SELECT id FROM discovery_sources WHERE id=$1 AND enabled=true AND lease_token=$2 FOR UPDATE",
              [source.id, token],
            )
          ).rows[0];
          if (!active) throw fail("Mantiks scan was cancelled.", 409);
          const fp = fingerprint(job);
          const existing = (
            await tx.query("SELECT id FROM records WHERE fingerprint=$1", [fp])
          ).rows[0];
          let idForContact: string | null = null;
          if (!existing) {
            const restriction =
              job.agencyRestrictionStatus ||
              detectAgencyRestrictions(job.description).status;
            const restrictionEvidence =
              job.agencyRestrictionEvidence ||
              detectAgencyRestrictions(job.description).evidenceExcerpt;
            const contacts =
              job.contacts ||
              extractPublishedContacts(job.description, job.sourceUrl, "mantiks");
            const r = await tx.query(
              `INSERT INTO discovery_proposals(
                id, source_id, fingerprint, data,
                provider_job_id, company_domain, is_reposted, repost_group_id,
                agency_restriction_status, agency_restriction_evidence, contact_evidence
              ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(fingerprint) DO NOTHING RETURNING id`,
              [
                randomUUID(),
                source.id,
                fp,
                JSON.stringify(job),
                job.providerJobId || id,
                job.companyDomain || source.company_domain || null,
                !!job.isReposted,
                job.repostGroupId || null,
                restriction,
                restrictionEvidence || null,
                JSON.stringify(contacts),
              ],
            );
            idForContact = r.rows[0]?.id || null;
          }
          await tx.query(
            "UPDATE mantiks_seen_jobs SET state='received',source_url=$2,updated_at=now() WHERE job_id=$1",
            [id, url],
          );
          return idForContact;
        });

        if (!proposalId) {
          mantiksDuplicates++;
          return;
        }
        mantiksStaged++;

        if (autoContact) {
          const renew = async () => {
            const r = await db.query(
              "UPDATE discovery_sources SET lease_until=now()+interval '120 seconds' WHERE id=$1 AND enabled=true AND lease_token=$2 AND lease_until>now() RETURNING id",
              [source.id, token],
            );
            if (!r.rows.length) throw fail("Mantiks scan was cancelled.", 409);
          };
          try {
            await renew();
            const found = await performMantiksContact(
              db,
              proposalId,
              "find",
              actor,
            );
            if (found.result?.found) {
              for (const action of ["email", "phone"] as const) {
                try {
                  await renew();
                  await performMantiksContact(db, proposalId, action, actor);
                } catch {
                  contactFailures++;
                }
              }
            }
          } catch {
            contactFailures++;
          }
        }
      },
    };

    let mindcaseRun: MindcaseRun | undefined;
    if (source.provider === "mindcase") {
      const params = { jobTitles: source.search_keyword || source.board.replaceAll("-", " "), locations: source.provider_config?.location || "Singapore", maxResults: maxJobs, postedLimit: source.publication_window_days <= 2 ? "24h" : source.publication_window_days <= 7 ? "week" : "month" };
      const saved = (await db.query(`INSERT INTO mindcase_runs(source_id,idempotency_key,params) VALUES($1,$2,$3)
        ON CONFLICT(source_id) DO UPDATE SET idempotency_key=EXCLUDED.idempotency_key,remote_job_id=NULL,params=EXCLUDED.params,state='pending',created_at=now(),updated_at=now()
        WHERE mindcase_runs.state<>'pending' RETURNING *`, [source.id, randomUUID(), JSON.stringify(params)])).rows[0]
        || (await db.query("SELECT * FROM mindcase_runs WHERE source_id=$1", [source.id])).rows[0];
      mindcaseRun = { source: source.provider_config?.source || "linkedin", board: source.provider_config?.board || "", idempotencyKey: saved.idempotency_key, jobId: saved.remote_job_id, params: saved.params, createdAt: new Date(saved.created_at).toISOString(),
        checkpoint: async (id) => { await db.query("UPDATE mindcase_runs SET remote_job_id=$2,updated_at=now() WHERE source_id=$1", [source.id,id]); } };
    }
    const fetchJobs = () => fetcher(
      {
        provider: source.provider,
        board: source.board,
        companyName: source.company_name,
        searchMode: source.search_mode,
        companyDomain: source.company_domain,
        searchKeyword: source.search_keyword,
        publicationWindowDays: source.publication_window_days,
        targetJobUrl: source.target_job_url,
        providerConfig: source.provider_config,
        location: source.provider_config?.location || "Singapore",
        mindcaseRun,
      },
      async () => {
        const renewed=await db.query("UPDATE discovery_sources SET lease_until=now()+interval '120 seconds' WHERE id=$1 AND enabled=true AND lease_token=$2 AND lease_until>now() RETURNING id",[source.id,token]);
        if(!renewed.rows.length)throw fail("Source scan was cancelled or its lease expired.");
        await recordSourceRequest(db,source.provider);
      },
      mantiksGuard,
      maxJobs,
    );
    const result = await discoveryOfficePhase("office_discovery_search", fetchJobs,
      source.provider === "mindcase" ? officeTrace : undefined);

    await db.query(
      "UPDATE discovery_sources SET scan_phase='validating' WHERE id=$1 AND lease_token=$2",
      [source.id, token],
    );

    const saveJobs = () => db.transaction(async (tx) => {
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

      let staged = mantiksStaged,
        duplicates = mantiksDuplicates;
      if ((m.enabled || manual) && current.enabled && (source.provider !== "mantiks" || mantiksStaged === 0)) {
        for (const raw of result.proposals.slice(0, 500)) {
          if (staged >= maxJobs) break;
          const parsed = jobSchema.safeParse(raw);
          if (!parsed.success) continue;
          const job = { ...raw, ...parsed.data };
          const fp = fingerprint(job);
          if (
            (
              await tx.query("SELECT id FROM records WHERE fingerprint=$1", [
                fp,
              ])
            ).rows.length ||
            (
              await tx.query(
                "SELECT id FROM discovery_proposals WHERE fingerprint=$1",
                [fp],
              )
            ).rows.length
          ) {
            duplicates++;
            continue;
          }
          const restriction =
            raw.agencyRestrictionStatus ||
            detectAgencyRestrictions(job.description).status;
          const restrictionEvidence =
            raw.agencyRestrictionEvidence ||
            detectAgencyRestrictions(job.description).evidenceExcerpt;
          const contacts =
            raw.contacts ||
            extractPublishedContacts(job.description, job.sourceUrl, source.provider);

          const r = await tx.query(
            `INSERT INTO discovery_proposals(
              id, source_id, fingerprint, data,
              provider_job_id, company_domain, is_reposted, repost_group_id,
              agency_restriction_status, agency_restriction_evidence, contact_evidence
            ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(fingerprint) DO NOTHING RETURNING id`,
            [
              randomUUID(),
              source.id,
              fp,
              JSON.stringify(job),
              raw.providerJobId || null,
              raw.companyDomain || source.company_domain || null,
              !!raw.isReposted,
              raw.repostGroupId || null,
              restriction,
              restrictionEvidence || null,
              JSON.stringify(contacts),
            ],
          );
          if (r.rows.length) {
            await materializeJobLeads(tx, r.rows[0].id);
            staged++;
            const profileUrl = normalizeLinkedInProfileUrl(job.contactProfileUrl);
            if (profileUrl && !job.contactEmail?.trim() && !job.contactPhone?.trim()) {
              stagedWithProfile.push({ proposalId: r.rows[0].id, profileUrl });
            }
          } else duplicates++;
        }
      }

      if (source.provider === "mindcase") await tx.query("UPDATE mindcase_runs SET state='completed',updated_at=now() WHERE source_id=$1", [source.id]);
      const summary = {
        staged,
        found: result.proposals.length,
        duplicates: duplicates + (result.duplicates || 0),
        examined: result.examined,
        rawReturned: result.diagnostics?.rawReturned ?? result.examined ?? 0,
        skipped: result.skipped,
        invalid: result.invalid,
        contactFailures,
        detailRequests: result.diagnostics?.detailRequests ?? null,
        requested: maxJobs,
        sample: result.diagnostics?.sample ?? false,
        effectiveLimit: result.diagnostics?.effectiveLimit ?? maxJobs,
        endpoint: result.diagnostics?.endpoint || null,
        httpStatus: result.diagnostics?.httpStatus || 200,
        creditsUsed: result.diagnostics?.creditsUsed ?? null,
        creditsRemaining: result.diagnostics?.creditsRemaining ?? null,
        providerRequestId: result.diagnostics?.providerRequestId ?? null,
        durationMs: result.diagnostics?.durationMs ?? null,
      };

      await tx.query(
        "UPDATE discovery_sources SET scan_phase='idle',lease_token=NULL,lease_until=NULL,failures=0,last_error=NULL,last_run_at=now(),next_run_at=now()+($1*interval '1 minute'),last_summary=$2 WHERE id=$3",
        [m.interval_minutes, JSON.stringify(summary), source.id],
      );
      await audit(
        tx,
        "discovery-worker",
        "discovery.scanned",
        source.id,
        staged + " vacancies staged for human review",
      );
      return summary;
    });
    const committed = await discoveryOfficePhase("office_discovery_save", saveJobs,
      source.provider === "mindcase" && result.proposals.length ? officeTrace : undefined);
    if (source.provider === "mindcase" && committed && !hostedDiscoveryEnabled())
      recordMindcaseSave(scanStarted, committed);
    if (source.provider === "mindcase" && stagedWithProfile.length) {
      await enrichMindcaseRecruiterPhones(db, stagedWithProfile, source.provider_config?.chatRunId);
    }
  } catch (error) {
    if (source.provider === "mindcase" && error instanceof MindcaseError && error.pending) {
      await db.transaction(async tx => {
        await tx.query("UPDATE discovery_sources SET scan_phase='idle',lease_token=NULL,lease_until=NULL,last_run_at=now(),last_error=NULL,last_summary=$3,next_run_at=now()+interval '1 minute' WHERE id=$1 AND lease_token=$2", [source.id,token,JSON.stringify({pending:true,message:error.message})]);
        await audit(tx, "discovery-worker", "discovery.scan_pending", source.id, "Mindcase run saved; awaiting provider results");
      });
      return true;
    }
    if (source.provider === "mindcase" && error instanceof MindcaseError && error.terminal)
      await db.query("UPDATE mindcase_runs SET state='failed',updated_at=now() WHERE source_id=$1", [source.id]);
    const errMessage = error instanceof Error ? error.message : String(error);
    const sanitizedError =
      /^(Mindcase|Mantiks|Enrich Layer|JSearch|SerpAPI|Jooble|Public)/i.test(errMessage)
        ? errMessage.slice(0, 300)
        : "Source unavailable or invalid response. Check board and retry.";

    await db.transaction(async (tx) => {
      const r = await tx.query(
        `UPDATE discovery_sources SET
          scan_phase='idle',lease_token=NULL,lease_until=NULL,failures=failures+1,last_run_at=now(),last_error=$3,
          last_summary=$4,
          next_run_at=now()+(CASE WHEN failures<2 THEN power(2,failures+1) ELSE (SELECT interval_minutes FROM discovery_monitor WHERE id=1) END*interval '1 minute')
        WHERE id=$1 AND lease_token=$2 RETURNING id`,
        [
          source.id,
          token,
          sanitizedError,
          JSON.stringify({
            endpoint:
              source.provider === "mantiks"
                ? source.search_mode === "company_jobs"
                  ? "https://api.mantiks.io/company/jobs"
                  : "https://dashboard.mantiks.io/api/v2/searches/preview"
                : null,
            error: sanitizedError,
            staged: mantiksStaged,
            duplicates: mantiksDuplicates,
            failedAt: new Date().toISOString(),
          }),
        ],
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
    if (manual)
      throw fail(
        /^(Mindcase|Mantiks|Enrich Layer|JSearch|SerpAPI|Jooble|Public)/i.test(errMessage)
          ? errMessage
          : "Source unavailable or invalid response. Check source settings and retry.",
        422,
      );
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

      // Enforce agency restrictions: if vacancy is agency_restricted and an outreach is attempted, flag or require manual confirmation
      const r = await importJobTx(tx, job, user.id);
      recordId =
        r.id ||
        (
          await tx.query("SELECT id FROM records WHERE fingerprint=$1", [
            p.fingerprint,
          ])
        ).rows[0]?.id;
      if (recordId)
        await tx.query(
          "UPDATE records SET data=data || $1::jsonb WHERE id=$2 AND COALESCE(data->>'vacancyConfirmed','false')<>'true'",
          [
            JSON.stringify({
              ...job,
              retrievedAt: p.retrieved_at,
              discoveryProposalId: p.id,
              workflowStage: "verification",
              provider: p.data.provider,
              agencyRestrictionStatus: p.agency_restriction_status || "no_restriction_detected",
              agencyRestrictionEvidence: p.agency_restriction_evidence || null,
              contactEvidence: p.contact_evidence || [],
            }),
            recordId,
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

export async function performMantiksContact(
  db: Database,
  proposalId: string,
  action: "find" | "email" | "phone",
  userId: string,
) {
  const key = process.env.MANTIKS_API_KEY;
  if (!key) throw fail("Mantiks API key is not configured.", 422);
  const proposal = (
    await db.query(
      "SELECT p.data,s.provider,p.provider_job_id FROM discovery_proposals p JOIN discovery_sources s ON s.id=p.source_id WHERE p.id=$1 AND p.status='pending'",
      [proposalId],
    )
  ).rows[0];
  if (!proposal || proposal.provider !== "mantiks")
    throw fail("This pending job is not a Mantiks job.", 404);
  const job = (
    await db.query(
      "SELECT job_id FROM mantiks_seen_jobs WHERE source_url=$1 AND state='received' LIMIT 1",
      [proposal.data.sourceUrl],
    )
  ).rows[0];
  const targetId = job?.job_id || proposal.provider_job_id;
  if (!targetId)
    throw fail(
      "This older job has no confirmed Mantiks job ID. Import a new Mantiks job to use contact lookup.",
      422,
    );

  const isNumericOnly = /^\d+$/.test(targetId);
  const person = (
    await db.query(
      "SELECT result FROM mantiks_contact_actions WHERE proposal_id=$1 AND action='find' AND status='completed'",
      [proposalId],
    )
  ).rows[0]?.result;

  if (action !== "find" && !person?.personId)
    throw fail("Find a suggested contact first.", 422);

  // If this is a numeric LinkedIn ID (from company jobs API), Mantiks v2 /jobs/:id/best-fitting requires a Mantiks UUID.
  // Return clean informational response rather than crashing or burning credits.
  if (action === "find" && isNumericOnly) {
    const result = {
      found: false,
      reason:
        "Person enrichment endpoint requires Mantiks internal job ID. Published email in job description is preserved as application contact.",
    };
    await db.query(
      "INSERT INTO mantiks_contact_actions(proposal_id,action,status,result) VALUES($1,$2,'completed',$3) ON CONFLICT(proposal_id,action) DO UPDATE SET status='completed',result=$3,updated_at=now()",
      [proposalId, action, JSON.stringify(result)],
    );
    return { action, status: "completed", result };
  }

  const id = action === "find" ? targetId : person.personId;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id))
    throw fail("Invalid provider identifier.", 422);

  const reserved = await db.transaction(async (tx) => {
    const row = await tx.query(
      "INSERT INTO mantiks_contact_actions(proposal_id,action,status) VALUES($1,$2,'pending') ON CONFLICT DO NOTHING RETURNING action",
      [proposalId, action],
    );
    if (row.rows.length)
      await audit(
        tx,
        userId,
        "mantiks.contact_requested",
        String(proposalId),
        `Contact action requested: ${action}`,
      );
    return row.rows.length > 0;
  });
  if (!reserved)
    throw fail(
      "This lookup was already requested. Check its saved result; uncertain outcomes are not retried automatically.",
      409,
    );

  let diagnostic = "Provider request failed or timed out";
  try {
    const path =
      action === "find"
        ? `jobs/${encodeURIComponent(id)}/best-fitting`
        : `people/${encodeURIComponent(id)}/reveal-${action}`;
    const response = await fetch(
      `https://dashboard.mantiks.io/api/v2/${path}`,
      {
        headers: { accept: "application/json", "X-API-KEY": key },
        redirect: "error",
        signal: AbortSignal.timeout(action === "find" ? 60000 : 30000),
      },
    );
    if (!response.ok) {
      diagnostic = `Mantiks returned HTTP ${response.status}`;
      throw Error(diagnostic);
    }
    const payload: any = await response.json();
    let result: any;
    if (action === "find") {
      if (payload.found === false) result = { found: false };
      else {
        const p = payload.people;
        if (
          payload.found !== true ||
          !p ||
          typeof p.id !== "string" ||
          !/^[A-Za-z0-9_-]{1,100}$/.test(p.id)
        ) {
          diagnostic = "Mantiks returned an unsupported contact response";
          throw Error(diagnostic);
        }
        let profile = "";
        try {
          const u = new URL(p.linkedin);
          if (
            u.protocol === "https:" &&
            /(^|\.)linkedin\.com$/i.test(u.hostname)
          )
            profile = u.href;
        } catch {}
        result = {
          found: true,
          personId: p.id,
          name: String(p.full_name || "").slice(0, 160),
          role: String(p.job_title || "").slice(0, 160),
          profile,
          relationship: "recommended_hiring_contact",
        };
      }
    } else if (action === "email") {
      const email =
        typeof payload.email === "string" &&
        z.string().email().safeParse(payload.email).success
          ? payload.email
          : "";
      result = { email, status: String(payload.email_status || "unknown").slice(0, 40) };
    } else {
      result = {
        phones: Array.isArray(payload.phone_number)
          ? payload.phone_number
              .filter((x: any) => typeof x === "string" && x.length <= 80)
              .slice(0, 5)
          : [],
      };
    }
    await db.transaction(async (tx) => {
      await tx.query(
        "UPDATE mantiks_contact_actions SET status='completed',result=$3,updated_at=now() WHERE proposal_id=$1 AND action=$2",
        [proposalId, action, JSON.stringify(result)],
      );
      await audit(
        tx,
        userId,
        "mantiks.contact_completed",
        String(proposalId),
        `Contact action completed: ${action}`,
      );
    });
    return { action, status: "completed", result };
  } catch {
    await db.query(
      "UPDATE mantiks_contact_actions SET status='uncertain',result=$3,updated_at=now() WHERE proposal_id=$1 AND action=$2",
      [proposalId, action, JSON.stringify({ diagnostic })],
    );
    throw fail(
      `${diagnostic}. The lookup will not be retried automatically.`,
      502,
    );
  }
}

export function discoveryRoutes(app: Express, db: Database) {
  app.get("/api/discovery/jobs", async(req,res)=>{ requireRole(res.locals.user.role,["admin","recruiter"]);res.json(await listDiscoveryJobs(db,req.query)); });
  app.post("/api/discovery/drive-scan", async(_req,res)=>{ requireRole(res.locals.user.role,["admin","recruiter"]);res.json(await scanJobDrive(db)); });
  app.post("/api/discovery/jobs/:id/confirm",async(req,res)=>{
    requireRole(res.locals.user.role,["admin","recruiter"]);
    const confirmed = await db.transaction(async tx=>{
      const job=(await tx.query("SELECT * FROM records WHERE id=$1 AND kind='job' FOR UPDATE",[req.params.id])).rows[0];
      if(!job)throw Object.assign(Error("Job not found"),{status:404});
      if(job.data.vacancyConfirmed)return;
      if(job.data.workflowStage!=="verification")throw Object.assign(Error("Move this job to verification first"),{status:409});
      const confirmedAt = new Date().toISOString();
      await tx.query("UPDATE records SET data=$2 WHERE id=$1",[job.id,JSON.stringify({...job.data,vacancyConfirmed:true,workflowStage:"confirmed",confirmedBy:res.locals.user.id,confirmedAt})]);
      await audit(tx,res.locals.user.id,"vacancy.confirmed",job.id,"Recruiter confirmed vacancy from verification list");
      return { jobId: String(job.id), confirmedAt };
    });
    const matchRunId = confirmed && startConfirmedJobMatch(db, confirmed);
    res.json({ ok: true, ...(matchRunId ? { matchRunId } : {}) });
  });
  app.post("/api/discovery/jobs/:id/verification",async(req,res)=>res.json(await moveJobToVerification(db,String(req.params.id),res.locals.user)));

  app.get("/api/discovery/proposals/:id/mantiks-contact", async (req, res) => {
    throw fail("Mantiks integration has been removed.",410);
    const rows = (
      await db.query(
        "SELECT action,status,result FROM mantiks_contact_actions WHERE proposal_id=$1",
        [req.params.id],
      )
    ).rows;
    res.json({ actions: rows });
  });

  app.post("/api/discovery/leads/lookup-emails", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const body = z
      .object({ proposalId: z.string().trim().min(1).optional() })
      .strict()
      .parse(req.body ?? {});
    const rows = (
      await db.query<{ id: string; profile_url: string | null }>(
        `SELECT id, data->>'contactProfileUrl' AS profile_url
         FROM discovery_proposals
         WHERE status = 'pending'
           AND COALESCE(NULLIF(TRIM(data->>'contactEmail'), ''), '') = ''
           AND COALESCE(NULLIF(TRIM(data->>'contactProfileUrl'), ''), '') <> ''
           ${body.proposalId ? "AND id = $1" : ""}
         ORDER BY retrieved_at DESC
         LIMIT 25`,
        body.proposalId ? [body.proposalId] : [],
      )
    ).rows;
    const targets = rows
      .map((row) => ({
        proposalId: row.id,
        profileUrl: normalizeLinkedInProfileUrl(row.profile_url),
      }))
      .filter((row): row is { proposalId: string; profileUrl: string } => Boolean(row.profileUrl));
    if (!targets.length) {
      return res.json({ checked: 0, emailsFound: 0, phonesFound: 0 });
    }
    const summary = await enrichMindcaseRecruiterPhones(db, targets);
    await audit(db, res.locals.user.id, "discovery.leads.lookup_emails", "discovery", body.proposalId ?? "bulk");
    res.json(summary);
  });

  app.post("/api/discovery/proposals/:id/mantiks-contact", async (req, res) => {
    throw fail("Mantiks integration has been removed.",410);
    throw fail("Mantiks integration has been removed.",410);
  requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const { action } = z
      .object({ action: z.enum(["find", "email", "phone"]) })
      .strict()
      .parse(req.body);
    res.json(
      await performMantiksContact(
        db,
        String(req.params.id),
        action,
        res.locals.user.id,
      ),
    );
  });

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
        `SELECT id, provider, board, company_name, enabled, next_run_at, last_run_at,
                last_error, last_summary, failures, lease_until, scan_phase, scan_started_at,
                search_mode, company_domain, search_keyword, publication_window_days, target_job_url
         FROM discovery_sources WHERE provider IN ('mindcase','greenhouse','lever','ashby')
         ORDER BY CASE WHEN provider='mantiks' THEN 0 ELSE 1 END, company_name`,
      )
    ).rows;
    const executiveOnly = req.query.executive === "true";
    let proposalQuery =
      "SELECT id, source_id, fingerprint, data, retrieved_at, status, reviewed_by, reviewed_at, record_id, review_note, provider_job_id, company_domain, is_reposted, repost_group_id, agency_restriction_status, agency_restriction_evidence, contact_evidence FROM discovery_proposals WHERE status='pending'";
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
    const executivePending =
      (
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
      providers: { mindcase: {
        configured: hostedDiscoveryEnabled() ? hostedDiscoveryConfigured() : !!process.env.MINDCASE_API_KEY,
        enabled: hostedDiscoveryEnabled() ? hostedDiscoveryConfigured() : process.env.MINDCASE_JOB_SEARCH_ENABLED === "true",
      } },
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
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const { sourceId, maxJobs, autoContact, maxCredits } = z
      .object({
        sourceId: z.string().optional(),
        mode: z.string().optional(),
        maxJobs: z.number().int().min(1).max(50).default(10),
        autoContact: z.boolean().default(false),
        maxCredits: z.number().int().min(0).max(500).default(0),
      })
      .strict()
      .parse(req.body || {});
    if (autoContact && maxCredits < maxJobs * 10)
      throw fail(
        "Confirm a maximum of 10 Mantiks credits per requested job before starting.",
        422,
      );

    await db.transaction(async (tx) => {
      if (sourceId) {
        await tx.query(
          "UPDATE discovery_sources SET failures=0,last_error=NULL,next_run_at=now() WHERE id=$1",
          [sourceId],
        );
      } else {
        await tx.query(
          "UPDATE discovery_sources SET failures=0,last_error=NULL,next_run_at=now() WHERE enabled=true",
        );
      }
      await audit(
        tx,
        res.locals.user.id,
        "discovery.scan_requested",
        sourceId || "all",
        sourceId
          ? `Immediate scan requested for source ${sourceId}`
          : "Immediate scan requested for all enabled sources",
      );
    });

    const scanned = !!(await discoveryTick(
      db,
      fetchPublicBoard,
      true,
      maxJobs,
      autoContact,
      res.locals.user.id,
      sourceId,
    ));

    const latest = scanned
      ? (
          await db.query(
            "SELECT provider,last_summary,company_name FROM discovery_sources WHERE last_run_at IS NOT NULL ORDER BY last_run_at DESC LIMIT 1",
          )
        ).rows[0]
      : null;

    res.json({
      ok: true,
      scanned,
      provider: latest?.provider,
      sourceName: latest?.company_name,
      summary: latest?.last_summary,
    });
  });

  app.post("/api/discovery/sources/:id/scan", async (req, res) => {
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const { maxJobs, autoContact, maxCredits } = z
      .object({
        maxJobs: z.number().int().min(1).max(50).default(10),
        autoContact: z.boolean().default(false),
        maxCredits: z.number().int().min(0).max(500).default(0),
      })
      .strict()
      .parse(req.body || {});
    if (autoContact && maxCredits < maxJobs * 10)
      throw fail(
        "Confirm a maximum of 10 Mantiks credits per requested job before starting.",
        422,
      );

    const sourceId = req.params.id;
    await db.transaction(async (tx) => {
      await tx.query(
        "UPDATE discovery_sources SET failures=0,last_error=NULL,next_run_at=now() WHERE id=$1",
        [sourceId],
      );
      await audit(
        tx,
        res.locals.user.id,
        "discovery.source_scan_requested",
        sourceId,
        `Manual scan requested for source ${sourceId}`,
      );
    });

    const scanned = !!(await discoveryTick(
      db,
      fetchPublicBoard,
      true,
      maxJobs,
      autoContact,
      res.locals.user.id,
      sourceId,
    ));

    const s = (
      await db.query(
        "SELECT provider,last_summary,company_name FROM discovery_sources WHERE id=$1",
        [sourceId],
      )
    ).rows[0];

    res.json({
      ok: true,
      scanned,
      provider: s?.provider,
      sourceName: s?.company_name,
      summary: s?.last_summary,
    });
  });

  app.post("/api/discovery/sources", async (req, res) =>
    res.json(await addSource(db, req.body, res.locals.user)),
  );

  app.patch("/api/discovery/sources/:id", async (req, res) => {
    const v = z
      .object({
        enabled: z.boolean().optional(),
        scanNow: z.literal(true).optional(),
        companyName: z.string().trim().max(200).optional(),
        companyDomain: z.string().trim().max(200).optional(),
        searchKeyword: z.string().trim().max(200).optional(),
        publicationWindowDays: z.number().int().min(1).max(365).optional(),
        searchMode: z
          .enum(["company_jobs", "broad_jobs", "exact_verification"])
          .optional(),
      })
      .strict()
      .parse(req.body);

    await db.transaction(async (tx) => {
      const r = await tx.query(
        `UPDATE discovery_sources SET
          enabled=COALESCE($1,enabled),
          failures=CASE WHEN $2 OR $1=true THEN 0 ELSE failures END,
          last_error=CASE WHEN $2 OR $1=true THEN NULL ELSE last_error END,
          next_run_at=CASE WHEN $2 THEN now() ELSE next_run_at END,
          company_name=COALESCE($4,company_name),
          company_domain=COALESCE($5,company_domain),
          search_keyword=COALESCE($6,search_keyword),
          publication_window_days=COALESCE($7,publication_window_days),
          search_mode=COALESCE($8,search_mode)
        WHERE id=$3 AND provider='mindcase' RETURNING id`,
        [
          v.enabled ?? null,
          v.scanNow ?? false,
          req.params.id,
          v.companyName ?? null,
          v.companyDomain ?? null,
          v.searchKeyword ?? null,
          v.publicationWindowDays ?? null,
          v.searchMode ?? null,
        ],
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
  let timer: NodeJS.Timeout | null = null;
  let running = false;
  const loop = async () => {
    if (running) return;
    running = true;
    try {
      await discoveryTick(db);
      await scanJobDrive(db);
      await backfillMissingJobSummaries(db, 5);
      await tickAutoSourcingRevisions(db);
      await processCandidateSearch(db);
      await ensureHostedJobOutputs(db);
      await indexHostedResume(db);
    } catch (e: any) {
      console.error("Discovery background tick error:", e?.message);
    } finally {
      running = false;
    }
  };
  timer = setInterval(loop, 30000);
  return () => {
    if (timer) clearInterval(timer);
  };
}

// Keep historical sources for provenance while disabling their execution.
export async function ensureDiscoverySources(db: Database) {
  await db.query(
    "UPDATE discovery_sources SET enabled=false,lease_token=NULL,lease_until=NULL,scan_phase='idle' WHERE provider<>'mindcase' AND (enabled OR lease_token IS NOT NULL OR lease_until IS NOT NULL OR scan_phase<>'idle')",
  );
  await materializeJobLeads(db);
}
