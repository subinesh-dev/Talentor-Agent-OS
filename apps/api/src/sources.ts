import {assertDiscoveryProvider} from "./discovery-providers.js";
import { z } from "zod";
import { tracedDiscoveryFetch, type DiscoveryTrace } from "./discovery-transport.js";
import { fetchMindcaseJobs, type MindcaseRun } from "./providers/mindcase.js";
import {
  greenhouse,
  importJob,
  cleanHtmlText,
  jobSchema,
} from "./recruitment.js";
import type { Database } from "./db.js";
import { recordSourceRequest } from "./discovery-metrics.js";
import { fetchMantiksCompanyJobs } from "./providers/mantiks/company-jobs.js";
import { extractPublishedContacts } from "./contact-intelligence.js";
import { detectAgencyRestrictions } from "./agency-restrictions.js";
import {
  extractLinkedInJobId,
  computeRepostGroupId,
} from "./job-deduplication.js";

export type Input = {
  provider: "greenhouse" | "lever" | "ashby" | "jsearch" | "serpapi" | "jooble" | "mantiks" | "mindcase";
  board: string;
  companyName?: string;
  searchMode?: "company_jobs" | "broad_jobs" | "exact_verification";
  companyDomain?: string | null;
  searchKeyword?: string | null;
  publicationWindowDays?: number;
  targetJobUrl?: string | null;
  providerConfig?: Record<string, unknown>;
  mindcaseRun?: MindcaseRun;
  trace?: DiscoveryTrace;
  location?: string;
};
const fail = (message: string, status = 422) =>
  Object.assign(new Error(message), { status });
export async function readPublicJson(url: string, beforeRequest?: () => Promise<void>) {
  let r: Response;
  try {
    await beforeRequest?.();
    r = await fetch(url, {
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
  } catch {
    throw fail("Public job source is unavailable. Try again later.");
  }
  if (!r.ok)
    throw fail(
      "Public board unavailable (" +
        r.status +
        "). Check the board identifier.",
    );
  if (!r.body) throw fail("Empty public board response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = r.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 10_000_000) {
        await reader.cancel();
        throw fail("Public board exceeds the 10 MB limit");
      }
      chunks.push(value);
    }
  } catch (e) {
    if ((e as any).status) throw e;
    throw fail("Public board response was interrupted. Try again later.");
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw fail("Public board returned invalid JSON");
  }
}
export function publishedContactEmail(description: string, sourceUrl: string) {
  const matches = [
    ...description.matchAll(
      /(?:contact|email|e-mail|reach out|how to apply|send your (?:resume|cv)|send (?:resume|cv)|apply to|applications to)[^\n@]{0,140}?([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi
    ),
  ];
  const emails = [...new Set(matches.map((m) => m[1]))];
  if (emails.length !== 1 || !z.string().email().safeParse(emails[0]).success) return {};
  return { contactEmail: emails[0], contactEvidenceUrl: sourceUrl };
}
// Convert only supported public ATS posting URLs to known API endpoints. Never fetch arbitrary links.
export function boardFromJobUrl(value: string): Input | null {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
    const providers: Record<string, Input["provider"]> = {
      "boards.greenhouse.io": "greenhouse", "job-boards.greenhouse.io": "greenhouse",
      "jobs.lever.co": "lever", "jobs.ashbyhq.com": "ashby",
    };
    const provider = providers[u.hostname];
    const parts = u.pathname.split("/").filter(Boolean);
    if (!provider || parts.length < 2 || !/^[a-z0-9_-]{1,80}$/i.test(parts[0])) return null;
    return {provider, board: parts[0]};
  } catch { return null; }
}
export type MantiksGuard = { claim:(id:string, title:string, company:string, sourceUrl?:string)=>Promise<boolean>; remaining?:()=>Promise<number>; received:(id:string,url:string,job:any)=>Promise<void> };
export async function fetchPublicBoard(input: Input, beforeRequest?: () => Promise<void>, mantiksGuard?: MantiksGuard, maxJobs = 1) {
  const fetch = tracedDiscoveryFetch(input.trace);
  assertDiscoveryProvider(input.provider);
  z.object({
    provider: z.enum(["greenhouse", "lever", "ashby", "mindcase"]),
    board: z.string().regex(/^[a-z0-9_.-]{1,100}$/i),
    companyName: z.string().trim().max(200).optional(),
    searchMode: z.enum(["company_jobs", "broad_jobs", "exact_verification"]).optional(),
    companyDomain: z.string().trim().max(200).nullish(),
    searchKeyword: z.string().trim().max(200).nullish(),
    publicationWindowDays: z.number().int().min(1).max(365).optional(),
    targetJobUrl: z.union([z.string().url(), z.literal(""), z.null()]).optional(),
    providerConfig: z.record(z.string(), z.unknown()).optional(),
  })
    .parse(input);

  if (input.provider === "mindcase") {
    if (!input.mindcaseRun) throw fail("Mindcase scans must use the discovery queue for duplicate-charge protection.");
    return fetchMindcaseJobs(input.mindcaseRun, beforeRequest, input.trace);
  }
  const board = encodeURIComponent(input.board);
  const url =
    input.provider === "greenhouse"
      ? `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`
      : input.provider === "lever"
        ? `https://api.lever.co/v0/postings/${board}?mode=json&limit=5000`
        : `https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`;
  const data = await readPublicJson(url, beforeRequest);
  const jobs = input.provider === "lever" ? data : data.jobs;
  if (!Array.isArray(jobs)) throw fail("Unexpected public board format");
  const proposals: any[] = [];
  let imported = 0,
    duplicates = 0,
    skipped = 0,
    invalid = 0,
    examined = 0;
  // Bound the global board scan, filtering location before the Singapore result limit.
  for (const j of jobs.slice(0, 5000)) {
    if (proposals.length >= 500) break;
    examined++;
    const locations =
      input.provider === "greenhouse"
        ? [j.location?.name]
        : input.provider === "lever"
          ? [j.categories?.location, ...(j.categories?.allLocations || [])]
          : [
              j.location,
              ...(j.secondaryLocations || []).map((l: any) => l.location),
            ];
    const sg = locations.filter(
      (l: any) => typeof l === "string" && /\bsingapore\b/i.test(l),
    );
    if (!sg.length || (input.provider === "ashby" && j.isListed !== true)) {
      skipped++;
      continue;
    }
    const sourceUrl =
      input.provider === "greenhouse"
        ? j.absolute_url
        : input.provider === "lever"
          ? j.hostedUrl
          : j.jobUrl;
    // Validate the provider's posting host; source content cannot choose a tool endpoint.
    let source: URL;
    try {
      source = new URL(sourceUrl);
    } catch {
      invalid++;
      continue;
    }
    const hosts =
      input.provider === "greenhouse"
        ? ["boards.greenhouse.io", "job-boards.greenhouse.io"]
        : input.provider === "lever"
          ? ["jobs.lever.co"]
          : ["jobs.ashbyhq.com"];
    // Greenhouse also supports employer-hosted careers pages. These remain evidence only and are never fetched.
    if (
      source.protocol !== "https:" ||
      (input.provider !== "greenhouse" && !hosts.includes(source.hostname))
    ) {
      invalid++;
      continue;
    }
    const normalized = {
      title: j.title || j.text,
      company: (
        input.companyName ||
        (input.searchKeyword || input.board.replace(/[-_]/g, " ")).replace(/\b\w/g, (c) => c.toUpperCase())
      ).trim(),
      category:
        input.provider === "greenhouse"
          ? j.departments?.[0]?.name || "Uncategorised"
          : input.provider === "lever"
            ? j.categories?.team || "Uncategorised"
            : j.department || "Uncategorised",
      location: sg.join("; ").slice(0, 200),
      sourceUrl,
      description: cleanHtmlText(
        String(
          input.provider === "greenhouse"
            ? j.content || ""
            : input.provider === "lever"
              ? j.descriptionPlain || j.description || ""
              : j.descriptionPlain || j.descriptionHtml || "",
        ),
      ).slice(0, 30000),
      employmentType:
        input.provider === "lever"
          ? j.categories?.commitment || "Not published"
          : j.employmentType || "Not published",
      salary:
        input.provider === "ashby"
          ? j.compensation?.scrapeableCompensationSalarySummary ||
            "Not published"
          : "Not published",
    };
    const parsed = jobSchema.safeParse({...normalized, ...publishedContactEmail(normalized.description, sourceUrl)});
    if (!parsed.success) {
      invalid++;
      continue;
    }
    proposals.push(parsed.data);
  }
  return {
    proposals,
    imported,
    duplicates,
    skipped,
    invalid,
    examined,
    limit: 500,
    coverage:
      "One public employer board; up to 5,000 postings checked, with at most 500 Singapore jobs saved per request. Not all Singapore vacancies.",
  };
}

export async function importPublicBoard(
  db: Database,
  input: Input,
  user: string,
) {
  const result = await fetchPublicBoard(input, () => recordSourceRequest(db, input.provider));
  for (const job of result.proposals) {
    const r = await importJob(db, job, user);
    r.duplicate ? result.duplicates++ : result.imported++;
  }
  const { proposals, ...summary } = result;
  return summary;
}
