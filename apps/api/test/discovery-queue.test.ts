import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {openDb,migrate} from "../src/db.js";
import {enqueueDiscoveryChat,discoveryChatTick} from "../src/discovery-chat.js";
import {dispatchDiscoveryQueue,consumeDiscoveryQueue,recoverDiscoveryQueue,DiscoveryPending} from "../src/discovery-queue.js";
import {MindcaseError} from "../src/providers/mindcase.js";
import {fetchPublicBoard} from "../src/sources.js";
import {addSource} from "../src/discovery.js";
import {validateSearchPlan,discoveryCapabilities} from "../src/discovery-planner.js";
import {listDiscoveryJobs} from "../src/discovery-jobs.js";
const user={id:'queue-recruiter',role:'recruiter'};
const makeRun=async(db:any)=>{const result=await enqueueDiscoveryChat(db,{message:'Find 1 job in Singapore using Mindcase only',clientKey:randomUUID()},user);await db.query("UPDATE discovery_chat_runs SET execution_backend='vercel_queue' WHERE id=$1",[result.id]);return result};
const planner:any=async()=>({plan:{reply:'Search one job',clarification:false,searches:[{provider:'mindcase',board:'',keyword:'jobs',location:'Singapore',maxJobs:1,companyDomain:'',searchId:'',windowDays:30}]}});
const job={title:'Synthetic Accountant',company:'Example Employer',description:'Published synthetic job description',category:'Accounting',location:'Singapore',salary:'Not published',employmentType:'Full time',requirements:[],sourceUrl:'https://example.com/jobs/queue-test'};

test('SQL outbox survives dispatch failure and retries with the same idempotency key without duplicate delivery',async()=>{
 const db=await openDb(true);await migrate(db);try{
 const {id}=await makeRun(db);let sends=0;const keys:string[]=[];
 const sender=async(_m:any,options:any)=>{sends++;keys.push(options.idempotencyKey);if(sends===1)throw Error('synthetic transport failure');return{messageId:'synthetic-message'}};
 assert.equal((await dispatchDiscoveryQueue(db,id,sender)).dispatched,0);
 assert.equal((await recoverDiscoveryQueue(db,sender)).dispatched,1);
 assert.equal((await dispatchDiscoveryQueue(db,id,sender)).dispatched,0);assert.deepEqual(keys,['discovery-'+id,'discovery-'+id]);
 assert.equal((await db.query('SELECT attempts,sent_at FROM discovery_queue_outbox WHERE run_id=$1',[id])).rows[0].attempts,2);
 }finally{await db.close()}
});
test('queue delivery runs the saved search to completion and duplicate/cancelled messages make no provider calls',async()=>{
 const db=await openDb(true);await migrate(db);const old=process.env.MINDCASE_API_KEY;process.env.MINDCASE_API_KEY='synthetic';const enabled=process.env.MINDCASE_JOB_SEARCH_ENABLED;process.env.MINDCASE_JOB_SEARCH_ENABLED='true';
 try{
 const {id}=await makeRun(db);let calls=0,plans=0;
 const fetcher:any=async()=>{calls++;return{proposals:[job],examined:1,skipped:0,invalid:0}};
 const tick=(id:string)=>discoveryChatTick(db,async(...args:any[])=>{plans++;return planner(...args)},fetcher,id);
 await consumeDiscoveryQueue(db,{runId:id},1,tick);await consumeDiscoveryQueue(db,{runId:id},2,tick);
 assert.equal(calls,1);assert.equal(plans,1);assert.equal((await listDiscoveryJobs(db,{})).total,1);assert.equal((await listDiscoveryJobs(db,{stage:'verification'})).total,0);
 const next=await makeRun(db);await db.query("UPDATE discovery_chat_runs SET status='cancelled' WHERE id=$1",[next.id]);await consumeDiscoveryQueue(db,{runId:next.id},1,tick);assert.equal(calls,1);
 }finally{if(old===undefined)delete process.env.MINDCASE_API_KEY;else process.env.MINDCASE_API_KEY=old;if(enabled===undefined)delete process.env.MINDCASE_JOB_SEARCH_ENABLED;else process.env.MINDCASE_JOB_SEARCH_ENABLED=enabled;await db.close()}
});
test('pending Mindcase runs resume on later queue deliveries with their persisted remote identifier',async()=>{
 const db=await openDb(true);await migrate(db);const old=process.env.MINDCASE_API_KEY,enabled=process.env.MINDCASE_JOB_SEARCH_ENABLED;process.env.MINDCASE_API_KEY='synthetic';process.env.MINDCASE_JOB_SEARCH_ENABLED='true';
 try{
 const {id}=await makeRun(db);let calls=0;const ids:any[]=[];const keys:string[]=[];
 const fetcher:any=async(input:any)=>{calls++;ids.push(input.mindcaseRun.jobId);keys.push(input.mindcaseRun.idempotencyKey);if(calls===1){await input.mindcaseRun.checkpoint('synthetic-remote');throw new MindcaseError('Collecting jobs',false,true)}return{proposals:[job],examined:1,skipped:0,invalid:0}};
 const tick=(id:string)=>discoveryChatTick(db,planner,fetcher,id);
 await assert.rejects(()=>consumeDiscoveryQueue(db,{runId:id},1,tick),DiscoveryPending);
 await db.query("UPDATE discovery_chat_runs SET next_run_at=now() WHERE id=$1",[id]);await db.query("UPDATE discovery_sources SET next_run_at=now()");
 await consumeDiscoveryQueue(db,{runId:id},2,tick);assert.deepEqual(ids,[null,'synthetic-remote']);assert.equal(new Set(keys).size,1);assert.equal(calls,2);
 }finally{if(old===undefined)delete process.env.MINDCASE_API_KEY;else process.env.MINDCASE_API_KEY=old;if(enabled===undefined)delete process.env.MINDCASE_JOB_SEARCH_ENABLED;else process.env.MINDCASE_JOB_SEARCH_ENABLED=enabled;await db.close()}
});
test('targeted deliveries cannot claim another run or bypass live leases; recovery expires abandoned runs',async()=>{
 const db=await openDb(true);await migrate(db);try{
 const {id}=await makeRun(db);await db.query("UPDATE discovery_chat_runs SET status='running',lease_token='live',lease_until=now()+interval '1 minute' WHERE id=$1",[id]);
 assert.equal(await discoveryChatTick(db,planner,undefined,id),false);
 assert.equal(await discoveryChatTick(db,planner,undefined,randomUUID()),false);
 await db.query("UPDATE discovery_chat_runs SET created_at=now()-interval '2 hours',lease_until=now()-interval '1 minute' WHERE id=$1",[id]);let sent=0;await recoverDiscoveryQueue(db,async()=>{sent++;return{}});assert.equal(sent,0);assert.equal((await db.query('SELECT status FROM discovery_chat_runs WHERE id=$1',[id])).rows[0].status,'failed');
 }finally{await db.close()}
});
test('Mindcase is the only provider and Greenhouse requires a supplied employer board',async()=>{
 const db=await openDb(true);await migrate(db);try{
 assert.deepEqual(discoveryCapabilities().map(x=>x.provider).sort(),['mindcase']);
 for(const provider of ['greenhouse','lever','ashby','jsearch','mantiks','jooble','serpapi','enrichlayer']){
 await assert.rejects(()=>addSource(db,{provider,board:'jobs'},user));await assert.rejects(()=>fetchPublicBoard({provider,board:'jobs'} as any));
 }
 const plan={reply:'Read public board',clarification:false,searches:[{provider:'mindcase',source:'greenhouse',board:'example',keyword:'jobs',location:'Singapore',maxJobs:1,companyDomain:'',searchId:'',windowDays:30}]};
 assert.equal(validateSearchPlan(plan,'Find 1 job using Mindcase on Greenhouse board example in Singapore').searches[0].board,'example');assert.throws(()=>validateSearchPlan(plan,'Find 1 job using Mindcase on Greenhouse in Singapore'),/Supply the Greenhouse employer board/);
 }finally{await db.close()}
});
