import {randomUUID} from "node:crypto";
import {QueueClient} from "@vercel/queue";
import {z} from "zod";
import type {Database} from "./db.js";
export const discoveryTopic="talentor-discovery";
export const cloudQueueEnabled=()=>process.env.VERCEL==="1" && process.env.DISCOVERY_QUEUE_ENABLED==="true";
export const queue=new QueueClient({region:"iad1"});
export type QueuePublisher=(message:{runId:string},options:{idempotencyKey:string;retentionSeconds:number})=>Promise<{messageId?:string|null}>;
const publish:QueuePublisher=(message,options)=>queue.send(discoveryTopic,message,options);
const active=['queued','planning','running','waiting'];
export class DiscoveryPending extends Error {constructor(public afterSeconds=10){super('Saved discovery run is pending');}}

export async function dispatchDiscoveryQueue(db:Database,runId?:string,publisher:QueuePublisher=publish){
 // The outbox survives a crash between the SQL commit and queue publication.
 const rows=(await db.query(`SELECT o.run_id FROM discovery_queue_outbox o JOIN discovery_chat_runs r ON r.id=o.run_id
 WHERE r.execution_backend='vercel_queue' AND o.sent_at IS NULL AND r.status IN ('queued','planning','running','waiting') AND ($1::text IS NULL OR o.run_id=$1)
 AND (o.lease_until IS NULL OR o.lease_until<now()) ORDER BY o.created_at LIMIT 20`,[runId||null])).rows;
 let dispatched=0;
 for(const row of rows){
  const token=randomUUID();
  const claim=await db.query(`UPDATE discovery_queue_outbox SET lease_token=$2,lease_until=now()+interval '45 seconds',attempts=attempts+1
   WHERE run_id=$1 AND sent_at IS NULL AND (lease_until IS NULL OR lease_until<now()) RETURNING run_id`,[row.run_id,token]);
  if(!claim.rows.length)continue;
  try{
   const sent=await publisher({runId:row.run_id},{idempotencyKey:'discovery-'+row.run_id,retentionSeconds:86400});
   await db.query(`UPDATE discovery_queue_outbox SET sent_at=now(),message_id=$3,last_error=NULL,lease_token=NULL,lease_until=NULL WHERE run_id=$1 AND lease_token=$2`,[row.run_id,token,sent.messageId||null]);
   dispatched++;
  }catch{
   await db.query(`UPDATE discovery_queue_outbox SET last_error='Queue dispatch unavailable; recovery will retry',lease_token=NULL,lease_until=NULL WHERE run_id=$1 AND lease_token=$2`,[row.run_id,token]);
   // No provider request occurred here. Retrying uses the same queue idempotency key.
  }
 }
 return {dispatched};
}
export async function consumeDiscoveryQueue(db:Database,input:unknown,deliveryCount:number,tick:(id:string)=>Promise<boolean>){
 const {runId}=z.object({runId:z.string().uuid()}).strict().parse(input);
 let run=(await db.query('SELECT status,execution_backend,created_at,next_run_at,lease_until FROM discovery_chat_runs WHERE id=$1',[runId])).rows[0];
 if(!run || run.execution_backend!=='vercel_queue' || !active.includes(run.status))return;
 if(run.lease_until && new Date(run.lease_until).getTime()>Date.now())throw new DiscoveryPending(Math.min(180,Math.max(5,Math.ceil((new Date(run.lease_until).getTime()-Date.now())/1000))));
 if(deliveryCount>80 || Date.now()-new Date(run.created_at).getTime()>3600000){
  await db.query(`UPDATE discovery_chat_runs SET status='failed',reply='Cloud search reached its recovery limit. Inspect the saved API logs before retrying.',updated_at=now() WHERE id=$1 AND status IN ('queued','planning','running','waiting') AND (lease_until IS NULL OR lease_until<now())`,[runId]);
  return;
 }
 await tick(runId);
 run=(await db.query('SELECT status,next_run_at,lease_until FROM discovery_chat_runs WHERE id=$1',[runId])).rows[0];
 if(run && active.includes(run.status)){
  const due=Math.max(new Date(run.next_run_at).getTime(),run.lease_until?new Date(run.lease_until).getTime():0);
  throw new DiscoveryPending(Math.min(180,Math.max(5,Math.ceil((due-Date.now())/1000))));
 }
}
export async function recoverDiscoveryQueue(db:Database,publisher:QueuePublisher=publish){
 await db.query(`UPDATE discovery_chat_runs SET status='failed',reply='Cloud search expired; saved evidence is preserved. Start a new search.',updated_at=now()
 WHERE execution_backend='vercel_queue' AND status IN ('queued','planning','running','waiting') AND created_at<now()-interval '1 hour' AND (lease_until IS NULL OR lease_until<now())`);
 return dispatchDiscoveryQueue(db,undefined,publisher);
}
