import { z } from "zod";
import {
  greenhouse,
  importJob,
  cleanHtmlText,
  jobSchema,
} from "./recruitment.js";
import type { Database } from "./db.js";
export type Input = {
  provider: "greenhouse" | "lever" | "ashby";
  board: string;
  companyName: string;
};
const fail = (message: string) =>
  Object.assign(new Error(message), { status: 422 });
export async function readPublicJson(url: string) {
  let r: Response;
  try {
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
export async function fetchPublicBoard(input: Input) {
  z.object({
    provider: z.enum(["greenhouse", "lever", "ashby"]),
    board: z.string().regex(/^[a-z0-9_-]{1,80}$/i),
    companyName: z.string().trim().min(2).max(200),
  })
    .strict()
    .parse(input);
  const board = encodeURIComponent(input.board);
  const url =
    input.provider === "greenhouse"
      ? `https://boards-api.greenhouse.io/v1/boards/${board}/jobs?content=true`
      : input.provider === "lever"
        ? `https://api.lever.co/v0/postings/${board}?mode=json&limit=5000`
        : `https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`;
  const data = await readPublicJson(url);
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
      company: input.companyName.trim(),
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
    const parsed = jobSchema.safeParse(normalized);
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
  const result = await fetchPublicBoard(input);
  for (const job of result.proposals) {
    const r = await importJob(db, job, user);
    r.duplicate ? result.duplicates++ : result.imported++;
  }
  const { proposals, ...summary } = result;
  return summary;
}
