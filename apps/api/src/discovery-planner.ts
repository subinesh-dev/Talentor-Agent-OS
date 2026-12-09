import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { RunnableConfig } from "@langchain/core/runnables";
import { startGeminiDiscoverySpan } from "./discovery-spans.js";

import { config } from "./config.js";
import { hostedDiscoveryConfigured, hostedDiscoveryEnabled, runHostedDiscovery } from "./hosted-discovery.js";
import { persistentBackendEnabled } from "./config.js";
import {
  tracedDiscoveryFetch,
  type DiscoveryTrace,
} from "./discovery-transport.js";
import {mindcaseSources} from "./providers/mindcase-sources.js";
export const chatProvider = z.enum(["mindcase"]);
export const searchSchema = z
  .object({
    provider: chatProvider,
    source: z.enum(mindcaseSources).default("linkedin"),
    board: z.string().trim().max(100).default(""),
    keyword: z.string().trim().min(2).max(160),
    location: z.string().trim().min(2).max(160),
    maxJobs: z.number().int().min(1).max(50),
    companyDomain: z.string().max(180),
    searchId: z.string().max(32),
    windowDays: z.union([z.literal(1), z.literal(2), z.literal(7), z.literal(30)]),
  })
  .strict();
export const planSchema = z
  .object({
    reply: z.string().min(1).max(1200),
    clarification: z.boolean(),
    searches: z.array(searchSchema).max(8),
  })
  .strict();
export type SearchPlan = z.infer<typeof planSchema>;
export function discoveryCapabilities() {
  return [
    {
      provider: "mindcase",
      name: "Mindcase",
      ready: hostedDiscoveryEnabled() ? hostedDiscoveryConfigured() :
        !!process.env.MINDCASE_API_KEY && process.env.MINDCASE_JOB_SEARCH_ENABLED === "true",
      maxJobs: 50,
      mode: "Mindcase only; sources: " + mindcaseSources.join(", ") + ". Recruiter fields only when supplied.",
    },

  ];
}
export function validateSearchMessage(input: string) {
  const text = z.string().trim().min(3).max(1200).parse(input);
  if (
    /\b(?:resume|curriculum vitae|passport|nric|confidential|candidate profile)\b/i.test(
      text,
    )
  )
    throw Object.assign(
      new Error(
        "This assistant accepts public job-search instructions only. Remove candidate records and confidential information.",
      ),
      { status: 422 },
    );
  if (
    /[^\s@]+@[^\s@]+\.[a-z]{2,}|(?:\+?\d[\s().-]*){9,}|AIza[\w-]+|mk_live_|bearer\s|api[_ -]?key\s*[:=]|password\s*[:=]|BEGIN.*PRIVATE KEY|\b(?:my|candidate['’]s?)\s+(?:resume|cv)\b/i.test(
      text,
    )
  )
    throw Object.assign(
      new Error(
        "Describe the job, location and count only. Remove contact details, resumes and credentials before sending.",
      ),
      { status: 422 },
    );
  return text;
}
// Recognize explicit per-title counts in requests such as "Find 1 X and 1 Y in Singapore".
function requestedRoleCounts(message: string) {
  if (process.env.TALENTOR_DISCOVERY_GEMINI_RETRY_DEV !== "true") return [];
  const list = message.match(/^find\s+(.+?)\s+(?:in|around)\s+Singapore[.!]?$/i)?.[1];
  if (!list) return [];
  const roles = list.split(/\s+and\s+(?=\d+\s)/i);
  if (roles.length < 2) return [];
  const counts = roles.map((role) => role.match(/^(\d+)\s+[a-z][a-z.()&/+ -]*$/i)?.[1]);
  return counts.every(Boolean) ? counts.map(Number) : [];
}

export function validateSearchPlan(
  raw: unknown,
  message: string,
  capabilities = discoveryCapabilities(),
) {
  const plan = planSchema.parse(raw);
  if (plan.clarification) {
    if (plan.searches.length)
      throw Error("A clarification cannot execute searches");
    return plan;
  }
  if (!plan.searches.length) throw Error("No search was planned");
  const explicit = message.match(
    /\b(?:find|search|fetch|get|show|collect)(?:\s+for)?(?:\s+me)?\s+(?:(?:up\s+to|at\s+most|a\s+maximum\s+of)\s+)?(\d+)\b/i,
  );
  const roleCounts = requestedRoleCounts(message);
  const limit = roleCounts.length ? roleCounts.reduce((total, count) => total + count, 0)
    : explicit ? Number(explicit[1]) : 10;
  if (limit > 50)
    throw Error(
      "Searches are limited to 50 requested jobs per message. Ask for 50 or fewer.",
    );
  if (plan.searches.reduce((n, s) => n + s.maxJobs, 0) > limit)
    throw Error("The search plan exceeds the requested job count");
  if (roleCounts.length && (plan.searches.length !== roleCounts.length || plan.searches.some((search, index) => search.maxJobs > roleCounts[index])))
    throw Error("The search plan must keep each requested role and its job count separate");
  const specified = message.match(
    /\b(?:using|via|only|use)\s+(mindcase|greenhouse|lever|ashby|jsearch|serpapi|jooble|mantiks)\b/i,
  );
  const namedProviders = new Set([...message.matchAll(/\b(mindcase|greenhouse|lever|ashby|jsearch|serpapi|jooble|mantiks)\b/gi)].map(m=>m[1].toLowerCase()));
  if (
    specified &&
    plan.searches.some(s => !namedProviders.has(s.provider))
  )
    throw Error("The plan does not use the provider you requested");
  for (const s of plan.searches) {
    if(s.provider!=="mindcase" && (!/^[a-z0-9_.-]{1,100}$/i.test(s.board) || !message.toLowerCase().includes(s.board.toLowerCase())))throw Error("Public-board searches need the employer board slug or official board URL in your message");
    if(s.source==="greenhouse" && (!s.board || !message.toLowerCase().includes(s.board.toLowerCase())))throw Error("Supply the Greenhouse employer board");
    if(s.source==="naukri" && s.maxJobs<50)throw Error("Naukri requires 50 jobs");
    if(s.source==="upwork" && s.maxJobs<5)throw Error("Upwork requires at least 5 jobs");
    const cap = capabilities.find((c) => c.provider === s.provider);
    if (!cap?.ready || s.maxJobs > cap.maxJobs)
      throw Error(
        "The plan selected an unavailable provider or exceeded its configured limit",
      );
    if (!/\bsingapore\b/i.test(s.location))
      throw Error(
        "This workspace currently supports Singapore job locations. Please include Singapore in your search.",
      );
    if (
      s.companyDomain &&
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(s.companyDomain)
    )
      throw Error("Invalid employer domain");
    if (
      s.companyDomain &&
      !message.toLowerCase().includes(s.companyDomain.toLowerCase())
    )
      throw Error("Employer domain must be supplied in your message");
  }
  return plan;
}
export type Planner = (
  message: string,
  previous: unknown,
  trace: DiscoveryTrace,
) => Promise<{ plan: SearchPlan; inputTokens?: number; outputTokens?: number }>;
export async function planDiscoveryWithGemini(
  message: string, previous: unknown, trace: DiscoveryTrace, traceConfig?: RunnableConfig,
): ReturnType<Planner> {
  const key = process.env.GEMINI_API_KEY;
  if (!key)
    throw Error(
      "Gemini is not configured. Add GEMINI_API_KEY to the backend environment.",
    );
  const retryUnavailable = process.env.TALENTOR_DISCOVERY_GEMINI_RETRY_DEV === "true";
  const capabilities = discoveryCapabilities();
  const { $schema: _schemaDialect, ...jsonSchema } = z.toJSONSchema(planSchema);
  const body = {
    systemInstruction: {
      parts: [
        {
          text: `Interpret public job searches as bounded structured JSON. Only provider mindcase is available. The current message overrides previous search instructions, including titles, sources, and counts. Choose source from linkedin, indeed, glassdoor, naukri, greenhouse, wellfound, internshala, upwork. Preserve explicitly requested sources; defaults to linkedin if unspecified.${retryUnavailable ? " When the user gives a separate count for each of several job titles, make one distinct search per title with its own count in the requested order." : ""} For all sources allocate the requested TOTAL count across feasible sources, never exceed it. Naukri minimum50, Upwork minimum5; exclude them when count insufficient and explain. Greenhouse requires employer board supplied by user; never invent it. Other sources board empty. maxJobs total <=50. location must include Singapore. companyDomain and searchId empty. windowDays 1, 2, 7 or 30 (use 2 when today or yesterday or last 2 days is requested). Recruiter/contact fields are optional provider facts, never guaranteed. If impossible or missing required board, clarification true and no searches. No contacts or confidential data accepted. Capabilities: ${JSON.stringify(capabilities)}`,
        },
      ],
    },
    contents: [
      {
        role: "user",
        parts: [
          {
            text: JSON.stringify({
              previousSearch: previous,
              currentMessage: message,
            }),
          },
        ],
      },
    ],
    generationConfig: {
      maxOutputTokens: 2000,
      responseMimeType: "application/json",
      responseJsonSchema: jsonSchema,
    },
  };
  const model = process.env.DISCOVERY_GEMINI_MODEL || config.model;
  const finish = await startGeminiDiscoverySpan(traceConfig, model);
  const started = Date.now();
  const metric: Parameters<NonNullable<typeof finish>>[0] = { status: "invalid_response", duration_ms: 0, attempts: 0 };
  const signal = AbortSignal.timeout(30000);
  try {
    let response: Response;
    try {
      const fetchWithTrace = tracedDiscoveryFetch(trace);
      const send = () => {
        metric.attempts += 1;
        return fetchWithTrace(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            signal,
            redirect: "error",
            body: JSON.stringify(body),
          },
        );
      };
      response = await send();
      if (response.status === 503 && retryUnavailable) {
        await response.body?.cancel().catch(() => {});
        await delay(1000, undefined, { signal });
        response = await send();
      }
    } catch {
      metric.status = signal.aborted ? "timeout" : "network_error";
      throw Error(
        "Gemini connection timed out. No job-source request was sent. Try again.",
      );
    }
    metric.http_status = response.status;
    if (!response.ok) metric.status = response.status === 429 ? "rate_limited" : "http_error";
    if (response.status === 429)
      throw Error(
        "Gemini quota is exhausted or rate limited. No job-source request was sent. Try later; there is no paid fallback.",
      );
    if (response.status === 503 && retryUnavailable)
      throw Error("Gemini is temporarily unavailable. No job-source request was sent. Try again shortly.");
    if (!response.ok)
      throw Error(
        `Gemini rejected the request (HTTP ${response.status}). Check the model and backend connection.`,
      );
    let data: any, raw: unknown;
    try {
      data = await response.json();
      metric.usage = data?.usageMetadata;
      const text = data.candidates?.[0]?.content?.parts
        ?.map((p: any) => p.text || "")
        .join("");
      raw = JSON.parse(text);
    } catch {
      throw Error("Gemini returned invalid search-plan JSON. No job-source request was sent. Try again.");
    }
    const parsed = planSchema.safeParse(raw);
    if (!parsed.success)
      throw Error("Gemini returned an invalid search-plan structure. No job-source request was sent. Try again.");
    let plan: SearchPlan;
    try {
      plan = validateSearchPlan(parsed.data, message, capabilities);
    } catch (error) {
      metric.status = "rejected_plan";
      // Only our fixed validation messages reach the client, never raw provider payloads.
      throw Error(`Search plan rejected: ${(error as Error).message}. No job-source request was sent.`);
    }
    metric.status = "completed";
    return {
      plan,
      inputTokens: data.usageMetadata?.promptTokenCount,
      outputTokens: data.usageMetadata?.candidatesTokenCount,
    };
  } finally {
    await finish?.({ ...metric, duration_ms: Date.now() - started });
  }
}

export const planDiscovery: Planner = async (message, previous, trace) => {
  if (!hostedDiscoveryEnabled() && !persistentBackendEnabled())
    return planDiscoveryWithGemini(message, previous, trace);
  const currentMessage = validateSearchMessage(message);
  const previousPlan = planSchema.safeParse((previous as { plan?: unknown } | null)?.plan);
  const execution = persistentBackendEnabled() ? "in_process_graph" : "agent_server";
  await trace("request", { execution });
  const result = z.object({
    plan: planSchema,
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
  }).safeParse(await runHostedDiscovery({
    operation: "plan",
    message: currentMessage,
    previous: previousPlan.success ? previousPlan.data.searches : null,
  }));
  if (!result.success) throw Error("The Agent Server did not return a valid Gemini search plan.");
  await trace("response", { execution, searches: result.data.plan.searches.length });
  return { ...result.data, plan: validateSearchPlan(result.data.plan, currentMessage) };
};
