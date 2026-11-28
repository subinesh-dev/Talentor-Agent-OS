import {test} from "node:test";
import assert from "node:assert/strict";
import {ZodError} from "zod";
import {validateSearchPlan,planDiscovery} from "../src/discovery-planner.js";
const search={provider:'mindcase',keyword:'jobs',location:'Singapore',maxJobs:20,companyDomain:'',searchId:'',windowDays:30};
const plan={reply:'Search up to 20 jobs using Mindcase only.',clarification:false,searches:[search]};
const capabilities=[{provider:'mindcase',name:'Mindcase',ready:true,maxJobs:50,mode:'keyword'}];
const message='Find up to 20 jobs in Singapore using Mindcase only, across any job role, industry, or company. Include recruiter or hiring-contact details wherever available, along with their evidence links. Save all jobs to Discovered jobs, including those without contact details, and skip duplicates. Do not use any other provider.';
test('bounded count phrases accept the stated maximum and retain count/provider safeguards',()=>{
 for(const phrase of ['Find 20','Find up to 20','Search for up to 20','Get me at most 20','Fetch a maximum of 20'])assert.equal(validateSearchPlan(plan,phrase+' jobs using Mindcase only',capabilities).searches[0].maxJobs,20);
 assert.equal(validateSearchPlan(plan,message,capabilities).searches.length,1);
 assert.throws(()=>validateSearchPlan(plan,'Find up to 19 jobs using Mindcase only',capabilities),/requested job count/);
 assert.throws(()=>validateSearchPlan(plan,'Find up to 51 jobs using Mindcase only',capabilities),/50 requested jobs/);
 assert.throws(()=>validateSearchPlan(plan,'Find jobs using Mindcase only',capabilities),/requested job count/);
 assert.throws(()=>validateSearchPlan({...plan,searches:[{...search,provider:'lever',board:'example'}]},message,capabilities), (error: unknown) => {
  assert(error instanceof ZodError);
  assert.deepEqual(error.issues[0]?.path, ["searches", 0, "provider"]);
  return true;
 });
});
test('Gemini response for the reported prompt validates despite a previous multi-provider plan, without paid requests',async()=>{
 const original=globalThis.fetch;const names=['GEMINI_API_KEY','MINDCASE_API_KEY','MINDCASE_JOB_SEARCH_ENABLED'];const previous=names.map(n=>process.env[n]);
 process.env.GEMINI_API_KEY='synthetic-test-key';process.env.MINDCASE_API_KEY='synthetic-test-key';process.env.MINDCASE_JOB_SEARCH_ENABLED='true';
 let calls=0;
 globalThis.fetch=async (url,init)=>{calls++;assert.match(String(url),/generativelanguage.googleapis.com/);const body=JSON.parse(String(init?.body));assert.match(body.systemInstruction.parts[0].text,/current message overrides previous search instructions/);return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(plan)}]}}],usageMetadata:{promptTokenCount:676,candidatesTokenCount:100}})};
 try{
 const result=await planDiscovery(message,{plan:{searches:[{provider:'mindcase',maxJobs:10},{provider:'lever',board:'example',maxJobs:10},{provider:'jooble',maxJobs:10}]}},async()=>{});
 assert.equal(result.plan.searches[0].maxJobs,20);assert.equal(result.plan.searches.length,1);assert.equal(result.inputTokens,676);assert.equal(calls,1);
 await assert.rejects(()=>planDiscovery('Find up to 10 jobs using Mindcase only',null,async()=>{}),/Search plan rejected: The search plan exceeds the requested job count/);
 }finally{globalThis.fetch=original;names.forEach((n,i)=>{if(previous[i]===undefined)delete process.env[n];else process.env[n]=previous[i]})}
});
