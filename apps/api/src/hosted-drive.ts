import { createHash, createSign, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Database, Sql } from "./db.js";
import { activeHostedDriveFolder } from "./hosted-drive-scope.js";
import { extractMetadata, extractPdf, resumePhone } from "./resume-index.js";

export const driveFiles = "https://www.googleapis.com/drive/v3/files";
const tokenEndpoint = "https://oauth2.googleapis.com/token";
const maxDrivePdfBytes = 3 * 1024 * 1024;
export const folderIdPattern = /^[\w-]{10,128}$/;
const credentialsSchema = z.object({ client_email: z.email(), private_key: z.string().min(100) });
const oauthSchema = z.object({ client_id: z.string().endsWith(".apps.googleusercontent.com"), client_secret: z.string().min(1), refresh_token: z.string().min(1) });
export const drivePageSchema = z.object({
  nextPageToken: z.string().optional(),
  files: z.array(z.object({
    id: z.string().regex(folderIdPattern), name: z.string(), size: z.string().optional(), md5Checksum: z.string().optional(),
  })).default([]),
});
let cachedToken: { credentialHash: string; value: string; expiresAt: number } | undefined;

export async function initializeHostedDriveIntake(db: Database) {
  await db.transaction(async (tx) => {
    if (db.mode === "postgres") await tx.query("SELECT pg_advisory_xact_lock(724040)");
    await tx.query(`CREATE TABLE IF NOT EXISTS hosted_drive_scan (
      folder_id text PRIMARY KEY, cursor text, leased_until timestamptz, lease_token text
    )`);
    await tx.query(`CREATE TABLE IF NOT EXISTS hosted_drive_import (
      file_id text PRIMARY KEY, revision text NOT NULL, resume_id text NOT NULL REFERENCES private_resumes(id),
      candidate_id text NOT NULL REFERENCES records(id)
    )`);
    if (db.mode === "postgres") {
      await tx.query("ALTER TABLE hosted_drive_scan ENABLE ROW LEVEL SECURITY");
      await tx.query("ALTER TABLE hosted_drive_import ENABLE ROW LEVEL SECURITY");
      await tx.query("REVOKE ALL ON TABLE hosted_drive_scan, hosted_drive_import FROM PUBLIC, anon, authenticated");
    }
  });
}

function serviceAccountGrant(credentialsJson: string) {
  const credentials = credentialsSchema.parse(JSON.parse(credentialsJson));
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const claims = encode({ alg: "RS256", typ: "JWT" }) + "." + encode({
    iss: credentials.client_email,
    scope: "https://www.googleapis.com/auth/drive.readonly",
    aud: tokenEndpoint,
    iat: now,
    exp: now + 3600,
  });
  const signature = createSign("RSA-SHA256").update(claims).sign(credentials.private_key, "base64url");
  return new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: claims + "." + signature });
}

export async function accessToken(credentialsJson: string, oauth: boolean, signal = AbortSignal.timeout(15000)) {
  const credentialHash = createHash("sha256").update(String(oauth)).update(credentialsJson).digest("hex");
  if (cachedToken?.credentialHash === credentialHash && cachedToken.expiresAt > Date.now() + 60000) return cachedToken.value;
  const body = oauth
    ? new URLSearchParams({ grant_type: "refresh_token", ...oauthSchema.parse(JSON.parse(credentialsJson)) })
    : serviceAccountGrant(credentialsJson);
  const response = await fetch(tokenEndpoint, {
    method: "POST", redirect: "error", signal, body,
  });
  if (!response.ok) throw new Error("Drive authorization failed");
  const token = z.object({ access_token: z.string(), expires_in: z.number() }).parse(await response.json());
  cachedToken = { credentialHash, value: token.access_token, expiresAt: Date.now() + 1000 * token.expires_in };
  return token.access_token;
}

async function refreshDriveFolder(db: Sql, fileId: string, revision: string, folder: string) {
  if (activeHostedDriveFolder() !== folder) return;
  await db.query(
    "UPDATE records r SET data=jsonb_set(r.data, '{sourceDriveFolderId}', to_jsonb($3::text)) " +
    "FROM hosted_drive_import d WHERE d.resume_id=r.id AND d.file_id=$1 AND d.revision=$2 " +
    "AND r.data->>'sourceDriveFolderId' IS DISTINCT FROM $3",
    [fileId, revision, folder],
  );
}

export type DrivePdfFile = z.infer<typeof drivePageSchema>["files"][number];

function drivePdfRevision(file: DrivePdfFile) {
  const size = Number(file.size);
  return Number.isInteger(size) && size > 0 && size <= maxDrivePdfBytes &&
    /^[a-f0-9]{32}$/i.test(file.md5Checksum ?? "") ? file.md5Checksum : undefined;
}

export async function downloadDrivePdf(token: string, file: DrivePdfFile, signal = AbortSignal.timeout(15000)) {
  const revision = drivePdfRevision(file);
  if (!revision) return;
  const size = Number(file.size);
  const response = await fetch(driveFiles + "/" + encodeURIComponent(file.id) + "?alt=media&supportsAllDrives=true", {
    headers: { authorization: "Bearer " + token }, redirect: "error", signal,
  });
  if (!response.ok || !response.body) throw new Error("Drive file download failed");
  const chunks: Uint8Array[] = [];
  const reader = response.body.getReader();
  let length = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    length += next.value.byteLength;
    if (length > size) {
      await reader.cancel();
      return;
    }
    chunks.push(next.value);
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.length !== size || bytes.subarray(0, 5).toString() !== "%PDF-" ||
      createHash("md5").update(bytes).digest("hex") !== revision.toLowerCase()) return;
  return bytes;
}

async function importFile(db: Database, folder: string, token: string, file: DrivePdfFile, deadline: AbortSignal) {
  const revision = drivePdfRevision(file);
  if (!revision) return;
  if ((await db.query("SELECT 1 FROM hosted_drive_import WHERE file_id=$1 AND revision=$2", [file.id, revision])).rows.length) {
    await refreshDriveFolder(db, file.id, revision, folder);
    return;
  }
  const bytes = await downloadDrivePdf(token, file, AbortSignal.any([deadline, AbortSignal.timeout(15000)]));
  if (!bytes) return;
  const size = bytes.length;
  const filename = file.name.replace(/[\\/\x00-\x1f]/g, "_").slice(0, 255);
  let text = "";
  try {
    const parsed = await extractPdf(bytes);
    text = [parsed.header, ...parsed.chunks.filter(({ page }) => page > 1).map(({ text }) => text)].join("\n").slice(0, 30000);
  } catch {
    // Keep a file that could not be parsed available to the recruiter.
  }
  const meta = extractMetadata(filename, text);
  await db.transaction(async (tx) => {
    if (db.mode === "postgres") await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["drive-resume:" + file.id]);
    const prior = (await tx.query<{ revision: string; resume_id: string; candidate_id: string }>(
      "SELECT revision,resume_id,candidate_id FROM hosted_drive_import WHERE file_id=$1", [file.id],
    )).rows[0];
    if (prior?.revision === revision) {
      await refreshDriveFolder(tx, file.id, revision, folder);
      return;
    }
    const resumeId = prior?.resume_id ?? randomUUID();
    const candidateId = prior?.candidate_id ?? randomUUID();
    if (prior) {
      await tx.query("SELECT id FROM private_resumes WHERE id=$1 FOR UPDATE", [resumeId]);
      if ((await tx.query("SELECT 1 FROM hosted_resume_ingest WHERE resume_id=$1 AND state='processing' AND lease_until>now()", [resumeId])).rows.length) return;
      const retired = (await tx.query("DELETE FROM hosted_resume_ingest WHERE resume_id=$1 RETURNING resume_hash", [resumeId])).rows[0];
      if (retired?.resume_hash) await tx.query("DELETE FROM indexed_resume WHERE hash=$1", [retired.resume_hash]);
    }
    await tx.query(`INSERT INTO private_resumes(id,bytes) VALUES($1,$2)
      ON CONFLICT(id) DO UPDATE SET bytes=EXCLUDED.bytes`, [resumeId, bytes]);
    await tx.query(`INSERT INTO records(id,kind,data) VALUES($1,'resume',$2),($3,'candidate',$4)
      ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data`, [
      resumeId, JSON.stringify({ candidateId, filename, size, type: "pdf", sourceDriveFolderId: folder, classification: "confidential" }),
      candidateId, JSON.stringify({
        name: meta.candidateName, email: meta.email, phone: resumePhone(text.slice(0, 1800)), title: meta.title,
        skills: meta.skills, experience: text, resumeId, source: "private_drive", classification: "confidential",
        status: "Needs recruiter review",
      }),
    ]);
    await tx.query(`INSERT INTO hosted_drive_import(file_id,revision,resume_id,candidate_id) VALUES($1,$2,$3,$4)
      ON CONFLICT(file_id) DO UPDATE SET revision=EXCLUDED.revision`, [file.id, revision, resumeId, candidateId]);
  });
}

export type DriveScanResult = {
  status: "completed" | "failed" | "cursor_reset" | "already_running" | "not_configured";
  filesChecked: number;
};

export function configuredResumeDrive() {
  const folder = process.env.TALENTOR_HOSTED_DRIVE_FOLDER_ID?.trim();
  const serviceAccount = process.env.TALENTOR_HOSTED_DRIVE_SERVICE_ACCOUNT_JSON;
  const oauth = process.env.TALENTOR_HOSTED_DRIVE_OAUTH_JSON ||
    (serviceAccount ? undefined : process.env.TALENTOR_JOB_DRIVE_OAUTH_JSON);
  const credentials = oauth || serviceAccount;
  return folder && credentials ? { folder, credentials, oauth: Boolean(oauth) } : null;
}

export async function scanHostedDrive(db: Database): Promise<DriveScanResult> {
  const configuration = configuredResumeDrive();
  if (!configuration) return { status: "not_configured", filesChecked: 0 };
  const { folder, credentials, oauth } = configuration;
  if (!folderIdPattern.test(folder) || folder === process.env.TALENTOR_JOB_DRIVE_FOLDER_ID?.trim()) {
    throw new Error("Résumé intake requires its own Drive folder.");
  }
  const lease = randomUUID();
  const scan = (await db.query<{ cursor: string | null }>(`
    INSERT INTO hosted_drive_scan(folder_id,leased_until,lease_token) VALUES($1,now()+interval '4 minutes',$2)
    ON CONFLICT(folder_id) DO UPDATE SET leased_until=EXCLUDED.leased_until,lease_token=EXCLUDED.lease_token
    WHERE hosted_drive_scan.leased_until IS NULL OR hosted_drive_scan.leased_until<now()
    RETURNING cursor`, [folder, lease])).rows[0];
  if (!scan) return { status: "already_running", filesChecked: 0 };
  let cursor = scan.cursor;
  let filesChecked = 0;
  const deadline = AbortSignal.timeout(40000);
  try {
    const token = await accessToken(credentials, oauth, AbortSignal.any([deadline, AbortSignal.timeout(10000)]));
    const query = new URLSearchParams({
      q: "'" + folder + "' in parents and trashed=false and mimeType='application/pdf'",
      fields: "nextPageToken,files(id,name,size,md5Checksum)", pageSize: "3",
      supportsAllDrives: "true", includeItemsFromAllDrives: "true",
      ...(cursor ? { pageToken: cursor } : {}),
    });
    const response = await fetch(driveFiles + "?" + query, {
      headers: { authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.any([deadline, AbortSignal.timeout(15000)]),
    });
    if (response.status === 400 && cursor) {
      cursor = null;
      return { status: "cursor_reset", filesChecked };
    }
    if (!response.ok) throw new Error("Drive listing failed");
    const page = drivePageSchema.parse(await response.json());
    for (const file of page.files) {
      deadline.throwIfAborted();
      await importFile(db, folder, token, file, deadline);
      filesChecked++;
    }
    cursor = page.nextPageToken ?? null;
    return { status: "completed", filesChecked };
  } catch {
    console.warn("The private Drive scan is temporarily unavailable.");
    return { status: "failed", filesChecked };
  } finally {
    await db.query("UPDATE hosted_drive_scan SET cursor=$3,leased_until=NULL,lease_token=NULL WHERE folder_id=$1 AND lease_token=$2", [folder, lease, cursor]);
  }
}
