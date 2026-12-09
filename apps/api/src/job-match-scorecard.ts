import { z } from "zod";
import type { Database, Sql } from "./db.js";
import { matchCriteria } from "./match-criteria.js";

export const jobHasContactSQL =
  "(r.data->>'vacancyConfirmed'='true' OR COALESCE(NULLIF(TRIM(r.data->>'contactEmail'),''),'')<>'' OR COALESCE(NULLIF(TRIM(r.data->>'email'),''),'')<>'' OR COALESCE(NULLIF(TRIM(r.data->>'contactPhone'),''),'')<>'' OR COALESCE(NULLIF(TRIM(r.data->>'phone'),''),'')<>'')";
export const confirmedMatchJob = `r.kind='job' AND ${jobHasContactSQL} AND COALESCE(r.data->>'removedByRecruiter','false')<>'true' AND COALESCE(r.data->>'retiredDiscoveryProvider','false')<>'true'`;
export const scorecardEdit = z.object({ revision: z.number().int().nonnegative(), criteria: matchCriteria }).strict();
type Criteria = z.infer<typeof matchCriteria>;
export type JobScorecard = { revision: number; criteria: Criteria; created_at?: Date | string; origin: "job" | "recruiter" };
const candidateDetails = /[^\s@]+@[^\s@]+\.[a-z]{2,}|https?:\/\/|\b(?:age|gender|race|religion|marital status|pregnancy|ethnicity|disability|nationality|sexual orientation|date of birth)\b/i;

export async function initializeMatchScorecards(db: Database) {
  await db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(724041)");
    await tx.query([
      "CREATE TABLE IF NOT EXISTS job_match_scorecards (job_id text REFERENCES records(id) ON DELETE CASCADE, revision int NOT NULL, criteria jsonb NOT NULL, origin text NOT NULL CHECK(origin IN ('job','recruiter')), created_by text, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(job_id,revision));",
      "ALTER TABLE job_match_scorecards ENABLE ROW LEVEL SECURITY;",
      "REVOKE ALL ON TABLE job_match_scorecards FROM PUBLIC, anon, authenticated;",
    ].join("\n"));
  });
}

export function draftJobScorecard(job: Record<string, unknown>): JobScorecard {
  const criteria: Criteria = { mustHaves: [], niceToHaves: [] };
  const seen = new Set<string>();
  const values = Array.isArray(job.requirements) ? job.requirements : [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    const text = value.replace(/<[^>]+>/g, " ").trim();
    const preferred = /\b(?:preferred|nice[- ]to[- ]have|advantage|desirable|plus)\b/i.test(text);
    const criterion = text.replace(/^(?:preferred|nice[- ]to[- ]have|desirable)\s*[:-]?\s*/i, "").slice(0, 350).trim();
    if (!/\p{L}/u.test(criterion) || candidateDetails.test(criterion) || seen.has(criterion.toLowerCase())) continue;
    seen.add(criterion.toLowerCase());
    (preferred ? criteria.niceToHaves : criteria.mustHaves).push(criterion);
    if (seen.size === 12) break;
  }
  return { revision: 0, criteria, origin: "job" };
}

export async function currentScorecard(db: Sql, jobId: string) {
  return (await db.query<JobScorecard>("SELECT revision,criteria,origin,created_at FROM job_match_scorecards WHERE job_id=$1 ORDER BY revision DESC LIMIT 1", [jobId])).rows[0];
}

export async function listScorecards(db: Sql, jobId: string) {
  return (await db.query<JobScorecard>("SELECT revision,criteria,origin,created_at FROM job_match_scorecards WHERE job_id=$1 ORDER BY revision DESC", [jobId])).rows;
}

export async function persistScorecard(tx: Sql, jobId: string, scorecard: JobScorecard, actor?: string) {
  const { rows } = await tx.query<JobScorecard>(
    "INSERT INTO job_match_scorecards(job_id,revision,criteria,origin,created_by) VALUES($1,$2,$3,$4,$5) RETURNING revision,criteria,origin,created_at",
    [jobId, scorecard.revision + 1, JSON.stringify(scorecard.criteria), scorecard.origin, actor ?? null],
  );
  return rows[0];
}

export async function editJobScorecard(db: Database, jobId: string, input: z.infer<typeof scorecardEdit>, actor: string) {
  if ([...input.criteria.mustHaves, ...input.criteria.niceToHaves].some((text) => candidateDetails.test(text))) {
    throw Object.assign(new Error("Use job-related requirements and remove personal details."), { status: 422 });
  }
  return db.transaction(async (tx) => {
    const job = (await tx.query("SELECT r.id FROM records r WHERE r.id=$1 AND " + confirmedMatchJob + " FOR UPDATE", [jobId])).rows[0];
    if (!job) throw Object.assign(new Error("Confirmed job not found."), { status: 404 });
    const current = await currentScorecard(tx, jobId);
    if ((current?.revision ?? 0) !== input.revision)
      throw Object.assign(new Error("This scorecard changed. Reload it before saving."), { status: 409 });
    return persistScorecard(tx, jobId, { revision: input.revision, criteria: input.criteria, origin: "recruiter" }, actor);
  });
}
