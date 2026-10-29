import {test} from "node:test";
import assert from "node:assert/strict";
import {publishedContactEmail} from "../src/sources.js";
import {openDb,migrate} from "../src/db.js";
import {addSource,configureMonitor,discoveryTick,reviewProposal} from "../src/discovery.js";
const sourceUrl="https://example.invalid/jobs/1";
const job={title:"Accountant",company:"Synthetic Company",category:"Accounting",location:"Singapore",sourceUrl,description:"Example",requirements:[],salary:"Not published",employmentType:"Full time"};
test("extracts only clearly labelled, unambiguous email evidence",()=>{
 assert.deepEqual(publishedContactEmail("Please contact hiring@example.invalid for questions.",sourceUrl),{contactEmail:"hiring@example.invalid",contactEvidenceUrl:sourceUrl});
 assert.deepEqual(publishedContactEmail("Example hiring@example.invalid",sourceUrl),{});
 assert.deepEqual(publishedContactEmail("Contact one@example.invalid or email two@example.invalid",sourceUrl),{});
});
test("review requires evidence and persists contact details without declaring them verified",async()=>{
 const db=await openDb(true);const user={id:"test-reviewer",role:"recruiter"};
 try{await migrate(db);await addSource(db,{provider:"greenhouse",board:"fixture",companyName:job.company},user);await configureMonitor(db,{enabled:true,intervalMinutes:60},user);
 await discoveryTick(db,async()=>({proposals:[job],examined:1,skipped:0,invalid:0}));
 const proposal=(await db.query("SELECT * FROM discovery_proposals")).rows[0];
 await assert.rejects(()=>reviewProposal(db,proposal.id,{decision:"approved",job:{...job,contactName:"Test Recruiter"}},user));
 assert.equal((await db.query("SELECT * FROM records")).rows.length,0);
 const saved=await reviewProposal(db,proposal.id,{decision:"approved",job:{...job,contactName:"Test Recruiter",contactRole:"Talent Acquisition",contactEmail:"hiring@example.invalid",contactEvidenceUrl:sourceUrl}},user);
 const r=(await db.query("SELECT data FROM records WHERE id=$1",[saved.recordId])).rows[0].data;
 assert.equal(r.contactName,"Test Recruiter");assert.equal(r.contactEmail,"hiring@example.invalid");assert.equal(r.contactEvidenceUrl,sourceUrl);assert.equal(r.contactVerification,"Published evidence recorded");assert.notEqual(r.contactVerification,"Verified by recruiter");
 }finally{await db.close();}
});
