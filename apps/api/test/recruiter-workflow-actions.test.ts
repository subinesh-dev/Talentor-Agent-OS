import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { openDb } from "../src/db.js";
import { readAgentMatch } from "../src/hosted-job-outputs.js";
import { initializeRecruiterWorkflowActions, recruiterWorkflowActionRoutes } from "../src/recruiter-workflow-actions.js";

test("recruiters can schedule follow-ups, flag exact evidence, and rediscover previously assessed candidates", async t => {
  for (const [key, value] of Object.entries({
    TALENTOR_AGENT_SERVER: "true",
    TALENTOR_IMMEDIATE_MATCH_DEV: "true",
    TALENTOR_HOSTED_DRIVE_SCOPE_ACTIVE_FOLDER: "true",
    TALENTOR_HOSTED_DRIVE_FOLDER_ID: "sample-library",
    TALENTOR_LINKEDIN_SOURCING_DEV: "false",
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const db = await openDb(true);
  t.after(() => db.close());
  for (const statement of [
    "CREATE TABLE records(id text PRIMARY KEY,kind text,data jsonb,created_at timestamptz DEFAULT now())",
    "CREATE TABLE activity(actor text,action text,entity_id text,detail text)",
    "CREATE TABLE hosted_job_outputs(job_id text PRIMARY KEY,lease_token text,lease_until timestamptz,scorecard_source text,agent_match jsonb,match_version text,matched_at timestamptz)",
    "CREATE TABLE job_match_scorecards(job_id text,revision int,criteria jsonb,origin text,created_at timestamptz DEFAULT now())",
    "CREATE TABLE job_match_report_history(job_id text,matched_at timestamptz,report jsonb)",
    "CREATE TABLE job_shortlist(job_id text,resume_hash text,stage text,updated_at timestamptz DEFAULT now())",
    "CREATE TABLE hosted_drive_import(resume_id text)",
    "CREATE TABLE hosted_resume_ingest(resume_id text,resume_hash text,state text)",
    "CREATE TABLE indexed_resume(hash text,indexed_at timestamptz)",
  ]) await db.query(statement);
  await initializeRecruiterWorkflowActions(db);
  await initializeRecruiterWorkflowActions(db);

  const record = (id: string, data: object) => db.query(
    "INSERT INTO records(id,kind,data) VALUES($1,'job',$2)", [id, JSON.stringify(data)],
  );
  await record("verify", { workflowStage: "verification", title: "Verify vacancy" });
  await record("current", { vacancyConfirmed: true, title: "Current vacancy" });
  await record("previous", { vacancyConfirmed: true, title: "Previous vacancy", company: "Example" });
  await record("retired", { vacancyConfirmed: true, removedByRecruiter: true, title: "Retired vacancy" });
  const makeCandidate = (name: string, char: string) => ({
    resumeHash: char.repeat(64), candidateName: name,
    coverage: { required: 1, supportedRequired: 1, preferred: 0, supportedPreferred: 0 },
    criteria: [{ criterion: "SQL", verdict: "supported" }],
  });
  const candidate = makeCandidate("Alex", "a");
  const alreadyShortlisted = makeCandidate("Casey", "b");
  const noHistory = makeCandidate("Riley", "c");
  const report = { scorecardRevision: 1, matches: [candidate, alreadyShortlisted, noHistory], needsReview: [] };
  const criteria = JSON.stringify({ mustHaves: ["SQL"], niceToHaves: [] });
  await db.query("INSERT INTO job_match_scorecards(job_id,revision,criteria,origin) VALUES('current',1,$1,'job')", [criteria]);
  await db.query(`
    INSERT INTO hosted_job_outputs(job_id,scorecard_source,agent_match,match_version,matched_at)
    SELECT id,md5(jsonb_build_array(data->'title',data->'requirements',data->'description')::text),$1,
      'evidence-v12:sample-library:required-coverage-v1:' ||
      md5(jsonb_build_array(data->'title',data->'requirements',data->'description')::text) || ':1:0::' || md5(''), now()
    FROM records WHERE id='current'
  `, [JSON.stringify(report)]);
  await db.query(`INSERT INTO job_match_report_history VALUES
    ('previous',now()-interval '2 days',$1),('previous',now()-interval '1 day',$2),('retired',now(),$3)`,
    [
      JSON.stringify({ matches: [candidate] }),
      JSON.stringify({ needsReview: [candidate, alreadyShortlisted] }),
      JSON.stringify({ matches: [noHistory] }),
    ]);
  await db.query("INSERT INTO job_shortlist(job_id,resume_hash,stage) VALUES('previous',$1,'interview'),('current',$2,'shortlisted')",
    [candidate.resumeHash, alreadyShortlisted.resumeHash]);

  const match = await readAgentMatch(db, "current");
  assert.equal(match?.state, "ready");
  assert(match?.matchVersion);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.user = { id: "recruiter-1", role: req.headers["x-role"] ?? "recruiter" };
    next();
  });
  recruiterWorkflowActionRoutes(app, db);
  app.use((error: Error & { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error.status ?? 500).json({ error: error.message });
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const request = (route: string, method = "GET", body?: object, role = "recruiter") =>
    fetch("http://127.0.0.1:" + address.port + "/api/jobs/" + route, {
      method, headers: { "content-type": "application/json", "x-role": role },
      body: body ? JSON.stringify(body) : undefined,
    });
  const json = async (response: Response, expected: number) => {
    assert.equal(response.status, expected, await response.clone().text());
    return response.json();
  };

  assert.equal((await request("verification-follow-ups", "GET", undefined, "client")).status, 403);
  assert.equal((await json(await request("verification-follow-ups"), 200)).jobs[0].revision, null);
  const initial = { revision: 0, dueAt: "2020-01-01T12:00:00Z", note: "Confirm vacancy is still open" };
  const followUp = await json(await request("verify/verification-follow-up", "PUT", initial), 200);
  assert.equal(followUp.revision, 1);
  assert.equal(followUp.due, true);
  assert.equal((await request("verify/verification-follow-up", "PUT", initial)).status, 409);
  assert.equal((await request("current/verification-follow-up", "PUT", initial)).status, 409);
  const completed = await json(await request("verify/verification-follow-up", "PUT", { ...initial, revision: 1, status: "completed" }), 200);
  assert.equal(completed.due, false);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM activity")).rows[0].count, 2);

  const feedback = {
    requestId: randomUUID(), matchVersion: match.matchVersion, resumeHash: candidate.resumeHash,
    criterion: "SQL", category: "wrong_source", note: "The cited line describes a different project.",
  };
  const feedbackPath = "current/match-evidence-feedback";
  await json(await request(feedbackPath, "POST", feedback), 201);
  await json(await request(feedbackPath, "POST", feedback), 200);
  assert.equal((await request(feedbackPath, "POST", { ...feedback, note: "Changed note" })).status, 409);
  assert.equal((await request(feedbackPath, "POST", { ...feedback, requestId: randomUUID(), criterion: "Not assessed" })).status, 422);
  const history = await json(await request(feedbackPath), 200);
  assert.equal(history.feedback.length, 1);
  assert.equal(history.feedback[0].originalVerdict, "supported");
  assert.equal(history.feedback[0].scorecardRevision, 1);
  assert.equal(history.feedback[0].matchVersion, match.matchVersion);

  const rediscovery = await json(await request("current/talent-rediscovery"), 200);
  assert.equal(rediscovery.state, "ready");
  assert.equal(rediscovery.candidates.length, 1);
  assert.equal(rediscovery.candidates[0].candidateName, "Alex");
  assert.equal(rediscovery.candidates[0].previousJobs[0].jobId, "previous");
  assert.equal(rediscovery.candidates[0].previousJobs[0].shortlistStage, "interview");
  assert.equal(rediscovery.candidates[0].previousJobs[0].recommended, false);

  await db.query("INSERT INTO job_match_scorecards(job_id,revision,criteria,origin) VALUES('current',2,$1,'recruiter')", [criteria]);
  assert.equal((await request(feedbackPath, "POST", { ...feedback, requestId: randomUUID() })).status, 409);
  assert.deepEqual(await json(await request("current/talent-rediscovery"), 200),
    { state: "queued", matchVersion: null, candidates: [] });
  assert.equal((await json(await request(feedbackPath), 200)).feedback.length, 1);
  process.env.TALENTOR_IMMEDIATE_MATCH_DEV = "false";
  assert.equal((await request("verification-follow-ups")).status, 404);
});
