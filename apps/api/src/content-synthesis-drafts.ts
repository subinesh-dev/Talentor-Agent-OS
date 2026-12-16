import { z } from "zod";
import { readRankMatch } from "./hosted-job-outputs.js";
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
  if (!job || job.removedByRecruiter || job.retiredDiscoveryProvider)
    throw Object.assign(Error("Job not found"), { status: 404 });
  if (job.agencyRestrictionStatus === "agency_restricted")
    throw Object.assign(Error("This vacancy restricts agency outreach. Review its evidence first."), { status: 409 });
  return job;
}

export async function buildReviewOutreach(db: Database, id: string) {
  const job = await reviewOutreachJob(db, id);
  const title = String(job.title || "open role").replace(/\s+/g, " ").trim().slice(0, 160);
  const company = String(job.company || "your company").replace(/\s+/g, " ").trim().slice(0, 160);
  const rank = await readRankMatch(db, id, true);
  const candidates = [...(rank?.linkedInMatches ?? [])].sort((a, b) =>
    (b.assessment.overallScore ?? 0) - (a.assessment.overallScore ?? 0) ||
    Number(b.assessment.recommended) - Number(a.assessment.recommended) ||
    b.assessment.coverage.supportedRequired - a.assessment.coverage.supportedRequired ||
    b.assessment.coverage.supportedPreferred - a.assessment.coverage.supportedPreferred
  );
  const candidateLines: string[] = [];
  for (const { profile, assessment } of candidates) {
    const checks = [...assessment.roleEvidence, ...assessment.checks];
    const workFit = checks.find(check =>
      check.verdict === "supported" &&
      !/\b(degree|diploma|bachelor|postgraduate|master'?s)\b/i.test(check.criterion) &&
      check.reason.trim() &&
      check.references.some(ref =>
        !/education|certifications?/i.test(ref.section ?? "") &&
        ref.text.trim().split(/\s+/).length >= 6
      )
    );
    if (!workFit) continue;
    candidateLines.push(`- ${profile.name} — ${workFit.reason.trim()}`);
    if (candidateLines.length === 5) break;
  }
  const candidateIntro = candidateLines.length
    ? `We have identified these candidates whose documented experience aligns with the role:\n${candidateLines.join("\n")}`
    : "We can share a short list of candidates after confirming the role requirements and hiring process.";
  const inquiry = `Could you confirm whether the ${title} vacancy at ${company} is still open and whether you'd consider recruitment support from Talentor?`;
  return {
    subject: `Recruitment support for ${title}`,
    email: `Hello,\n\n${inquiry}\n\n${candidateIntro}\n\nIf you're open to it, we'd welcome a conversation about the role requirements and your hiring process.\n\nThank you,\nTalentor`,
    chat: `Hi, I'm with Talentor. ${inquiry}\n\n${candidateIntro}\n\nWould you be open to a quick conversation? Thanks!`,
  };
}
