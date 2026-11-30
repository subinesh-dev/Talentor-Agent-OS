import {timingSafeEqual} from "node:crypto";
import type {IncomingMessage,ServerResponse} from "node:http";
import {queueDatabase} from "../apps/api/src/queue-runtime.js";
import {recoverDiscoveryQueue,cloudQueueEnabled} from "../apps/api/src/discovery-queue.js";
import {tickDiscoveryAuto} from "../apps/api/src/discovery-auto.js";
import {configuredJobDrive,scanJobDrive} from "../apps/api/src/job-drive.js";
import { hostedAutoSourcing, initializeHostedCandidateSourcing, linkedinCandidateSearchEnabled, processCandidateSearch } from "../apps/api/src/candidate-sourcing.js";
export default async function recovery(req:IncomingMessage,res:ServerResponse){
 res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');
 const expected=process.env.CRON_SECRET?'Bearer '+process.env.CRON_SECRET:'';const provided=req.headers.authorization||'';
 if(req.method!=='GET'||!expected||Buffer.byteLength(expected)!==Buffer.byteLength(provided)||!timingSafeEqual(Buffer.from(expected),Buffer.from(provided))){res.statusCode=401;res.end(JSON.stringify({error:'Unauthorized'}));return;}
 const queueEnabled=cloudQueueEnabled();
 const driveConfigured=Boolean(configuredJobDrive());
 const sourcingEnabled=hostedAutoSourcing()&&linkedinCandidateSearchEnabled();
 if(!queueEnabled&&!driveConfigured&&!sourcingEnabled){res.statusCode=503;res.end(JSON.stringify({error:'Discovery is disabled'}));return;}
 try {
   const db=await queueDatabase();
   const [drive,queue,sourcing]=await Promise.allSettled([
     driveConfigured ? scanJobDrive(db) : Promise.resolve({status:"not_configured"}),
     queueEnabled ? (async()=>{await tickDiscoveryAuto(db);return recoverDiscoveryQueue(db)})() : Promise.resolve({}),
     sourcingEnabled ? (async()=>{await initializeHostedCandidateSourcing(db);return processCandidateSearch(db)})() : Promise.resolve(false),
   ]);
   const jobDrive=drive.status==='fulfilled' ? drive.value : {status:"failed"};
   if(queue.status==='rejected'||jobDrive.status==='failed'||sourcing.status==='rejected') res.statusCode=503;
   res.end(JSON.stringify({...(queue.status==='fulfilled'?queue.value:{error:"Queue recovery unavailable"}),jobDrive,candidateSourcing:sourcing.status==='fulfilled'?sourcing.value:'failed'}));
 }catch{res.statusCode=503;res.end(JSON.stringify({error:'Discovery recovery unavailable'}))}
}
