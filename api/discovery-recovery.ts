import {timingSafeEqual} from "node:crypto";
import type {IncomingMessage,ServerResponse} from "node:http";
import {backendMode} from "../apps/api/src/backend-mode.js";
import {queueDatabase} from "../apps/api/src/queue-runtime.js";
import {recoverDiscoveryQueue,cloudQueueEnabled} from "../apps/api/src/discovery-queue.js";
import {tickDiscoveryAuto} from "../apps/api/src/discovery-auto.js";
import {configuredJobDrive,scanJobDrive} from "../apps/api/src/job-drive.js";
import { configuredResumeDrive, initializeHostedDriveIntake, scanHostedDrive } from "../apps/api/src/hosted-drive.js";
import { hostedAutoSourcing, initializeHostedCandidateSourcing, linkedinCandidateSearchEnabled, processCandidateSearch } from "../apps/api/src/candidate-sourcing.js";
export default async function recovery(req:IncomingMessage,res:ServerResponse){
 res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');
 if(req.method!=='GET'){res.statusCode=405;res.end(JSON.stringify({error:'Method not allowed'}));return;}
 const mode=backendMode();
 if(mode==="instabox"){
  res.statusCode=200;res.end(JSON.stringify({delegated:"persistent_backend"}));return;
 }
 if(mode==="invalid"){
  res.statusCode=503;res.end(JSON.stringify({error:"Invalid backend selection. Set TALENTOR_BACKEND_MODE to instabox or vercel."}));return;
 }
 const expected=process.env.CRON_SECRET?'Bearer '+process.env.CRON_SECRET:'';const provided=req.headers.authorization||'';
 if(!expected||Buffer.byteLength(expected)!==Buffer.byteLength(provided)||!timingSafeEqual(Buffer.from(expected),Buffer.from(provided))){res.statusCode=401;res.end(JSON.stringify({error:'Unauthorized'}));return;}
 const queueEnabled=cloudQueueEnabled();
 const driveConfigured=Boolean(configuredJobDrive());
 const resumeDriveConfigured=Boolean(configuredResumeDrive());
 const sourcingEnabled=hostedAutoSourcing()&&linkedinCandidateSearchEnabled();
 if(!queueEnabled&&!driveConfigured&&!resumeDriveConfigured&&!sourcingEnabled){res.statusCode=503;res.end(JSON.stringify({error:'Discovery is disabled'}));return;}
 try {
   const db=await queueDatabase();
   const [drive,queue,sourcing,resumes]=await Promise.allSettled([
     driveConfigured ? scanJobDrive(db) : Promise.resolve({status:"not_configured"}),
     queueEnabled ? (async()=>{await tickDiscoveryAuto(db);return recoverDiscoveryQueue(db)})() : Promise.resolve({}),
     sourcingEnabled ? (async()=>{await initializeHostedCandidateSourcing(db);return processCandidateSearch(db)})() : Promise.resolve(false),
     resumeDriveConfigured ? (async () => {
       await initializeHostedDriveIntake(db);
       return scanHostedDrive(db);
     })() : Promise.resolve({status:"not_configured"}),
   ]);
   const jobDrive=drive.status==='fulfilled' ? drive.value : {status:"failed"};
   const resumeDrive=resumes.status==='fulfilled' ? resumes.value : {status:"failed"};
   if(queue.status==='rejected'||jobDrive.status==='failed'||resumeDrive.status==='failed'||sourcing.status==='rejected') res.statusCode=503;
   res.end(JSON.stringify({...(queue.status==='fulfilled'?queue.value:{error:"Queue recovery unavailable"}),jobDrive,resumeDrive,candidateSourcing:sourcing.status==='fulfilled'?sourcing.value:'failed'}));
 }catch{res.statusCode=503;res.end(JSON.stringify({error:'Discovery recovery unavailable'}))}
}
