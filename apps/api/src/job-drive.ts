import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { config } from "./config.js";
import { audit, type Database } from "./db.js";
import { accessToken, downloadDrivePdf, driveFiles, drivePageSchema, folderIdPattern } from "./hosted-drive.js";
import { extractPdf } from "./resume-index.js";

export function configuredJobDrive() {
  const folder = process.env.TALENTOR_JOB_DRIVE_FOLDER_ID?.trim();
  const serviceAccount = process.env.TALENTOR_JOB_DRIVE_SERVICE_ACCOUNT_JSON;
  const oauth = process.env.TALENTOR_JOB_DRIVE_OAUTH_JSON ||
    (serviceAccount ? undefined : process.env.TALENTOR_HOSTED_DRIVE_OAUTH_JSON);
  const credentials = oauth || serviceAccount || process.env.TALENTOR_HOSTED_DRIVE_SERVICE_ACCOUNT_JSON;
  return folder && credentials ? { folder, credentials, oauth: Boolean(oauth) } : null;
}

const geminiJobSchema = z.object({
  title: z.string().trim().max(200),
  company: z.string().trim().max(200),
  location: z.string().trim().max(200),
  employmentType: z.string().trim().max(100),
  salary: z.string().trim().max(120),
  contactName: z.string().trim().max(150),
  level: z.string().trim().max(120),
  experience: z.string().trim().max(300),
  education: z.string().trim().max(300),
  skills: z.array(z.string().trim().max(80)).max(25),
}).strict();

function jobFields(name: string, text: string) {
  const label = (pattern: string) =>
    text.match(new RegExp("^[ \\t]*(?:" + pattern + ")[ \\t]*(?::[ \\t]*|[ \\t]*\\r?\\n[ \\t]*)([^\\r\\n]+)", "im"))?.[1]?.trim();
  const sectionLine = (pattern: string) =>
    text.match(new RegExp("^[ \\t]*(?:" + pattern + ")[ \\t]*\\r?\\n[ \\t]*(?:[•*-][ \\t]*)?([^\\r\\n]+)", "im"))?.[1]?.trim();
  const filename = name.replace(/[\\/\x00-\x1f]/g, "_").slice(0, 255);
  return {
    filename,
    title: (label("job title|position title|position|role title") || filename.replace(/\.pdf$/i, "") || "Job description").slice(0, 200),
    company: label("company(?: name)?|employer|organisation|organization")?.slice(0, 200) ?? "",
    location: label("geographical location|job location|work location|location")?.slice(0, 200) ?? "",
    employmentType: label("employment type|job type|work type|contract type")?.slice(0, 100) ?? "",
    salary: label("salary|compensation|pay range|remuneration")?.slice(0, 120) ?? "",
    contactName: label("reporting to|reports to|contact person|hiring manager")?.slice(0, 150) ?? "",
    level: label("level|grade|band")?.slice(0, 120) ?? "",
    experience: sectionLine("experience")?.slice(0, 300) ?? "",
    education: sectionLine("education")?.slice(0, 300) ?? "",
    skills: [] as string[],
    description: text,
  };
}

export async function extractJobFields(name: string, text: string, signal?: AbortSignal) {
  const base = jobFields(name, text);
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || !text.trim()) return base;
  try {
    const model = process.env.DISCOVERY_GEMINI_MODEL || config.model;
    const { $schema: _s, ...jsonSchema } = z.toJSONSchema(geminiJobSchema);
    const reqSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000);
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        signal: reqSignal,
        redirect: "error",
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: "Extract structured job fields from the job description text. Use empty string '' or [] when a field is not stated. Do not invent facts. For contactName, use contact person, hiring manager, or reporting-to role if listed.",
            }],
          },
          contents: [{ role: "user", parts: [{ text: text.slice(0, 12000) }] }],
          generationConfig: {
            maxOutputTokens: 1000,
            responseMimeType: "application/json",
            responseJsonSchema: jsonSchema,
          },
        }),
      },
    );
    if (!response.ok) return base;
    const payload = await response.json() as any;
    const raw = payload?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text ?? "").join("") ?? "";
    const parsed = geminiJobSchema.parse(JSON.parse(raw));
    return {
      ...base,
      title: parsed.title || base.title,
      company: parsed.company || base.company,
      location: parsed.location || base.location,
      employmentType: parsed.employmentType || base.employmentType,
      salary: parsed.salary || base.salary,
      contactName: parsed.contactName || base.contactName,
      level: parsed.level || base.level,
      experience: parsed.experience || base.experience,
      education: parsed.education || base.education,
      skills: parsed.skills.length ? parsed.skills : base.skills,
    };
  } catch {
    return base;
  }
}

export async function scanJobDrive(db: Database) {
  const configuration = configuredJobDrive();
  if (!configuration) return { status: "not_configured", imported: 0, skipped: 0 };
  const { folder, credentials, oauth } = configuration;
  if (!folderIdPattern.test(folder) || folder === process.env.TALENTOR_HOSTED_DRIVE_FOLDER_ID?.trim()) {
    throw new Error("Job intake requires its own Drive folder.");
  }

  const lease = randomUUID();
  const scan = (await db.query<{ cursor: string | null }>(`
    INSERT INTO job_drive_scan(folder_id,lease_token,leased_until) VALUES($1,$2,now()+interval '2 minutes')
    ON CONFLICT(folder_id) DO UPDATE SET lease_token=EXCLUDED.lease_token,leased_until=EXCLUDED.leased_until
    WHERE job_drive_scan.leased_until IS NULL OR job_drive_scan.leased_until < now()
    RETURNING cursor`, [folder, lease])).rows[0];
  if (!scan) return { status: "already_running", imported: 0, skipped: 0 };

  let cursor = scan.cursor;
  let imported = 0;
  let skipped = 0;
  const deadline = AbortSignal.timeout(40000);
  try {
    const token = await accessToken(credentials, oauth, AbortSignal.any([deadline, AbortSignal.timeout(10000)]));
    const query = new URLSearchParams({
      q: "'" + folder + "' in parents and trashed=false and mimeType='application/pdf'",
      fields: "nextPageToken,files(id,name,size,md5Checksum)",
      pageSize: "3",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
      ...(cursor ? { pageToken: cursor } : {}),
    });
    const response = await fetch(driveFiles + "?" + query, {
      headers: { authorization: "Bearer " + token }, redirect: "error",
      signal: AbortSignal.any([deadline, AbortSignal.timeout(10000)]),
    });
    if (response.status === 400 && cursor) {
      cursor = null;
      return { status: "cursor_reset", imported, skipped };
    }
    if (!response.ok) throw new Error("Job Drive folder listing failed.");
    const page = drivePageSchema.parse(await response.json());

    for (const file of page.files) {
      deadline.throwIfAborted();
      const id = "drive-job:" + file.id;
      if ((await db.query("SELECT 1 FROM records WHERE id=$1", [id])).rows.length) continue;
      const bytes = await downloadDrivePdf(token, file, AbortSignal.any([deadline, AbortSignal.timeout(10000)]));
      if (!bytes) {
        skipped++;
        continue;
      }
      let description = "";
      try {
        const parsed = await extractPdf(bytes);
        description = [parsed.header, ...parsed.chunks.filter(chunk => chunk.page > 1).map(chunk => chunk.text)]
          .join("\n").replaceAll("\x00", "").trim().slice(0, 30000);
      } catch {
        // Keep the source PDF available for a recruiter to assess manually.
      }
      deadline.throwIfAborted();
      const fields = await extractJobFields(file.name, description, deadline);
      const fingerprint = "drive-pdf:" + createHash("sha256").update(bytes).digest("hex");
      const inserted = await db.transaction(async tx => {
        const validLease = await tx.query(
          "SELECT 1 FROM job_drive_scan WHERE folder_id=$1 AND lease_token=$2 AND leased_until>now() FOR UPDATE",
          [folder, lease],
        );
        if (!validLease.rows.length) throw new Error("Job Drive scan lease expired.");
        const record = await tx.query(`
          INSERT INTO records(id,kind,data,fingerprint) VALUES($1,'job',$2,$3)
          ON CONFLICT DO NOTHING RETURNING id`, [id, JSON.stringify({
          ...fields,
          provider: "drive",
          source: "Google Drive",
          sourceUrl: "https://drive.google.com/file/d/" + file.id + "/view",
          workflowStage: "confirmed",
          vacancyConfirmed: true,
          confirmedAt: new Date().toISOString(),
          classification: "confidential",
        }), fingerprint]);
        if (record.rows.length) await audit(tx, "job-discovery", "job.drive_imported", id, "Job description PDF added directly to Jobs");
        return record.rows.length > 0;
      });
      if (inserted) imported++;
    }
    cursor = page.nextPageToken ?? null;
    return { status: "completed", imported, skipped };
  } catch {
    console.warn("Job Discovery Drive scan failed. Check Drive access and configuration.");
    return { status: "failed", imported, skipped };
  } finally {
    await db.query(`
      UPDATE job_drive_scan SET cursor=$3,lease_token=NULL,leased_until=NULL
      WHERE folder_id=$1 AND lease_token=$2`, [folder, lease, cursor]);
  }
}
