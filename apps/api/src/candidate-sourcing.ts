import { createHash, randomUUID } from "node:crypto";
import type { Express } from "express";
import { z } from "zod";
import { requireRole } from "./auth.js";
import { agentServerEnabled, config } from "./config.js";
import type { Database } from "./db.js";
import { buildCandidateSearch, normalizeLinkedInCandidate } from "./candidate-sourcing-profile.js";
import { assessLinkedInCandidate, compareLinkedInAssessments } from "./candidate-sourcing-match.js";

import { confirmedMatchJob, currentScorecard, draftJobScorecard, initializeMatchScorecards } from "./job-match-scorecard.js";

export const hostedAutoSourcing = () => process.env.VERCEL_ENV === "production";
const devSourcing = () => !hostedAutoSourcing() && agentServerEnabled() && process.env.TALENTOR_IMMEDIATE_MATCH_DEV === "true";
export const candidateSourcingAvailable = () => hostedAutoSourcing() || devSourcing();
const autoSourcing = () => devSourcing() && process.env.TALENTOR_LINKEDIN_SOURCING_DEV === "true";
export const linkedinCandidateSearchEnabled = () => Boolean(process.env.MINDCASE_API_KEY) && (hostedAutoSourcing() || autoSourcing());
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
    await tx.query("ALTER TABLE candidate_sourcing_runs ADD COLUMN IF NOT EXISTS search_key text NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS pending_profiles jsonb");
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
    let body: { job_id?: unknown; status?: unknown; data?: unknown; truncated?: unknown; row_count?: unknown };
    let httpStatus: number | undefined;
    if (Array.isArray(run.pending_profiles)) {
      body = { status: "completed", data: run.pending_profiles };
    } else {
      const endpoint = run.remote_id
        ? "https://api.mindcase.co/v1/jobs/" + encodeURIComponent(run.remote_id) + "/results"
        : "https://api.mindcase.co/v1/data/linkedin/profiles/run?wait=true&wait_timeout=15";
      const response = await fetcher(endpoint, {
        method: run.remote_id ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(25000),
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", "Idempotency-Key": run.idempotency_key },
        ...(run.remote_id ? {} : { body: JSON.stringify({ params: run.params }) }),
      });
      if (response.status === 402) throw new Error("Mindcase balance is insufficient. Top up before retrying this search.");
      if (!response.ok) throw new Error("Mindcase returned HTTP " + response.status);
      httpStatus = response.status;
      body = await response.json();
    }
    const remote = typeof body.job_id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(body.job_id) ? body.job_id : run.remote_id;
    if (body.status === "queued" || body.status === "running") {
      if (!remote) throw new Error("Mindcase did not return a run identifier.");
      await db.query("UPDATE candidate_sourcing_runs SET remote_id=$3,status='waiting',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",[run.id,token,remote]);
      return true;
    }
    if (body.status === "rejected_balance") throw new Error("Mindcase balance is insufficient. Top up before retrying this search.");
    if (body.status === "failed" || body.status === "cancelled") throw new Error("Mindcase search " + body.status + ". Check the provider console.");
    if (body.status === "completed" && body.row_count === 0 && body.data == null) body.data = [];
    if (body.status !== "completed" || body.truncated || !Array.isArray(body.data)) throw new Error("Mindcase search did not return complete results.");
    const rows = body.data.slice(0,25);
    const limit = 25;
    const remaining: unknown[] = [];
    let validProfiles = Number(run.diagnostics?.validProfiles ?? 0);
    let openProfiles = Number(run.diagnostics?.openProfiles ?? 0);
    await db.transaction(async tx => {
      const owned = await tx.query("SELECT id FROM candidate_sourcing_runs WHERE id=$1 AND lease_token=$2 FOR UPDATE",[run.id,token]);
      if (!owned.rows.length) throw new Error("Candidate search lease expired.");
      for (const raw of rows.slice(0,limit)) {
        const profile = normalizeLinkedInCandidate(raw);
        if (!profile) continue;
        validProfiles++;
        if (profile.openToWork === true) openProfiles++;
        const assessment = assessLinkedInCandidate(profile,run.criteria);
        await tx.query(`
          INSERT INTO candidate_sourcing_results(job_id,source_id,profile,assessment,scorecard_revision,search_key)
          VALUES($1,$2,$3,$4,$5,$6)
          ON CONFLICT(job_id,source_id) DO UPDATE SET profile=EXCLUDED.profile,assessment=EXCLUDED.assessment,
            scorecard_revision=EXCLUDED.scorecard_revision,updated_at=now(),search_key=EXCLUDED.search_key
        `,[run.job_id,profile.sourceId,JSON.stringify(profile),JSON.stringify(assessment),run.scorecard_revision,run.search_key]);
      }
      const diagnostics = JSON.stringify({method:httpStatus ? (run.remote_id ? "result check" : "new search") : run.diagnostics?.method,
        httpStatus:httpStatus ?? run.diagnostics?.httpStatus, durationMs:Date.now()-started,
        returned:run.diagnostics?.returned ?? rows.length,validProfiles,openProfiles});
      await tx.query("UPDATE candidate_sourcing_runs SET remote_id=$3,status=$5,diagnostics=$4,pending_profiles=$6,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
        [run.id,token,remote,diagnostics,remaining.length ? "processing" : "completed",remaining.length ? JSON.stringify(remaining) : null]);
    });
    return true;
  } catch (error) {
    await db.query("UPDATE candidate_sourcing_runs SET status='failed',error=$3,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",
      [run.id,token,error instanceof Error ? error.message.slice(0,200) : "Candidate search failed."]);
    throw error;
  }
}

export const candidateSearchSettings = z.object({
  enabled: z.boolean(),
  title: z.string().trim().min(1).max(100),
  location: z.string().trim().min(1).max(100),
  french: z.boolean().optional().default(false),
  language: z.string().trim().max(60).optional().default(""),
  skills: z.string().trim().max(300).optional().default(""),
  experience: z.string().trim().max(100).optional().default(""),
  notes: z.string().trim().max(400).optional().default(""),
}).strict();

const autoChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(1000),
  currentFilters: candidateSearchSettings.omit({ enabled: true }).optional(),
}).strict();

const autoChatResponseSchema = z.object({
  reply: z.string().trim().min(1).max(600),
  enabled: z.boolean().nullable().optional(),
  title: z.string().trim().min(1).max(100),
  location: z.string().trim().min(1).max(100),
  french: z.boolean(),
  language: z.string().trim().max(60),
  skills: z.string().trim().max(300),
  experience: z.string().trim().max(100),
  notes: z.string().trim().max(400),
}).strict();

async function planAutoPreferencesWithGemini(
  message: string,
  job: { title?: string; company?: string; location?: string; description?: string },
  current: z.infer<typeof candidateSearchSettings>,
) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) throw Object.assign(new Error("GEMINI_API_KEY is not configured on the backend."), { status: 503 });
  const model = process.env.DISCOVERY_GEMINI_MODEL || config.model;
  const { $schema: _s, ...jsonSchema } = z.toJSONSchema(autoChatResponseSchema);
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      signal: AbortSignal.timeout(25000),
      redirect: "error",
      body: JSON.stringify({
        systemInstruction: {
          parts: [{
            text: "You update candidate search preferences for a recruitment auto-sourcing job. Return JSON matching the schema. Preserve existing fields from currentFilters unless the user asks to change, add, or clear them. Set enabled only if the user explicitly asks to turn auto intake on or off; otherwise null. Keep reply concise (1-2 sentences) summarizing what changed.",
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
              instruction: message,
            }),
          }],
        }],
        generationConfig: {
          maxOutputTokens: 800,
          responseMimeType: "application/json",
          responseJsonSchema: jsonSchema,
        },
      }),
    },
  );
  if (!response.ok) throw Object.assign(new Error("AI preference update failed."), { status: 502 });
  const payload = await response.json() as any;
  const text = payload?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text ?? "").join("") ?? "";
  return autoChatResponseSchema.parse(JSON.parse(text));
}

export async function saveAutoCandidateSearch(db: Database, jobId: string, filters: z.infer<typeof candidateSearchSettings>) {
  return db.transaction(async tx => {
    const job = (await tx.query("SELECT r.data FROM records r WHERE r.id=$1 AND " + confirmedMatchJob + " FOR UPDATE", [jobId])).rows[0];
    if (!job) throw Object.assign(new Error("Confirm this job before sourcing candidates."), { status: 409 });
    const language = (filters.language ?? "").trim() || (filters.french ? "French" : "");
    const requireFrench = Boolean(filters.french || /\bfrench\b/i.test(language));
    const scorecard = await currentScorecard(tx, jobId) ?? draftJobScorecard(job.data);
    const { criteria } = scorecard;
    const params = buildCandidateSearch({ title: filters.title }, { criteria }, requireFrench, filters.location);
    const savedFilters = {
      title: filters.title,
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
    if (filters.enabled && linkedinCandidateSearchEnabled()) {
      void processCandidateSearch(db).catch((err) => console.warn("Candidate search trigger failed:", err?.message));
    }
    return res.json(saved);
  });
  app.post("/api/talent-sourcing/jobs/:jobId/auto/chat", async (req, res) => {
    await initializeHostedCandidateSourcing(db);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = validId.parse(req.params.jobId);
    const { message, currentFilters } = autoChatRequestSchema.parse(req.body);
    const jobRow = (await db.query("SELECT r.data FROM records r WHERE r.id=$1 AND " + confirmedMatchJob, [jobId])).rows[0];
    if (!jobRow) throw Object.assign(new Error("Confirm this job before sourcing candidates."), { status: 409 });
    const existingRow = (await db.query("SELECT filters, enabled FROM candidate_sourcing_settings WHERE job_id=$1", [jobId])).rows[0];
    const baseFilters = candidateSearchSettings.parse({
      enabled: existingRow?.enabled ?? false,
      title: currentFilters?.title || existingRow?.filters?.title || String(jobRow.data?.title ?? "Candidate").replace(/^JD[ _:-]+/i, "").replace(/\s+-\s+P\d+$/i, "").trim() || "Candidate",
      location: currentFilters?.location || existingRow?.filters?.location || "Singapore",
      french: currentFilters?.french ?? existingRow?.filters?.french ?? false,
      language: currentFilters?.language ?? existingRow?.filters?.language ?? "",
      skills: currentFilters?.skills ?? existingRow?.filters?.skills ?? "",
      experience: currentFilters?.experience ?? existingRow?.filters?.experience ?? "",
      notes: currentFilters?.notes ?? existingRow?.filters?.notes ?? "",
    });
    const planned = await planAutoPreferencesWithGemini(message, jobRow.data ?? {}, baseFilters);
    const saved = await saveAutoCandidateSearch(db, jobId, {
      enabled: planned.enabled ?? baseFilters.enabled,
      title: planned.title,
      location: planned.location,
      french: planned.french,
      language: planned.language,
      skills: planned.skills,
      experience: planned.experience,
      notes: planned.notes,
    });
    return res.json({ reply: planned.reply, settings: saved });
  });
  app.get("/api/talent-sourcing", async (req,res) => {
    await initializeHostedCandidateSourcing(db);
    requireRole(res.locals.user.role,["admin","recruiter"]);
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
      WHERE ${confirmedMatchJob} AND ($1::text IS NULL OR c.job_id=$1)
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
      "UPDATE candidate_sourcing_runs SET status='queued',error=NULL,remote_id=NULL,idempotency_key=$2,updated_at=now() WHERE id=$1 AND status='failed' AND error='Mindcase balance is insufficient. Top up before retrying this search.' RETURNING id",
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
