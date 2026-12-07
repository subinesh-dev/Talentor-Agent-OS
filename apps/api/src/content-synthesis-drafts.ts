import { z } from "zod";
import type { Database } from "./db.js";

const jobId = z.string().min(1).max(150);
export const reviewDraftRequest = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("outreach_draft"), jobId }).strict(),
  z.object({
    operation: z.literal("outreach_rewrite"), jobId,
    medium: z.enum(["email", "chat"]),
    text: z.string().trim().min(1).max(6000),
    instruction: z.string().trim().min(1).max(800),
  }).strict(),
  z.object({
    operation: z.literal("candidate_pitch_draft"),
    medium: z.enum(["email", "chat"]),
    text: z.string().trim().min(1).max(8000),
    instruction: z.string().trim().min(1).max(800),
  }).strict(),
  z.object({
    operation: z.literal("synthesize_content"),
    kind: z.enum(["candidate_summary", "job_summary", "passage", "custom"]).default("passage"),
    sourceText: z.string().trim().min(1).max(16000),
    instruction: z.string().trim().max(800).optional(),
    context: z.string().trim().max(2000).optional(),
  }).strict(),
]);

export async function reviewOutreachJob(db: Database, id: string) {
  const job = (await db.query("SELECT data FROM records WHERE id=$1 AND kind='job'", [id])).rows[0]?.data;
  if (!job || job.workflowStage !== "verification" || job.removedByRecruiter || job.retiredDiscoveryProvider)
    throw Object.assign(Error("Job must be in verification"), { status: 409 });
  if (job.agencyRestrictionStatus === "agency_restricted")
    throw Object.assign(Error("This vacancy restricts agency outreach. Review its evidence first."), { status: 409 });
  return job;
}

export async function buildReviewOutreach(db: Database, id: string) {
  const job = await reviewOutreachJob(db, id);
  const title = String(job.title || "open role").replace(/\s+/g, " ").trim().slice(0, 160);
  const company = String(job.company || "your company").replace(/\s+/g, " ").trim().slice(0, 160);
  const inquiry = `Could you confirm whether the ${title} vacancy at ${company} is still open and whether you'd consider recruitment support from Talentor?`;
  return {
    subject: `Recruitment support for ${title}`,
    email: `Hello,\n\n${inquiry}\n\nIf you're open to it, we'd welcome a conversation about the role requirements and your hiring process.\n\nThank you,\nTalentor`,
    chat: `Hi, I'm with Talentor. ${inquiry} Thanks!`,
  };
}
