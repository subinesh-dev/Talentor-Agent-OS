import { randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, type Database } from "./db.js";

const evidence = z.object({
  kind: z.enum(["email","phone","profile"]),
  value: z.string().min(3).max(2048),
  evidenceUrl: z.string().url().startsWith("https://"),
  excerpt: z.string().min(3).max(1200),
  personName: z.string().max(160).default(""),
  contactRole: z.string().max(160).default("")
});
export type ResearchFinding = z.infer<typeof evidence>;
const fail = (msg:string,status:number) => Object.assign(new Error(msg),{status});
export async function queueContactResearch(db:Database,jobId:string, userId:string) {
  return db.transaction(async tx => {
    const job=(await tx.query("SELECT data FROM records WHERE id=$1 AND kind='job' FOR UPDATE",[jobId])).rows[0];
    if(!job || job.data.synthetic) throw fail("Operational job not found",404);
    const existing=(await tx.query("SELECT id FROM tasks WHERE agent_id='contact_research' AND result->'context'->>'jobId'=$1 AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1",[jobId])).rows[0];
    if(existing) return {taskId:existing.id,created:false};
    const taskId=randomUUID();
    await tx.query("INSERT INTO tasks(id,title,agent_id,status,created_by,result) VALUES($1,$2,'contact_research','queued',$3,$4)",[taskId,"Find published contact for "+String(job.data.title||"job").slice(0,160),userId,JSON.stringify({context:{jobId},outcome:"queued"})]);
    await audit(tx,userId,"contact_research.queued",taskId,"Public contact research queued for recruiter review");
    return {taskId,created:true};
  });
}
export async function getContactResearch(db:Database,jobId:string) {
  const job=(await db.query("SELECT id FROM records WHERE id=$1 AND kind='job'",[jobId])).rows[0];
  if(!job) throw fail("Job not found",404);
  const tasks=(await db.query("SELECT id,title,status,attempts,result,error,created_at,updated_at FROM tasks WHERE agent_id='contact_research' AND result->'context'->>'jobId'=$1 ORDER BY created_at DESC LIMIT 10",[jobId])).rows;
  const findings=(await db.query("SELECT id,task_id,kind,value,person_name,contact_role,evidence_url,evidence_excerpt,found_at,review_status,review_notes FROM contact_research_findings WHERE job_id=$1 ORDER BY found_at DESC LIMIT 100",[jobId])).rows;
  const online=(await db.query("SELECT last_seen_at FROM contact_research_worker_status WHERE id=1")).rows[0]?.last_seen_at;
  return {tasks,findings,workerOnline:!!online && Date.now()-new Date(online).getTime()<90000};
}
export async function reviewContactResearch(db:Database,jobId:string,findingId:string,decision:"verified"|"rejected",notes:string,userId:string) {
  return db.transaction(async tx=>{
    const job=(await tx.query("SELECT id,data FROM records WHERE id=$1 AND kind='job' FOR UPDATE",[jobId])).rows[0];
    if(!job) throw fail("Job not found",404);
    const row=(await tx.query("SELECT * FROM contact_research_findings WHERE id=$1 AND job_id=$2 FOR UPDATE",[findingId,jobId])).rows[0];
    if(!row) throw fail("Suggestion not found",404);
    if(row.review_status!=="unverified") throw fail("Suggestion already reviewed",409);
    if(decision==="verified"){
      // A previous verified contact can be replaced only after separate deliberate editing.
      if(job.data.contactVerification==="Verified by recruiter") throw fail("Job already has a verified contact; use the contact editor to change it",409);
      const patch:any={contactEvidenceUrl:row.evidence_url,contactVerification:"Verified by recruiter",contactVerifiedBy:userId,contactVerifiedAt:new Date().toISOString(),verificationNotes:notes};
      if(row.kind==="email")patch.contactEmail=row.value;
      if(row.kind==="phone")patch.contactPhone=row.value;
      if(row.kind==="profile")patch.contactProfileUrl=row.value;
      if(row.person_name)patch.contactName=row.person_name;
      if(row.contact_role)patch.contactRole=row.contact_role;
      await tx.query("UPDATE records SET data=$2 WHERE id=$1",[jobId,JSON.stringify({...job.data,...patch})]);
    }
    await tx.query("UPDATE contact_research_findings SET review_status=$2,review_notes=$3,reviewed_by=$4,reviewed_at=now() WHERE id=$1",[findingId,decision,notes,userId]);
    await audit(tx,userId,"contact_research."+decision,findingId,"Recruiter reviewed published contact evidence");
    return {ok:true};
  });
}
export async function saveResearchResult(db:Database,taskId:string,token:string,jobId:string,outcome:string,items:unknown[],reason:string) {
  const unique=new Set<string>();
  const safe=items.slice(0,30).map(x=>evidence.parse(x)).filter(x=>{
    const k=[x.kind,x.value.toLowerCase(),x.evidenceUrl].join("|");
    if(unique.has(k))return false;unique.add(k);return true;
  });
  return db.transaction(async tx=>{
    const task=(await tx.query("SELECT * FROM tasks WHERE id=$1 AND agent_id='contact_research' AND status='running' AND lease_token=$2 AND lease_until>now() FOR UPDATE",[taskId,token])).rows[0];
    if(!task)return false;
    for(const x of safe)await tx.query("INSERT INTO contact_research_findings(id,task_id,job_id,kind,value,person_name,contact_role,evidence_url,evidence_excerpt) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(task_id,kind,value,evidence_url) DO NOTHING",[randomUUID(),taskId,jobId,x.kind,x.value,x.personName,x.contactRole,x.evidenceUrl,x.excerpt]);
    await tx.query("UPDATE tasks SET status='completed',result=$3,lease_token=NULL,lease_until=NULL,updated_at=now() WHERE id=$1 AND lease_token=$2",[taskId,token,JSON.stringify({context:{jobId},outcome,summary:reason,findings:safe.length})]);
    await audit(tx,"contact_research","contact_research.completed",taskId,"Browser research saved for human review");
    return true;
  });
}
