import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, migrate } from "../src/db.js";
import { addSource, configureMonitor, discoveryTick } from "../src/discovery.js";
import { discoveryMetrics, recordSourceRequest } from "../src/discovery-metrics.js";
import { fetchPublicBoard } from "../src/sources.js";
import { createApp } from "../src/app.js";
import { tokenHash } from "../src/auth.js";

test("metrics report unique staged jobs and actual outbound source requests", async () => {
  const db = await openDb(true);
  await migrate(db);
  const originalFetch = globalThis.fetch;
  try {
    const user = {id:"metrics-test",role:"recruiter"};
    await addSource(db,{provider:"lever",board:"example",companyName:"Example"},user);
    await configureMonitor(db,{enabled:true,intervalMinutes:15},user);
    globalThis.fetch = (async () => new Response(JSON.stringify([{text:"Accountant",hostedUrl:"https://jobs.lever.co/example/123",categories:{location:"Singapore"},descriptionPlain:"Public job"}]),{status:200})) as typeof fetch;
    await discoveryTick(db);
    let metrics = await discoveryMetrics(db);
    assert.equal(metrics.days.at(-1)!.jobs,1);
    assert.equal(metrics.days.at(-1)!.requests,1);
    assert.equal(metrics.days[0].requests,null);
    assert.deepEqual(metrics.counts,{discovered:1,pending:0,confirmed:0});
    await db.query("INSERT INTO records(id,kind,data) VALUES('metric-job-1','job',$1),('metric-job-2','job',$2)", [JSON.stringify({vacancyConfirmed:false}),JSON.stringify({vacancyConfirmed:true})]);
    assert.deepEqual((await discoveryMetrics(db)).counts,{discovered:2,pending:0,confirmed:1});
    await db.query(`UPDATE records SET data=data || '{"workflowStage":"verification"}'::jsonb WHERE id='metric-job-1'`);
    assert.deepEqual((await discoveryMetrics(db)).counts,{discovered:1,pending:1,confirmed:1});
    await db.query("UPDATE discovery_proposals SET status='approved'");
    assert.equal((await discoveryMetrics(db)).counts.pending,1);
    await db.query("UPDATE discovery_sources SET next_run_at=now()");
    await discoveryTick(db);
    metrics = await discoveryMetrics(db);
    assert.equal(metrics.days.at(-1)!.jobs,1, "repeat imports do not inflate unique jobs");
    assert.equal(metrics.days.at(-1)!.requests,2);
    globalThis.fetch = (async () => { throw new Error("offline"); }) as typeof fetch;
    await assert.rejects(fetchPublicBoard({provider:"lever",board:"example"}, () => recordSourceRequest(db,"lever")));
    assert.equal((await discoveryMetrics(db)).days.at(-1)!.requests,3, "failed HTTP attempts are counted");
    const countBefore = (await discoveryMetrics(db)).days.at(-1)!.requests;
    const previousKey=process.env.JSEARCH_API_KEY, previousRapid=process.env.RAPIDAPI_KEY;
    delete process.env.JSEARCH_API_KEY; delete process.env.RAPIDAPI_KEY;
    try { await assert.rejects(fetchPublicBoard({provider:"jsearch",board:"jobs"}, () => recordSourceRequest(db,"jsearch"))); }
    finally { if(previousKey !== undefined) process.env.JSEARCH_API_KEY=previousKey; if(previousRapid !== undefined) process.env.RAPIDAPI_KEY=previousRapid; }
    assert.equal((await discoveryMetrics(db)).days.at(-1)!.requests,countBefore, "missing credentials do not count as network calls");
  } finally { globalThis.fetch = originalFetch; await db.close(); }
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
