import { createHash, randomUUID } from "node:crypto";
import type { Express } from "express";
import { z } from "zod";
import { requireRole } from "./auth.js";
import { agentServerEnabled, config } from "./config.js";
import type { Database } from "./db.js";
import {
  buildCandidateSearch,
  normalizeInternationalPhone,
  normalizeLinkedInCandidate,
  normalizeLinkedInProfileUrl,
  type CandidateProfile,
} from "./candidate-sourcing-profile.js";
import { assessLinkedInCandidate, compareLinkedInAssessments } from "./candidate-sourcing-match.js";

import { confirmedMatchJob, currentScorecard, draftJobScorecard, editJobScorecard, initializeMatchScorecards } from "./job-match-scorecard.js";
import { matchCriteria } from "./match-criteria.js";

export const hostedAutoSourcing = () => process.env.VERCEL_ENV === "production";
const devSourcing = () => !hostedAutoSourcing() && agentServerEnabled() && process.env.TALENTOR_IMMEDIATE_MATCH_DEV === "true";
export const candidateSourcingAvailable = () => hostedAutoSourcing() || devSourcing();
const autoSourcing = () => devSourcing() && process.env.TALENTOR_LINKEDIN_SOURCING_DEV === "true";
export const linkedinCandidateSearchEnabled = () =>
  Boolean(process.env.MINDCASE_API_KEY) &&
  (hostedAutoSourcing() || process.env.TALENTOR_LINKEDIN_SOURCING_DEV !== "false");
const validId = z.string().min(1).max(150);
const stages = z.enum(["results", "review", "confirmed"]);

const hostedSetup = new WeakMap<Database, Promise<void>>();

export function initializeHostedCandidateSourcing(db: Database) {
  let setup = hostedSetup.get(db);
  if (!setup) {
    setup = initializeMatchScorecards(db).then(() => initializeCandidateSourcing(db)).catch(error => {
      hostedSetup.delete(db);
      throw error;
    });
    hostedSetup.set(db, setup);
  }
  return setup;
}

export async function initializeCandidateSourcing(db: Database) {
  await db.transaction(async tx => {
    if (db.mode === "postgres") await tx.query("SELECT pg_advisory_xact_lock(724055)");
    const statements = `
      CREATE TABLE IF NOT EXISTS candidate_sourcing_runs (
        id text PRIMARY KEY, job_id text NOT NULL REFERENCES records(id), scorecard_revision int NOT NULL,
        params jsonb NOT NULL, criteria jsonb NOT NULL, status text NOT NULL DEFAULT 'queued',
        remote_id text, idempotency_key text NOT NULL, lease_token text, lease_until timestamptz,
        error text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(job_id, scorecard_revision)
      );
      CREATE TABLE IF NOT EXISTS candidate_sourcing_results (
        job_id text NOT NULL REFERENCES records(id), source_id text NOT NULL, profile jsonb NOT NULL,
        assessment jsonb NOT NULL, scorecard_revision int NOT NULL, stage text NOT NULL DEFAULT 'results',
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(job_id,source_id)
      );
      CREATE TABLE IF NOT EXISTS talent_drive_stages (
        candidate_id text PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,
        stage text NOT NULL DEFAULT 'results', updated_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE talent_drive_stages ENABLE ROW LEVEL SECURITY;
      REVOKE ALL ON TABLE talent_drive_stages FROM PUBLIC;
      ALTER TABLE candidate_sourcing_runs ADD COLUMN IF NOT EXISTS diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb;
      ALTER TABLE candidate_sourcing_runs ENABLE ROW LEVEL SECURITY;
      ALTER TABLE candidate_sourcing_results ENABLE ROW LEVEL SECURITY;
      REVOKE ALL ON TABLE candidate_sourcing_runs,candidate_sourcing_results FROM PUBLIC;
    `;
    for (const statement of statements.split(";").map(value => value.trim()).filter(Boolean)) {
      await tx.query(statement);
    }
    if (db.mode === "postgres") await tx.query("REVOKE ALL ON TABLE candidate_sourcing_runs,candidate_sourcing_results,talent_drive_stages FROM anon,authenticated");
    await tx.query("ALTER TABLE candidate_sourcing_runs ADD COLUMN IF NOT EXISTS search_key text NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS pending_profiles jsonb, ADD COLUMN IF NOT EXISTS email_remote_id text, ADD COLUMN IF NOT EXISTS phone_remote_id text, ADD COLUMN IF NOT EXISTS email_lookup_done boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS phone_lookup_done boolean NOT NULL DEFAULT false");
    await tx.query("ALTER TABLE candidate_sourcing_results ADD COLUMN IF NOT EXISTS search_key text NOT NULL DEFAULT ''");
    await tx.query("CREATE UNIQUE INDEX IF NOT EXISTS candidate_sourcing_search_key ON candidate_sourcing_runs(job_id,search_key) WHERE search_key<>''");
    await tx.query("ALTER TABLE candidate_sourcing_runs DROP CONSTRAINT IF EXISTS candidate_sourcing_runs_job_id_scorecard_revision_key");
    await tx.query("CREATE UNIQUE INDEX IF NOT EXISTS candidate_sourcing_legacy_revision ON candidate_sourcing_runs(job_id,scorecard_revision) WHERE search_key=''");
    await tx.query("CREATE TABLE IF NOT EXISTS candidate_sourcing_settings (job_id text PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE, filters jsonb NOT NULL, enabled boolean NOT NULL, search_key text NOT NULL)");
    await tx.query("CREATE TABLE IF NOT EXISTS candidate_sourcing_clock (id boolean PRIMARY KEY, minute timestamptz NOT NULL)");
    await tx.query("ALTER TABLE candidate_sourcing_settings ENABLE ROW LEVEL SECURITY");
    await tx.query("ALTER TABLE candidate_sourcing_clock ENABLE ROW LEVEL SECURITY");
    await tx.query("REVOKE ALL ON TABLE candidate_sourcing_settings,candidate_sourcing_clock FROM PUBLIC" + (db.mode === "postgres" ? ",anon,authenticated" : ""));
  });
}

export async function enqueueCandidateSearches(db: Database) {
  if (!autoSourcing()) return 0;
  const jobs = (await db.query(`
    SELECT r.id,r.data,s.revision,s.criteria
    FROM records r JOIN LATERAL (SELECT revision,criteria FROM job_match_scorecards
      WHERE job_id=r.id ORDER BY revision DESC LIMIT 1) s ON true
    WHERE r.kind='job' AND r.data->>'vacancyConfirmed'='true'
      AND COALESCE(r.data->>'removedByRecruiter','false')<>'true'
      AND COALESCE(r.data->>'retiredDiscoveryProvider','false')<>'true'
      AND jsonb_array_length(s.criteria->'mustHaves')>0
      AND NOT EXISTS (SELECT 1 FROM candidate_sourcing_settings a WHERE a.job_id=r.id)
      AND NOT EXISTS (SELECT 1 FROM candidate_sourcing_runs q WHERE q.job_id=r.id AND q.scorecard_revision=s.revision)
    ORDER BY r.created_at,r.id LIMIT 1
  `)).rows;
  const job = jobs[0];
  if (!job) return 0;
  const params = buildCandidateSearch(job.data, { criteria: job.criteria });
  const result = await db.query(
    "INSERT INTO candidate_sourcing_runs(id,job_id,scorecard_revision,params,criteria,idempotency_key) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id",
    [randomUUID(), job.id, job.revision, JSON.stringify(params), JSON.stringify(job.criteria), randomUUID()],
  );
  return result.rows.length;
}

export function formatMindcaseHttpError(status: number, responseText: string, headerRequestId?: string | null) {
  let payload: unknown;
  try {
    payload = JSON.parse(responseText);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const root = payload && typeof payload === "object" ? payload as Record<string, unknown> : undefined;
  const providerError = root?.error && typeof root.error === "object"
    ? root.error as Record<string, unknown>
    : undefined;
  const message = typeof providerError?.message === "string" ? providerError.message.trim() : "";
  const details = providerError?.details && typeof providerError.details === "object"
    ? providerError.details as Record<string, unknown>
    : undefined;
  const errorEntries = Array.isArray(details?.errors)
    ? details.errors
    : details?.errors && typeof details.errors === "object"
      ? Object.entries(details.errors as Record<string, unknown>).map(([field, detail]) =>
          detail && typeof detail === "object"
            ? { field, ...(detail as Record<string, unknown>) }
            : { field, message: detail })
      : [];
  const errors = errorEntries.map(entry => {
    if (typeof entry === "string") return entry.trim();
    if (!entry || typeof entry !== "object") return "";
    const item = entry as Record<string, unknown>;
    const field = typeof item.field === "string" ? item.field.trim() : "";
    const detail = typeof item.message === "string" ? item.message.trim() : "";
    return [field, detail].filter(Boolean).join(": ");
  }).filter(Boolean);
  const detail = errors.length ? errors.join("; ") : message;
  const requestId = headerRequestId?.trim() ||
    (typeof providerError?.request_id === "string" ? providerError.request_id.trim() : "");
  const prefix = "Mindcase returned HTTP " + status;
  const requestReference = requestId ? " (request ID " + requestId.slice(0, 64) + ")" : "";
  const detailPrefix = detail ? ": " : "";
  const boundedDetail = detail.slice(0, Math.max(0, 200 - prefix.length - detailPrefix.length - requestReference.length));
  return (prefix + detailPrefix + boundedDetail + requestReference).slice(0, 200);
}

type MindcaseJobResult = {
  job_id?: unknown;
  status?: unknown;
  data?: unknown;
  row_count?: unknown;
  truncated?: unknown;
  error?: unknown;
};

type MindcaseStageResult = {
  remoteId: string | null;
  rows: unknown[];
  pending: boolean;
  httpStatus: number;
  method: "new search" | "result check";
};

async function runMindcaseStage(
  path: string,
  params: Record<string, unknown>,
  remoteId: string | null,
  idempotencyKey: string,
  apiKey: string,
  fetcher: typeof fetch,
): Promise<MindcaseStageResult> {
  const response = await fetcher(
    remoteId
      ? "https://api.mindcase.co/v1/jobs/" + encodeURIComponent(remoteId) + "/results"
      : "https://api.mindcase.co/v1/data/" + path + "/run?wait=true&wait_timeout=15",
    {
      method: remoteId ? "GET" : "POST",
      redirect: "error",
      signal: AbortSignal.timeout(25000),
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
      },
      ...(remoteId ? {} : { body: JSON.stringify({ params }) }),
    },
  );
  const responseText = await response.text();
  if (response.status === 402) throw new Error("Mindcase balance is insufficient. Top up before retrying this search.");
  if (!response.ok) throw new Error(formatMindcaseHttpError(response.status, responseText, response.headers.get("x-request-id")));
  const body = JSON.parse(responseText) as MindcaseJobResult;
  const jobId = typeof body.job_id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(body.job_id)
    ? body.job_id
    : remoteId;
  if (body.status === "queued" || body.status === "running") {
    if (!jobId) throw new Error("Mindcase did not return a run identifier.");
    return {
      remoteId: jobId,
      rows: [],
      pending: true,
      httpStatus: response.status,
      method: remoteId ? "result check" : "new search",
    };
  }
  if (body.status === "rejected_balance") throw new Error("Mindcase balance is insufficient. Top up before retrying this search.");
  if (body.status === "failed" || body.status === "cancelled") {
    const detail = typeof body.error === "string" && body.error.trim()
      ? ": " + body.error.trim().slice(0, 160)
      : "";
    throw new Error("Mindcase " + path.split("/").pop() + " " + body.status + detail + ".");
  }
  if (body.status === "completed" && body.row_count === 0 && body.data == null) body.data = [];
  if (body.status !== "completed" || body.truncated || !Array.isArray(body.data)) {
    throw new Error("Mindcase " + path.split("/").pop() + " did not return complete results.");
  }
  return {
    remoteId: null,
    rows: body.data,
    pending: false,
    httpStatus: response.status,
    method: remoteId ? "result check" : "new search",
  };
}

function contactResults(rows: unknown[], key: "email" | "phone") {
  const contacts = new Map<string, { email?: string; phone?: string; phoneType?: string }>();
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const url = normalizeLinkedInProfileUrl(row.profileUrl);
    if (!url) continue;
    if (key === "email") {
      const email = typeof row.email === "string" ? row.email.trim().toLowerCase() : "";
      if (z.email().safeParse(email).success && !contacts.has(url)) contacts.set(url, { email });
      continue;
    }
    const phone = normalizeInternationalPhone(row.phone);
    if (phone && !contacts.has(url)) {
      contacts.set(url, {
        phone,
        ...(typeof row.phoneType === "string" && row.phoneType.trim()
          ? { phoneType: row.phoneType.trim().slice(0, 40) }
          : {}),
      });
    }
  }
  return contacts;
}

function stageDiagnostics(
  previous: Record<string, unknown> | undefined,
  phase: string,
  result: MindcaseStageResult,
  started: number,
  extra: Record<string, unknown> = {},
) {
  return JSON.stringify({
    ...(previous ?? {}),
    phase,
    method: result.method,
    httpStatus: result.httpStatus,
    durationMs: Date.now() - started,
    [phase + "HttpStatus"]: result.httpStatus,
    ...extra,
  });
}

export async function processCandidateSearch(db: Database, fetcher: typeof fetch = fetch) {
  if (!linkedinCandidateSearchEnabled()) return false;
  const key = process.env.MINDCASE_API_KEY;
  if (!key) throw new Error("Mindcase API key is unavailable.");
  const production = hostedAutoSourcing();
  const token = randomUUID();
  const run = await db.transaction(async tx => {
    if (production) {
      const tick = await tx.query("INSERT INTO candidate_sourcing_clock(id,minute) VALUES(true,date_trunc('minute',now())) ON CONFLICT(id) DO UPDATE SET minute=EXCLUDED.minute WHERE candidate_sourcing_clock.minute < EXCLUDED.minute RETURNING id");
      if (!tick.rows.length) return null;
    }
    const row = (await tx.query(`
      SELECT q.* FROM candidate_sourcing_runs q JOIN records r ON r.id=q.job_id
      WHERE (q.status IN ('queued','waiting','processing') OR (q.status='submitting' AND q.updated_at > now()-interval '23 hours'))
        AND (q.lease_until IS NULL OR q.lease_until<now())
        AND ${confirmedMatchJob}
        AND (
          (q.status='processing' AND q.pending_profiles IS NOT NULL)
          OR EXISTS (SELECT 1 FROM candidate_sourcing_settings s WHERE s.job_id=q.job_id AND s.enabled AND s.search_key=q.search_key)
          ${production ? "" : "OR (q.search_key='' AND NOT EXISTS (SELECT 1 FROM candidate_sourcing_settings s WHERE s.job_id=q.job_id) AND q.scorecard_revision=(SELECT max(revision) FROM job_match_scorecards WHERE job_id=q.job_id))"}
        )
      ORDER BY q.created_at LIMIT 1 FOR UPDATE OF q SKIP LOCKED
    `)).rows[0];
    if (!row) return null;
    await tx.query("UPDATE candidate_sourcing_runs SET status=CASE WHEN status='processing' THEN status WHEN remote_id IS NULL THEN 'submitting' ELSE 'waiting' END,lease_token=$2,lease_until=now()+interval '2 minutes',updated_at=now() WHERE id=$1", [row.id,token]);
    return row;
  });
  if (!run) return false;
  const started = Date.now();
  try {
    if (!Array.isArray(run.pending_profiles)) {
      const result = await runMindcaseStage("linkedin/profiles", run.params, run.remote_id, run.idempotency_key + ":profiles", key, fetcher);
      if (result.pending) {
        const diagnostics = stageDiagnostics(run.diagnostics, "profiles", result, started);
        await db.query("UPDATE candidate_sourcing_runs SET remote_id=$3,status='waiting',diagnostics=$4,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
          [run.id,token,result.remoteId,diagnostics]);
        return true;
      }
      const profiles = result.rows.slice(0, 25)
        .map(normalizeLinkedInCandidate)
        .filter((profile: CandidateProfile | null): profile is CandidateProfile => Boolean(profile));
      const diagnostics = stageDiagnostics(run.diagnostics, "profiles", result, started, {
        returned: result.rows.length,
        validProfiles: profiles.length,
        openProfiles: profiles.filter(profile => profile.openToWork === true).length,
      });
      await db.query("UPDATE candidate_sourcing_runs SET remote_id=NULL,status=$3,diagnostics=$4,pending_profiles=$5,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
        [run.id,token,profiles.length ? "processing" : "completed",diagnostics,profiles.length ? JSON.stringify(profiles) : null]);
      return true;
    }

    const profiles = run.pending_profiles as CandidateProfile[];
    if (!run.email_lookup_done) {
      const result = await runMindcaseStage(
        "linkedin/emails",
        { urls: profiles.map(profile => profile.sourceUrl) },
        run.email_remote_id ?? null,
        run.idempotency_key + ":emails",
        key,
        fetcher,
      );
      if (result.pending) {
        const diagnostics = stageDiagnostics(run.diagnostics, "emails", result, started);
        await db.query("UPDATE candidate_sourcing_runs SET email_remote_id=$3,status='waiting',diagnostics=$4,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
          [run.id,token,result.remoteId,diagnostics]);
        return true;
      }
      const emailByProfile = contactResults(result.rows, "email");
      const enriched = profiles.map(profile => ({
        ...profile,
        ...(emailByProfile.get(profile.sourceUrl)?.email ? { email: emailByProfile.get(profile.sourceUrl)?.email } : {}),
      }));
      const diagnostics = stageDiagnostics(run.diagnostics, "emails", result, started, {
        emailsFound: enriched.filter(profile => Boolean(profile.email)).length,
      });
      await db.query("UPDATE candidate_sourcing_runs SET email_remote_id=NULL,email_lookup_done=true,status='processing',diagnostics=$3,pending_profiles=$4,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
        [run.id,token,diagnostics,JSON.stringify(enriched)]);
      return true;
    }

    if (!run.phone_lookup_done) {
      const emailMatchedProfiles = profiles.filter(profile => profile.email);
      if (!emailMatchedProfiles.length) {
        const diagnostics = JSON.stringify({
          ...(run.diagnostics ?? {}),
          phase: "phones",
          phonesFound: 0,
          contactCompleteProfiles: 0,
        });
        await db.query("UPDATE candidate_sourcing_runs SET phone_lookup_done=true,status='completed',diagnostics=$3,pending_profiles=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
          [run.id,token,diagnostics]);
        return true;
      }
      const result = await runMindcaseStage(
        "people/phone-lookup",
        { linkedinUrls: emailMatchedProfiles.map(profile => profile.sourceUrl) },
        run.phone_remote_id ?? null,
        run.idempotency_key + ":phones",
        key,
        fetcher,
      );
      if (result.pending) {
        const diagnostics = stageDiagnostics(run.diagnostics, "phones", result, started);
        await db.query("UPDATE candidate_sourcing_runs SET phone_remote_id=$3,status='waiting',diagnostics=$4,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
          [run.id,token,result.remoteId,diagnostics]);
        return true;
      }
      const phoneByProfile = contactResults(result.rows, "phone");
      const enriched = profiles.map(profile => ({
        ...profile,
        ...(phoneByProfile.get(profile.sourceUrl)?.phone ? {
          phone: phoneByProfile.get(profile.sourceUrl)?.phone,
          ...(phoneByProfile.get(profile.sourceUrl)?.phoneType ? { phoneType: phoneByProfile.get(profile.sourceUrl)?.phoneType } : {}),
        } : {}),
      }));
      const complete = enriched.filter(profile => profile.email && profile.phone);
      const diagnostics = stageDiagnostics(run.diagnostics, "phones", result, started, {
        phonesFound: enriched.filter(profile => Boolean(profile.phone)).length,
        contactCompleteProfiles: complete.length,
      });
      await db.transaction(async tx => {
        const owned = await tx.query("SELECT id FROM candidate_sourcing_runs WHERE id=$1 AND lease_token=$2 FOR UPDATE",[run.id,token]);
        if (!owned.rows.length) throw new Error("Candidate search lease expired.");
        for (const profile of complete) {
          const assessment = assessLinkedInCandidate(profile,run.criteria);
          await tx.query(`
            INSERT INTO candidate_sourcing_results(job_id,source_id,profile,assessment,scorecard_revision,search_key)
            VALUES($1,$2,$3,$4,$5,$6)
            ON CONFLICT(job_id,source_id) DO UPDATE SET profile=EXCLUDED.profile,assessment=EXCLUDED.assessment,
              scorecard_revision=EXCLUDED.scorecard_revision,updated_at=now(),search_key=EXCLUDED.search_key
          `,[run.job_id,profile.sourceId,JSON.stringify(profile),JSON.stringify(assessment),run.scorecard_revision,run.search_key]);
        }
        await tx.query("UPDATE candidate_sourcing_runs SET phone_remote_id=NULL,status='completed',diagnostics=$3,pending_profiles=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
          [run.id,token,diagnostics]);
      });
      return true;
    }

    await db.query("UPDATE candidate_sourcing_runs SET status='completed',pending_profiles=NULL,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
      [run.id,token]);
    return true;
  } catch (error) {
    const diagnostics = JSON.stringify({
      ...(run.diagnostics ?? {}),
      durationMs: Date.now() - started,
    });
    await db.query("UPDATE candidate_sourcing_runs SET status='failed',error=$3,diagnostics=$4,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
      [run.id,token,error instanceof Error ? error.message.slice(0,200) : "Candidate search failed.",diagnostics]);
    throw error;
  }
}

export const candidateSearchSettings = z.object({
  enabled: z.boolean(),
  title: z.string().trim().min(1).max(100),
  searchQuery: z.string().trim().max(4000).optional().default(""),
  location: z.string().trim().max(100).optional().default(""),
  french: z.boolean().optional().default(false),
  language: z.string().trim().max(60).optional().default(""),
  skills: z.string().trim().max(300).optional().default(""),
  experience: z.string().trim().max(200).optional().default(""),
  notes: z.string().trim().max(1500).optional().default(""),
}).strict();

const autoChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  currentFilters: candidateSearchSettings.omit({ enabled: true, location: true, searchQuery: true })
    .extend({
      location: z.string().trim().max(100).optional(),
      searchQuery: z.string().trim().max(4000).optional(),
    }).optional(),
}).strict();

const autoChatResponseSchema = z.object({
  reply: z.string().trim().min(1).max(800),
  enabled: z.boolean().nullable().optional(),
  title: z.string().trim().min(1).max(100),
  searchQuery: z.string().trim().max(4000),
  location: z.string().trim().max(100),
  french: z.boolean(),
  language: z.string().trim().max(60),
  skills: z.string().trim().max(300),
  experience: z.string().trim().max(200),
  notes: z.string().trim().max(1500),
  criteria: matchCriteria,
}).strict();

function normalizeCriteria(raw: unknown, fallback: z.infer<typeof matchCriteria>) {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const cleanBucket = (arr: unknown, maxRemain: number) => {
    const out: string[] = [];
    if (!Array.isArray(arr)) return out;
    for (const item of arr) {
      if (out.length >= maxRemain) break;
      if (typeof item !== "string") continue;
      const text = item.trim().slice(0, 350).trim();
      if (!text || !/\p{L}/u.test(text)) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(text);
    }
    return out;
  };
  const mustHaves = cleanBucket(input.mustHaves, 12);
  const niceToHaves = cleanBucket(input.niceToHaves, 12 - mustHaves.length);
  if (!Array.isArray(input.mustHaves) && !Array.isArray(input.niceToHaves)) {
    return fallback;
  }
  return { mustHaves, niceToHaves };
}

const autoChatResponseJsonSchema = {
  type: "object",
  properties: {
    reply: { type: "string" },
    enabled: { type: "boolean", nullable: true },
    title: { type: "string" },
    searchQuery: { type: "string" },
    location: { type: "string" },
    french: { type: "boolean" },
    language: { type: "string" },
    skills: { type: "string" },
    experience: { type: "string" },
    notes: { type: "string" },
    criteria: {
      type: "object",
      properties: {
        mustHaves: { type: "array", items: { type: "string" } },
        niceToHaves: { type: "array", items: { type: "string" } },
      },
      required: ["mustHaves", "niceToHaves"],
    },
  },
  required: ["reply", "title", "searchQuery", "location", "french", "language", "skills", "experience", "notes", "criteria"],
};

async function planAutoPreferencesWithGemini(
  message: string,
  job: { title?: string; company?: string; location?: string; description?: string },
  current: z.infer<typeof candidateSearchSettings>,
  currentCriteria: z.infer<typeof matchCriteria>,
) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw Object.assign(new Error("GEMINI_API_KEY is not configured on the backend."), { status: 503 });
  const primaryModel = process.env.DISCOVERY_GEMINI_MODEL || process.env.GEMINI_MODEL || config.model;
  const fallbackModel = "gemini-2.5-flash";
  const requestBody = JSON.stringify({
    systemInstruction: {
      parts: [{
        text: "You refine recruitment search preferences and job qualification criteria for candidate auto-intake. Return JSON matching the schema. Preserve existing fields in currentFilters and currentCriteria unless the user asks to change them. Keep searchQuery concise: the role plus a small number of role-specific domain terms from the job and criteria; never copy the full job description. Keep up to 12 distinct total mustHaves and niceToHaves without duplicates or personal/protected traits. Keep each field concise: experience within 100 chars, language within 60 chars, notes (search focus) within 1200 chars, reply within 1-2 sentences. Sync french boolean true when French language is required. Set enabled only if the user explicitly asks to turn auto intake on or off; otherwise null.",
      }],
    },
    contents: [{
      role: "user",
      parts: [{
        text: JSON.stringify({
          job: {
            title: job.title ?? "",
            company: job.company ?? "",
            location: job.location ?? "",
            description: (job.description ?? "").slice(0, 1200),
          },
          currentFilters: current,
          currentCriteria,
          instruction: message,
        }),
      }],
    }],
    generationConfig: {
      maxOutputTokens: 8192,
      responseMimeType: "application/json",
      responseJsonSchema: autoChatResponseJsonSchema,
    },
  });
  const callModel = (modelName: string) =>
    fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        signal: AbortSignal.timeout(45000),
        redirect: "error",
        body: requestBody,
      },
    ).catch(() => { throw Object.assign(new Error("Gemini could not be reached. Search preferences are unchanged."), { status: 503 }); });

  let response = await callModel(primaryModel);
  if (!response.ok && (response.status === 500 || response.status === 503)) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    response = await callModel(primaryModel);
  } else if (!response.ok && (response.status === 400 || response.status === 404) && primaryModel !== fallbackModel) {
    response = await callModel(fallbackModel);
  }
  const payload = await response.json().catch(() => null) as any;
  if (!response.ok) {
    const detail = typeof payload?.error?.message === "string" ? payload.error.message.trim() : "";
    throw Object.assign(
      new Error(
        response.status === 429
          ? "Gemini is rate limited. Try again shortly."
          : detail
            ? `AI preference update failed: ${detail.slice(0, 160)}`
            : "AI preference update failed.",
      ),
      { status: response.status === 429 ? 429 : 502 },
    );
  }
  const candidate = payload?.candidates?.[0];
  const rawText = (candidate?.content?.parts ?? [])
    .filter((part: { thought?: boolean }) => !part?.thought)
    .map((p: any) => p?.text ?? "").join("").trim();
  const stripped = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  let raw: any;
  try {
    raw = JSON.parse(stripped);
  } catch {
    const start = stripped.indexOf("{");
    const end = stripped.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try { raw = JSON.parse(stripped.slice(start, end + 1)); } catch {}
    }
  }
  if (!raw || typeof raw !== "object") {
    console.warn("Auto chat Gemini invalid JSON:", candidate?.finishReason, rawText.slice(0, 240));
    throw Object.assign(new Error("AI returned an invalid response. Search preferences are unchanged."), { status: 502 });
  }
  const str = (value: unknown, fallback: string, max: number) =>
    (typeof value === "string" && value.trim() ? value.trim() : fallback).slice(0, max).trim();
  const optStr = (value: unknown, fallback: string, max: number) =>
    (typeof value === "string" ? value.trim() : fallback).slice(0, max).trim();
  const language = optStr(raw.language, current.language ?? "", 60);
  const french = typeof raw.french === "boolean"
    ? (raw.french || /\bfrench\b/i.test(language))
    : Boolean(current.french || /\bfrench\b/i.test(language));
  const normalized = {
    reply: str(raw.reply, "Updated search preferences and requirements.", 800),
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : null,
    title: str(raw.title, current.title, 100),
    searchQuery: optStr(raw.searchQuery, current.searchQuery ?? "", 4000),
    location: str(raw.location, current.location, 100),
    french,
    language,
    skills: optStr(raw.skills, current.skills ?? "", 300),
    experience: optStr(raw.experience, current.experience ?? "", 200),
    notes: optStr(raw.notes, current.notes ?? "", 1500),
    criteria: normalizeCriteria(raw.criteria, currentCriteria),
  };
  const parsed = autoChatResponseSchema.safeParse(normalized);
  if (!parsed.success) {
    console.warn("Auto chat Gemini schema mismatch:", parsed.error.issues);
    throw Object.assign(new Error("AI returned an unusable update. Search preferences are unchanged."), { status: 502 });
  }
  return parsed.data;
}

export async function saveAutoCandidateSearch(db: Database, jobId: string, filters: z.infer<typeof candidateSearchSettings>) {
  return db.transaction(async tx => {
    const job = (await tx.query("SELECT r.data FROM records r WHERE r.id=$1 AND " + confirmedMatchJob + " FOR UPDATE", [jobId])).rows[0];
    if (!job) throw Object.assign(new Error("Confirm this job before sourcing candidates."), { status: 409 });
    const language = (filters.language ?? "").trim() || (filters.french ? "French" : "");
    const requireFrench = Boolean(filters.french || /\bfrench\b/i.test(language));
    const scorecard = await currentScorecard(tx, jobId) ?? draftJobScorecard(job.data);
    const { criteria } = scorecard;
    const params = buildCandidateSearch(
      { ...job.data, title: filters.title, language },
      { criteria },
      {
        location: filters.location,
        languages: [language],
        ...(filters.searchQuery.trim() ? { searchQuery: filters.searchQuery.trim() } : {}),
      },
    );
    const savedFilters = {
      title: filters.title,
      searchQuery: filters.searchQuery,
      location: filters.location,
      french: requireFrench,
      language,
      skills: filters.skills ?? "",
      experience: filters.experience ?? "",
      notes: filters.notes ?? "",
    };
    const searchKey = createHash("sha256").update(JSON.stringify({ params, criteria, savedFilters })).digest("hex");
    await tx.query(`
      INSERT INTO candidate_sourcing_settings(job_id,filters,enabled,search_key) VALUES($1,$2,$3,$4)
      ON CONFLICT(job_id) DO UPDATE SET filters=EXCLUDED.filters,enabled=EXCLUDED.enabled,search_key=EXCLUDED.search_key`,
      [jobId,JSON.stringify(savedFilters),filters.enabled,searchKey]);
    if (filters.enabled && linkedinCandidateSearchEnabled()) {
      await tx.query("INSERT INTO candidate_sourcing_runs(id,job_id,scorecard_revision,params,criteria,idempotency_key,search_key) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING",
        [randomUUID(),jobId,scorecard.revision,JSON.stringify(params),JSON.stringify(criteria),randomUUID(),searchKey]);
    }
    return { job_id: jobId, filters: savedFilters, enabled: filters.enabled, search_key: searchKey };
  });
}

export function candidateSourcingRoutes(app: Express, db: Database) {
  app.put("/api/talent-sourcing/jobs/:jobId/auto", async (req, res) => {
    await initializeHostedCandidateSourcing(db);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = validId.parse(req.params.jobId);
    const filters = candidateSearchSettings.parse(req.body);
    const saved = await saveAutoCandidateSearch(db,jobId,filters);
    const searchEnabled = linkedinCandidateSearchEnabled();
    if (filters.enabled && searchEnabled) {
      void processCandidateSearch(db).catch((err) => console.warn("Candidate search trigger failed:", err?.message));
    }
    return res.json({ ...saved, linkedinSearchEnabled: searchEnabled, runQueued: Boolean(filters.enabled && searchEnabled) });
  });
  app.post("/api/talent-sourcing/jobs/:jobId/auto/chat", async (req, res) => {
    await initializeHostedCandidateSourcing(db);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = validId.parse(req.params.jobId);
    const { message, currentFilters } = autoChatRequestSchema.parse(req.body);
    const jobRow = (await db.query("SELECT r.data FROM records r WHERE r.id=$1 AND " + confirmedMatchJob, [jobId])).rows[0];
    if (!jobRow) throw Object.assign(new Error("Confirm this job before sourcing candidates."), { status: 409 });
    const existingRow = (await db.query("SELECT filters, enabled FROM candidate_sourcing_settings WHERE job_id=$1", [jobId])).rows[0];
    const rawLocation = typeof jobRow.data?.location === "string" ? jobRow.data.location.trim() : "";
    const baseFilters = candidateSearchSettings.parse({
      enabled: existingRow?.enabled ?? false,
      title: currentFilters?.title || existingRow?.filters?.title || String(jobRow.data?.title ?? "Candidate").replace(/^JD[ _:-]+/i, "").replace(/\s+-\s+P\d+$/i, "").trim() || "Candidate",
      searchQuery: currentFilters?.searchQuery ?? existingRow?.filters?.searchQuery ?? "",
      location: currentFilters?.location ?? existingRow?.filters?.location ?? (/^varies\b/i.test(rawLocation) ? "" : rawLocation),
      french: currentFilters?.french ?? existingRow?.filters?.french ?? false,
      language: currentFilters?.language ?? existingRow?.filters?.language ?? "",
      skills: currentFilters?.skills ?? existingRow?.filters?.skills ?? "",
      experience: currentFilters?.experience ?? existingRow?.filters?.experience ?? "",
      notes: currentFilters?.notes ?? existingRow?.filters?.notes ?? "",
    });
    const existingScorecard = await currentScorecard(db, jobId) ?? draftJobScorecard(jobRow.data ?? {});
    const planned = await planAutoPreferencesWithGemini(message, jobRow.data ?? {}, baseFilters, existingScorecard.criteria);
    const criteriaChanged =
      JSON.stringify(planned.criteria.mustHaves) !== JSON.stringify(existingScorecard.criteria.mustHaves) ||
      JSON.stringify(planned.criteria.niceToHaves) !== JSON.stringify(existingScorecard.criteria.niceToHaves);
    const updatedScorecard = criteriaChanged
      ? await editJobScorecard(
          db,
          jobId,
          { revision: existingScorecard.revision, criteria: planned.criteria },
          String(res.locals.user?.id ?? "recruiter"),
        )
      : existingScorecard;
    const saved = await saveAutoCandidateSearch(db, jobId, {
      enabled: planned.enabled ?? baseFilters.enabled,
      title: planned.title,
      searchQuery: planned.searchQuery,
      location: planned.location,
      french: planned.french,
      language: planned.language,
      skills: planned.skills,
      experience: planned.experience,
      notes: planned.notes,
    });
    if (saved.enabled && linkedinCandidateSearchEnabled()) {
      void processCandidateSearch(db).catch((err) => console.warn("Candidate search trigger failed:", err?.message));
    }
    return res.json({ reply: planned.reply, settings: saved, scorecard: updatedScorecard });
  });
  app.get("/api/talent-sourcing", async (req,res) => {
    await initializeHostedCandidateSourcing(db);
    requireRole(res.locals.user.role,["admin","recruiter"]);
    res.setHeader("Cache-Control", "no-store");
    if (req.query.leadsPage !== undefined) {
      const page = z.coerce.number().int().min(1).max(10000).parse(req.query.leadsPage);
      const pageSize = 100;
      const { rows } = await db.query(`
        SELECT source_id, stage, title, company, profile FROM (
          SELECT DISTINCT ON (c.source_id) c.source_id, c.stage, c.updated_at,
            r.data->>'title' AS title, r.data->>'company' AS company,
            c.profile - 'evidence' AS profile
          FROM candidate_sourcing_results c JOIN records r ON r.id=c.job_id
          WHERE r.data->>'vacancyConfirmed'='true'
            AND COALESCE(r.data->>'removedByRecruiter','false')<>'true'
            AND COALESCE(r.data->>'retiredDiscoveryProvider','false')<>'true'
            AND NULLIF(trim(c.profile->>'email'),'') IS NOT NULL
            AND NULLIF(trim(c.profile->>'phone'),'') IS NOT NULL
          ORDER BY c.source_id, (c.stage = 'confirmed') DESC, c.updated_at DESC, c.job_id
        ) leads
        ORDER BY source_id
        LIMIT $1 OFFSET $2
      `, [pageSize + 1, (page - 1) * pageSize]);
      return res.json({ candidates: rows.slice(0, pageSize), nextLeadsPage: rows.length > pageSize ? page + 1 : null });
    }
    const runs = (await db.query(`SELECT q.id,q.job_id,q.scorecard_revision,q.status,q.error,q.created_at,q.updated_at,q.params,q.diagnostics,q.search_key,r.data->>'title' AS title,r.data->>'company' AS company
      FROM candidate_sourcing_runs q JOIN records r ON r.id=q.job_id ORDER BY q.created_at DESC LIMIT 100`)).rows;
    const jobId = req.query.jobId === undefined ? null : validId.parse(req.query.jobId);
    const candidates = (await db.query(`SELECT c.*,r.data->>'title' AS title,r.data->>'company' AS company,
      (SELECT max(revision) FROM job_match_scorecards WHERE job_id=c.job_id) AS current_revision
      FROM candidate_sourcing_results c JOIN records r ON r.id=c.job_id
      WHERE ${confirmedMatchJob}
        AND NULLIF(trim(c.profile->>'email'),'') IS NOT NULL
        AND NULLIF(trim(c.profile->>'phone'),'') IS NOT NULL
        AND ($1::text IS NULL OR c.job_id=$1)
      ORDER BY c.updated_at DESC,c.source_id LIMIT 250`, [jobId])).rows;
    if (jobId && candidates.length) {
      const job = (await db.query("SELECT r.data FROM records r WHERE r.id=$1 AND " + confirmedMatchJob, [jobId])).rows[0];
      if (!job) return res.status(404).json({ error: "Confirmed job not found." });
      const scorecard = await currentScorecard(db, jobId) ?? draftJobScorecard(job.data);
      for (const candidate of candidates) {
        candidate.assessment = assessLinkedInCandidate(candidate.profile, scorecard.criteria);
        candidate.current_revision = scorecard.revision;
      }
      candidates.sort(compareLinkedInAssessments);
    }
    const folder = process.env.TALENTOR_HOSTED_DRIVE_FOLDER_ID;
    const drive = folder && devSourcing() ? (await db.query(`
      SELECT c.id,c.data->>'name' AS name,c.data->>'title' AS title,
        c.data->'skills' AS skills,c.data->>'summary' AS summary,
        r.id AS resume_id,r.data->>'filename' AS filename,
        COALESCE(s.stage,'results') AS stage
      FROM records c JOIN records r ON r.id=c.data->>'resumeId' AND r.kind='resume'
      JOIN hosted_resume_ingest i ON i.resume_id=r.id AND i.state='indexed'
      LEFT JOIN talent_drive_stages s ON s.candidate_id=c.id
      WHERE c.kind='candidate' AND c.data->>'source'='private_drive'
        AND r.data->>'sourceDriveFolderId'=$1
      ORDER BY c.created_at DESC,c.id LIMIT 250
    `,[folder])).rows : [];
    const autoSettings = (await db.query("SELECT job_id,filters,enabled,search_key FROM candidate_sourcing_settings")).rows;
    res.json({runs,candidates,drive,autoSettings,linkedinSearchEnabled:linkedinCandidateSearchEnabled(),autoSearchAvailable:true});
  });
  app.post("/api/talent-sourcing/:runId/retry", async (req,res) => {
    if (!candidateSourcingAvailable()) return res.sendStatus(404);
    requireRole(res.locals.user.role,["admin","recruiter"]);
    if (!linkedinCandidateSearchEnabled()) return res.status(409).json({error:"Live LinkedIn searches are paused."});
    const id=validId.parse(req.params.runId);
    const updated=await db.query(
      "UPDATE candidate_sourcing_runs SET status='queued',error=NULL,idempotency_key=$2,updated_at=now() WHERE id=$1 AND status='failed' AND error='Mindcase balance is insufficient. Top up before retrying this search.' RETURNING id",
      [id,randomUUID()],
    );
    if (!updated.rows.length) return res.status(409).json({error:"This search cannot be retried automatically."});
    return res.json({queued:true});
  });
  app.put("/api/talent-sourcing/drive/:candidateId",async (req,res) => {
    if (!candidateSourcingAvailable()) return res.sendStatus(404);
    requireRole(res.locals.user.role,["admin","recruiter"]);
    const candidateId=validId.parse(req.params.candidateId);
    const {stage}=z.object({stage:stages}).strict().parse(req.body);
    const folder=process.env.TALENTOR_HOSTED_DRIVE_FOLDER_ID;
    const updated=await db.query(`
      INSERT INTO talent_drive_stages(candidate_id,stage)
      SELECT c.id,$2 FROM records c JOIN records r ON r.id=c.data->>'resumeId'
      JOIN hosted_resume_ingest i ON i.resume_id=r.id AND i.state='indexed'
      WHERE c.id=$1 AND c.kind='candidate' AND c.data->>'source'='private_drive'
        AND r.data->>'sourceDriveFolderId'=$3
      ON CONFLICT(candidate_id) DO UPDATE SET stage=EXCLUDED.stage,updated_at=now()
      RETURNING stage
    `,[candidateId,stage,folder]);
    if (!updated.rows.length) return res.sendStatus(404);
    res.json(updated.rows[0]);
  });
  app.put("/api/talent-sourcing/:jobId/:sourceId",async (req,res) => {
    if (!candidateSourcingAvailable()) return res.sendStatus(404);
    requireRole(res.locals.user.role,["admin","recruiter"]);
    const jobId=validId.parse(req.params.jobId),sourceId=validId.parse(req.params.sourceId);
    const {stage}=z.object({stage:stages}).strict().parse(req.body);
    const updated=await db.query("UPDATE candidate_sourcing_results SET stage=$3,updated_at=now() WHERE job_id=$1 AND source_id=$2 RETURNING stage",[jobId,sourceId,stage]);
    if (!updated.rows.length) return res.sendStatus(404);
    res.json(updated.rows[0]);
  });
}
