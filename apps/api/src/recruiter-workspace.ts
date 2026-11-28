import { recruiterWorkflowActionRoutes } from "./recruiter-workflow-actions.js";
import type { Express } from "express";
import { z } from "zod";
import { requireRole } from "./auth.js";
import { agentServerEnabled } from "./config.js";
import { audit, type Database, type Sql } from "./db.js";
import { activeHostedDriveFolder } from "./hosted-drive-scope.js";
import { countPendingJobStages } from "./discovery-jobs.js";
import { readMatchQueueStatus } from "./hosted-job-outputs.js";
import { readHostedResumeStatus } from "./hosted-resumes.js";
import { linkedinCandidateSearchEnabled } from "./candidate-sourcing.js";
import { confirmedMatchJob } from "./job-match-scorecard.js";

const enabled = () => agentServerEnabled() && process.env.TALENTOR_IMMEDIATE_MATCH_DEV === "true";
const id = z.string().min(1).max(150);
const activeCandidateScope = "($2::text IS NULL OR COALESCE(c.data->>'source','')<>'private_drive' OR r.data->>'sourceDriveFolderId'=$2)";
const medium = z.enum(["email", "chat"]);
const draft = z.object({
  subject: z.string().trim().max(300),
  text: z.string().trim().min(1).max(6000),
  status: z.enum(["Draft", "Ready for review", "Approved", "Sent"]),
});

export async function initializeRecruiterWorkspace(db: Database) {
  if (!enabled()) return;
  await db.transaction(async (tx) => {
    if (db.mode === "postgres") await tx.query("SELECT pg_advisory_xact_lock(724042)");
    await tx.query(`
      CREATE TABLE IF NOT EXISTS outreach_draft_revisions (
        job_id text NOT NULL REFERENCES records(id) ON DELETE CASCADE,
        medium text NOT NULL CHECK (medium IN ('email','chat')),
        revision int NOT NULL,
        data jsonb NOT NULL,
        actor text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (job_id,medium,revision)
      )
    `);
    await tx.query("ALTER TABLE outreach_draft_revisions ENABLE ROW LEVEL SECURITY");
    await tx.query("REVOKE ALL ON TABLE outreach_draft_revisions FROM PUBLIC");
    if (db.mode === "postgres") await tx.query("REVOKE ALL ON TABLE outreach_draft_revisions FROM anon, authenticated");
  });
}

async function candidateInScope(db: Sql, candidateId: string) {
  const result = await db.query(`
    SELECT c.id,c.created_at,r.id AS resume_id,i.resume_hash,i.indexed_at,c.data->>'email' AS email
    FROM records c
    LEFT JOIN records r ON r.id=c.data->>'resumeId' AND r.kind='resume'
    LEFT JOIN hosted_resume_ingest h ON h.resume_id=r.id AND h.state='indexed'
    LEFT JOIN LATERAL (SELECT hash AS resume_hash,indexed_at FROM indexed_resume WHERE hash=h.resume_hash) i ON true
    WHERE c.kind='candidate' AND c.id=$1
      AND ${activeCandidateScope}
  `, [candidateId, activeHostedDriveFolder()]);
  const candidate = result.rows[0];
  if (!candidate) throw Object.assign(new Error("Candidate not found."), { status: 404 });
  return candidate;
}

export function recruiterWorkspaceRoutes(app: Express, db: Database) {
  recruiterWorkflowActionRoutes(app, db);
  app.get("/api/workspace/operations", async (_req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const [jobs, match, intake] = await Promise.all([
      countPendingJobStages(db),
      readMatchQueueStatus(db),
      readHostedResumeStatus(db),
    ]);
    return res.json({
      jobs: { ...jobs, confirmed: match.total },
      match,
      talent: {
        indexed: intake.indexed,
        pending: intake.pending,
        unreadable: intake.failed,
        linkedinSearchEnabled: linkedinCandidateSearchEnabled(),
      },
    });
  });
  app.get("/api/match/overview", async (_req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const { rows } = await db.query(`
      SELECT r.id,r.data->>'title' AS title,r.data->>'company' AS company,
        COALESCE((o.agent_match->>'needsReviewCount')::int, 0) AS "needsReview",
        (SELECT count(*)::int FROM job_shortlist s WHERE s.job_id=r.id) AS shortlisted,
        (SELECT count(*)::int FROM job_shortlist s WHERE s.job_id=r.id AND s.stage='contacted') AS contacted,
        (SELECT count(*)::int FROM job_shortlist s WHERE s.job_id=r.id AND s.stage='interview') AS interview,
        CASE WHEN r.data->>'confirmedAt' ~ '^\\d{4}-\\d{2}-\\d{2}T' AND o.matched_at IS NOT NULL
          THEN GREATEST(0,extract(epoch FROM o.matched_at - (r.data->>'confirmedAt')::timestamptz))::int
          ELSE NULL END AS "secondsSinceConfirmation"
      FROM records r LEFT JOIN hosted_job_outputs o ON o.job_id=r.id
      WHERE ${confirmedMatchJob} ORDER BY r.created_at DESC LIMIT 50
    `);
    return res.json({ jobs: rows });
  });
  app.get("/api/candidates/:id/potential-duplicates", async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const candidate = await candidateInScope(db, id.parse(req.params.id));
    const normalizedEmail = typeof candidate.email === "string" ? candidate.email.trim().toLowerCase() : "";
    const email = z.email().safeParse(normalizedEmail);
    const limit = 20;
    const { rows } = await db.query<{
      id: string; name: string | null; same_email: boolean; same_resume: boolean;
    }>(`
      WITH target_resume AS (
        SELECT bytes FROM private_resumes WHERE id=$4
      ), possible AS (
        SELECT c.id,c.data->>'name' AS name,
          COALESCE(lower(btrim(c.data->>'email'))=$3,false) AS same_email,
          EXISTS (
            SELECT 1 FROM private_resumes p CROSS JOIN target_resume t
            WHERE p.id=h.resume_id AND p.bytes=t.bytes
          ) AS same_resume
        FROM records c
        LEFT JOIN records r ON r.id=c.data->>'resumeId' AND r.kind='resume'
        LEFT JOIN hosted_resume_ingest h ON h.resume_id=r.id AND h.state='indexed'
        WHERE c.kind='candidate' AND c.id<>$1 AND ${activeCandidateScope}
      )
      SELECT id,name,same_email,same_resume FROM possible
      WHERE same_email OR same_resume
      ORDER BY same_resume DESC,same_email DESC,id LIMIT $5
    `, [candidate.id, activeHostedDriveFolder(), email.success ? email.data : null, candidate.resume_hash ? candidate.resume_id : null, limit + 1]);
    return res.json({
      candidates: rows.slice(0, limit).map(row => ({
        id: row.id,
        name: row.name,
        reasons: [...(row.same_email ? ["same_email"] : []), ...(row.same_resume ? ["same_resume"] : [])],
      })),
      hasMore: rows.length > limit,
    });
  });
  app.get("/api/candidates/:id/history", async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const candidate = await candidateInScope(db, id.parse(req.params.id));
    const [jobs, events] = await Promise.all([
      db.query(`
        SELECT r.id,r.data->>'title' AS title,r.data->>'company' AS company,
          o.matched_at AS "assessedAt", s.stage,
          EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(o.agent_match->'matches','[]'::jsonb)) AS m
            WHERE m->>'resumeHash'=$1) AS recommended
        FROM records r JOIN hosted_job_outputs o ON o.job_id=r.id
        LEFT JOIN job_shortlist s ON s.job_id=r.id AND s.resume_hash=$1
        WHERE ${confirmedMatchJob} AND (s.resume_hash IS NOT NULL OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(COALESCE(o.agent_match->'matches','[]'::jsonb) ||
            COALESCE(o.agent_match->'needsReview','[]'::jsonb)) AS m WHERE m->>'resumeHash'=$1))
        ORDER BY o.matched_at DESC NULLS LAST LIMIT 30
      `, [candidate.resume_hash ?? null]),
      db.query(`
        SELECT id,action,detail,created_at FROM activity
        WHERE (entity_id=$1 AND action IN ('candidate.note','record.updated'))
          OR ($2::text IS NOT NULL AND action IN ('shortlist.stage_changed','shortlist.removed') AND position($2 in detail)>0)
        ORDER BY created_at DESC,id DESC LIMIT 30
      `, [candidate.id, candidate.resume_hash ?? null]),
    ]);
    return res.json({ createdAt: candidate.created_at, indexedAt: candidate.indexed_at, jobs: jobs.rows, events: events.rows });
  });
  app.post("/api/candidates/:id/history/note", async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const { text } = z.object({ text: z.string().trim().min(1).max(1000) }).parse(req.body);
    await db.transaction(async (tx) => {
      const candidate = await candidateInScope(tx, id.parse(req.params.id));
      await audit(tx, res.locals.user.id, "candidate.note", candidate.id, text);
    });
    return res.status(201).json({ saved: true });
  });

  const outreach = "/api/discovery/jobs/:id/outreach-drafts/:medium";
  app.get(outreach, async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const { rows } = await db.query(
      "SELECT revision,data,created_at FROM outreach_draft_revisions WHERE job_id=$1 AND medium=$2 ORDER BY revision DESC LIMIT 20",
      [id.parse(req.params.id), medium.parse(req.params.medium)],
    );
    return res.json({ revisions: rows });
  });
  app.put(outreach, async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = id.parse(req.params.id);
    const channel = medium.parse(req.params.medium);
    const { revision, ...data } = draft.extend({ revision: z.number().int().nonnegative() }).parse(req.body);
    const saved = await db.transaction(async (tx) => {
      const job = (await tx.query(
        "SELECT data FROM records WHERE id=$1 AND kind='job' FOR UPDATE", [jobId],
      )).rows[0]?.data;
      if (job?.workflowStage !== "verification" || job.removedByRecruiter || job.retiredDiscoveryProvider ||
          job.agencyRestrictionStatus === "agency_restricted")
        throw Object.assign(new Error("Job is unavailable for outreach."), { status: 409 });
      const latest = (await tx.query(
        "SELECT revision,data FROM outreach_draft_revisions WHERE job_id=$1 AND medium=$2 ORDER BY revision DESC LIMIT 1",
        [jobId, channel],
      )).rows[0];
      if ((latest?.revision ?? 0) !== revision)
        throw Object.assign(new Error("This draft has a newer revision. Reopen it before saving."), { status: 409 });
      const requiredStatus = data.status === "Approved" ? "Ready for review" : data.status === "Sent" ? "Approved" : null;
      if (requiredStatus && (latest?.data.status !== requiredStatus ||
          latest.data.text !== data.text || latest.data.subject !== data.subject))
        throw Object.assign(new Error("Save and review the current draft before changing its status."), { status: 409 });
      const result = await tx.query(
        "INSERT INTO outreach_draft_revisions(job_id,medium,revision,data,actor) VALUES($1,$2,$3,$4,$5) RETURNING revision,data,created_at",
        [jobId, channel, revision + 1, JSON.stringify(data), res.locals.user.id],
      );
      await audit(tx, res.locals.user.id, "outreach.draft_saved", jobId, channel + " draft revision " + (revision + 1) + " · " + data.status);
      return result.rows[0];
    });
    return res.json(saved);
  });
}
