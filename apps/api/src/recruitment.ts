import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { audit, type Database, type Sql } from "./db.js";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { recordPostDraft } from "./mindcase-telemetry.js";
import { agentServerEnabled } from "./config.js";
export const jobSchema = z.object({
  title: z.string().min(2).max(200),
  company: z.string().min(2).max(200),
  category: z.string().min(2).max(100),
  location: z
    .string()
    .regex(/\bsingapore\b/i, "Only Singapore locations are supported")
    .max(200),
  sourceUrl: z
    .url()
    .refine((s) => s.startsWith("https://"), "Use an HTTPS source"),
  description: z.string().max(30000).default(""),
  requirements: z.array(z.string().max(500)).max(40).default([]),
  salary: z.string().max(200).default("Not published"),
  employmentType: z.string().max(100).default("Not published"),
  contactName: z.string().trim().max(160).optional(),
  contactRole: z.string().trim().max(160).optional(),
  contactEmail: z.union([z.email(), z.literal("")]).optional(),
  contactPhone: z.string().trim().max(80).optional(),
  contactProfileUrl: z.union([z.url().refine(s => s.startsWith("https://")), z.literal("")]).optional(),
  contactEvidenceUrl: z.union([z.url().refine(s => s.startsWith("https://")), z.literal("")]).optional(),
  logoUrl: z.union([z.url().refine(s => s.startsWith("https://")), z.literal("")]).optional(),
}).refine(j => !(j.contactName || j.contactRole || j.contactEmail || j.contactPhone || j.contactProfileUrl) || !!j.contactEvidenceUrl, {message:"A contact evidence URL is required when recording contact details",path:["contactEvidenceUrl"]});
export function fingerprint(j: z.infer<typeof jobSchema>) {
  const u = new URL(j.sourceUrl);
  u.hash = "";
  for (const k of [...u.searchParams.keys()])
    if (k.startsWith("utm_")) u.searchParams.delete(k);
  u.searchParams.sort();
  return createHash("sha256")
    .update(u.toString().replace(/\/$/, ""))
    .digest("hex");
}
export async function importJob(db: Database, input: unknown, user: string) {
  const job = jobSchema.parse(input);
  return db.transaction((tx) => importJobTx(tx, job, user));
}
export async function importJobTx(tx: Sql, input: unknown, user: string) {
  const job = jobSchema.parse(input);
  const fp = fingerprint(job);
  const id = randomUUID();
  const result = await tx.query(
    "INSERT INTO records(id,kind,data,fingerprint) VALUES($1,$2,$3,$4) ON CONFLICT(fingerprint) DO NOTHING RETURNING id",
    [
      id,
      "job",
      JSON.stringify({
        ...job,
        synthetic: false,
        sourceStatus: "Public import",
        retrievedAt: new Date().toISOString(),
        contactVerification: (job.contactName || job.contactEmail || job.contactPhone || job.contactProfileUrl) ? "Published evidence recorded" : "Missing evidence",
        companyType: "Unverified",
        vacancyConfirmed: false,
        serviceAgreed: false,
      }),
      fp,
    ],
  );
  if (!result.rows.length) return { duplicate: true };
  const clientId =
    "client-" +
    createHash("sha256")
      .update(job.company.trim().toLowerCase())
      .digest("hex")
      .slice(0, 24);
  await tx.query(
    "INSERT INTO records(id,kind,data) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING",
    [
      clientId,
      "client",
      JSON.stringify({
        name: job.company,
        category: job.category,
        sourceUrl: job.sourceUrl,
        companyType: "Unverified",
        contactVerification: "Missing evidence",
        synthetic: false,
        status: "Prospect",
      }),
    ],
  );
  await audit(
    tx,
    user,
    "job.imported",
    id,
    "Public source preserved; contacts require separate verification.",
  );
  return { id, duplicate: false };
}
export function cleanHtmlText(raw: string): string {
  if (!raw) return "";
  let text = raw;
  // Decode common HTML entities
  text = text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCharCode(parseInt(code, 16)),
    )
    .replace(/&#([0-9]+);/g, (_, code) =>
      String.fromCharCode(parseInt(code, 10)),
    );

  // Replace block and list elements with line breaks and bullets
  text = text
    .replace(/<\/(p|div|h[1-6]|tr)>/gi, "\n\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<(br|hr)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  // Second pass for double-encoded entities
  text = text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");

  return text
    .split("\n")
    .map((line) => line.trim().replace(/[ \t]+/g, " "))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function greenhouse(db: Database, board: string, user: string) {
  if (!/^[a-z0-9_-]{1,80}$/i.test(board))
    throw Object.assign(new Error("Invalid Greenhouse board token"), {
      status: 400,
    });
  const r = await fetch(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs?content=true`,
    { signal: AbortSignal.timeout(15000), redirect: "error" },
  );
  if (!r.ok)
    throw Object.assign(new Error(`Public board unavailable (${r.status})`), {
      status: 422,
    });
  // Bound the stream before decoding; larger boards can contain many long descriptions.
  if (!r.body) throw new Error("Empty board response");
  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 10_000_000) {
      await reader.cancel();
      throw Object.assign(
        new Error("Board response exceeds the 10 MB import limit"),
        { status: 422 },
      );
    }
    chunks.push(value);
  }
  const payload = Buffer.concat(chunks).toString("utf8");
  const body = JSON.parse(payload);
  let imported = 0,
    duplicates = 0;
  for (const j of (body.jobs || [])
    .filter((j: any) => /\bsingapore\b/i.test(j.location?.name || ""))
    .slice(0, 100)) {
    if (!/\bsingapore\b/i.test(j.location?.name || "")) continue;
    const result = await importJob(
      db,
      {
        title: j.title,
        company: `Greenhouse board: ${board}`,
        category: j.departments?.[0]?.name || "Uncategorised",
        location: j.location.name,
        sourceUrl: j.absolute_url,
        description: cleanHtmlText(String(j.content || "")).slice(0, 30000),
      },
      user,
    );
    result.duplicate ? duplicates++ : imported++;
  }
  return { imported, duplicates };
}
export function matchEvidence(requirements: string[], experience: string) {
  return requirements.map((criterion) => {
    const sentences = experience.split(/(?<=[.!?])\s+|\n/);
    const evidence = sentences.find((s) =>
      s.toLowerCase().includes(criterion.toLowerCase()),
    );
    return {
      criterion,
      evidence: evidence || null,
      status: evidence ? "Documented" : "Missing information",
      uncertainty:
        "Keyword evidence only; recruiter must validate depth, dates and relevance.",
    };
  });
}
export const contactSchema = z
  .object({
    contactName: z.string().max(160).default(""),
    contactRole: z.string().max(160).default(""),
    contactEmail: z.union([z.email(), z.literal("")]).default(""),
    contactPhone: z.string().max(80).default(""),
    contactWhatsApp: z.enum(["yes", "no"]).default("no").transform(v => v === "yes"),
    contactProfileUrl: z
      .union([z.url().refine((s) => s.startsWith("https://")), z.literal("")])
      .default(""),
    contactEvidenceUrl: z.url().refine((s) => s.startsWith("https://")),
    companyWebsite: z
      .union([z.url().refine((s) => s.startsWith("https://")), z.literal("")])
      .default(""),
    companyType: z.enum(["Employer", "Recruitment agency", "Unverified"]),
    contactVerification: z.enum([
      "Published evidence recorded",
      "Verified by recruiter",
    ]),
    verificationNotes: z.string().min(10).max(2000),
  })
  .refine(
    (j) => !!(j.contactName || j.contactEmail || j.contactPhone || j.contactProfileUrl),
    "Record at least one published contact field",
  ).refine(j => !j.contactWhatsApp || /^\+[1-9][0-9]{7,14}$/.test(j.contactPhone), "WhatsApp requires a published number in international format, for example +6591234567");
function assertConfirmedPost(job: Record<string, unknown> | undefined) {
  if (!job || job.retiredDiscoveryProvider || job.removedByRecruiter)
    throw Object.assign(new Error("Job not found"), { status: 404 });
  if (job.vacancyConfirmed !== true)
    throw Object.assign(new Error("Confirm the vacancy before preparing a recruitment post."), { status: 409 });
}

export function buildRecruitmentPost(job: Record<string, unknown>, jobId: string) {
  const text = (value: unknown, length = 250) => typeof value === "string"
    ? value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, length) : "";
  const title = text(job.title) || "Open role";
  const location = text(job.location);
  const employment = text(job.employmentType).replace(/_/g, " ");
  const requirements = Array.isArray(job.requirements) ? job.requirements
    .map((requirement) => text(requirement, 240)).filter(Boolean).slice(0, 6) : [];
  const origin = process.env.APP_ORIGIN || "http://127.0.0.1:5173";
  const application = new URL("/apply", origin);
  application.searchParams.set("job", jobId);
  const host = application.hostname;
  const publicLinkConfigured = application.protocol === "https:" &&
    host.includes(".") && !/^\d+(?:\.\d+){3}$/.test(host) && !/\.(?:localhost|local|test|internal)$/i.test(host);
  const body = [
    `Talentor is searching for candidates for ${title}${location ? ` in ${location}` : ""}.`,
    employment ? `Employment type • ${employment}` : "",
    requirements.length ? `What you’ll bring\n${requirements.map((requirement) => `• ${requirement}`).join("\n")}` : "",
    "Interested? Apply with your resume. Our recruitment team will review your application.",
  ].filter(Boolean).join("\n\n");
  return { title, location, employment, body, applicationUrl: application.href, publicLinkConfigured,
    serviceAgreed: job.serviceAgreed === true };
}

export async function previewRecruitmentPost(db: Database, jobId: string) {
  const job = (await db.query("SELECT data FROM records WHERE id=$1 AND kind='job'", [jobId])).rows[0]?.data;
  if (agentServerEnabled()) {
    assertConfirmedPost(job);
    const saved = (await db.query("SELECT draft FROM hosted_job_outputs WHERE job_id=$1", [jobId])).rows[0]?.draft;
    if (saved) return { ...saved, serviceAgreed: job.serviceAgreed === true, preparedByAgent: true };
  }
  if (!agentServerEnabled() && (!process.argv.includes("--local-dev") || process.env.VERCEL || process.env.NODE_ENV === "production")) {
    assertConfirmedPost(job);
    return { ...buildRecruitmentPost(job, jobId), preparedByAgent: false };
  }
  const started = Date.now();
  let draft: ReturnType<typeof buildRecruitmentPost> | undefined;
  try {
    const state = Annotation.Root({ prepared: Annotation<boolean>() });
    const graph = new StateGraph(state)
      .addNode("check_confirmed_vacancy", () => {
        assertConfirmedPost(job);
        return { prepared: false };
      })
      .addNode("prepare_recruitment_post", () => {
        draft = buildRecruitmentPost(job, jobId);
        return { prepared: true };
      })
      .addEdge(START, "check_confirmed_vacancy")
      .addEdge("check_confirmed_vacancy", "prepare_recruitment_post")
      .addEdge("prepare_recruitment_post", END)
      .compile();
    await graph.invoke({});
    if (!draft) throw new Error("Recruitment draft was not prepared.");
    recordPostDraft(started, true);
    return { ...draft, preparedByAgent: false };
  } catch (error) {
    recordPostDraft(started, false);
    throw error;
  }
}

export async function createRecruitmentDraft(
  db: Database,
  jobId: string,
  kind: "client_email_draft" | "recruitment_post",
  user: string,
  editedBody?: string,
) {
  return db.transaction(async (tx) => {
    const job = (
      await tx.query(
        "SELECT data FROM records WHERE id=$1 AND kind='job' FOR UPDATE",
        [jobId],
      )
    ).rows[0]?.data;
    if (!job) throw Object.assign(new Error("Job not found"), { status: 404 });
    if (kind === "recruitment_post") assertConfirmedPost(job);
    if (
      kind === "recruitment_post" &&
      (!job.vacancyConfirmed || !job.serviceAgreed)
    )
      throw Object.assign(
        new Error(
          "Record vacancy confirmation and service agreement before preparing a recruitment post",
        ),
        { status: 409 },
      );
    const post = kind === "recruitment_post" ? buildRecruitmentPost(job, jobId) : undefined;
    const draft =
      post
        ? `${editedBody || post.body}\n\nApply: ${post.applicationUrl}`
        : `Subject: Enquiry about your ${job.title} vacancy\n\nDear ${job.contactName || "hiring team"},\n\nWe saw your ${job.title} vacancy in ${job.location}. Could you confirm whether it remains available and whether ${job.company} would consider Talentor’s recruitment service?\n\nWe can assist with sourcing and reviewing candidates against your documented requirements. Please let us know the appropriate next step.\n\nKind regards,\nTalentor Recruitment\n\nOriginal source: ${job.sourceUrl}\n[Internal draft — delivery disabled]`;
    const id = randomUUID();
    await tx.query(
      "INSERT INTO tasks(id,title,status,agent_id,step,result,created_by) VALUES($1,$2,'waiting_for_approval','coordination',2,$3,$4)",
      [
        id,
        `${kind === "recruitment_post" ? "Recruitment post" : "Client enquiry"}: ${job.title}`,
        JSON.stringify({
          jobId,
          kind,
          summary: "Recruiter-requested template draft prepared without AI.",
          draft,
        }),
        user,
      ],
    );
    await tx.query(
      "INSERT INTO approvals(id,task_id,kind,status,draft,evidence) VALUES($1,$2,$3,'pending',$4,$5)",
      [
        randomUUID(),
        id,
        kind,
        draft,
        JSON.stringify({
          jobId,
          sourceUrl: job.sourceUrl,
          contactEvidenceUrl: job.contactEvidenceUrl || null,
          synthetic: !!job.synthetic,
          contactVerified: job.contactVerification === "Verified by recruiter",
          contactSnapshot: { email: job.contactEmail || "", profileUrl: job.contactProfileUrl || "", phone: job.contactPhone || "", whatsapp: job.contactWhatsApp === true, evidenceUrl: job.contactEvidenceUrl || "" },
          missingInformation:
            kind === "recruitment_post"
              ? [
                  "Publishing connection",
                  ...(!post?.publicLinkConfigured ? ["Public application URL before external sharing"] : []),
                ]
              : [
                  ...(job.contactEmail ? [] : ["Published recipient email"]),
                  ...(job.contactEvidenceUrl ? [] : ["Contact evidence URL"]),
                  ...(!job.vacancyConfirmed ? ["Vacancy confirmation"] : []),
                  ...(!job.serviceAgreed ? ["Service agreement"] : []),
                ],
        }),
      ],
    );
    await audit(
      tx,
      user,
      "draft.prepared",
      id,
      "Template draft prepared for review; no external sending or publishing.",
    );
    return { id };
  });
}
