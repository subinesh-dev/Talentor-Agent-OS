import { randomUUID } from "node:crypto";

const endpoints = new Set([
  "https://api.smith.langchain.com",
  "https://eu.api.smith.langchain.com",
  "https://apac.api.smith.langchain.com",
  "https://aws.api.smith.langchain.com",
]);
export const mindcaseRunStatuses = ["queued", "running", "completed", "failed", "cancelled", "rejected_balance"] as const;
type ProviderStatus = (typeof mindcaseRunStatuses)[number];
type CallStatus = ProviderStatus | "timeout" | "network_error" | "http_error" | "invalid_response" | "checkpoint_error" | "incomplete";
const callStatuses = new Set<CallStatus>([...mindcaseRunStatuses, "timeout", "network_error",
  "http_error", "invalid_response", "checkpoint_error", "incomplete"]);
const failedCalls = new Set<CallStatus>(["failed", "cancelled", "rejected_balance", "timeout", "network_error",
  "http_error", "invalid_response", "checkpoint_error", "incomplete"]);
let inFlight = 0;
let nextWarning = 0;

const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

const workflowTraces = {
  "Drive resume intake": { provider: "google_drive", project: "talentor-candidate-intake-development" },
  "Confirmed job resume matching": { provider: "local_resume_index", project: "talentor-match-evidence-development" },
  "Recruitment post draft": { provider: "local_job_template", project: "talentor-job-post-drafting-development" },
} as const;

function sendRun(
  name: "Mindcase job request" | "Mindcase jobs saved" | keyof typeof workflowTraces,
  runType: "tool" | "chain",
  started: number,
  outputs: Record<string, string | number | undefined>,
  failed = false,
) {
  const key = process.env.LANGSMITH_API_KEY?.trim();
  const endpoint = process.env.LANGSMITH_ENDPOINT?.trim().replace(/\/$/, "") || "https://api.smith.langchain.com";
  if (!key || !process.argv.includes("--local-dev") || process.env.VERCEL ||
      process.env.NODE_ENV === "production" || !endpoints.has(endpoint) || inFlight >= 8) return;
  const end = Date.now();
  const workspace = process.env.LANGSMITH_WORKSPACE_ID?.trim();
  const workflow = name === "Mindcase job request" || name === "Mindcase jobs saved" ? undefined : workflowTraces[name];
  const project = workflow?.project || process.env.LANGSMITH_PROJECT?.trim() || "talentor-job-discovery-development";
  inFlight++;
  void (async () => {
    try {
      const response = await fetch(`${endpoint}/api/v1/runs`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(4000),
        headers: {
          "Content-Type": "application/json",
          "x-api-key": key,
          ...(workspace ? { "x-tenant-id": workspace } : {}),
        },
        body: JSON.stringify({
          id: randomUUID(),
          name,
          run_type: runType,
          session_name: project,
          start_time: new Date(started).toISOString(),
          end_time: new Date(end).toISOString(),
          inputs: { provider: workflow?.provider ?? "mindcase" },
          outputs: { ...outputs, duration_ms: Math.max(0, end - started) },
          ...(failed ? { error: workflow ? "Workflow did not complete successfully." : "Mindcase request did not complete successfully." } : {}),
        }),
      });
      if (response.body) void response.body.cancel().catch(() => {});
      if (!response.ok) throw Error("Trace delivery failed");
    } catch {
      if (Date.now() >= nextWarning) {
        nextWarning = Date.now() + 60000;
        console.warn("LangSmith dev trace could not be delivered. Check the tracing configuration.");
      }
    } finally {
      inFlight--;
    }
  })();
}

export function recordDriveIntake(started: number, metric: {
  downloaded: number; unavailable: number; indexed: number;
}) {
  sendRun("Drive resume intake", "chain", started, {
    files_downloaded: count(metric.downloaded),
    files_unavailable: count(metric.unavailable),
    files_indexed: count(metric.indexed),
  });
}

export function recordMindcaseCall(metric: {
  method: "GET" | "POST";
  started: number;
  status: CallStatus;
  httpStatus?: number;
  requested: number;
  returned?: number;
}) {
  const status = callStatuses.has(metric.status) ? metric.status : "invalid_response";
  sendRun("Mindcase job request", "tool", metric.started, {
    operation: metric.method === "POST" ? "submit" : "poll",
    status,
    http_status: count(metric.httpStatus),
    jobs_requested: count(metric.requested),
    jobs_returned: count(metric.returned),
  }, failedCalls.has(status));
}

export function recordMindcaseSave(started: number, metric: {
  requested: number; rawReturned: number; staged: number; duplicates: number; skipped: number; invalid: number;
}) {
  sendRun("Mindcase jobs saved", "chain", started, {
    status: "completed",
    jobs_requested: count(metric.requested),
    jobs_returned: count(metric.rawReturned),
    jobs_saved: count(metric.staged),
    duplicates: count(metric.duplicates),
    skipped: count(metric.skipped),
    invalid: count(metric.invalid),
  });
}

export function recordMatchEvidence(started: number, matches?: number) {
  sendRun("Confirmed job resume matching", "chain", started, { matches_returned: count(matches) }, matches === undefined);
}

export function recordPostDraft(started: number, completed: boolean) {
  sendRun("Recruitment post draft", "chain", started, { status: completed ? "completed" : "failed" }, !completed);
}
