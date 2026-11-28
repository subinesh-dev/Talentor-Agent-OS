import type { Express } from "express";
import { z } from "zod";
import { requireRole } from "./auth.js";
import { agentServerEnabled } from "./config.js";
import { audit, type Database, type Sql } from "./db.js";
import { readAgentMatch } from "./hosted-job-outputs.js";
import { confirmedMatchJob } from "./job-match-scorecard.js";

const enabled = () => agentServerEnabled() && process.env.TALENTOR_IMMEDIATE_MATCH_DEV === "true";
const recordId = z.string().min(1).max(150);
const verificationJob = "r.kind='job' AND r.data->>'workflowStage'='verification' " +
  "AND COALESCE(r.data->>'vacancyConfirmed','false')<>'true' " +
  "AND COALESCE(r.data->>'removedByRecruiter','false')<>'true' " +
  "AND COALESCE(r.data->>'retiredDiscoveryProvider','false')<>'true'";

const followUp = z.object({
  revision: z.number().int().nonnegative(),
  dueAt: z.iso.datetime({ offset: true }),
  note: z.string().trim().max(1000).default(""),
  status: z.enum(["pending", "completed", "cancelled"]).default("pending"),
}).strict();

const evidenceFeedback = z.object({
  requestId: z.uuid(),
  matchVersion: z.string().min(1).max(512),
  resumeHash: z.string().regex(/^[a-f0-9]{64}$/),
  criterion: z.string().min(1).max(350),
  category: z.enum(["unsupported", "missing_evidence", "wrong_source"]),
  note: z.string().trim().min(1).max(1000),
}).strict();

type ReportCandidate = {
  resumeHash: string;
  candidateName: string;
  coverage: { required: number; supportedRequired: number; preferred: number; supportedPreferred: number };
  criteria: { criterion: string; verdict: string }[];
};
type MatchReport = { matches?: ReportCandidate[]; needsReview?: ReportCandidate[] };

function failure(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

export async function initializeRecruiterWorkflowActions(db: Database) {
  if (!enabled()) return;
  await db.transaction(async tx => {
    if (db.mode === "postgres") await tx.query("SELECT pg_advisory_xact_lock(724056)");
    await tx.query(`
      CREATE TABLE IF NOT EXISTS job_verification_follow_ups (
        job_id text PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,
        revision int NOT NULL,
        due_at timestamptz NOT NULL,
        status text NOT NULL CHECK(status IN ('pending','completed','cancelled')),
        note text NOT NULL,
        updated_by text NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await tx.query(`
      CREATE TABLE IF NOT EXISTS job_match_evidence_feedback (
        request_id uuid PRIMARY KEY,
        job_id text NOT NULL REFERENCES records(id) ON DELETE CASCADE,
        match_version text NOT NULL,
        scorecard_revision int NOT NULL,
        resume_hash text NOT NULL,
        criterion text NOT NULL,
        original_verdict text NOT NULL,
        category text NOT NULL CHECK(category IN ('unsupported','missing_evidence','wrong_source')),
        note text NOT NULL,
        created_by text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await tx.query("CREATE INDEX IF NOT EXISTS match_evidence_feedback_job_idx ON job_match_evidence_feedback(job_id,created_at DESC,request_id)");
    for (const table of ["job_verification_follow_ups", "job_match_evidence_feedback"]) {
      await tx.query("ALTER TABLE " + table + " ENABLE ROW LEVEL SECURITY");
      await tx.query("REVOKE ALL ON TABLE " + table + " FROM PUBLIC");
      if (db.mode === "postgres") await tx.query("REVOKE ALL ON TABLE " + table + " FROM anon, authenticated");
    }
  });
}

async function requireConfirmedJob(tx: Sql, jobId: string, forUpdate = false) {
  const job = await tx.query("SELECT r.id FROM records r WHERE r.id=$1 AND " + confirmedMatchJob +
    (forUpdate ? " FOR UPDATE" : ""), [jobId]);
  if (!job.rows.length) throw failure(404, "Confirmed job not found.");
}

export function recruiterWorkflowActionRoutes(app: Express, db: Database) {
  app.get("/api/jobs/verification-follow-ups", async (_req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const { rows } = await db.query(`
      SELECT r.id AS "jobId",r.data->>'title' AS title,r.data->>'company' AS company,
        f.revision,f.due_at AS "dueAt",f.status,f.note,f.updated_at AS "updatedAt",
        COALESCE(f.status='pending' AND f.due_at<=now(),false) AS due
      FROM records r LEFT JOIN job_verification_follow_ups f ON f.job_id=r.id
      WHERE ${verificationJob}
      ORDER BY (f.status='pending') DESC NULLS LAST,f.due_at NULLS LAST,r.created_at,r.id
      LIMIT 101
    `);
    return res.json({ jobs: rows.slice(0, 100), hasMore: rows.length > 100 });
  });

  app.put("/api/jobs/:id/verification-follow-up", async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    const actor = res.locals.user;
    requireRole(actor.role, ["admin", "recruiter"]);
    const jobId = recordId.parse(req.params.id);
    const { revision, dueAt, status, note } = followUp.parse(req.body);
    const saved = await db.transaction(async tx => {
      const job = await tx.query("SELECT r.id FROM records r WHERE r.id=$1 AND " + verificationJob + " FOR UPDATE", [jobId]);
      if (!job.rows.length) throw failure(409, "Only jobs awaiting verification can have a follow-up.");
      const existing = (await tx.query<{ revision: number }>(
        "SELECT revision FROM job_verification_follow_ups WHERE job_id=$1", [jobId],
      )).rows[0];
      if ((existing?.revision ?? 0) !== revision) throw failure(409, "This follow-up changed. Reload it before saving.");
      if (!existing && status !== "pending") throw failure(409, "Schedule a follow-up before closing it.");
      const result = await tx.query(`
        INSERT INTO job_verification_follow_ups(job_id,revision,due_at,status,note,updated_by)
        VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(job_id) DO UPDATE SET revision=EXCLUDED.revision,due_at=EXCLUDED.due_at,
          status=EXCLUDED.status,note=EXCLUDED.note,updated_by=EXCLUDED.updated_by,updated_at=now()
        RETURNING job_id AS "jobId",revision,due_at AS "dueAt",status,note,updated_at AS "updatedAt",
          (status='pending' AND due_at<=now()) AS due
      `, [jobId, revision + 1, dueAt, status, note, actor.id]);
      await audit(tx, actor.id, "job.verification_follow_up_saved", jobId, "Follow-up " + status);
      return result.rows[0];
    });
    return res.json(saved);
  });

  const feedbackRoute = "/api/jobs/:id/match-evidence-feedback";
  app.get(feedbackRoute, async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = recordId.parse(req.params.id);
    await requireConfirmedJob(db, jobId);
    const { rows } = await db.query(`
      SELECT request_id AS "requestId",match_version AS "matchVersion",scorecard_revision AS "scorecardRevision",
        resume_hash AS "resumeHash",criterion,original_verdict AS "originalVerdict",category,note,
        created_by AS "createdBy",created_at AS "createdAt"
      FROM job_match_evidence_feedback WHERE job_id=$1 ORDER BY created_at DESC,request_id LIMIT 101
    `, [jobId]);
    return res.json({ feedback: rows.slice(0, 100), hasMore: rows.length > 100 });
  });

  app.post(feedbackRoute, async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    const actor = res.locals.user;
    requireRole(actor.role, ["admin", "recruiter"]);
    const jobId = recordId.parse(req.params.id);
    const input = evidenceFeedback.parse(req.body);
    const created = await db.transaction(async tx => {
      await requireConfirmedJob(tx, jobId, true);
      const repeat = (await tx.query<{
        job_id: string; created_by: string; match_version: string; resume_hash: string;
        criterion: string; category: string; note: string;
      }>("SELECT job_id,created_by,match_version,resume_hash,criterion,category,note FROM job_match_evidence_feedback WHERE request_id=$1", [input.requestId])).rows[0];
      if (repeat) {
        if (repeat.job_id === jobId && repeat.created_by === actor.id && repeat.match_version === input.matchVersion &&
            repeat.resume_hash === input.resumeHash && repeat.criterion === input.criterion &&
            repeat.category === input.category && repeat.note === input.note) return false;
        throw failure(409, "This feedback request was already used.");
      }
      await tx.query("SELECT job_id FROM hosted_job_outputs WHERE job_id=$1 FOR UPDATE", [jobId]);
      const match = await readAgentMatch(tx, jobId);
      if (match?.state !== "ready" || match.matchVersion !== input.matchVersion) {
        throw failure(409, "The match report changed. Open the current report before submitting feedback.");
      }
      const report: MatchReport = match.report;
      const candidate = [...(report.matches ?? []), ...(report.needsReview ?? [])].find(item => item.resumeHash === input.resumeHash);
      const check = candidate?.criteria?.find(item => item.criterion === input.criterion);
      if (!check) throw failure(422, "This criterion was not assessed for that résumé in the current report.");
      const inserted = await tx.query(`
        INSERT INTO job_match_evidence_feedback(request_id,job_id,match_version,scorecard_revision,resume_hash,
          criterion,original_verdict,category,note,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(request_id) DO NOTHING RETURNING request_id
      `, [input.requestId, jobId, input.matchVersion, match.scorecard.revision, input.resumeHash,
        input.criterion, check.verdict, input.category, input.note, actor.id]);
      if (!inserted.rows.length) throw failure(409, "This feedback request was already used.");
      return true;
    });
    return res.status(created ? 201 : 200).json({ requestId: input.requestId });
  });

  app.get("/api/jobs/:id/talent-rediscovery", async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = recordId.parse(req.params.id);
    const match = await readAgentMatch(db, jobId);
    if (!match) return res.sendStatus(404);
    if (match.state !== "ready") return res.json({ state: match.state, matchVersion: null, candidates: [] });
    const report: MatchReport = match.report;
    const reviewed = [
      ...(report.matches ?? []).map(candidate => ({ candidate, recommended: true })),
      ...(report.needsReview ?? []).map(candidate => ({ candidate, recommended: false })),
    ];
    const { rows } = await db.query<{
      resumeHash: string; jobId: string; title: string | null; company: string | null;
      assessedAt: Date | null; recommended: boolean; shortlistStage: string | null;
    }>(`
      WITH assessments AS (
        SELECT DISTINCT ON (h.job_id,e.item->>'resumeHash') h.job_id,e.item->>'resumeHash' AS resume_hash,
          h.matched_at,e.recommended
        FROM job_match_report_history h
        CROSS JOIN LATERAL (
          SELECT value AS item,true AS recommended FROM jsonb_array_elements(COALESCE(h.report->'matches','[]'::jsonb))
          UNION ALL
          SELECT value,false FROM jsonb_array_elements(COALESCE(h.report->'needsReview','[]'::jsonb))
        ) e
        WHERE h.job_id<>$1 AND e.item->>'resumeHash'=ANY($2::text[])
        ORDER BY h.job_id,e.item->>'resumeHash',h.matched_at DESC,e.recommended DESC
      ), history AS (
        SELECT COALESCE(a.resume_hash,s.resume_hash) AS "resumeHash",r.id AS "jobId",
          r.data->>'title' AS title,r.data->>'company' AS company,a.matched_at AS "assessedAt",
          COALESCE(a.recommended,false) AS recommended,s.stage AS "shortlistStage",
          row_number() OVER (PARTITION BY COALESCE(a.resume_hash,s.resume_hash)
            ORDER BY GREATEST(a.matched_at,s.updated_at) DESC NULLS LAST,r.id) AS position
        FROM assessments a FULL JOIN (
          SELECT * FROM job_shortlist WHERE job_id<>$1 AND resume_hash=ANY($2::text[])
        ) s ON s.job_id=a.job_id AND s.resume_hash=a.resume_hash
        JOIN records r ON r.id=COALESCE(a.job_id,s.job_id)
        WHERE ${confirmedMatchJob} AND NOT EXISTS (
          SELECT 1 FROM job_shortlist active WHERE active.job_id=$1 AND active.resume_hash=COALESCE(a.resume_hash,s.resume_hash)
        )
      )
      SELECT "resumeHash","jobId",title,company,"assessedAt",recommended,"shortlistStage" FROM history
      WHERE position<=3 ORDER BY "resumeHash",position
    `, [jobId, reviewed.map(({ candidate }) => candidate.resumeHash)]);
    const history = new Map<string, Omit<typeof rows[number], "resumeHash">[]>();
    for (const { resumeHash, ...previous } of rows) {
      const entries = history.get(resumeHash) ?? [];
      entries.push(previous);
      history.set(resumeHash, entries);
    }
    const candidates = reviewed.flatMap(({ candidate, recommended }) => {
      const previous = history.get(candidate.resumeHash);
      return previous ? [{
        resumeHash: candidate.resumeHash, candidateName: candidate.candidateName,
        coverage: candidate.coverage, recommended, previousJobs: previous,
      }] : [];
    });
    return res.json({ state: "ready", matchVersion: match.matchVersion, candidates });
  });
}
