import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, migrate } from "../src/db.js";
import { addSource, configureMonitor, discoveryTick } from "../src/discovery.js";
import { discoveryMetrics, recordSourceRequest } from "../src/discovery-metrics.js";
import { fetchPublicBoard } from "../src/sources.js";
import { createApp } from "../src/app.js";
import { tokenHash } from "../src/auth.js";

test("Mindcase metrics exclude retired, rejected and deleted jobs and count a saved job once", async () => {
 const db=await openDb(true);await migrate(db);try{
 await db.query("INSERT INTO discovery_sources(id,provider,board,company_name) VALUES('m','mindcase','jobs','Mindcase'),('a','ashby','example','Example')");
 await db.query("INSERT INTO discovery_proposals(id,source_id,fingerprint,data,status) VALUES('p1','m','f1','{}','pending'),('p2','m','f2','{}','pending'),('old','a','f3','{}','pending'),('reject','m','f4','{}','rejected')");
 await recordSourceRequest(db,'mindcase');await recordSourceRequest(db,'mindcase');await recordSourceRequest(db,'ashby');await recordSourceRequest(db,'jsearch');
 let metrics=await discoveryMetrics(db);assert.equal(metrics.days.at(-1)!.jobs,2);assert.equal(metrics.days.at(-1)!.requests,2);assert.deepEqual(metrics.counts,{discovered:2,pending:0,confirmed:0});
 await db.query(`INSERT INTO records(id,kind,fingerprint,data) VALUES('r1','job','f1','{"provider":"mindcase","discoveryProposalId":"p1","workflowStage":"verification"}'),('r2','job','f5','{"provider":"mindcase","vacancyConfirmed":true}'),('retired','job','f6','{"provider":"jsearch"}')`);
 metrics=await discoveryMetrics(db);assert.deepEqual(metrics.counts,{discovered:1,pending:1,confirmed:1});assert.equal(metrics.days.at(-1)!.jobs,3);
 await db.query("DELETE FROM discovery_proposals WHERE id='p2'");metrics=await discoveryMetrics(db);assert.equal(metrics.counts.discovered,0);assert.equal(metrics.days.at(-1)!.jobs,2);assert.equal(metrics.days.at(-1)!.requests,2);
 }finally{await db.close();}
});
test("dashboard metrics are limited to recruiter sessions", async () => {
  const db=await openDb(true); await migrate(db);
  await db.query("INSERT INTO users(id,name,email,password_hash,role) VALUES('metric-r','Test','metric-r@example.invalid','unused','recruiter'),('metric-c','Test','metric-c@example.invalid','unused','client')");
  for (const [token,id] of [["metric-reviewer","metric-r"],["metric-client","metric-c"]]) await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",[tokenHash(token),id]);
  const server=createApp(db).listen(0,"127.0.0.1"); await new Promise<void>(resolve=>server.once("listening",resolve));
  const url=`http://127.0.0.1:${(server.address() as any).port}/api/discovery/metrics`;
  try {
    assert.equal((await fetch(url)).status,401);
    assert.equal((await fetch(url,{headers:{cookie:"talentor_session=metric-client"}})).status,403);
    const response=await fetch(url,{headers:{cookie:"talentor_session=metric-reviewer"}});
    assert.equal(response.status,200);
    const body=await response.json() as any;
    assert.equal(body.days.length,14);
    assert.equal(body.timezone,"UTC");
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));await db.close();}
});
