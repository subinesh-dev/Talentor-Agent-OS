import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { openDb, migrate } from "../src/db.js";
import { materializeJobLeads, moveJobToVerification, listDiscoveryJobs } from "../src/discovery-jobs.js";
import { candidateSourcingRoutes, initializeCandidateSourcing } from "../src/candidate-sourcing.js";

test("job proposals become record leads and move to Pitch without duplication", async t => {
  const db = await openDb(true);
  t.after(() => db.close());
  await migrate(db);
  await db.query("INSERT INTO discovery_sources(id,provider,board,company_name) VALUES('source','mindcase','board','Company')");
  await db.query("INSERT INTO discovery_proposals(id,source_id,fingerprint,data) VALUES($1,$2,$3,$4)",
    ["job-1", "source", "fingerprint-1", JSON.stringify({title:"Manager",company:"Company",location:"Singapore",sourceUrl:"https://example.com/job"})]);
  await materializeJobLeads(db);
  await materializeJobLeads(db);
  const leads = await listDiscoveryJobs(db, { stage: "discovered" });
  assert.equal(leads.total, 1);
  assert.equal(leads.jobs[0].kind, "record");
  await moveJobToVerification(db, "job-1", {id:"recruiter",role:"recruiter"});
  assert.equal((await listDiscoveryJobs(db, {stage:"discovered"})).total, 0);
  assert.equal((await listDiscoveryJobs(db, {stage:"verification"})).total, 1);
  await db.query("INSERT INTO records(id,kind,data) VALUES($1,'job',$2),($3,'job',$4)", [
    "drive-job-1", JSON.stringify({title:"Drive job", provider:"drive", vacancyConfirmed:true}),
    "drive-job-2", JSON.stringify({title:"Earlier Drive job", provider:"drive", vacancyConfirmed:false}),
  ]);
  const allJobs = await listDiscoveryJobs(db, {stage:"all"});
  assert.equal(allJobs.total, 3);
  assert.deepEqual(Object.fromEntries(allJobs.jobs.map(job => [job.id, job.stage])), {
    "job-1":"verification",
    "drive-job-1":"confirmed",
    "drive-job-2":"discovered",
  });
});

test("candidate stages persist on the existing record and preserve its fields", async t => {
  const db = await openDb(true);
  t.after(() => db.close());
  await migrate(db);
  await initializeCandidateSourcing(db);
  await db.query("INSERT INTO records(id,kind,data) VALUES($1,'candidate',$2)", ["candidate-1",JSON.stringify({name:"Candidate",source:"linkedin",profileUrl:"https://linkedin.com/in/candidate",email:"candidate@example.test"})]);
  await db.query("INSERT INTO records(id,kind,data) VALUES($1,'candidate',$2)", ["drive-1",JSON.stringify({name:"Drive Candidate",source:"private_drive"})]);
  const app = express();
  app.use(express.json());
  app.use((_req,res,next) => { res.locals.user={id:"recruiter",role:"recruiter"}; next(); });
  candidateSourcingRoutes(app, db);
  const server = app.listen(0,"127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/candidate-records/candidate-1/stage`;
  const move = (stage: string) => fetch(url, {method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({stage})});
  assert.equal((await move("pitch")).status, 200);
  assert.equal((await move("talent")).status, 200);
  const row = (await db.query("SELECT data FROM records WHERE id='candidate-1'")).rows[0].data;
  assert.equal(row.workflowStage, "talent");
  assert.equal(row.movedToTalent, true);
  assert.equal(row.email, "candidate@example.test");
  const drive = await fetch(`http://127.0.0.1:${address.port}/api/candidate-records/drive-1/stage`, {method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({stage:"pitch"})});
  assert.equal(drive.status, 409);
});
