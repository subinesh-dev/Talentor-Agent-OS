import { z } from "zod";
import { tracedDiscoveryFetch, type DiscoveryTrace } from "../../discovery-transport.js";

export const MantiksJobSchema = z.object({
  job_title: z.string(),
  job_board_url: z.string().url(),
  job_board: z.string().optional(),
  location: z.string().default(""),
  description: z.string().default(""),
  date_creation: z.string().optional(),
  last_seen: z.string().optional(),
  job_is_reposted: z.boolean().optional(),
  job_active_45_days: z.boolean().optional(),
});

export type MantiksRawJob = z.infer<typeof MantiksJobSchema>;

export const MantiksCompanyResponseSchema = z.object({
  success: z.boolean().optional(),
  company_id: z.string().optional(),
  nb_jobs: z.number().optional(),
  credits_cost: z.number().optional(),
  credits_remaining: z.number().optional(),
  next_offset: z.unknown().optional(),
  jobs: z.array(MantiksJobSchema),
});

export type MantiksCompanyJobsInput = {
  domain: string;
  keyword?: string;
  ageDays?: number;
};

export type MantiksCompanyJobsResult = {
  companyId: string | null;
  rawJobs: MantiksRawJob[];
  reportedCount: number;
  creditsUsed: number | null;
  creditsRemaining: number | null;
  nextOffset: unknown | null;
};

export async function fetchMantiksCompanyJobs(
  input: MantiksCompanyJobsInput,
  customApiKey?: string,
  trace?: DiscoveryTrace
): Promise<MantiksCompanyJobsResult> {
  const apiKey = customApiKey || process.env.MANTIKS_API_KEY;

  if (!apiKey) {
    throw new Error("MANTIKS_API_KEY is missing");
  }

  const domain = input.domain.trim().toLowerCase();

  // Validate company domain - do not allow arbitrary URL fetching
  if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain)) {
    throw new Error("Invalid company domain");
  }

  const url = new URL("https://api.mantiks.io/company/jobs");
  url.searchParams.set("website", domain);
  url.searchParams.set("age_in_days", String(input.ageDays ?? 30));

  if (input.keyword && input.keyword.trim().length > 0) {
    url.searchParams.set("keyword", input.keyword.trim());
  }

  const response = await tracedDiscoveryFetch(trace)(url.toString(), {
    method: "GET",
    headers: {
      "X-API-KEY": apiKey,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(20000),
    redirect: "error",
  });

  if (!response.ok) {
    throw new Error(`Mantiks company jobs failed: HTTP ${response.status}. Check API access and credits; raw error content is omitted.`);
  }

  const json = await response.json();
  const parsed = MantiksCompanyResponseSchema.parse(json);

  if (parsed.success === false) {
    throw new Error("Mantiks returned success=false");
  }

  return {
    companyId: parsed.company_id ?? null,
    rawJobs: parsed.jobs,
    reportedCount: parsed.nb_jobs ?? parsed.jobs.length,
    creditsUsed: parsed.credits_cost ?? null,
    creditsRemaining: parsed.credits_remaining ?? null,
    nextOffset: parsed.next_offset ?? null,
  };
}
