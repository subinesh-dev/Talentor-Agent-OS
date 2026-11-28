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

export async function activeHostedResumeHashes(db: Database, folder = activeHostedDriveFolder()) {
  if (!folder) return undefined;
  const { rows } = await db.query<{ resume_hash: string }>(scopedIndexedResumes, [folder]);
  return rows.map(({ resume_hash }) => resume_hash);
}
