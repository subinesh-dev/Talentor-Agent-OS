import {randomUUID} from "node:crypto";
import type {Database} from "./db.js";
import {enqueueDiscoveryChat} from "./discovery-chat.js";
export async function tickDiscoveryAuto(db:Database){
 const due=(await db.query(`UPDATE discovery_auto SET next_run_at=now()+interval '10 minutes' WHERE enabled AND next_run_at<=now() RETURNING actor`)).rows;
 for(const row of due){
  if((await db.query("SELECT id FROM discovery_chat_runs WHERE actor=$1 AND status IN ('queued','planning','running','waiting')",[row.actor])).rows.length)continue;
  try{await enqueueDiscoveryChat(db,{message:"Find 10 jobs in Singapore using Mindcase only. Include recruiter details where supplied.",clientKey:randomUUID()},{id:row.actor,role:"recruiter"});}
  catch{await db.query("UPDATE discovery_auto SET enabled=false,last_error='Automatic search paused. Check the latest search before resuming.' WHERE actor=$1",[row.actor]);}
 }
}
