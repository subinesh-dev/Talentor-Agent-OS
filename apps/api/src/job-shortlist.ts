import type { Express } from "express";
import { z } from "zod";
import { requireRole } from "./auth.js";
import { agentServerEnabled } from "./config.js";
import { audit, type Database } from "./db.js";
import { confirmedMatchJob } from "./job-match-scorecard.js";

const stage = z.enum(["shortlisted", "contacted", "interview"]);
const change = z.object({ stage: stage.nullable().optional(), note: z.string().trim().max(1000).optional() })
  .refine((input) => input.stage !== undefined || input.note !== undefined);
const enabled = () => agentServerEnabled() && process.env.TALENTOR_IMMEDIATE_MATCH_DEV === "true";

export async function initializeJobShortlist(db: Database) {
  if (!enabled()) return;
  await db.transaction(async (tx) => {
    if (db.mode === "postgres") await tx.query("SELECT pg_advisory_xact_lock(724041)");
    await tx.query(`
      CREATE TABLE IF NOT EXISTS job_shortlist (
        job_id text NOT NULL REFERENCES records(id) ON DELETE CASCADE,
        resume_hash text NOT NULL,
        candidate_name text NOT NULL,
        stage text NOT NULL CHECK (stage IN ('shortlisted', 'contacted', 'interview')),
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (job_id, resume_hash)
      )
    `);
    await tx.query("ALTER TABLE job_shortlist ENABLE ROW LEVEL SECURITY");
    await tx.query("ALTER TABLE job_shortlist ADD COLUMN IF NOT EXISTS owner_id text");
    await tx.query("ALTER TABLE job_shortlist ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT ''");
    await tx.query("REVOKE ALL ON TABLE job_shortlist FROM PUBLIC");
    if (db.mode === "postgres") {
      await tx.query("REVOKE ALL ON TABLE job_shortlist FROM anon, authenticated");
    }
  });
}

export function jobShortlistRoutes(app: Express, db: Database) {
  const route = "/api/jobs/:id/agent-match/shortlist";
  app.get(route, async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = z.string().min(1).max(150).parse(req.params.id);
    const { rows } = await db.query(
      `SELECT s.resume_hash AS "resumeHash", s.candidate_name AS "candidateName", s.stage, s.note, u.name AS owner
       FROM job_shortlist s JOIN records r ON r.id=s.job_id
       LEFT JOIN users u ON u.id=s.owner_id
       WHERE s.job_id=$1 AND ${confirmedMatchJob}
       ORDER BY s.updated_at DESC, s.resume_hash`, [jobId],
    );
    return res.json({ entries: rows });
  });

  app.put(route + "/:resumeHash", async (req, res) => {
    if (!enabled()) return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    const jobId = z.string().min(1).max(150).parse(req.params.id);
    const resumeHash = z.string().regex(/^[a-f0-9]{64}$/).parse(req.params.resumeHash);
    const { stage: requestedStage, note } = change.parse(req.body);
    const actor = res.locals.user.id;

    const entry = await db.transaction(async (tx) => {
      const job = await tx.query(
        "SELECT r.id FROM records r WHERE r.id=$1 AND " + confirmedMatchJob + " FOR UPDATE", [jobId],
      );
      if (!job.rows.length) throw Object.assign(new Error("Confirmed job not found."), { status: 404 });
      const previous = (await tx.query<{ candidate_name: string; stage: string; owner_id: string | null; note: string }>(
        "SELECT candidate_name,stage,owner_id,note FROM job_shortlist WHERE job_id=$1 AND resume_hash=$2", [jobId, resumeHash],
      )).rows[0];
      if (requestedStage === null) {
        if (previous) {
          await tx.query("DELETE FROM job_shortlist WHERE job_id=$1 AND resume_hash=$2", [jobId, resumeHash]);
          await audit(tx, actor, "shortlist.removed", jobId, "Removed candidate " + resumeHash + " from " + previous.stage);
        }
        return null;
      }
      const nextStage = requestedStage ?? previous?.stage;
      if (!nextStage) throw Object.assign(new Error("Shortlist entry not found."), { status: 404 });
      const candidateName = previous?.candidate_name ?? (await tx.query<{ name: string }>(
        `SELECT candidate->>'candidateName' AS name FROM hosted_job_outputs, LATERAL
         jsonb_array_elements(COALESCE(agent_match->'matches','[]'::jsonb) ||
           COALESCE(agent_match->'needsReview','[]'::jsonb)) AS candidate
         WHERE job_id=$1 AND candidate->>'resumeHash'=$2 LIMIT 1`, [jobId, resumeHash],
      )).rows[0]?.name;
      if (!candidateName) throw Object.assign(new Error("Candidate is no longer in the match report."), { status: 409 });
      const nextNote = note ?? previous?.note ?? "";
      const ownerId = previous?.owner_id || actor;
      if (previous?.stage !== nextStage || previous.note !== nextNote || !previous.owner_id) {
        await tx.query(
          `INSERT INTO job_shortlist(job_id,resume_hash,candidate_name,stage,owner_id,note) VALUES($1,$2,$3,$4,$5,$6)
           ON CONFLICT(job_id,resume_hash) DO UPDATE SET stage=EXCLUDED.stage,owner_id=EXCLUDED.owner_id,note=EXCLUDED.note,updated_at=now()`,
          [jobId, resumeHash, candidateName, nextStage, ownerId, nextNote],
        );
        if (previous?.stage !== nextStage) {
          await audit(tx, actor, "shortlist.stage_changed", jobId, "Candidate " + resumeHash + " moved to " + nextStage);
        }
        if (nextNote !== (previous?.note ?? "")) {
          await audit(tx, actor, "shortlist.note_saved", jobId, "Job shortlist note updated for candidate " + resumeHash);
        }
      }
      const owner = (await tx.query<{ name: string }>("SELECT name FROM users WHERE id=$1", [ownerId])).rows[0]?.name;
      return { resumeHash, candidateName, stage: nextStage, note: nextNote, owner };
    });
    return res.json({ entry });
  });
}
