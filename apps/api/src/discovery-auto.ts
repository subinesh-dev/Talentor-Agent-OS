import {randomUUID} from "node:crypto";
import type {Database} from "./db.js";
import {enqueueDiscoveryChat} from "./discovery-chat.js";
export async function tickDiscoveryAuto(db:Database){
 const due=(await db.query(`UPDATE discovery_auto SET next_run_at=now()+interval '10 minutes' WHERE enabled AND next_run_at<=now() RETURNING actor,roles`)).rows;
 for(const row of due){
  if((await db.query("SELECT id FROM discovery_chat_runs WHERE actor=$1 AND status IN ('queued','planning','running','waiting')",[row.actor])).rows.length)continue;
  const rawRoles=Array.isArray(row.roles)?row.roles.filter((r:unknown):r is string=>typeof r==="string"&&r.trim().length>0).map((r:string)=>r.trim()):[];
  const roles:string[]=rawRoles.length>0?rawRoles:["Finance Manager"];
  const roleLabel=roles.join(", ");
  try{await enqueueDiscoveryChat(db,{message:`Find 10 ${roleLabel} jobs posted today or yesterday in Singapore using Mindcase only. Include recruiter details where supplied.`,clientKey:randomUUID()},{id:row.actor,role:"recruiter"},{reply:`Searching for 10 ${roleLabel} jobs posted in the last 2 days in Singapore using LinkedIn via Mindcase.`,clarification:false,searches:roles.map((keyword:string)=>({provider:"mindcase",source:"linkedin",board:"",keyword,location:"Singapore",maxJobs:10,companyDomain:"",searchId:"",windowDays:2}))});}
  catch{await db.query("UPDATE discovery_auto SET enabled=false,last_error='Automatic search paused. Check the latest search before resuming.' WHERE actor=$1",[row.actor]);}
 }
}
