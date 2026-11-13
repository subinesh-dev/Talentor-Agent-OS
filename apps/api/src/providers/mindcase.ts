import { z } from "zod";
import { tracedDiscoveryFetch, type DiscoveryTrace } from "../discovery-transport.js";
import { cleanHtmlText, jobSchema } from "../recruitment.js";
import { extractPublishedContacts } from "../contact-intelligence.js";
import { detectAgencyRestrictions } from "../agency-restrictions.js";

import {mindcaseRequest} from "./mindcase-sources.js";
export type MindcaseRun = {
  source?: string; board?: string;
  idempotencyKey: string;
  jobId?: string | null;
  params: { jobTitles: string; locations: string; maxResults: number; postedLimit: string };
  createdAt: string;
  checkpoint: (jobId: string) => Promise<void>;
};
export class MindcaseError extends Error {
  constructor(message: string, public terminal = false, public pending = false) { super(message); }
}
const safeHttps = (value: unknown): string | undefined => {
  if (typeof value !== "string") return;
  try { const u = new URL(value); if (u.protocol === "https:" && !u.username && !u.password) return u.href; } catch {}
};
const rowSchema = z.object({
  jobId: z.union([z.string(), z.number()]).optional(), jobUrl: z.string(),
  jobTitle: z.string().min(2).max(200), companyName: z.string().min(2).max(200),
  description: z.string().nullish(), employmentType: z.string().nullish(),
  city: z.string().nullish(), state: z.string().nullish(), country: z.string().nullish(),
  recruiterName: z.string().max(160).nullish(), recruiterUrl: z.string().nullish(),
  companyWebsite: z.string().nullish(), posted: z.string().nullish(),
  salaryMin: z.number().nullish(), salaryMax: z.number().nullish(), salaryCurrency: z.string().nullish(), salaryPeriod: z.string().nullish(),
});

export function normalizeMindcaseJobs(rows: unknown[], limit: number) {
  const proposals: any[] = []; let skipped = 0, invalid = 0;
  for (const raw of rows.slice(0, limit)) {
    const x=raw as any;
    const parsed = rowSchema.safeParse({...x,companyName:x?.companyName || (typeof x?.company==="string"?x.company:x?.company?.name) || x?.client?.companyName,description:x?.description||x?.jobDescription,country:x?.country || (Array.isArray(x?.locations)?x.locations.join(", "):x?.location),recruiterName:x?.recruiterName||x?.walkInContact});
    if (!parsed.success) { invalid++; continue; }
    const r = parsed.data;
    const location = [r.city, r.state, r.country].filter(Boolean).join(", ");
    if (!/\bsingapore\b|^SG$/i.test(location)) { skipped++; continue; }
    const sourceUrl = safeHttps(r.jobUrl);
    if (!sourceUrl) { invalid++; continue; }
    const description = cleanHtmlText(r.description || "").slice(0, 30000);
    const contacts = extractPublishedContacts(description, sourceUrl, "mindcase");
    const recruiterUrl = safeHttps(r.recruiterUrl);
    if (r.recruiterName || recruiterUrl) contacts.unshift({
      relationship: "unverified_candidate", name: r.recruiterName || undefined,
      linkedinUrl: recruiterUrl, sourceProvider: "mindcase", evidenceUrl: sourceUrl,
      evidenceSnippet: "Recruiter reported in Mindcase Jobs response",
      verificationStatus: "provider_reported", observedAt: new Date().toISOString(),
    });
    const email = contacts.filter(c => c.email);
    const restriction = detectAgencyRestrictions(description);
    const job = {
      title: r.jobTitle, company: r.companyName, category: "General", location: "Singapore",
      sourceUrl, description, employmentType: r.employmentType || "Not published",
      salary: r.salaryMin != null ? [r.salaryCurrency, r.salaryMin, r.salaryMax != null ? `– ${r.salaryMax}` : "", r.salaryPeriod].filter(Boolean).join(" ") : "Not published",
      contactName: r.recruiterName || undefined, contactProfileUrl: recruiterUrl,
      contactEmail: email.length === 1 ? email[0].email : undefined,
      contactEvidenceUrl: contacts.length ? sourceUrl : undefined,
      provider: "mindcase", providerJobId: r.jobId != null ? String(r.jobId) : null,
      companyWebsite: safeHttps(r.companyWebsite), publishedAt: r.posted || null,
      contacts, contactVerification: contacts.length ? "Provider evidence; recruiter verification required" : "Missing evidence",
      agencyRestrictionStatus: restriction.status, agencyRestrictionEvidence: restriction.evidenceExcerpt,
    };
    const checked = jobSchema.safeParse(job);
    if (!checked.success) { invalid++; continue; }
    proposals.push({ ...job, ...checked.data });
  }
  return { proposals, imported: 0, duplicates: 0, skipped, invalid, examined: rows.length, limit,
    coverage: "Mindcase job sources; recruiter fields when supplied, emails only when published in the description." };
}

export async function fetchMindcaseJobs(run: MindcaseRun, beforeRequest?: () => Promise<void>, trace?: DiscoveryTrace) {
  const fetch = tracedDiscoveryFetch(trace);
  const key = process.env.MINDCASE_API_KEY?.trim();
  if (!key) throw new MindcaseError("Mindcase API key is not configured. Set MINDCASE_API_KEY in the backend environment.");
  if (process.env.MINDCASE_JOB_SEARCH_ENABLED !== "true") throw new MindcaseError("Mindcase scans are disabled. Set MINDCASE_JOB_SEARCH_ENABLED=true after configuring your prepaid account.");
  // The provider retains idempotency keys for 24 hours. Never replay an uncertain POST after that window.
  if (!run.jobId && Date.now() - new Date(run.createdAt).getTime() > 23 * 3600000)
    throw new MindcaseError("Mindcase run outcome is uncertain and its safe retry window has expired. Check the provider console before retrying.");
  const {endpoint,params}=mindcaseRequest(run.source || "linkedin",run.params,run.board);
  const started = Date.now();
  const request = async (url: string, method: "GET" | "POST") => {
    await beforeRequest?.();
    let res: Response;
    try { res = await fetch(url, { method, redirect: "error", signal: AbortSignal.timeout(25000),
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "Content-Type": "application/json", ...(method === "POST" ? { "Idempotency-Key": run.idempotencyKey } : {}) },
      ...(method === "POST" ? { body: JSON.stringify({ params }) } : {}),
    }); } catch { throw new MindcaseError("Mindcase connection interrupted. Scan again to resume the same saved run safely."); }
    if (!res.ok) {
      const message = res.status === 401 || res.status === 403 ? "Mindcase authentication failed; check the backend API key."
        : res.status === 402 ? "Mindcase prepaid balance is insufficient; check your account."
        : res.status === 429 ? "Mindcase rate limit reached. Wait before resuming the saved run."
        : res.status === 400 || res.status === 422 ? "Mindcase rejected the search settings. Check the keyword and location."
        : `Mindcase request failed (HTTP ${res.status}). Resume the saved run later.`;
      throw new MindcaseError(message, [400,401,402,403,422].includes(res.status));
    }
    let body: any;
    try { body = await res.json(); } catch { throw new MindcaseError("Mindcase returned invalid JSON. Resume the saved run later."); }
    if (!body || typeof body !== "object" || !["queued","running","completed","failed","cancelled","rejected_balance"].includes(body.status))
      throw new MindcaseError("Mindcase returned an unsupported response. The saved run has been retained.");
    if (body.job_id != null) {
      if (typeof body.job_id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.job_id)) throw new MindcaseError("Mindcase returned an invalid run identifier.");
      await run.checkpoint(body.job_id); run.jobId = body.job_id;
    }
    if (["failed","cancelled","rejected_balance"].includes(body.status))
      throw new MindcaseError(body.status === "rejected_balance" ? "Mindcase refused the run because of insufficient prepaid balance." : `Mindcase run ${body.status}; check the provider console.`, true);
    return body;
  };
  const body = await request(run.jobId ? `https://api.mindcase.co/v1/jobs/${encodeURIComponent(run.jobId)}/results` : endpoint + "?wait=true&wait_timeout=15", run.jobId ? "GET" : "POST");
  if (body.status !== "completed") {
    if (!run.jobId) throw new MindcaseError("Mindcase did not return a run identifier. The idempotency key was retained.");
    throw new MindcaseError("Mindcase is collecting jobs. Click Scan now again to check this saved run; it will not start another paid run.", false, true);
  }
  if (body.truncated || !Array.isArray(body.data)) throw new MindcaseError("Mindcase returned incomplete results. The saved run was retained for recovery.");
  return { ...normalizeMindcaseJobs(body.data, run.params.maxResults), diagnostics: {
    endpoint, httpStatus: 200, rawReturned: body.data.length, providerRequestId: run.jobId || null,
    durationMs: Date.now() - started, creditsUsed: null, creditsRemaining: null,
  }};
}
