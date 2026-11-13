import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {openDb,migrate} from "../src/db.js";
import {addSource,discoveryTick} from "../src/discovery.js";
import {discoveryChatTick,enqueueDiscoveryChat} from "../src/discovery-chat.js";
import {fetchPublicBoard} from "../src/sources.js";
import {discoveryCapabilities,validateSearchPlan} from "../src/discovery-planner.js";
import {mantiksPreviewBody} from "../src/providers/mantiks/discovery.js";
import {fetchMantiksCompanyJobs} from "../src/providers/mantiks/company-jobs.js";
const user={id:"mantiks-normal-test",role:"recruiter"};
const rows=(n=15)=>Array.from({length:n},(_,i)=>({job:{id:`job_${i+1}`,job_title:"Accountant",job_url:`https://example.com/jobs/${i+1}`,location:{country:"Singapore"}},company:{name:"Synthetic Employer"}}));
const detail=(n:number)=>({id:`job_${n}`,job_title:"Accountant",job_url:`https://example.com/jobs/${n}`,location:{country:"Singapore"},company:{name:"Synthetic Employer"},description:"Send your application to hiring@example.com",contract_types:["permanent"]});
const plan={reply:"Search up to ten jobs with Mantiks.",clarification:false,searches:[{provider:"mantiks",keyword:"accounting",location:"Singapore",maxJobs:10,companyDomain:"",searchId:"",windowDays:30}]};
async function dbFixture(){const db=await openDb(true);await migrate(db);return db;}
async function mocked(fn:()=>Promise<void>){const fetch=globalThis.fetch,key=process.env.MANTIKS_API_KEY,cap=process.env.MANTIKS_MAX_DETAILS_PER_SCAN;process.env.MANTIKS_API_KEY="synthetic-mantiks-secret";process.env.MANTIKS_MAX_DETAILS_PER_SCAN="50";try{await fn();}finally{globalThis.fetch=fetch;if(key===undefined)delete process.env.MANTIKS_API_KEY;else process.env.MANTIKS_API_KEY=key;if(cap===undefined)delete process.env.MANTIKS_MAX_DETAILS_PER_SCAN;else process.env.MANTIKS_MAX_DETAILS_PER_SCAN=cap;}}
test("Mantiks supports ten requested jobs and a generic jobs query sends no title restriction",async()=>mocked(async()=>{
 assert.equal(discoveryCapabilities().find(c=>c.provider==="mantiks")?.maxJobs,50);
 assert.equal(validateSearchPlan(plan,"Find 10 jobs using Mantiks").searches[0].maxJobs,10);
 assert.deepEqual(mantiksPreviewBody({provider:"mantiks",board:"chat-generated",searchKeyword:"jobs"}).job.job_title_include,[]);
 assert.deepEqual(mantiksPreviewBody({provider:"mantiks",board:"chat-generated",searchKeyword:"accounting"}).job.job_title_include,["accounting"]);
}));
test("ten distinct Mantiks IDs with identical title/company are imported once, with exact request budgets and logs",async()=>mocked(async()=>{
 const db=await dbFixture();try{const {id}=await enqueueDiscoveryChat(db,{message:"Find 10 accounting jobs in Singapore using Mantiks",clientKey:randomUUID()},user);let previews=0,details=0;
 globalThis.fetch=async(url)=>{if(String(url).endsWith("/preview")){previews++;return Response.json(rows());}details++;const n=Number(String(url).match(/job_(\d+)$/)?.[1]);
 const lease=(await db.query("SELECT lease_until FROM discovery_chat_runs WHERE id=$1",[id])).rows[0].lease_until;assert.ok(new Date(lease).getTime()-Date.now()>100000);return Response.json(detail(n));};
 await discoveryChatTick(db,async()=>({plan:plan as any}));
 assert.equal(details,10);assert.equal(previews,1);assert.equal((await db.query("SELECT * FROM discovery_proposals")).rows.length,10);
 const run=(await db.query("SELECT status,reply FROM discovery_chat_runs WHERE id=$1",[id])).rows[0];assert.equal(run.status,"completed");assert.match(run.reply,/10 new jobs/);
 const events=(await db.query("SELECT * FROM discovery_chat_events WHERE provider='mantiks' AND kind='request'")).rows;assert.equal(events.length,11);
 assert.ok(!JSON.stringify(events).includes("synthetic-mantiks-secret"));
 }finally{await db.close();}
}));
test("known jobs are skipped before paid details and a second scan advances to different IDs",async()=>mocked(async()=>{
 const db=await dbFixture();try{const {id}=await addSource(db,{provider:"mantiks",board:"accounting"},user);const fetched:number[]=[];
 globalThis.fetch=async(url)=>{if(String(url).endsWith("/preview"))return Response.json(rows(25));const n=Number(String(url).match(/job_(\d+)$/)?.[1]);fetched.push(n);return Response.json(detail(n));};
 await discoveryTick(db,fetchPublicBoard,true,10,false,user.id,id);await discoveryTick(db,fetchPublicBoard,true,10,false,user.id,id);
 assert.equal(fetched.length,20);assert.equal(new Set(fetched).size,20);assert.equal((await db.query("SELECT * FROM discovery_proposals")).rows.length,20);
 }finally{await db.close();}
}));
test("restart resumes Mantiks partial scans within the original budget and never repeats an uncertain detail",async()=>mocked(async()=>{
 const db=await dbFixture();try{const {id}=await enqueueDiscoveryChat(db,{message:"Find 10 accounting jobs using Mantiks",clientKey:randomUUID()},user);const source=randomUUID();
 await db.query("UPDATE discovery_chat_runs SET plan=$2,status='running' WHERE id=$1",[id,JSON.stringify(plan)]);
 await db.query("INSERT INTO discovery_sources(id,provider,board,company_name,search_keyword,provider_config) VALUES($1,'mantiks',$2,'Synthetic','accounting',$3)",[source,`chat-${id}`,JSON.stringify({chatRunId:id})]);
 await db.query("INSERT INTO discovery_chat_requests(id,run_id,position,provider,source_id,status) VALUES($1,$2,0,'mantiks',$3,'running')",[randomUUID(),id,source]);
 await db.query("INSERT INTO mantiks_seen_jobs(job_id,state,source_id,scan_key) VALUES('job_1','attempted',$1,$2)",[source,id]);
 const fetched:number[]=[];globalThis.fetch=async(url)=>{if(String(url).endsWith("/preview"))return Response.json(rows());const n=Number(String(url).match(/job_(\d+)$/)?.[1]);fetched.push(n);return Response.json(detail(n));};
 await discoveryChatTick(db,async()=>{throw Error("must not plan again");});
 assert.equal(fetched.length,9);assert.ok(!fetched.includes(1));assert.equal((await db.query("SELECT * FROM mantiks_seen_jobs WHERE scan_key=$1",[id])).rows.length,10);assert.equal((await db.query("SELECT * FROM discovery_proposals")).rows.length,9);
 }finally{await db.close();}
}));
test("a later Mantiks failure preserves earlier jobs and reports partial success without raw error text",async()=>mocked(async()=>{
 const db=await dbFixture();try{const {id}=await enqueueDiscoveryChat(db,{message:"Find 10 accounting jobs using Mantiks",clientKey:randomUUID()},user);let details=0;
 globalThis.fetch=async(url)=>{if(String(url).endsWith("/preview"))return Response.json(rows());details++;return details===1?Response.json(detail(1)):new Response("synthetic-mantiks-secret",{status:429});};
 await discoveryChatTick(db,async()=>({plan:plan as any}));
 assert.equal(details,2);assert.equal((await db.query("SELECT * FROM discovery_proposals")).rows.length,1);
 const run=(await db.query("SELECT status,reply FROM discovery_chat_runs WHERE id=$1",[id])).rows[0];assert.equal(run.status,"partial");assert.match(run.reply,/1 new job/);
 const summary=(await db.query("SELECT summary FROM discovery_chat_requests WHERE run_id=$1",[id])).rows[0].summary;assert.equal(summary.staged,1);assert.ok(!JSON.stringify(summary).includes("synthetic-mantiks-secret"));
 }finally{await db.close();}
}));
test("missing preview locations are resolved through details; explicitly foreign jobs cause no paid call",async()=>mocked(async()=>{
 const sourceRows=rows(3);sourceRows[0].job.location=null as any;sourceRows[1].job.location={country:"France"};let details=0;const ids=new Set<string>();
 globalThis.fetch=async(url)=>{if(String(url).endsWith("/preview"))return Response.json(sourceRows);details++;return Response.json(detail(Number(String(url).match(/job_(\d+)$/)?.[1])));};
 const result=await fetchPublicBoard({provider:"mantiks",board:"jobs"},undefined,{claim:async id=>{if(ids.has(id))return false;ids.add(id);return true;},received:async()=>{}},10);
 assert.equal(details,2);assert.equal(result.proposals.length,2);assert.equal(result.skipped,1);
}));
test("invalid Mantiks response fails visibly, and the company adapter never treats missing jobs as empty success",async()=>mocked(async()=>{
 globalThis.fetch=async()=>Response.json({success:true});await assert.rejects(fetchMantiksCompanyJobs({domain:"example.com"}));
 await assert.rejects(fetchPublicBoard({provider:"mantiks",board:"jobs"},undefined,{claim:async()=>true,received:async()=>{}},10),/unsupported/);
 globalThis.fetch=async()=>new Response("synthetic-mantiks-secret",{status:400});await assert.rejects(fetchMantiksCompanyJobs({domain:"example.com"}),e=>e instanceof Error&&e.message.includes("HTTP 400")&&!e.message.includes("synthetic-mantiks-secret"));
}));
