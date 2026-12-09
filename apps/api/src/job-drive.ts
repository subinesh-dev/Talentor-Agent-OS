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
  summary: z.string().trim().max(700),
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
    summary: "",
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
              text: "Extract structured job fields from the job description text. Use empty string '' or [] when a field is not stated. Do not invent facts. For contactName, use contact person, hiring manager, or reporting-to role if listed. For summary, write one concise 2-3 sentence paragraph summarizing what kind of candidate (background, experience, and core capabilities) the recruiter is searching for.",
            }],
          },
          contents: [{ role: "user", parts: [{ text: text.slice(0, 12000) }] }],
          generationConfig: {
            maxOutputTokens: 2048,
            responseMimeType: "application/json",
            responseJsonSchema: jsonSchema,
          },
        }),
      },
    );
    if (!response.ok) return base;
    const payload = await response.json() as any;
    const raw = (payload?.candidates?.[0]?.content?.parts ?? [])
      .filter((p: any) => !p?.thought)
      .map((p: any) => p?.text ?? "").join("");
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
      summary: parsed.summary || base.summary,
    };
  } catch {
    return base;
  }
}

export async function summarizeJobCandidateNeed(job: {
  title?: string;
  description?: string;
  requirements?: unknown;
}): Promise<string> {
  const key = process.env.GEMINI_API_KEY?.trim();
  const title = typeof job.title === "string" ? job.title.trim() : "";
  const description = typeof job.description === "string" ? job.description.trim() : "";
  const reqs = Array.isArray(job.requirements)
    ? job.requirements.filter((r): r is string => typeof r === "string" && r.trim().length > 0).slice(0, 12)
    : [];
  if (!key || (!description && !reqs.length)) return "";
  try {
    const primaryModel = process.env.DISCOVERY_GEMINI_MODEL || process.env.GEMINI_MODEL || config.model;
    const fallbackModel = "gemini-3.5-flash-lite";
    const requestBody = JSON.stringify({
      systemInstruction: {
        parts: [{
          text: "Write one concise 2-3 sentence paragraph summarizing what kind of candidate (background, experience, and key skills) the recruiter is searching for based on the job listing. Skip company marketing boilerplate and do not invent requirements.",
        }],
      },
      contents: [{
        role: "user",
        parts: [{
          text: JSON.stringify({
            title: title.slice(0, 200),
            requirements: reqs,
            description: description.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 6000),
          }),
        }],
      }],
      generationConfig: {
        maxOutputTokens: 2048,
        responseMimeType: "application/json",
        responseJsonSchema: {
          type: "object",
          properties: { summary: { type: "string" } },
          required: ["summary"],
        },
      },
    });
    const callModel = (modelName: string) =>
      fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          signal: AbortSignal.timeout(12000),
          redirect: "error",
          body: requestBody,
        },
      );
    let response = await callModel(primaryModel);
    if (!response.ok && (response.status === 429 || response.status === 404) && primaryModel !== fallbackModel) {
      response = await callModel(fallbackModel);
    }
    if (!response.ok) return "";
    const payload = await response.json() as any;
    const raw = (payload?.candidates?.[0]?.content?.parts ?? [])
      .filter((p: any) => !p?.thought)
      .map((p: any) => p?.text ?? "").join("").trim();
    const parsed = z.object({ summary: z.string().trim().max(700) }).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.summary : "";
  } catch {
    return "";
  }
}

export async function backfillMissingJobSummaries(db: Database, limit = 10) {
  if (!process.env.GEMINI_API_KEY?.trim()) return 0;
  let updated = 0;
  const proposalRows = (await db.query(
    "SELECT id, data FROM discovery_proposals WHERE COALESCE(data->>'summary','')='' AND (COALESCE(data->>'description','')<>'' OR jsonb_array_length(COALESCE(data->'requirements','[]'::jsonb))>0) LIMIT $1",
    [limit],
  )).rows;
  for (const row of proposalRows) {
    const summary = await summarizeJobCandidateNeed(row.data ?? {});
    if (!summary) continue;
    await db.query(
      "UPDATE discovery_proposals SET data = data || jsonb_build_object('summary', $2::text) WHERE id=$1",
      [row.id, summary],
    );
    updated++;
  }
  const jobRows = (await db.query(
    "SELECT id, data FROM records WHERE kind='job' AND COALESCE(data->>'summary','')='' AND (COALESCE(data->>'description','')<>'' OR jsonb_array_length(COALESCE(data->'requirements','[]'::jsonb))>0) LIMIT $1",
    [limit],
  )).rows;
  for (const row of jobRows) {
    const summary = await summarizeJobCandidateNeed(row.data ?? {});
    if (!summary) continue;
    await db.query(
      "UPDATE records SET data = data || jsonb_build_object('summary', $2::text) WHERE id=$1",
      [row.id, summary],
    );
    updated++;
  }
  return updated;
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
