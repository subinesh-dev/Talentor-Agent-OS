import { createHash } from "node:crypto";
import { discoveryOfficePhase } from "./discovery-spans.js";
import { RunnableLambda, type RunnableConfig } from "@langchain/core/runnables";
import type { Database, Sql } from "./db.js";
import { candidateSourcingAvailable, enqueueCandidateSearches, initializeHostedCandidateSourcing, processCandidateSearch } from "./candidate-sourcing.js";
import { assessLinkedInCandidate, compareLinkedInAssessments, linkedInReasoningSections } from "./candidate-sourcing-match.js";
import type { CandidateProfile } from "./candidate-sourcing-profile.js";
import { meetsRequiredCriteria, previousMatchOrder, rankRecommendations } from "./match-recommendations.js";
import { buildRecruitmentPost } from "./recruitment.js";
import { matchJobToResumes } from "./resume-index.js";
import { activeHostedDriveFolder, activeHostedResumeHashes, talentIndexedResumes } from "./hosted-drive-scope.js";
import { generateMatchCriteria } from "./match-criteria.js";
import { restoreEvidencePages, scoreVerifiedCandidate, summarizeVerifiedMatch, type VerifiedCriterion } from "./match-evidence-verifier.js";
import { devMatchReasoningEnabled, matchEvidenceVersion, matchReasoningJobInputs, reasonMatchEvidence, reasoningInputKey, roleEvidenceCriteria, validateGroundedMatchCheck } from "./match-evidence-reasoning.js";
import { confirmedMatchJob, draftJobScorecard, currentScorecard, initializeMatchScorecards, persistScorecard } from "./job-match-scorecard.js";
import { initializeHostedResumeIndex } from "./hosted-resumes.js";
import { initializeHostedDriveIntake } from "./hosted-drive.js";

const hostedJobOutputsSetup = new WeakMap<Database, Promise<void>>();
const rankStageSetup = new WeakMap<Database, Promise<void>>();

export function ensureRankStageStorage(db: Database) {
  let setup = rankStageSetup.get(db);
  if (!setup) {
    setup = initializeHostedJobOutputs(db).catch((error) => {
      rankStageSetup.delete(db);
      throw error;
    });
    rankStageSetup.set(db, setup);
  }
  return setup;
}

export function ensureHostedJobOutputs(db: Database) {
  let setup = hostedJobOutputsSetup.get(db);
  if (!setup) {
    setup = initializeHostedResumeIndex(db)
      .then(() => initializeHostedDriveIntake(db))
      .then(() => initializeMatchScorecards(db))
      .then(() => ensureRankStageStorage(db))
      .catch((err) => {
        hostedJobOutputsSetup.delete(db);
        throw err;
      });
    hostedJobOutputsSetup.set(db, setup);
  }
  return setup;
}

const librarySQL = "SELECT count(*)::int AS indexed, count(*)::text || ':' || COALESCE(max(i.indexed_at)::text,'') || " +
  "':' || md5(COALESCE(string_agg(i.hash,',' ORDER BY i.hash),'')) || ':' || " +
  "COALESCE((SELECT count(*)::text || ':' || COALESCE(max(updated_at)::text,'') FROM candidate_sourcing_results),'0:') AS version " +
  "FROM indexed_resume i WHERE i.hash IN (" + talentIndexedResumes + ")";
const useRequiredCoverage = () => true;
const matchPrefix = (folder: string | null) => {
  const version = folder ? (process.env.TALENTOR_IMMEDIATE_MATCH_DEV === "true" ? "evidence-v12:" : "evidence-v11:") + folder + ":" : "evidence-v7:";
  const scope = useRequiredCoverage() ? version + "required-coverage-v1:talent-only-v1:" : version;
  return scope + matchEvidenceVersion;
};
const jobSignatureSQL = "md5(jsonb_build_array(r.data->'title',r.data->'requirements',r.data->'description')::text)";
const revisionJoin = "LEFT JOIN LATERAL (SELECT revision,criteria,origin,created_at FROM job_match_scorecards s WHERE s.job_id=r.id ORDER BY revision DESC LIMIT 1) scorecard ON true";
const signatureSQL = "$2::text || " + jobSignatureSQL + " || ':' || COALESCE(scorecard.revision,0)::text || ':' || library.version";
const candidateLimit = 400;
const reviewedLimit = 20;

export async function initializeHostedJobOutputs(db: Database) {
  await db.transaction(async (tx) => {
    if (db.mode === "postgres") await tx.query("SELECT pg_advisory_xact_lock(724038)");
    const setupStatements = [
      "CREATE TABLE IF NOT EXISTS hosted_job_outputs (job_id text PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE, draft jsonb, matching jsonb, match_version text, matched_at timestamptz, lease_until timestamptz, lease_token text);",
      "ALTER TABLE hosted_job_outputs ADD COLUMN IF NOT EXISTS agent_match jsonb;",
      "ALTER TABLE hosted_job_outputs ADD COLUMN IF NOT EXISTS scorecard_source text;",
      "ALTER TABLE hosted_job_outputs ADD COLUMN IF NOT EXISTS linked_in_reasoning jsonb;",
      "ALTER TABLE hosted_job_outputs ADD COLUMN IF NOT EXISTS rank_enabled boolean NOT NULL DEFAULT false;",
      "ALTER TABLE hosted_job_outputs ADD COLUMN IF NOT EXISTS pitched_at timestamptz;",
      ...(db.mode === "postgres" ? [
        "ALTER TABLE hosted_job_outputs ENABLE ROW LEVEL SECURITY;",
        "REVOKE ALL ON TABLE hosted_job_outputs FROM PUBLIC, anon, authenticated;",
      ] : []),
    ];
    for (const statement of setupStatements) await tx.query(statement);
    if (useRequiredCoverage()) {
      await tx.query(`
        CREATE TABLE IF NOT EXISTS job_match_report_history (
          job_id text NOT NULL REFERENCES records(id) ON DELETE CASCADE,
          match_version text NOT NULL,
          scorecard_revision int NOT NULL,
          report jsonb NOT NULL,
          matched_at timestamptz NOT NULL,
          PRIMARY KEY (job_id,match_version)
        );
      `);
      if (db.mode === "postgres") {
        await tx.query("ALTER TABLE job_match_report_history ENABLE ROW LEVEL SECURITY");
        await tx.query("REVOKE ALL ON TABLE job_match_report_history FROM PUBLIC, anon, authenticated");
      }
    }
  });
}

export async function prepareConfirmedJobDrafts(db: Database, config?: RunnableConfig) {
  const jobs = (await db.query<{ id: string; data: Record<string, unknown> }>(
    "SELECT r.id,r.data FROM records r LEFT JOIN hosted_job_outputs o ON o.job_id=r.id WHERE " +
    confirmedMatchJob + " AND o.draft IS NULL ORDER BY r.created_at,r.id LIMIT 15",
  )).rows;
  if (!jobs.length) return 0;
  return discoveryOfficePhase("office_draft_save", async () => {
    let prepared = 0;
    for (const { id, data } of jobs) {
      const result = await db.query(
        "INSERT INTO hosted_job_outputs(job_id,draft) VALUES($1,$2) ON CONFLICT(job_id) DO UPDATE SET draft=EXCLUDED.draft WHERE hosted_job_outputs.draft IS NULL RETURNING job_id",
        [id, JSON.stringify(buildRecruitmentPost(data, id))],
      );
      prepared += result.rows.length;
    }
    return prepared;
  }, config, count => count > 0 ? "saved" : "empty");
}

type JobToMatch = { id: string; data: Record<string, unknown>; indexed: number; signature: string; libraryVersion: string; generateScorecard: boolean };
async function claimJob(tx: Sql, lease: string, folder: string | null, jobId: string | null, reasoning: boolean) {
  await tx.query("SELECT pg_advisory_xact_lock(724039)");
  const { rows } = await tx.query<JobToMatch>([
    "WITH library AS (" + librarySQL + ")",
    "SELECT r.id,r.data,library.indexed," + jobSignatureSQL + ' AS signature,library.version AS "libraryVersion", (scorecard.revision IS NULL OR o.scorecard_source IS DISTINCT FROM '+jobSignatureSQL+') AS "generateScorecard"',
    "FROM records r CROSS JOIN library LEFT JOIN hosted_job_outputs o ON o.job_id=r.id",
    revisionJoin,
    "WHERE " + confirmedMatchJob + " AND ($3::text IS NULL OR r.id=$3) AND ($3::text IS NOT NULL OR COALESCE(o.rank_enabled, false) = true) AND (o.lease_until IS NULL OR o.lease_until<now() OR ($4::boolean AND o.lease_token IS NULL))",
    "AND (($4::boolean AND $3::text IS NOT NULL) OR scorecard.revision IS NULL OR o.scorecard_source IS DISTINCT FROM " + jobSignatureSQL + " OR o.match_version IS DISTINCT FROM (" + signatureSQL + "))",
    "ORDER BY (o.scorecard_source IS DISTINCT FROM " + jobSignatureSQL + ") DESC, (o.agent_match->>'scorecardRevision' IS DISTINCT FROM scorecard.revision::text) DESC, o.matched_at NULLS FIRST,r.created_at,r.id LIMIT 1 FOR UPDATE OF r SKIP LOCKED",
  ].join("\n"), [folder, matchPrefix(folder), jobId, reasoning]);
  const job = rows[0];
  if (!job) return;
  await tx.query(
    "INSERT INTO hosted_job_outputs(job_id,lease_token,lease_until) VALUES($1,$2,now()+($3::int * interval '1 minute')) ON CONFLICT(job_id) DO UPDATE SET lease_token=EXCLUDED.lease_token, lease_until=EXCLUDED.lease_until",
    [job.id, lease, reasoning ? 40 : 5],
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

export async function setRankJobEnabled(db: Database, jobId: string, enabled: boolean) {
  await db.query(
    "INSERT INTO hosted_job_outputs(job_id, rank_enabled) VALUES($1, $2) ON CONFLICT(job_id) DO UPDATE SET rank_enabled = EXCLUDED.rank_enabled",
    [jobId, enabled],
  );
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
// The phase spans record timings and outcomes without passing résumé content to LangSmith.
async function matchPhase<T>(name: string, action: () => Promise<T>, config?: RunnableConfig, review = false): Promise<T> {
  if (!config || !useRequiredCoverage()) return action();
  let result!: T;
  await RunnableLambda.from(async () => {
    result = await action();
    return { completed: true, ...(review ? { officeOutcome: "review" } : {}) };
  }).invoke({}, { ...config, runName: name, runId: undefined });
  return result;
}

export async function assessMatchCandidates(db: Database, jobId: string, data: Record<string, unknown>,
  criteria: { mustHaves: string[]; niceToHaves: string[] }, folder: string | null, config?: RunnableConfig, _reasoning = true) {
  const started = Date.now();
  const { mustHaves, niceToHaves } = criteria;
  const candidates = await matchPhase("office_match_retrieve", async () => mustHaves.length || niceToHaves.length ? matchJobToResumes(db, {
    id: jobId, title: String(data.title ?? ""), description: String(data.description ?? ""),
    requirements: mustHaves, niceToHaves,
  }, candidateLimit, undefined, true, await activeHostedResumeHashes(db, folder)) : [], config);
  const retrievalMs = Date.now() - started;
  const verified = await matchPhase("office_match_verify", async () => {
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
    const sources = candidates.map(candidate => ({
      sources: restoreEvidencePages(passages.get(candidate.resumeHash) ?? []),
    }));
    const assessments = await reasonMatchEvidence(data, evidenceCriteria(criteria), sources);
    return candidates.map((candidate, i) => scoreVerifiedCandidate(candidate, assessments[i]));
  }, config);
  return { verified, retrievalMs, verificationMs: Date.now() - started - retrievalMs };
}

export async function matchConfirmedJob(db: Database, lease: string, jobId: string | null = null, config?: RunnableConfig, reasoning = true) {
  const started = Date.now();
  const folder = activeHostedDriveFolder();
  const job = await db.transaction((tx) => claimJob(tx, lease, folder, jobId, reasoning));
  if (!job) return;
  const claimedAt = Date.now();
  try {
    const scorecard = await matchPhase("office_match_scorecard", () =>
      job.generateScorecard ? generateJobScorecard(db, job, lease) : currentScorecard(db, job.id), config);
    if (!scorecard) throw new Error("A job scorecard was unavailable.");
    const version = matchPrefix(folder) + job.signature + ":" + scorecard.revision + ":" + job.libraryVersion;
    const { mustHaves, niceToHaves } = scorecard.criteria;
    const elapsed = Date.now() - started;
    const activity = [{ step: job.generateScorecard ? "generate_scorecard" : "scorecard", count: mustHaves.length + niceToHaves.length, durationMs: elapsed }];
    if (reasoning) {
      await initializeHostedCandidateSourcing(db);
      const { rows: sourced } = await db.query<SourcedProfile>(talentSourcedProfilesSQL + " ORDER BY source_id");
      const { rows: [previous] } = await db.query<{ linked_in_reasoning: LinkedInReasoning | null }>(
        "SELECT linked_in_reasoning FROM hosted_job_outputs WHERE job_id=$1 AND lease_token=$2", [job.id, lease],
      );
      const saved = previous?.linked_in_reasoning;
      const criteriaKey = createHash("sha256").update(JSON.stringify(scorecard.criteria)).digest("hex");
      const current = saved?.signature === job.signature &&
        ((saved.criteriaKey && saved.criteriaKey === criteriaKey) || (!saved.criteriaKey && saved.revision === scorecard.revision));
      const pending = sourced.map(candidate => {
        const input = linkedInReasoningInput(candidate);
        return { id: candidate.source_id, input, inputKey: reasoningInputKey(input) };
      }).filter(candidate => !current || saved.entries[candidate.id]?.inputKey !== candidate.inputKey);
      if (!current) {
        const seed: LinkedInReasoning = { signature: job.signature, revision: scorecard.revision, criteriaKey, entries: {} };
        const update = await db.query("UPDATE hosted_job_outputs SET linked_in_reasoning=$3 WHERE job_id=$1 AND lease_token=$2 RETURNING job_id",
          [job.id, lease, JSON.stringify(seed)]);
        if (!update.rows.length) throw new Error("The Gemini review lost its lease.");
      }
      await reasonMatchEvidence(job.data, [...evidenceCriteria(scorecard.criteria), ...roleEvidenceCriteria], pending.map(item => item.input), fetch, async (index, checks) => {
        const { id, inputKey } = pending[index];
        const update = await db.query(
          "UPDATE hosted_job_outputs SET linked_in_reasoning=jsonb_set(linked_in_reasoning,ARRAY['entries',$3],$4::jsonb) WHERE job_id=$1 AND lease_token=$2 RETURNING job_id",
          [job.id, lease, id, JSON.stringify({ inputKey, checks })],
        );
        if (!update.rows.length) throw new Error("The Gemini review lost its lease.");
      });
    }
    const { verified, retrievalMs, verificationMs } = job.indexed > 0
      ? await assessMatchCandidates(db, job.id, job.data, scorecard.criteria, folder, config, reasoning)
      : { verified: [], retrievalMs: 0, verificationMs: 0 };
    activity.push({ step: "retrieve", count: verified.length, durationMs: retrievalMs });
    activity.push({ step: "verify", count: verified.length, durationMs: verificationMs });
    const ranked = previousMatchOrder(verified);
    const fullySupported = ranked.filter(meetsRequiredCriteria).length;
    const result = useRequiredCoverage() ? rankRecommendations(verified, reviewedLimit) : null;
    const needsReviewList = result
      ? (result.recommended.length === 0 && result.needsReview.length === 0 && ranked.length > 0
          ? ranked.slice(0, reviewedLimit)
          : result.needsReview)
      : [];
    const selected = result?.recommended ?? ranked.filter(({ criteria }) => criteria.some(({ score }) => (score ?? 0) >= 6)).slice(0, reviewedLimit);
    const summarize = (candidate: typeof verified[number]) => ({ ...candidate, summary: summarizeVerifiedMatch(candidate) });
    const selection = selected.map(summarize);
    const legacyMatches = (result?.recommended ?? ranked.filter(meetsRequiredCriteria))
      .slice(0, reviewedLimit).map(({ criteria, coverage, ...candidate }) => ({
        ...candidate,
        score: Math.round(100 * (coverage.supportedRequired + coverage.supportedPreferred) / (coverage.required + coverage.preferred)),
        excerpts: criteria.flatMap(({ evidence }) => evidence ? [evidence] : []),
        criteria: criteria.map(({ verdict, reason: _reason, ...criterion }) => ({
          ...criterion, status: verdict === "supported" ? "supported" : verdict === "partial" ? "partial" : "missing",
        })),
      }));
    const output = {
      ...(reasoning && { method: "gemini" }),
      scorecardRevision: scorecard.revision, indexed: job.indexed, reviewed: ranked.length,
      fullySupported, matches: selection,
      ...(result ? { needsReview: needsReviewList.map(summarize), recommendedCount: result.recommendedCount, needsReviewCount: needsReviewList.length } : {}),
      activity: [...activity, { step: "save", count: selection.length, durationMs: null }],
    };
    const saveReport = "UPDATE hosted_job_outputs SET agent_match=$3,match_version=$4,matching=$5,matched_at=now(),lease_until=NULL,lease_token=NULL WHERE job_id=$1 AND lease_token=$2";
    await matchPhase("office_match_save", () => db.query(
      useRequiredCoverage() ? `WITH saved AS (${saveReport} RETURNING job_id,match_version,agent_match,matched_at)
        INSERT INTO job_match_report_history(job_id,match_version,scorecard_revision,report,matched_at)
        SELECT job_id,match_version,(agent_match->>'scorecardRevision')::int,agent_match,matched_at FROM saved
        ON CONFLICT(job_id,match_version) DO NOTHING` : saveReport,
      [job.id, lease, JSON.stringify(output), version, JSON.stringify({ state: "ready", total: fullySupported, matches: legacyMatches })],
    ), config, Boolean(result?.needsReviewCount));
    if (useRequiredCoverage() && !reasoning) {
      setImmediate(() => {
        void enqueueCandidateSearches(db).then(() => processCandidateSearch(db)).catch(() => {
          console.warn("Candidate sourcing will be retried by Candidate Intake.");
        });
      });
    }
    return { reviewed: ranked.length, saved: selection.length, claimedAt };
  } catch (cause) {
    // Release failed leases immediately. A transient database/provider timeout must
    // return the job to queued so the next poll can resume from saved reasoning
    // entries instead of leaving the UI stuck in retrying for eleven minutes.
    await db.query("UPDATE hosted_job_outputs SET lease_until=now(),lease_token=NULL WHERE job_id=$1 AND lease_token=$2", [job.id, lease]);
    console.warn("Confirmed-job matching paused; saved Gemini progress will resume on the next poll.", cause instanceof Error ? cause.message : cause);
    throw new Error("The confirmed-job matching step failed.", { cause });
  }
}

export async function readMatchQueueStatus(db: Database) {
  const folder = activeHostedDriveFolder();
  const { rows } = await db.query<{
    total: number; queued: number; running: number; retrying: number; ready: number; needsScorecard: number;
  }>([
    "WITH library AS (" + librarySQL + "), jobs AS (",
    "SELECT CASE WHEN o.lease_until>now() THEN CASE WHEN o.lease_token IS NULL THEN 'retrying' ELSE 'running' END",
    "WHEN scorecard.revision IS NULL OR o.scorecard_source IS DISTINCT FROM " + jobSignatureSQL + " THEN 'queued'",
    "WHEN jsonb_array_length(scorecard.criteria->'mustHaves')+jsonb_array_length(scorecard.criteria->'niceToHaves')=0 THEN 'needs_scorecard'",
    "WHEN o.agent_match IS NOT NULL AND o.match_version=(" + signatureSQL + ") THEN 'ready' ELSE 'queued' END AS state",
    "FROM records r CROSS JOIN library LEFT JOIN hosted_job_outputs o ON o.job_id=r.id",
    revisionJoin,
    "WHERE " + confirmedMatchJob + ")",
    "SELECT count(*)::int AS total,count(*) FILTER (WHERE state='queued')::int AS queued,",
    "count(*) FILTER (WHERE state='running')::int AS running,count(*) FILTER (WHERE state='retrying')::int AS retrying,",
    "count(*) FILTER (WHERE state='ready')::int AS ready,count(*) FILTER (WHERE state='needs_scorecard')::int AS \"needsScorecard\" FROM jobs",
  ].join("\n"), [folder, matchPrefix(folder)]);
  return rows[0];
}

// Candidate cards use the candidate record as the source of truth for stage.
// Sourcing results remain available as evidence only after moving to Talent.
export const talentSourcedProfilesSQL = `WITH eligible_people AS (
  SELECT person.id, person.data->>'sourceId' AS source_id
  FROM records person
  WHERE person.kind='candidate'
    AND COALESCE(person.data->>'removedByRecruiter','false')<>'true'
    AND (person.data->>'workflowStage'='talent' OR person.data->>'movedToTalent'='true')
    AND COALESCE(person.data->>'workflowStage','')<>'pitch'
), eligible_ids AS (
  SELECT id AS source_id FROM eligible_people
  UNION
  SELECT source_id FROM eligible_people WHERE source_id IS NOT NULL
)
SELECT source_id,profile FROM (
  SELECT DISTINCT ON (c.source_id) c.source_id,c.profile,c.stage,c.updated_at,c.job_id
  FROM candidate_sourcing_results c JOIN records r ON r.id=c.job_id
  JOIN eligible_ids ON eligible_ids.source_id=c.source_id
  WHERE ${confirmedMatchJob}
  ORDER BY c.source_id,(c.stage='confirmed') DESC,c.updated_at DESC,c.job_id
) talent`;

export async function readRankJobStatuses(db: Sql) {
  const folder = activeHostedDriveFolder();
  const { rows } = await db.query([
    "WITH library AS (" + librarySQL + "), talent AS (" + talentSourcedProfilesSQL + ")",
    "SELECT r.id, CASE WHEN o.lease_until > now() THEN CASE WHEN o.lease_token IS NULL THEN 'retrying' ELSE 'running' END",
    "WHEN scorecard.revision IS NULL OR o.scorecard_source IS DISTINCT FROM " + jobSignatureSQL + " THEN 'queued'",
    "WHEN jsonb_array_length(scorecard.criteria->'mustHaves') + jsonb_array_length(scorecard.criteria->'niceToHaves') = 0 THEN 'needs_scorecard'",
    "WHEN o.agent_match->>'scorecardRevision' = scorecard.revision::text AND o.match_version = (" + signatureSQL + ") THEN 'ready'",
    "ELSE 'queued' END AS state,",
    "counts.reviewed AS \"geminiProfiles\", counts.ranked AS \"rankedCount\",",
    "CASE WHEN o.agent_match->>'method' = 'gemini' AND o.agent_match->>'scorecardRevision' = scorecard.revision::text AND starts_with(o.match_version, $2) THEN",
    "COALESCE((o.agent_match->>'recommendedCount')::int, jsonb_array_length(o.agent_match->'matches')) END AS count",
    "FROM records r CROSS JOIN library LEFT JOIN hosted_job_outputs o ON o.job_id = r.id",
    revisionJoin,
    "LEFT JOIN LATERAL (SELECT count(*)::int AS reviewed, count(*) FILTER (WHERE EXISTS (",
    "SELECT 1 FROM jsonb_array_elements(entry.value->'checks') AS check_item",
    "WHERE check_item->>'priority' IN ('must', 'nice') AND (check_item->>'score')::numeric > 0",
    "))::int AS ranked FROM jsonb_each(o.linked_in_reasoning->'entries') entry",
    "JOIN talent ON talent.source_id = entry.key",
    "WHERE o.linked_in_reasoning->>'signature' = " + jobSignatureSQL + " AND o.linked_in_reasoning->>'revision' = scorecard.revision::text",
    ") counts ON true",
    "WHERE " + confirmedMatchJob,
  ].join("\n"), [folder, matchPrefix(folder)]);
  return rows;
}

export async function readAgentMatch(db: Sql, jobId: string, includeLinkedIn = false) {
  const folder = activeHostedDriveFolder();
  const prefix = matchPrefix(folder);
  const { rows } = await db.query([
    "WITH library AS (" + librarySQL + ")",
    "SELECT r.data,library.indexed,o.agent_match,o.matched_at,o.match_version,o.linked_in_reasoning,COALESCE(o.rank_enabled,false) AS rank_enabled," + signatureSQL + " AS version," + jobSignatureSQL + " AS job_signature,",
    "CASE WHEN scorecard.revision IS NOT NULL THEN to_jsonb(scorecard) END AS scorecard,",
    ...(includeLinkedIn ? [
      "COALESCE((SELECT jsonb_agg(to_jsonb(talent) ORDER BY talent.source_id) FROM (" + talentSourcedProfilesSQL + ") talent), '[]'::jsonb) AS sourced_profiles,",
    ] : []),
    "(scorecard.revision IS NULL OR o.scorecard_source IS DISTINCT FROM " + jobSignatureSQL + ") AS pending_scorecard,",
    "CASE WHEN o.lease_until>now() THEN CASE WHEN o.lease_token IS NULL THEN 'retrying' ELSE 'running' END END AS execution",
    "FROM records r CROSS JOIN library LEFT JOIN hosted_job_outputs o ON o.job_id=r.id",
    revisionJoin,
    "WHERE r.id=$3 AND " + confirmedMatchJob,
  ].join("\n"), [folder, prefix, jobId]);
  const row = rows[0];
  if (!row) return;
  const scorecard: NonNullable<Awaited<ReturnType<typeof currentScorecard>>> =
    (row.scorecard === undefined ? await currentScorecard(db, jobId) : row.scorecard) ?? draftJobScorecard(row.data);
  const report = row.match_version?.startsWith(prefix) && row.agent_match?.scorecardRevision === scorecard.revision ? row.agent_match : null;
  const pendingScorecard: boolean = row.pending_scorecard;
  const state = row.execution ?? (pendingScorecard ? "queued" : !scorecard.criteria.mustHaves.length && !scorecard.criteria.niceToHaves.length ? "needs_scorecard"
    : report && row.match_version === row.version ? "ready" : "queued");
  let linkedInCount = 0;
  const geminiProfiles = row.linked_in_reasoning?.entries && typeof row.linked_in_reasoning.entries === "object"
    ? Object.keys(row.linked_in_reasoning.entries).length
    : 0;
  const rankedCount = report?.recommendedCount ?? report?.matches?.length ?? 0;
  let linkedInMatches: ReturnType<typeof assessSourcedProfile>[] | undefined;
  if (includeLinkedIn) {
    const sourced: SourcedProfile[] = row.sourced_profiles ??
      (await db.query<SourcedProfile>(talentSourcedProfilesSQL + " ORDER BY source_id")).rows;
    linkedInCount = sourced.length;
    const ai: LinkedInReasoning | null = row.linked_in_reasoning;
    const criteriaKey = createHash("sha256").update(JSON.stringify(scorecard.criteria)).digest("hex");
    const currentAi = ai && ai.signature === row.job_signature &&
      ((ai.criteriaKey && ai.criteriaKey === criteriaKey) || (!ai.criteriaKey && ai.revision === scorecard.revision))
      ? ai : null;
    linkedInMatches = sourced.map(candidate => {
      const stored = currentAi?.entries[candidate.source_id];
      const checks = stored?.inputKey === reasoningInputKey(linkedInReasoningInput(candidate)) ? stored?.checks : undefined;
      return assessSourcedProfile(candidate, scorecard.criteria, checks?.map(validateGroundedMatchCheck));
    })
      .sort(compareLinkedInAssessments);
  } else if (candidateSourcingAvailable()) {
    linkedInCount = (await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM (" + talentSourcedProfilesSQL + ") eligible",
    )).rows[0].count;
  }
  const searchDetails = linkedInMatches && {
    jobInputs: matchReasoningJobInputs(row.data),
    jobSource: typeof row.data.source === "string" ? row.data.source : null,
    indexedResumes: Number(row.indexed ?? 0),
    linkedInProfiles: linkedInCount,
    geminiProfiles: linkedInMatches.filter(({ assessment }) => assessment.method === "gemini").length,
    geminiEnabled: Boolean(process.env.GEMINI_API_KEY?.trim()),
    resumeMethod: report?.method === "gemini" ? "gemini" as const : null,
  };
  return { jobId, scorecard, pendingScorecard, state, rankEnabled: Boolean(row.rank_enabled), report, indexed: row.indexed, linkedInCount, geminiProfiles, rankedCount, linkedInMatches, searchDetails,
    matchVersion: report ? row.match_version : null, matchedAt: report ? row.matched_at : null };
}

export async function readRankMatch(db: Sql, jobId: string, includeLinkedIn: boolean) {
  const result = await readAgentMatch(db, jobId, includeLinkedIn);
  if (!result) return;

  const eligible = (score: number | null | undefined) => score == null || score > 0;
  const isIncludedLinkedIn = (assessment: { method?: string; overallScore?: number | null }) =>
    assessment.method === "gemini" && (assessment.overallScore ?? 0) > 0;
  const linkedInMatches = result.linkedInMatches?.filter(({ assessment }) => isIncludedLinkedIn(assessment));
  const excludedLinkedInMatches = result.linkedInMatches
    ?.filter(({ assessment }) => !isIncludedLinkedIn(assessment))
    .map((item) => ({
      ...item,
      exclusionReason:
        item.assessment.method !== "gemini"
          ? "Pending Gemini assessment"
          : (item.assessment.overallScore ?? 0) <= 0
            ? "Overall score is 0 / 10"
            : "Excluded by eligibility filter",
    }));
  const storedReport = result.report?.method === "gemini" ? result.report : null;
  let report = null;
  if (storedReport) {
    const matches = storedReport.matches.filter(({ cvScore }: { cvScore?: number | null }) => eligible(cvScore));
    const needsReview = storedReport.needsReview?.filter(({ cvScore }: { cvScore?: number | null }) => eligible(cvScore));
    report = {
      ...storedReport,
      matches,
      ...(needsReview ? { needsReview, needsReviewCount: needsReview.length } : {}),
      ...(storedReport.recommendedCount === undefined ? {} : {
        recommendedCount: storedReport.recommendedCount - (storedReport.matches.length - matches.length),
      }),
    };
  }
  return {
    ...result,
    report,
    linkedInMatches,
    linkedInCount: linkedInMatches?.length ?? result.linkedInCount,
    excludedLinkedInMatches,
    excludedLinkedInCount: excludedLinkedInMatches?.length ?? 0,
  };
}

type SourcedProfile = { source_id: string; profile: CandidateProfile };
type LinkedInReasoning = {
  signature: string;
  revision: number;
  criteriaKey?: string;
  entries: Record<string, { inputKey: string; checks: VerifiedCriterion[] }>;
};

function evidenceCriteria({ mustHaves, niceToHaves }: { mustHaves: string[]; niceToHaves: string[] }) {
  return [
    ...mustHaves.map(criterion => ({ criterion, priority: "must" as const })),
    ...niceToHaves.map(criterion => ({ criterion, priority: "nice" as const })),
  ];
}

function linkedInReasoningInput({ profile }: SourcedProfile) {
  return { sources: linkedInReasoningSections(profile).map(({ text, section }, i) => ({ page: i + 1, section, text })) };
}

export function assessSourcedProfile(candidate: SourcedProfile, criteria: { mustHaves: string[]; niceToHaves: string[] }, reasoned?: VerifiedCriterion[]) {
  const {
    sourceUrl, name, headline, location, photoUrl, skills, openToWork,
    about, coverPhotoUrl, profileSections, followers, connections, verified, languages, evidence,
  } = candidate.profile;
  return { source_id: candidate.source_id, profile: {
    sourceUrl, name, headline, location, photoUrl, skills, openToWork,
    about, coverPhotoUrl, profileSections, followers, connections, verified, languages, evidence,
  },
    assessment: assessLinkedInCandidate(candidate.profile, criteria, reasoned) };
}

export async function automaticMatchOutput(db: Database, jobId: string) {
  const folder = activeHostedDriveFolder();
  return (await db.query(
    "SELECT o.matching,o.matched_at FROM records r LEFT JOIN hosted_job_outputs o ON o.job_id=r.id " +
    "AND ($2::text IS NULL OR left(o.match_version,length($2))=$2) WHERE r.id=$1 AND " + confirmedMatchJob,
    [jobId, folder ? matchPrefix(folder) : null],
  )).rows[0];
}

