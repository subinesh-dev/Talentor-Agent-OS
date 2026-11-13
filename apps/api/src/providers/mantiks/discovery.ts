import { z } from "zod";
import type { Input, MantiksGuard } from "../../sources.js";
import { cleanHtmlText, jobSchema } from "../../recruitment.js";
import { extractPublishedContacts } from "../../contact-intelligence.js";
import { detectAgencyRestrictions } from "../../agency-restrictions.js";
import { computeRepostGroupId, extractLinkedInJobId, normalizeJobUrl } from "../../job-deduplication.js";
import { tracedDiscoveryFetch } from "../../discovery-transport.js";
import { fetchMantiksCompanyJobs } from "./company-jobs.js";
const previewEndpoint="https://dashboard.mantiks.io/api/v2/searches/preview";
const fail=(message:string)=>Object.assign(new Error(message),{status:422});
export function mantiksLimit(){const n=Number(process.env.MANTIKS_MAX_DETAILS_PER_SCAN??50);return Number.isFinite(n)?Math.max(0,Math.min(50,Math.floor(n))):0;}
export function mantiksLocation(value:unknown):string{
 if(typeof value==="string")return value;
 if(Array.isArray(value))return value.map(mantiksLocation).join(" ");
 if(value&&typeof value==="object")return Object.entries(value).filter(([k])=>["city","country","name","full_name","fullName","country_code","countryCode","id"].includes(k)).map(([,v])=>mantiksLocation(typeof v==="number"?String(v):v)).join(" ");
 return "";
}
const singapore=(location:string)=>/\bsingapore\b|\bSG\b|\b1880251\b/i.test(location);
const https=(value:unknown)=>{try{const u=new URL(String(value));return u.protocol==="https:"&&!u.username&&!u.password?u.href:undefined;}catch{return undefined;}};
function normalize(job:any,company:any,fallbackJob:any={},fallbackCompany:any={}){
 const sourceUrl=https(job.job_url||job.job_board_url||fallbackJob.job_url||fallbackJob.job_board_url);
 const location=mantiksLocation(job.location)||mantiksLocation(fallbackJob.location);
 if(!sourceUrl||!singapore(location))return null;
 const name=typeof company==="string"?company:company?.name||fallbackCompany?.name;
 const description=cleanHtmlText(typeof job.description==="string"?job.description:"").slice(0,30000);
 const contacts=extractPublishedContacts(description,sourceUrl,"mantiks"),restriction=detectAgencyRestrictions(description);
 // A single published address is evidence, not a verified job poster.
 const emails=contacts.filter(c=>c.email);
 const data={title:job.job_title||fallbackJob.job_title,company:name,category:"General",location:"Singapore",sourceUrl,description,
   salary:typeof job.salary==="string"?job.salary.slice(0,200):"Not published",
   employmentType:Array.isArray(job.contract_types)?job.contract_types.filter((x:unknown)=>typeof x==="string").join(", ").slice(0,100)||"Not published":typeof job.employment_type==="string"?job.employment_type.slice(0,100):"Not published",
   provider:"mantiks",providerJobId:String(job.id||fallbackJob.id||extractLinkedInJobId(sourceUrl)||""),
   companyDomain:typeof company?.website==="string"?company.website:null,
   dateCreation:job.published_date||job.date_creation||null,lastSeen:job.last_seen||null,
   isReposted:!!(job.is_reposting??job.job_is_reposted),repostGroupId:computeRepostGroupId(String(name||""),String(job.job_title||""),"Singapore"),
   agencyRestrictionStatus:restriction.status,agencyRestrictionEvidence:restriction.evidenceExcerpt,contacts,
   ...(emails.length===1?{contactEmail:emails[0].email,contactEvidenceUrl:sourceUrl}:{}),
 };
 const parsed=jobSchema.safeParse(data);return parsed.success?{...data,...parsed.data}:null;
}
export function mantiksPreviewBody(input:Input){
 const keyword=(input.searchKeyword||input.board.replace(/[-_]/g," ")).trim();
 return {job:{locations:[{id:"1880251",radius:0}],job_title_query:"",job_title_include:/^(?:all|jobs|singapore)$/i.test(keyword)?[]:[keyword],job_title_exclude:[],description_include:[],description_exclude:[],description_query:"",published_date_window_days:input.publicationWindowDays??30,volume:{gte:0,lte:100},is_reposting:true},company:{sectors:[],sectors_excluded:[],websites:[],websites_excluded:[],exclude_consulting_recruiting:false},people:{has_valid_email:false,allow_missing_people:true,persona_strategy:"all",phone:false}};
}
export async function fetchMantiksDiscovery(input:Input,beforeRequest?:()=>Promise<void>,guard?:MantiksGuard,maxJobs=10){
 const key=process.env.MANTIKS_API_KEY?.trim();if(!key)throw fail("Mantiks API key is not configured in the backend.");
 const limit=Math.min(Math.max(1,Math.min(50,Math.floor(maxJobs))),mantiksLimit());
 if(!limit)throw fail("Mantiks job retrieval is disabled by its backend limit.");
 const domain=(input.companyDomain||input.board).trim().toLowerCase();
 const companyMode=input.searchMode==="company_jobs"||!!input.companyDomain||/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain);
 const started=Date.now(),fetch=tracedDiscoveryFetch(input.trace);let details=0,duplicates=0,skipped=0,invalid=0;
 const proposals:any[]=[];
 const finish=(examined:number,endpoint:string,sample:boolean,extra:Record<string,unknown>={})=>({proposals,imported:0,duplicates,skipped,invalid,examined,limit,coverage:sample?"Mantiks sample preview; the requested count is a maximum, not a guaranteed full feed.":"Mantiks company jobs API",diagnostics:{endpoint,httpStatus:200,rawReturned:examined,normalized:proposals.length,locationRejected:skipped,duplicateCount:duplicates,stagedCount:proposals.length,contactEvidenceCount:proposals.reduce((n,p)=>n+p.contacts.length,0),detailRequests:details,requested:maxJobs,effectiveLimit:limit,sample,providerRequestId:null,durationMs:Date.now()-started,...extra}});
 if(companyMode){
   if(!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain))throw fail("Mantiks company discovery requires a valid employer domain.");
   await beforeRequest?.();
   const result=await fetchMantiksCompanyJobs({domain,keyword:input.searchKeyword||undefined,ageDays:input.publicationWindowDays??30},key,input.trace);
   for(const raw of result.rawJobs){
     if(proposals.length>=limit)break;
     const p=normalize({...raw,job_url:raw.job_board_url},input.companyName||domain.split(".")[0]);
     if(!p){!singapore(mantiksLocation(raw.location))?skipped++:invalid++;continue;}
     p.companyDomain=domain;const id=extractLinkedInJobId(p.sourceUrl);
     if(guard&&id){if(!await guard.claim(id,p.title,p.company,p.sourceUrl)){duplicates++;continue;}await guard.received(id,p.sourceUrl,p);}
     proposals.push(p);
   }
   return finish(result.rawJobs.length,"https://api.mantiks.io/company/jobs",false,{creditsUsed:result.creditsUsed,creditsRemaining:result.creditsRemaining});
 }
 if(!guard)throw fail("Mantiks duplicate protection is unavailable; no request was made.");
 await beforeRequest?.();
 let response:Response;
 try{response=await fetch(previewEndpoint,{method:"POST",headers:{Accept:"application/json","Content-Type":"application/json","X-API-KEY":key},body:JSON.stringify(mantiksPreviewBody(input)),signal:AbortSignal.timeout(20000),redirect:"error"});}catch{throw fail("Mantiks could not be reached. No job detail was retried.");}
 if(!response.ok)throw fail(mantiksHttpError(response.status));
 let body:any;try{body=await response.json();}catch{throw fail("Mantiks returned invalid preview JSON.");}
 const rows=Array.isArray(body)?body:Array.isArray(body?.jobs)?body.jobs:Array.isArray(body?.data?.jobs)?body.data.jobs:Array.isArray(body?.data)?body.data:null;
 if(!rows)throw fail("Mantiks preview response format is unsupported; check API access and schema.");
 const previewIds=new Set<string>(),urls=new Set<string>();
 for(const entry of rows.slice(0,500)){
   if(details>=limit||proposals.length>=limit||(guard.remaining && await guard.remaining()<=0))break;
   const job=entry?.job||entry,company=entry?.company||job?.company;
   if(!job||typeof job!=="object"){invalid++;continue;}
   const previewLocation=mantiksLocation(job.location);
   // An omitted preview location is not proof that a job is outside Singapore; validate the full detail instead.
   if(previewLocation&&!singapore(previewLocation)){skipped++;continue;}
   const sourceUrl=https(job.job_url||job.job_board_url);
   const id=job.id==null?null:String(job.id);
   if(!id){
     const p=normalize(job,company);if(!p){invalid++;continue;}
     const canonical=normalizeJobUrl(p.sourceUrl);if(urls.has(canonical)){duplicates++;continue;}urls.add(canonical);proposals.push(p);continue;
   }
   if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id)){invalid++;continue;}
   if(previewIds.has(id)){duplicates++;continue;}previewIds.add(id);
   const companyName=typeof company==="string"?company:company?.name||"";
   if(!await guard.claim(id,String(job.job_title||""),companyName,sourceUrl)){duplicates++;continue;}
   // A durable claim is recorded before the chargeable call; an uncertain result is never retried.
   details++;await beforeRequest?.();
   let detail:Response;
   try{detail=await fetch(`https://dashboard.mantiks.io/api/v2/jobs/${encodeURIComponent(id)}`,{headers:{Accept:"application/json","X-API-KEY":key},signal:AbortSignal.timeout(20000),redirect:"error"});}catch{throw fail("Mantiks job detail outcome is uncertain. Saved jobs remain available; the detail will not be charged again automatically.");}
   if(!detail.ok)throw fail(mantiksHttpError(detail.status));
   let raw:any;try{raw=await detail.json();}catch{throw fail("Mantiks job detail response is invalid; its outcome is retained and will not be retried automatically.");}
   const full=raw?.job&&typeof raw.job==="object"?raw.job:raw;
   const p=normalize({...full,id:full?.id||id},full?.company||raw?.company||company,job,company);
   if(!p){!singapore(mantiksLocation(full?.location)||previewLocation)?skipped++:invalid++;continue;}
   const canonical=normalizeJobUrl(p.sourceUrl);
   if(urls.has(canonical)){duplicates++;continue;}urls.add(canonical);
   await guard.received(id,p.sourceUrl,p);proposals.push(p);
 }
 return finish(rows.length,previewEndpoint,true,{creditsUsed:null,creditsRemaining:null});
}
export function mantiksHttpError(status:number){return status===401||status===403?`Mantiks authentication or API permission failed (HTTP ${status}). Check the backend key and plan access.`:status===402?"Mantiks credits are insufficient (HTTP 402).":status===429?"Mantiks rate limit reached (HTTP 429). Saved results remain available; no detail request is retried automatically.":`Mantiks request failed (HTTP ${status}). Check the provider console; raw error content is omitted.`;}
