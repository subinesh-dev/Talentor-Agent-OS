import { fetchMantiksDiscovery } from "./providers/mantiks/discovery.js";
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
  z.object({
    provider: z.enum(["greenhouse", "lever", "ashby", "jsearch", "serpapi", "jooble", "mantiks", "mindcase"]),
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
  if (input.provider === "mantiks") return fetchMantiksDiscovery(input, beforeRequest, mantiksGuard, maxJobs);
  if (input.provider === "jsearch") {
    const key = process.env.JSEARCH_API_KEY || process.env.RAPIDAPI_KEY;
    if (!key) {
      throw fail(
        "JSEARCH_API_KEY or RAPIDAPI_KEY required in .env for multi-platform search (LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice).",
      );
    }
    const b = input.board.toLowerCase();
    const query =
      b === "all" || b === "jobs" || b === "singapore"
        ? "jobs in Singapore"
        : `${(input.searchKeyword || input.board.replace(/[-_]/g, " "))} in ${input.location || "Singapore"}`;

    const isOpenWebNinja = key.startsWith("ak_") || !!process.env.OPENWEBNINJA_KEY;
    const url = isOpenWebNinja
      ? `https://api.openwebninja.com/jsearch/search?query=${encodeURIComponent(query)}&page=1&num_pages=${Math.max(1,Math.min(5,Math.ceil(maxJobs/10)))}&country=SG`
      : `https://jsearch.p.rapidapi.com/search?query=${encodeURIComponent(query)}&page=1&num_pages=${Math.max(1,Math.min(5,Math.ceil(maxJobs/10)))}&country=SG`;

    const headers: Record<string, string> = isOpenWebNinja
      ? { "x-api-key": key }
      : {
          "X-RapidAPI-Key": key,
          "X-RapidAPI-Host": "jsearch.p.rapidapi.com",
        };

    let res: Response;
    try {
      await beforeRequest?.();
      res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw fail("Multi-platform job aggregator is unavailable. Try again later.");
    }
    if (!res.ok) {
      throw fail(
        `Multi-platform aggregator error (${res.status}). Check API key or quota.`,
      );
    }
    const json = (await res.json()) as any;
    const list = Array.isArray(json.data) ? json.data : [];
    const proposals: any[] = [];
    let examined = 0,
      skipped = 0,
      invalid = 0;
    for (const j of list) {
      if (proposals.length >= 500) break;
      examined++;
      const locStr = `${j.job_city || ""} ${j.job_state || ""} ${j.job_country || ""}`;
      if (!/\bsingapore\b|\bsg\b/i.test(locStr)) {
        skipped++;
        continue;
      }
      const sourceUrl = j.job_apply_link || j.job_google_link;
      if (!sourceUrl || typeof sourceUrl !== "string") {
        invalid++;
        continue;
      }
      let source: URL;
      try {
        source = new URL(sourceUrl);
      } catch {
        invalid++;
        continue;
      }
      if (source.protocol !== "https:") {
        invalid++;
        continue;
      }
      let salary = "Not published";
      if (j.job_min_salary && j.job_max_salary) {
        salary = `${j.job_salary_currency || "SGD"} ${j.job_min_salary} - ${j.job_max_salary} ${j.job_salary_period || ""}`.trim();
      } else if (j.job_min_salary) {
        salary = `From ${j.job_salary_currency || "SGD"} ${j.job_min_salary} ${j.job_salary_period || ""}`.trim();
      }
      const publisher = j.job_publisher ? ` [via ${j.job_publisher}]` : "";
      const fallback = (
        input.companyName ||
        (input.searchKeyword || input.board.replace(/[-_]/g, " ")).replace(/\b\w/g, (c) => c.toUpperCase())
      ).trim();
      const normalized = {
        title: (j.job_title || "Untitled Role") + publisher,
        company: (j.employer_name || fallback).trim(),
        category: j.job_occupational_category || "General",
        location: "Singapore",
        sourceUrl,
        description: cleanHtmlText(String(j.job_description || "")).slice(0, 30000),
        employmentType: j.job_employment_type || "Full time",
        salary,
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
      imported: 0,
      duplicates: 0,
      skipped,
      invalid,
      examined,
      limit: 500,
      coverage:
        "Multi-platform aggregator search across LinkedIn, Indeed, Glassdoor, ZipRecruiter, Monster, and Dice.",
    };
  }

  // ── SerpAPI (Google Jobs) ──────────────────────────────────────────────────
  if (input.provider === "serpapi") {
    const key = process.env.SERPAPI_KEY;
    if (!key) throw fail("SERPAPI_KEY required in .env for Google Jobs search via SerpAPI.");

    const b = input.board.toLowerCase();
    const query =
      b === "all" || b === "jobs" || b === "singapore"
        ? "jobs in Singapore"
        : `${(input.searchKeyword || input.board.replace(/[-_]/g, " "))} in ${input.location || "Singapore"}`;

    let res: Response;
    const url = `https://serpapi.com/search.json?engine=google_jobs&q=${encodeURIComponent(query)}&location=${encodeURIComponent(input.location || "Singapore")}&gl=sg&hl=en&api_key=${encodeURIComponent(key)}`;
    try {
      await beforeRequest?.();
      res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    } catch {
      throw fail("SerpAPI (Google Jobs) is unavailable. Try again later.");
    }
    if (!res.ok) throw fail(`SerpAPI error (${res.status}). Check API key or quota.`);

    const json = (await res.json()) as any;
    const list: any[] = Array.isArray(json.jobs_results) ? json.jobs_results : [];

    const proposals: any[] = [];
    let examined = 0, skipped = 0, invalid = 0;

    for (const j of list) {
      if (proposals.length >= 500) break;
      examined++;

      // location filter — keep Singapore results only
      const locStr = `${j.location || ""} ${j.detected_extensions?.schedule_type || ""}`;
      if (!/\bsingapore\b|\bsg\b/i.test(locStr)) { skipped++; continue; }

      const sourceUrl = j.share_link || j.job_link || j.related_links?.[0]?.link;
      if (!sourceUrl || typeof sourceUrl !== "string") { invalid++; continue; }
      let source: URL;
      try { source = new URL(sourceUrl); } catch { invalid++; continue; }
      if (source.protocol !== "https:") { invalid++; continue; }

      const fallback = (
        input.companyName || (input.searchKeyword || input.board.replace(/[-_]/g, " ")).replace(/\b\w/g, (c) => c.toUpperCase())
      ).trim();

      const normalized = {
        title: (j.title || "Untitled Role").trim(),
        company: (j.company_name || fallback).trim(),
        category: j.detected_extensions?.category || j.extensions?.find((e: string) => e) || "General",
        location: "Singapore",
        sourceUrl,
        description: cleanHtmlText(String(j.description || "")).slice(0, 30000),
        employmentType: j.detected_extensions?.schedule_type || "Not published",
        salary: j.detected_extensions?.salary || "Not published",
      };

      const parsed = jobSchema.safeParse({
        ...normalized,
        ...publishedContactEmail(normalized.description, sourceUrl),
      });
      if (!parsed.success) { invalid++; continue; }
      proposals.push(parsed.data);
    }
    return {
      proposals,
      imported: 0,
      duplicates: 0,
      skipped,
      invalid,
      examined,
      limit: 500,
      coverage: "Google Jobs search via SerpAPI — aggregates postings across all major job boards.",
    };
  }

  // ── Jooble ────────────────────────────────────────────────────────────────
  if (input.provider === "jooble") {
    const key = process.env.JOOBLE_API_KEY;
    if (!key) throw fail("JOOBLE_API_KEY required in .env for Jooble job search.");

    const b = input.board.toLowerCase();
    const keywords =
      b === "all" || b === "jobs" || b === "singapore"
        ? "jobs"
        : (input.searchKeyword || input.board.replace(/[-_]/g, " "));

    const body = JSON.stringify({ keywords, location: input.location || "Singapore", page: 1, resultsOnPage: Math.max(1,Math.min(50,maxJobs)) });
    let res: Response;
    try {
      await beforeRequest?.();
      res = await fetch(`https://jooble.org/api/${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw fail("Jooble API is unavailable. Try again later.");
    }
    if (!res.ok) throw fail(`Jooble API error (${res.status}). Check API key or quota.`);

    const json = (await res.json()) as any;
    const list: any[] = Array.isArray(json.jobs) ? json.jobs : [];

    const proposals: any[] = [];
    let examined = 0, skipped = 0, invalid = 0;

    for (const j of list) {
      if (proposals.length >= 500) break;
      examined++;

      const locStr = `${j.location || ""} ${j.title || ""}`;
      if (!/\bsingapore\b|\bsg\b/i.test(locStr)) { skipped++; continue; }

      const sourceUrl = j.link;
      if (!sourceUrl || typeof sourceUrl !== "string") { invalid++; continue; }
      let source: URL;
      try { source = new URL(sourceUrl); } catch { invalid++; continue; }
      if (source.protocol !== "https:") { invalid++; continue; }

      const fallback = (
        input.companyName || (input.searchKeyword || input.board.replace(/[-_]/g, " ")).replace(/\b\w/g, (c) => c.toUpperCase())
      ).trim();

      let salary = "Not published";
      if (j.salary && typeof j.salary === "string" && j.salary.trim().length > 0) {
        salary = j.salary.trim();
      }

      const normalized = {
        title: (j.title || "Untitled Role").trim(),
        company: (j.company || fallback).trim(),
        category: j.type || "General",
        location: "Singapore",
        sourceUrl,
        description: cleanHtmlText(String(j.snippet || "")).slice(0, 30000),
        employmentType: j.type || "Not published",
        salary,
      };

      const parsed = jobSchema.safeParse({
        ...normalized,
        ...publishedContactEmail(normalized.description, sourceUrl),
      });
      if (!parsed.success) { invalid++; continue; }
      proposals.push(parsed.data);
    }
    return {
      proposals,
      imported: 0,
      duplicates: 0,
      skipped,
      invalid,
      examined,
      limit: 500,
      coverage: "Jooble job aggregator — millions of job listings from thousands of sites worldwide.",
    };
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
