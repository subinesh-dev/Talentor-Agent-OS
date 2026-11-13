import {timingSafeEqual} from "node:crypto";
import type {IncomingMessage,ServerResponse} from "node:http";
import {queueDatabase} from "../apps/api/src/queue-runtime.js";
import {recoverDiscoveryQueue,cloudQueueEnabled} from "../apps/api/src/discovery-queue.js";
import {tickDiscoveryAuto} from "../apps/api/src/discovery-auto.js";
export default async function recovery(req:IncomingMessage,res:ServerResponse){
 res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');
 const expected=process.env.CRON_SECRET?'Bearer '+process.env.CRON_SECRET:'';const provided=req.headers.authorization||'';
 if(req.method!=='GET'||!expected||Buffer.byteLength(expected)!==Buffer.byteLength(provided)||!timingSafeEqual(Buffer.from(expected),Buffer.from(provided))){res.statusCode=401;res.end(JSON.stringify({error:'Unauthorized'}));return;}
 if(!cloudQueueEnabled()){res.statusCode=503;res.end(JSON.stringify({error:'Cloud discovery is disabled'}));return;}
 try{const db=await queueDatabase();await tickDiscoveryAuto(db);res.end(JSON.stringify(await recoverDiscoveryQueue(db)))}catch{res.statusCode=503;res.end(JSON.stringify({error:'Queue recovery unavailable'}))}
}
