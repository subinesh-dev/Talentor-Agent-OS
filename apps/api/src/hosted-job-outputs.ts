import type { Database, Sql } from "./db.js";
import { buildRecruitmentPost } from "./recruitment.js";
import { matchJobToResumes } from "./resume-index.js";
import { generateMatchCriteria } from "./match-criteria.js";
import { restoreEvidencePages, verifyCandidate } from "./match-evidence-verifier.js";
import { confirmedMatchJob, draftJobScorecard, currentScorecard, persistScorecard } from "./job-match-scorecard.js";

const librarySQL = "SELECT count(*)::int AS indexed, count(*)::text || ':' || COALESCE(max(indexed_at)::text,'') AS version FROM indexed_resume";
const jobSignatureSQL = "md5(jsonb_build_array(r.data->'title',r.data->'requirements',r.data->'description')::text)";
const revisionJoin = "LEFT JOIN LATERAL (SELECT revision FROM job_match_scorecards s WHERE s.job_id=r.id ORDER BY revision DESC LIMIT 1) scorecard ON true";
const signatureSQL = "'evidence-v7:' || " + jobSignatureSQL + " || ':' || COALESCE(scorecard.revision,0)::text || ':' || library.version";
const candidateLimit = 400;
const reviewedLimit = 20;

export async function initializeHostedJobOutputs(db: Database) {
  await db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(724038)");
    await tx.query([
      "CREATE TABLE IF NOT EXISTS hosted_job_outputs (job_id text PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE, draft jsonb, matching jsonb, match_version text, matched_at timestamptz, lease_until timestamptz, lease_token text);",
      "ALTER TABLE hosted_job_outputs ADD COLUMN IF NOT EXISTS agent_match jsonb;",
      "ALTER TABLE hosted_job_outputs ADD COLUMN IF NOT EXISTS scorecard_source text;",
      "ALTER TABLE hosted_job_outputs ENABLE ROW LEVEL SECURITY;",
      "REVOKE ALL ON TABLE hosted_job_outputs FROM PUBLIC, anon, authenticated;",
    ].join("\n"));
  });
}

export async function prepareConfirmedJobDrafts(db: Database) {
  const jobs = (await db.query<{ id: string; data: Record<string, unknown> }>(
    "SELECT r.id,r.data FROM records r LEFT JOIN hosted_job_outputs o ON o.job_id=r.id WHERE " +
    confirmedMatchJob + " AND o.draft IS NULL ORDER BY r.created_at,r.id LIMIT 15",
  )).rows;
  for (const { id, data } of jobs) {
    await db.query(
      "INSERT INTO hosted_job_outputs(job_id,draft) VALUES($1,$2) ON CONFLICT(job_id) DO UPDATE SET draft=EXCLUDED.draft WHERE hosted_job_outputs.draft IS NULL",
      [id, JSON.stringify(buildRecruitmentPost(data, id))],
    );
  }
}

type JobToMatch = { id: string; data: Record<string, unknown>; indexed: number; signature: string; libraryVersion: string; generateScorecard: boolean };
async function claimJob(tx: Sql, lease: string) {
  await tx.query("SELECT pg_advisory_xact_lock(724039)");
  const { rows } = await tx.query<JobToMatch>([
    "WITH library AS (" + librarySQL + ")",
    "SELECT r.id,r.data,library.indexed," + jobSignatureSQL + ' AS signature,library.version AS "libraryVersion", (scorecard.revision IS NULL OR o.scorecard_source IS DISTINCT FROM '+jobSignatureSQL+') AS "generateScorecard"',
    "FROM records r CROSS JOIN library LEFT JOIN hosted_job_outputs o ON o.job_id=r.id",
    revisionJoin,
    "WHERE " + confirmedMatchJob + " AND (o.lease_until IS NULL OR o.lease_until<now())",
    "AND (scorecard.revision IS NULL OR o.scorecard_source IS DISTINCT FROM " + jobSignatureSQL + " OR o.match_version IS DISTINCT FROM (" + signatureSQL + "))",
    "ORDER BY (o.scorecard_source IS DISTINCT FROM " + jobSignatureSQL + ") DESC, (o.agent_match->>'scorecardRevision' IS DISTINCT FROM scorecard.revision::text) DESC, o.matched_at NULLS FIRST,r.created_at,r.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED",
  ].join("\n"));
  const job = rows[0];
  if (!job) return;
  await tx.query(
    "INSERT INTO hosted_job_outputs(job_id,lease_token,lease_until) VALUES($1,$2,now()+interval '5 minutes') ON CONFLICT(job_id) DO UPDATE SET lease_token=$2, lease_until=now()+interval '5 minutes'",
    [job.id, lease],
  );
  return job;
}

async function generateJobScorecard(db: Database, job: JobToMatch, lease: string) {
  const criteria = await generateMatchCriteria(job.data);
  return db.transaction(async (tx) => {
    const { rows } = await tx.query(
      "SELECT " + jobSignatureSQL + " AS signature FROM records r WHERE r.id=$1 AND " + confirmedMatchJob + " FOR UPDATE", [job.id],
    );
    if (rows[0]?.signature !== job.signature) throw new Error("The job changed during scorecard generation.");
    const update = await tx.query(
      "UPDATE hosted_job_outputs SET scorecard_source=$3 WHERE job_id=$1 AND lease_token=$2 RETURNING job_id",
      [job.id, lease, job.signature],
    );
    if (!update.rows.length) throw new Error("The scorecard run lost its lease.");
    const previous = await currentScorecard(tx, job.id);
    return persistScorecard(tx, job.id, { revision: previous?.revision ?? 0, criteria, origin: "job" });
  });
}

export async function requestAgentScorecard(db: Database, jobId: string) {
  await db.transaction(async (tx) => {
    const job = await tx.query("SELECT r.id FROM records r WHERE r.id=$1 AND " + confirmedMatchJob + " FOR UPDATE", [jobId]);
    if (!job.rows.length) throw Object.assign(new Error("Confirmed job not found."), { status: 404 });
    const result = await tx.query(
      "INSERT INTO hosted_job_outputs(job_id) VALUES($1) ON CONFLICT(job_id) DO UPDATE SET scorecard_source=NULL,lease_token=NULL,lease_until=NULL " +
      "WHERE hosted_job_outputs.lease_token IS NULL OR hosted_job_outputs.lease_until<=now() RETURNING job_id", [jobId],
    );
    if (!result.rows.length) throw Object.assign(new Error("The agent is reviewing this job. Try again after it finishes."), { status: 409 });
  });
}
export async function matchConfirmedJob(db: Database, lease: string) {
  const started = Date.now();
  const job = await db.transaction((tx) => claimJob(tx, lease));
  if (!job) return;
  try {
    const scorecard = job.generateScorecard ? await generateJobScorecard(db, job, lease) : await currentScorecard(db, job.id);
    if (!scorecard) throw new Error("A job scorecard was unavailable.");
    const version = "evidence-v7:" + job.signature + ":" + scorecard.revision + ":" + job.libraryVersion;
    const { mustHaves, niceToHaves } = scorecard.criteria;
    let elapsed = Date.now() - started;
    const activity = [{ step: job.generateScorecard ? "generate_scorecard" : "scorecard", count: mustHaves.length + niceToHaves.length, durationMs: elapsed }];
    const candidates = mustHaves.length || niceToHaves.length ? await matchJobToResumes(db, {
      id: job.id, title: String(job.data.title ?? ""), description: String(job.data.description ?? ""),
      requirements: mustHaves, niceToHaves,
    }, candidateLimit, undefined, true) : [];
    const retrievalElapsed = Date.now() - started;
    activity.push({ step: "retrieve", count: candidates.length, durationMs: retrievalElapsed - elapsed });
    elapsed = retrievalElapsed;
    const passages = new Map<string, { page: number; text: string }[]>();
    if (candidates.length) {
      const { rows } = await db.query<{ resume_hash: string; page: number; text: string }>(
        "SELECT resume_hash,page,body AS text FROM resume_chunk WHERE resume_hash=ANY($1::text[]) ORDER BY resume_hash,ordinal",
        [candidates.map(({ resumeHash }) => resumeHash)],
      );
      for (const { resume_hash, page, text } of rows) {
        const list = passages.get(resume_hash);
        if (list) list.push({ page, text });
        else passages.set(resume_hash, [{ page, text }]);
      }
    }
    const ranked = candidates.map((candidate) => verifyCandidate(candidate, restoreEvidencePages(passages.get(candidate.resumeHash) ?? candidate.excerpts)))
      .sort((a, b) => (b.cvScore ?? 0) - (a.cvScore ?? 0) || b.coverage.supportedRequired - a.coverage.supportedRequired);
    const fullySupported = ranked.filter(({ coverage }) => coverage.required > 0 && coverage.supportedRequired === coverage.required).length;
    activity.push({ step: "verify", count: ranked.length, durationMs: Date.now() - started - elapsed });
    const selection = ranked.filter(({ criteria }) => criteria.some(({ score }) => (score ?? 0) >= 6)).slice(0, reviewedLimit);
    const legacyMatches = ranked.filter(({ coverage }) => coverage.required > 0 && coverage.supportedRequired === coverage.required)
      .slice(0, reviewedLimit).map(({ criteria, coverage, ...candidate }) => ({
        ...candidate,
        score: Math.round(100 * (coverage.supportedRequired + coverage.supportedPreferred) / (coverage.required + coverage.preferred)),
        excerpts: criteria.flatMap(({ evidence }) => evidence ? [evidence] : []),
        criteria: criteria.map(({ verdict, reason: _reason, ...criterion }) => ({
          ...criterion, status: verdict === "supported" ? "supported" : verdict === "partial" ? "partial" : "missing",
        })),
      }));
    const output = {
      scorecardRevision: scorecard.revision, indexed: job.indexed, reviewed: ranked.length,
      fullySupported, matches: selection,
      activity: [...activity, { step: "save", count: selection.length, durationMs: null }],
    };
    await db.query(
      "UPDATE hosted_job_outputs SET agent_match=$3,match_version=$4,matching=$5,matched_at=now(),lease_until=NULL,lease_token=NULL WHERE job_id=$1 AND lease_token=$2",
      [job.id, lease, JSON.stringify(output), version, JSON.stringify({ state: "ready", total: fullySupported, matches: legacyMatches })],
    );
    return { reviewed: ranked.length, saved: selection.length };
  } catch {
    await db.query("UPDATE hosted_job_outputs SET lease_until=now()+interval '11 minutes',lease_token=NULL WHERE job_id=$1 AND lease_token=$2", [job.id, lease]);
    throw new Error("The confirmed-job matching step failed.");
  }
}

export async function readAgentMatch(db: Database, jobId: string) {
  const { rows } = await db.query([
    "WITH library AS (" + librarySQL + ")",
    "SELECT r.data,o.agent_match,o.matched_at,o.match_version," + signatureSQL + " AS version,",
    "(scorecard.revision IS NULL OR o.scorecard_source IS DISTINCT FROM " + jobSignatureSQL + ") AS pending_scorecard,",
    "CASE WHEN o.lease_until>now() THEN CASE WHEN o.lease_token IS NULL THEN 'retrying' ELSE 'running' END END AS execution",
    "FROM records r CROSS JOIN library LEFT JOIN hosted_job_outputs o ON o.job_id=r.id",
    revisionJoin,
    "WHERE r.id=$1 AND " + confirmedMatchJob,
  ].join("\n"), [jobId]);
  const row = rows[0];
  if (!row) return;
  const scorecard = await currentScorecard(db, jobId) ?? draftJobScorecard(row.data);
  const report = row.match_version?.startsWith("evidence-v7:") && row.agent_match?.scorecardRevision === scorecard.revision ? row.agent_match : null;
  const pendingScorecard: boolean = row.pending_scorecard;
  const state = row.execution ?? (pendingScorecard ? "queued" : !scorecard.criteria.mustHaves.length && !scorecard.criteria.niceToHaves.length ? "needs_scorecard"
    : report && row.match_version === row.version ? "ready" : "queued");
  return { jobId, scorecard, pendingScorecard, state, report, matchedAt: report ? row.matched_at : null };
}

export async function automaticMatchOutput(db: Database, jobId: string) {
  return (await db.query(
    "SELECT o.matching,o.matched_at FROM records r LEFT JOIN hosted_job_outputs o ON o.job_id=r.id WHERE r.id=$1 AND " + confirmedMatchJob,
    [jobId],
  )).rows[0];
}

