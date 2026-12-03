import { agentServerEnabled } from "./config.js";
import type { Database } from "./db.js";

export function activeHostedDriveFolder() {
  if (!agentServerEnabled() || process.env.TALENTOR_HOSTED_DRIVE_SCOPE_ACTIVE_FOLDER !== "true") return null;
  return process.env.TALENTOR_HOSTED_DRIVE_FOLDER_ID?.trim() || null;
}

// The caller supplies the folder parameter. Direct uploads remain eligible.
export function hostedResumeInScope(folder: string) {
  return `(${folder}::text IS NULL OR r.data->>'sourceDriveFolderId'=${folder}::text
    OR NOT EXISTS (SELECT 1 FROM hosted_drive_import d WHERE d.resume_id=r.id))`;
}

export const scopedIndexedResumes = "SELECT s.resume_hash FROM hosted_resume_ingest s JOIN records r ON r.id=s.resume_id " +
  "WHERE s.state='indexed' AND " + hostedResumeInScope("$1");

// Local indexed files without a candidate record appear in Talent. For a
// linked record, use the same stage rules as the candidate list.
export const talentIndexedResumes = `SELECT i.hash AS resume_hash FROM indexed_resume i WHERE
  (NOT EXISTS (SELECT 1 FROM hosted_resume_ingest s WHERE s.resume_hash=i.hash)
    AND $1::text IS NULL)
  OR EXISTS (SELECT 1 FROM hosted_resume_ingest s
    JOIN records r ON r.id=s.resume_id AND r.kind='resume'
    JOIN records c ON c.id=r.data->>'candidateId' AND c.kind='candidate'
    WHERE s.resume_hash=i.hash AND s.state='indexed' AND ${hostedResumeInScope("$1")}
      AND COALESCE(c.data->>'removedByRecruiter','false')<>'true'
      AND COALESCE(c.data->>'workflowStage','')<>'pitch'
      AND (COALESCE(c.data->>'source','') NOT IN ('linkedin','linkedin_api')
        OR c.data->>'workflowStage'='talent' OR c.data->>'movedToTalent'='true'))`;

export async function activeHostedResumeHashes(db: Database, folder = activeHostedDriveFolder()) {
  const { rows } = await db.query<{ resume_hash: string }>(talentIndexedResumes, [folder]);
  return rows.map(({ resume_hash }) => resume_hash);
}
