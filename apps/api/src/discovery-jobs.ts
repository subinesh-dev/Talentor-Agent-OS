import { z } from "zod";
import { audit, type Database, type Sql } from "./db.js";
import { requireRole } from "./auth.js";

// Preserve discovery proposals as source evidence while making the job record
// the stage-bearing item used by all three lists.
export async function materializeJobLeads(db: Sql, proposalId?: string) {
 await db.query(`INSERT INTO records(id,kind,data,fingerprint)
   SELECT p.id,'job',p.data || jsonb_build_object(
     'discoveryProposalId',p.id,'provider',s.provider,'workflowStage','discovered',
     'vacancyConfirmed',false,'serviceAgreed',false,'retrievedAt',p.retrieved_at,
     'agencyRestrictionStatus',p.agency_restriction_status,
     'agencyRestrictionEvidence',p.agency_restriction_evidence,'contactEvidence',p.contact_evidence),p.fingerprint
   FROM discovery_proposals p JOIN discovery_sources s ON s.id=p.source_id
   WHERE p.status='pending' AND s.provider IN ('mindcase','greenhouse','lever','ashby')
     AND ($1::text IS NULL OR p.id=$1)
     AND NOT EXISTS (SELECT 1 FROM records r WHERE r.id=p.id OR r.fingerprint=p.fingerprint)
   ON CONFLICT DO NOTHING`, [proposalId ?? null]);
}

const rowsSql = `SELECT p.id,p.data,p.retrieved_at,p.fingerprint,p.source_id,
 'proposal' AS kind,COALESCE(s.provider,p.data->>'provider','unknown') AS provider,
 'discovered' AS stage,p.agency_restriction_status,p.agency_restriction_evidence,p.is_reposted
 FROM discovery_proposals p LEFT JOIN discovery_sources s ON s.id=p.source_id
 WHERE p.status='pending' AND s.provider IN ('mindcase','greenhouse','lever','ashby') AND NOT EXISTS(SELECT 1 FROM records r WHERE r.kind='job' AND COALESCE(r.data->>'removedByRecruiter','false')<>'true' AND COALESCE(r.data->>'retiredDiscoveryProvider','false')<>'true' AND (r.id=p.record_id OR r.fingerprint=p.fingerprint))
 UNION ALL SELECT r.id,r.data,COALESCE(p.retrieved_at,r.created_at),r.fingerprint,NULL::text,
 'record',COALESCE(r.data->>'provider',s.provider,'unknown'),
 CASE WHEN r.data->>'workflowStage'='verification' THEN 'verification' ELSE 'discovered' END,
 r.data->>'agencyRestrictionStatus',r.data->>'agencyRestrictionEvidence',false
 FROM records r LEFT JOIN discovery_proposals p ON p.id=r.data->>'discoveryProposalId'
 LEFT JOIN discovery_sources s ON s.id=p.source_id
  WHERE r.kind='job' AND COALESCE(r.data->>'removedByRecruiter','false')<>'true' AND COALESCE(r.data->>'retiredDiscoveryProvider','false')<>'true' AND COALESCE(r.data->>'vacancyConfirmed','false')<>'true' AND COALESCE(r.data->>'provider',s.provider,'')<>'drive'`;

export async function countPendingJobStages(db: Database) {
  const { rows } = await db.query<{ discovered: number; verification: number }>(`
    SELECT count(*) FILTER (WHERE stage='discovered')::int AS discovered,
      count(*) FILTER (WHERE stage='verification')::int AS verification
    FROM (${rowsSql}) AS jobs
  `);
  return rows[0];
}

export async function readJobStageSnapshot(db: Database) {
  return (await db.query<{ id: string; data: Record<string, unknown>; stage: string; retrieved_at: string | Date }>(`
    SELECT id, data, stage, retrieved_at FROM (${rowsSql}) AS unconfirmed
    UNION ALL
    SELECT id, data, 'confirmed', created_at FROM records
    WHERE kind='job'
      AND data->>'vacancyConfirmed'='true'
      AND COALESCE(data->>'retiredDiscoveryProvider','false')<>'true'
      AND COALESCE(data->>'removedByRecruiter','false')<>'true'
    ORDER BY retrieved_at DESC, id
  `)).rows;
}

const allRowsSql = `${rowsSql}
 UNION ALL SELECT r.id,r.data,COALESCE(p.retrieved_at,r.created_at),r.fingerprint,NULL::text,
 'record',COALESCE(r.data->>'provider',s.provider,'unknown'),
 CASE WHEN r.data->>'vacancyConfirmed'='true' THEN 'confirmed'
      WHEN r.data->>'workflowStage'='verification' THEN 'verification' ELSE 'discovered' END,
 r.data->>'agencyRestrictionStatus',r.data->>'agencyRestrictionEvidence',false
 FROM records r LEFT JOIN discovery_proposals p ON p.id=r.data->>'discoveryProposalId'
 LEFT JOIN discovery_sources s ON s.id=p.source_id
 WHERE r.kind='job' AND COALESCE(r.data->>'removedByRecruiter','false')<>'true' AND COALESCE(r.data->>'retiredDiscoveryProvider','false')<>'true'
 AND (r.data->>'vacancyConfirmed'='true' OR COALESCE(r.data->>'provider',s.provider,'')='drive')`;

export async function listDiscoveryJobs(db: Database, input: unknown) {
 const q=z.object({stage:z.enum(['discovered','verification','all']).default('discovered'),company:z.string().max(300).default(''),provider:z.string().max(50).default(''),contact:z.enum(['all','any','email','phone','missing']).default('all'),search:z.string().max(300).default(''),page:z.coerce.number().int().min(1).max(100000).default(1)}).parse(input);
 const sourceSql = q.stage === 'all' ? allRowsSql : rowsSql;
 const contact=`(NULLIF(trim(COALESCE(data->>'contactName','')),'') IS NOT NULL OR NULLIF(trim(COALESCE(data->>'contactEmail','')),'') IS NOT NULL OR NULLIF(trim(COALESCE(data->>'contactPhone','')),'') IS NOT NULL OR NULLIF(trim(COALESCE(data->>'contactProfileUrl','')),'') IS NOT NULL)`;
 const where=`($1='all' OR stage=$1) AND ($2='' OR data->>'company'=$2) AND ($3='' OR provider=$3) AND ($4='all' OR ($4='any' AND ${contact}) OR ($4='missing' AND NOT ${contact}) OR ($4='email' AND NULLIF(trim(data->>'contactEmail'),'') IS NOT NULL) OR ($4='phone' AND NULLIF(trim(data->>'contactPhone'),'') IS NOT NULL)) AND ($5='' OR strpos(lower(COALESCE(data->>'title','')||' '||COALESCE(data->>'company','')||' '||COALESCE(data->>'location','')),lower($5))>0)`;
 const args=[q.stage,q.company,q.provider,q.contact,q.search];
 const duplicateLookup = process.env.TALENTOR_IMMEDIATE_MATCH_DEV === "true"
   ? `, COALESCE((
       SELECT jsonb_agg(hit) FROM (
         SELECT other.id,other.data->>'title' AS title,other.data->>'sourceUrl' AS source
         FROM jobs other WHERE other.id<>jobs.id AND (
           NULLIF(trim(jobs.data->>'sourceUrl'),'')=NULLIF(trim(other.data->>'sourceUrl'),'')
           OR (NULLIF(trim(jobs.data->>'title'),'') IS NOT NULL
             AND NULLIF(trim(jobs.data->>'company'),'') IS NOT NULL
             AND NULLIF(trim(jobs.data->>'location'),'') IS NOT NULL
             AND lower(trim(jobs.data->>'title'))=lower(trim(other.data->>'title'))
             AND lower(trim(jobs.data->>'company'))=lower(trim(other.data->>'company'))
             AND lower(trim(jobs.data->>'location'))=lower(trim(other.data->>'location')))
         ) ORDER BY other.retrieved_at DESC,other.id LIMIT 5
       ) hit
     ),'[]'::jsonb) AS possible_duplicates`
   : "";
 const rows=(await db.query(`WITH jobs AS (${sourceSql}) SELECT *,count(*) OVER()::int AS total_count${duplicateLookup} FROM jobs WHERE ${where} ORDER BY retrieved_at DESC,id LIMIT 25 OFFSET $6`,[...args,(q.page-1)*25])).rows;
 let total=rows[0]?.total_count ?? 0;
 if (!rows.length && q.page > 1) {
   total=(await db.query(`WITH jobs AS (${sourceSql}) SELECT count(*)::int AS count FROM jobs WHERE ${where}`,args)).rows[0].count;
 }
 const jobs=rows.map((row) => { const job={...row}; delete job.total_count; return job; });
 const facets=(await db.query(`WITH jobs AS (${sourceSql}) SELECT DISTINCT data->>'company' AS company,provider FROM jobs WHERE ($1='all' OR stage=$1)`,[q.stage])).rows;
 return {jobs,total,page:q.page,pageSize:25,companies:[...new Set(facets.map(x=>x.company).filter(Boolean))].sort(),providers:[...new Set(facets.map(x=>x.provider))].sort()};
}
export async function moveJobToVerification(db:Database,id:string,user:{id:string;role:string}) {
 requireRole(user.role,['admin','recruiter']);
 return db.transaction(async tx=>{
 const r=(await tx.query("SELECT * FROM records WHERE id=$1 AND kind='job' FOR UPDATE",[id])).rows[0];
 if(!r) throw Object.assign(new Error('Job not found'),{status:404});
 if(r.data.vacancyConfirmed) throw Object.assign(new Error('This vacancy is already confirmed'),{status:409});
 await tx.query(`UPDATE records SET data=data || '{"workflowStage":"verification"}'::jsonb WHERE id=$1`,[id]);
 await tx.query("UPDATE discovery_proposals SET status='approved',record_id=$1,reviewed_by=$2,reviewed_at=now() WHERE status='pending' AND (id=$1 OR fingerprint=$3)", [id,user.id,r.fingerprint]);
 await audit(tx,user.id,'job.verification_started',id,'Human moved job to client verification');
 return {stage:'verification'};
 });
}
