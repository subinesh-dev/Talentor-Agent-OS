import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { openDb, migrate } from "../src/db.js";
import { addSource, discoveryTick, discoveryRoutes } from "../src/discovery.js";
import { fetchPublicBoard } from "../src/sources.js";
import { fetchMindcaseJobs, normalizeMindcaseJobs, type MindcaseRun } from "../src/providers/mindcase.js";

const user = { id: "mindcase-test", role: "recruiter" };
const row = (id = 1) => ({jobId: String(id), jobUrl: `https://www.linkedin.com/jobs/view/${id}/`,jobTitle:"Accountant",companyName:"Synthetic Employer",country:"Singapore",description:"Send your resume to careers@example.com",recruiterName:"Synthetic Recruiter",recruiterUrl:"https://www.linkedin.com/in/synthetic-recruiter/"});
function run(): MindcaseRun { return {idempotencyKey:"test-run-key", params:{jobTitles:"accountant",locations:"Singapore",maxResults:3,postedLimit:"month"},createdAt:new Date().toISOString(),checkpoint:async()=>{}}; }
async function fixture() {const db=await openDb(true);await migrate(db);const {id}=await addSource(db,{provider:"mindcase",board:"accounting"},user);return {db,id};}
async function mocked(fn: () => Promise<void>) {
 const original=globalThis.fetch;const key=process.env.MINDCASE_API_KEY,enabled=process.env.MINDCASE_JOB_SEARCH_ENABLED;
 process.env.MINDCASE_API_KEY="synthetic-secret";process.env.MINDCASE_JOB_SEARCH_ENABLED="true";
 try {await fn();} finally {globalThis.fetch=original;if(key===undefined)delete process.env.MINDCASE_API_KEY;else process.env.MINDCASE_API_KEY=key;if(enabled===undefined)delete process.env.MINDCASE_JOB_SEARCH_ENABLED;else process.env.MINDCASE_JOB_SEARCH_ENABLED=enabled;}
}
test("Mindcase normalizes recruiter evidence without inventing phone details and filters invalid/non-Singapore jobs",()=>{
 const result=normalizeMindcaseJobs([row(),{...row(2),country:"United States"},{...row(3),jobUrl:"http://unsafe.test"}],3);
 assert.equal(result.proposals.length,1);assert.equal(result.skipped,1);assert.equal(result.invalid,1);
 const job=result.proposals[0];assert.equal(job.contactName,"Synthetic Recruiter");assert.equal(job.contactEmail,"careers@example.com");assert.equal(job.contactPhone,undefined);
 assert.equal(job.contacts[0].verificationStatus,"provider_reported");assert.equal(job.contactEvidenceUrl,job.sourceUrl);
});
test("Mindcase sends only documented params and persists a run before requesting it",async()=>mocked(async()=>{
 const {db,id}=await fixture();let calls=0;
 try {
 globalThis.fetch=async(url,init)=>{calls++;assert.match(String(url),/^https:\/\/api.mindcase.co\/v1\/data\/linkedin\/jobs\/run/);assert.equal(init?.method,"POST");
  const saved=(await db.query("SELECT * FROM mindcase_runs WHERE source_id=$1",[id])).rows[0];assert.equal((init?.headers as any)["Idempotency-Key"],saved.idempotency_key);
  assert.deepEqual(JSON.parse(String(init?.body)),{params:{jobTitles:"accounting",locations:"Singapore",maxResults:3,postedLimit:"month"}});
  return Response.json({job_id:"remote-1",status:"completed",data:[row(1),row(2),row(3)]});};
 await discoveryTick(db,fetchPublicBoard,true,3,false,user.id,id);
 assert.equal(calls,1);assert.equal((await db.query("SELECT * FROM discovery_proposals")).rows.length,3);
 assert.equal((await db.query("SELECT * FROM records")).rows.length,0);
 assert.equal((await db.query("SELECT state FROM mindcase_runs")).rows[0].state,"completed");
 await discoveryTick(db,fetchPublicBoard,true,3,false,user.id,id);
 assert.equal((await db.query("SELECT * FROM discovery_proposals")).rows.length,3);
 assert.equal((await db.query("SELECT last_summary FROM discovery_sources WHERE id=$1",[id])).rows[0].last_summary.duplicates,3);
 }finally{await db.close();}
}));
test("pending provider runs resume by saved ID across worker invocations without a second POST",async()=>mocked(async()=>{
 const {db,id}=await fixture();let posts=0,gets=0;
 try {
 globalThis.fetch=async(_url,init)=>{if(init?.method==="POST"){posts++;return Response.json({job_id:"pending-1",status:"running"});}gets++;return Response.json({job_id:"pending-1",status:"completed",data:[row()]});};
 await discoveryTick(db,fetchPublicBoard,true,3,false,user.id,id);
 assert.equal((await db.query("SELECT last_summary FROM discovery_sources WHERE id=$1",[id])).rows[0].last_summary.pending,true);
 await discoveryTick(db,fetchPublicBoard,true,20,false,user.id,id);
 assert.equal(posts,1);assert.equal(gets,1);assert.equal((await db.query("SELECT * FROM discovery_proposals")).rows.length,1);
 assert.equal((await db.query("SELECT params FROM mindcase_runs")).rows[0].params.maxResults,3);
 }finally{await db.close();}
}));
test("uncertain POST reuses the same idempotency key, while an expired uncertain run cannot start again",async()=>mocked(async()=>{
 const {db,id}=await fixture();const keys:string[]=[];
 try {
 globalThis.fetch=async(_u,init)=>{keys.push((init?.headers as any)["Idempotency-Key"]);throw new Error("synthetic-secret transport text");};
 await assert.rejects(discoveryTick(db,fetchPublicBoard,true,3,false,user.id,id),/connection interrupted/);
 await assert.rejects(discoveryTick(db,fetchPublicBoard,true,3,false,user.id,id),/connection interrupted/);
 assert.equal(keys[0],keys[1]);
 await db.query("UPDATE mindcase_runs SET created_at=now()-interval '25 hours'");
 await assert.rejects(discoveryTick(db,fetchPublicBoard,true,3,false,user.id,id),/safe retry window/);assert.equal(keys.length,2);
 const text=JSON.stringify((await db.query("SELECT last_error,last_summary FROM discovery_sources")).rows);assert.ok(!text.includes("synthetic-secret"));
 }finally{await db.close();}
}));
test("disabled scans, terminal failures, malformed responses and balance/rate errors never look like zero-job success",async()=>mocked(async()=>{
 let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({status:"completed",data:[]});};
 process.env.MINDCASE_JOB_SEARCH_ENABLED="false";
 await assert.rejects(fetchMindcaseJobs(run()),/disabled/);assert.equal(calls,0);process.env.MINDCASE_JOB_SEARCH_ENABLED="true";
 for(const status of [401,402,429,422,500]){globalThis.fetch=async()=>new Response("synthetic-secret",{status});await assert.rejects(fetchMindcaseJobs(run()),e=>e instanceof Error&&e.message.startsWith("Mindcase")&&!e.message.includes("synthetic-secret"));}
 for(const body of [{status:"completed"},{status:"failed",error:"synthetic-secret"},{status:"rejected_balance"},{status:"cancelled"},{data:[]}]){globalThis.fetch=async()=>Response.json(body);await assert.rejects(fetchMindcaseJobs(run()),/^Error: Mindcase/);}
}));
test("scheduled ticks cannot start paid Mindcase runs, and recruiter permissions are enforced",async()=>{
 const {db,id}=await fixture();let calls=0;
 try{await db.query("UPDATE discovery_monitor SET enabled=true");await discoveryTick(db,async()=>{calls++;throw Error("should not run");});assert.equal(calls,0);
 await assert.rejects(addSource(db,{provider:"mindcase",board:"finance"},{id:"client",role:"client"}));
 await assert.rejects(addSource(db,{provider:"mindcase",board:"finance",searchMode:"company_jobs"},user),/Broad jobs/);
 }finally{await db.close();}
});
test("scan HTTP route forwards the selected count instead of silently capping it at one",async()=>mocked(async()=>{
 const {db,id}=await fixture();const app=express();app.use(express.json());app.use((_req,res,next)=>{res.locals.user=user;next();});discoveryRoutes(app,db);
 const server=app.listen(0,"127.0.0.1");await once(server,"listening");const port=(server.address() as any).port;const native=globalThis.fetch;
 try{let requested=0;globalThis.fetch=async(url,init)=>{if(String(url).startsWith("http://127.0.0.1:"))return native(url,init);requested=JSON.parse(String(init?.body)).params.maxResults;return Response.json({job_id:"route-test",status:"completed",data:[row()]});};
 const res=await fetch(`http://127.0.0.1:${port}/api/discovery/sources/${id}/scan`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({maxJobs:20})});assert.equal(res.status,200);assert.equal(requested,20);assert.equal((await res.json() as any).summary.staged,1);
 }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));await db.close();}
}));
