import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { openDb } from "../src/db.js";
import { indexHostedResume } from "../src/hosted-resumes.js";
import { recruiterWorkspaceRoutes } from "../src/recruiter-workspace.js";

test("operations combines jobs, matching freshness and scoped résumé indexing", async (t) => {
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
  const app = express();
  app.use((req, res, next) => {
    res.locals.user = { role: req.headers["x-role"] ?? "recruiter" };
    next();
  });
  recruiterWorkspaceRoutes(app, db);
  app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status ?? 500).json({ error: err.message });
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  });
  await once(server, "listening");
  for (const statement of [
    "CREATE TABLE records(id text PRIMARY KEY,kind text,data jsonb,fingerprint text,created_at timestamptz DEFAULT now())",
    "CREATE TABLE discovery_sources(id text PRIMARY KEY,provider text)",
    "CREATE TABLE discovery_proposals(id text,source_id text,data jsonb,retrieved_at timestamptz,fingerprint text,record_id text,status text,agency_restriction_status text,agency_restriction_evidence text,is_reposted boolean)",
    "CREATE TABLE hosted_job_outputs(job_id text PRIMARY KEY,lease_token text,lease_until timestamptz,scorecard_source text,agent_match jsonb,match_version text)",
    "CREATE TABLE job_match_scorecards(job_id text,revision int,criteria jsonb)",
    "CREATE TABLE private_resumes(id text PRIMARY KEY,bytes bytea,created_at timestamptz DEFAULT now())",
    "CREATE TABLE hosted_drive_import(resume_id text,candidate_id text)",
    "CREATE TABLE hosted_resume_ingest(resume_id text PRIMARY KEY,resume_hash text,state text,lease_token text,lease_until timestamptz)",
    "CREATE TABLE indexed_resume(hash text,indexed_at timestamptz)",
    "CREATE TABLE resume_chunk(resume_hash text)",
  ]) await db.query(statement);
  const record = (id: string, kind: string, data: object) =>
    db.query("INSERT INTO records(id,kind,data) VALUES($1,$2,$3)", [id, kind, JSON.stringify(data)]);
  await record("found", "job", {});
  await record("verify", "job", { workflowStage: "verification" });
  await record("removed", "job", { vacancyConfirmed: true, removedByRecruiter: true });
  for (const id of ["queued", "running", "retrying", "needs", "ready", "stale"]) {
    await record(id, "job", { vacancyConfirmed: true, title: id });
    if (id === "queued") continue;
    await db.query("INSERT INTO job_match_scorecards VALUES($1,1,$2)", [
      id, JSON.stringify({ mustHaves: id === "needs" ? [] : ["SQL"], niceToHaves: [] }),
    ]);
    await db.query(`
      INSERT INTO hosted_job_outputs(job_id,lease_token,lease_until,scorecard_source,agent_match,match_version)
      SELECT id,CASE WHEN id='running' THEN 'claimed' END,
        CASE WHEN id IN ('running','retrying') THEN now()+interval '1 hour' END,
        md5(jsonb_build_array(data->'title',data->'requirements',data->'description')::text),
        '{}'::jsonb,
        CASE WHEN id='ready' THEN 'evidence-v12:sample-library:required-coverage-v1:' ||
          md5(jsonb_build_array(data->'title',data->'requirements',data->'description')::text) || ':1:0::' || md5('')
          ELSE 'old-version' END
      FROM records WHERE id=$1
    `, [id]);
  }
  for (const [resumeId, folder] of [["bad-one", "sample-library"], ["bad-two", "sample-library"], ["foreign", "other-library"]]) {
    const candidateId = resumeId + "-candidate";
    await record(candidateId, "candidate", {});
    await record(resumeId, "resume", { candidateId, sourceDriveFolderId: folder, type: "text" });
    await db.query("INSERT INTO private_resumes(id,bytes) VALUES($1,$2)", [resumeId, Buffer.alloc(0)]);
    await db.query("INSERT INTO hosted_drive_import VALUES($1,$2)", [resumeId, candidateId]);
  }
  const address = server.address();
  assert(address && typeof address === "object");
  const get = (role = "recruiter") => fetch("http://127.0.0.1:" + address.port + "/api/workspace/operations", {
    headers: { "x-role": role },
  });
  assert.equal((await get("client")).status, 403);
  const response = await get();
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), {
    jobs: { discovered: 1, verification: 1, confirmed: 6 },
    match: { total: 6, queued: 2, running: 1, retrying: 1, ready: 1, needsScorecard: 1 },
    talent: { indexed: 0, pending: 2, unreadable: 0, linkedinSearchEnabled: false },
  });

  assert.equal(await indexHostedResume(db), "unreadable");
  assert.equal(await indexHostedResume(db), "unreadable");
  assert.equal(await indexHostedResume(db), "idle");
  assert.deepEqual((await (await get()).json()).talent,
    { indexed: 0, pending: 0, unreadable: 2, linkedinSearchEnabled: false });
});
