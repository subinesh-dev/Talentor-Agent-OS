import {test} from "node:test";
import assert from "node:assert/strict";
import {openDb,migrate} from "../src/db.js";
import {listDiscoveryJobs,moveJobToVerification} from "../src/discovery-jobs.js";
import {addSource,reviewProposal} from "../src/discovery.js";
const user={id:'stage-reviewer',role:'recruiter'};
test('all imports start in discovery, filters cover all pages, approval moves to verification and permissions hold',async()=>{
 const db=await openDb(true);await migrate(db);
 try {
 const source=await addSource(db,{provider:'mindcase',board:'stage-test'},user);
 for(let i=0;i<30;i++)await db.query('INSERT INTO discovery_proposals(id,source_id,fingerprint,data) VALUES($1,$2,$3,$4)',['stage-'+i,source.id,'fp-'+i,JSON.stringify({title:'Synthetic Accountant '+i,company:i===29?'Target Company':'Other Company',category:'Accounting',location:'Singapore',description:'Synthetic listing',sourceUrl:'https://example.com/job/'+i,requirements:[],contactEmail:i===29?'hr@example.com':'',contactEvidenceUrl:i===29?'https://example.com/team':'',employmentType:'Full time',salary:'Not published'})]);
 assert.equal((await listDiscoveryJobs(db,{})).total,30);
 assert.equal((await listDiscoveryJobs(db,{})).jobs.length,25);
 assert.equal((await listDiscoveryJobs(db,{page:2})).jobs.length,5);
 assert.equal((await listDiscoveryJobs(db,{stage:'verification'})).total,0);
 const filtered=await listDiscoveryJobs(db,{company:'Target Company',contact:'email',provider:'mindcase'});assert.equal(filtered.total,1);
 assert.equal((await listDiscoveryJobs(db,{contact:'missing'})).total,29);
 assert.equal((await listDiscoveryJobs(db,{search:"' OR 1=1 --"})).total,0);
 const reviewed=await reviewProposal(db,'stage-29',{decision:'approved'},user);
 assert.equal((await listDiscoveryJobs(db,{stage:'verification'})).total,1);
 assert.equal((await listDiscoveryJobs(db,{})).total,29);
 await db.query(`UPDATE records SET data=data || '{"workflowStage":"discovered"}'::jsonb WHERE id=$1`,[reviewed.recordId]);
 await assert.rejects(()=>moveJobToVerification(db,reviewed.recordId!,{id:'client',role:'client'}),/Permission denied/);
 await moveJobToVerification(db,reviewed.recordId!,user);
 assert.equal((await listDiscoveryJobs(db,{stage:'verification'})).total,1);
 await db.query(`UPDATE records SET data=data || '{"vacancyConfirmed":true}'::jsonb WHERE id=$1`,[reviewed.recordId]);
 assert.equal((await listDiscoveryJobs(db,{stage:'verification'})).total,0);
 await assert.rejects(()=>moveJobToVerification(db,reviewed.recordId!,user),/already confirmed/);
 assert.equal((await db.query("SELECT * FROM activity WHERE action='job.verification_started'")).rows.length,1);
 }finally{await db.close()}
});
