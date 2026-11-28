import type { Express } from "express";
import { requireRole } from "./auth.js";
import { agentServerEnabled } from "./config.js";

const workspace = "5c99d820-4fa7-42cd-9e4d-55a396e7d038";
const projects = {
  coordinator: "01a210c9-cae9-7734-ba3d-145da5e6c7c3",
  discovery: "01a21b2f-aac4-704f-9db3-f0cdc44b69e7",
  drafting: "01a210c9-ec5a-7df4-9a17-374ebb86aa6d",
  intake: "01a21111-5be3-77d6-a2ab-2f2db9e742a4",
  match: "01a210c9-da83-767c-9d41-c5079fc90e64",
} as const;
type AgentId = keyof typeof projects;
const work: Record<AgentId, string> = {
  coordinator: "Coordinating the scheduled workflows",
  discovery: "Checking queued job searches",
  drafting: "Preparing confirmed job posts",
  intake: "Checking Drive and preparing candidate profiles",
  match: "Checking confirmed jobs against résumé evidence",
};
type Run = {
  id: string;
  trace_id: string;
  session_id: string;
  name: string;
  status: string;
  start_time: string;
  end_time: string | null;
  app_path?: string;
  extra?: { metadata?: { graph_id?: string; purpose?: string } };
  outputs?: { driveScan?: { status?: string }; outcome?: string };
};
type LogStep = {
  id: string;
  label: string;
  status: "running" | "completed" | "failed" | "stopped";
  startedAt: string;
  endedAt: string | null;
};

type Activity = {
  status: "working" | "idle" | "failed";
  task: string;
  startedAt: string;
  endedAt: string | null;
  traceUrl: string | null;
  phase?: string;
  motion?: "reading" | "typing";
  logs: LogStep[];
};
const phases = {
  scan_private_drive: { agent: "intake", task: "Scanning the private Drive folder", motion: "reading" },
  index_resumes: { agent: "intake", task: "Indexing résumé text", motion: "typing" },
  prepare_candidate_profiles: { agent: "intake", task: "Preparing candidate profiles", motion: "reading" },
  source_candidates: { agent: "intake", task: "Checking LinkedIn sourcing availability", motion: "reading" },
  match_confirmed_job: { agent: "match", task: "Checking confirmed jobs for matching work", motion: "reading" },
  office_match_scorecard: { agent: "match", task: "Checking the job scorecard", motion: "reading" },
  office_match_retrieve: { agent: "match", task: "Retrieving résumé evidence", motion: "typing" },
  office_match_verify: { agent: "match", task: "Comparing requirements with résumé excerpts", motion: "reading" },
  office_match_save: { agent: "match", task: "Saving the match report", motion: "typing" },
} as const;

const logSteps = {
  run_job_discovery: { agent: "coordinator", task: "Check job discovery" },
  process_recruitment_queue: { agent: "coordinator", task: "Process recruitment queue" },
  run_job_post_drafting: { agent: "coordinator", task: "Run job post drafting" },
  run_candidate_intake: { agent: "coordinator", task: "Run candidate intake" },
  run_match_backup: { agent: "coordinator", task: "Run evidence matching" },
  report_cycle: { agent: "coordinator", task: "Record workflow outcomes" },
  plan_with_gemini: { agent: "discovery", task: "Plan job search" },
  search_mindcase: { agent: "discovery", task: "Search Mindcase" },
  queue_due_searches: { agent: "discovery", task: "Queue due searches" },
  process_queued_searches: { agent: "discovery", task: "Process queued searches" },
  prepare_confirmed_job_drafts: { agent: "drafting", task: "Prepare confirmed job drafts" },
  prepare_review_outreach: { agent: "drafting", task: "Prepare outreach draft" },
} as const;

const stepLabels = { ...phases, ...logSteps };

const normalizeTime = (value: string) => new Date(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(value) ? value : value + "Z").toISOString();

function classify(run: Run): { id: AgentId; task: string } | undefined {
  const project = (Object.keys(projects) as AgentId[]).find((id) => projects[id] === run.session_id);
  if (!project) return;
  if (project === "coordinator") {
    const { graph_id, purpose } = run.extra?.metadata ?? {};
    if (graph_id === "talentor_coordinator") {
      if (purpose === "talentor-discovery-every-minute-development") return;
      return { id: "coordinator", task: work.coordinator };
    }
    if (graph_id === "job_post_drafting") return { id: "drafting", task: "Preparing an outreach draft or confirmed job post" };
    if (graph_id === "job_discovery") return { id: "discovery", task: "Planning or running a job search" };
    if (graph_id === "candidate_intake") return { id: "intake", task: work.intake };
    if (graph_id === "match_evidence") return { id: "match", task: work.match };
    return;
  }
  const task = run.name === "Review outreach draft" ? "Preparing a review email or message"
    : /instant|on confirmation/i.test(run.name) && project === "match" ? "Evaluating résumés for a newly confirmed job"
    : work[project];
  return { id: project, task };
}

function chronologicalNewest(a: Run, b: Run) {
  return Date.parse(normalizeTime(b.start_time)) - Date.parse(normalizeTime(a.start_time));
}

function logStep(run: Run, label: string, now: number, failed = false): LogStep {
  const startedAt = normalizeTime(run.start_time);
  const endedAt = run.end_time ? normalizeTime(run.end_time) : null;
  const status = failed || ["error", "failed"].includes(run.status) ? "failed"
    : ["pending", "running"].includes(run.status) && !endedAt && now - Date.parse(startedAt) < 15 * 60_000 ? "running"
    : run.status === "success" || run.status === "completed" ? "completed" : "stopped";
  return { id: run.id, label, status, startedAt, endedAt };
}

export function officeActivitySnapshot(runs: Run[], steps: Run[], now: number) {
  const result: Partial<Record<AgentId, Activity>> = {};
  const orderedSteps = steps.filter(step => step.start_time).sort(chronologicalNewest);
  for (const run of runs.filter(run => run.start_time).sort(chronologicalNewest)) {
    const station = classify(run);
    if (!station) continue;
    const startedAt = normalizeTime(run.start_time);
    const endedAt = run.end_time ? normalizeTime(run.end_time) : null;
    const running = !endedAt && ["pending", "running"].includes(run.status) && now - Date.parse(startedAt) < 15 * 60_000;
    const traceId = run.trace_id || run.id;
    const ownSteps = traceId ? orderedSteps.filter(step =>
      step.trace_id === traceId && stepLabels[step.name as keyof typeof stepLabels]?.agent === station.id
    ) : [];
    const scan = ownSteps.find(step => step.name === "scan_private_drive");
    const failed = ["error", "failed"].includes(run.status) || (!running && scan?.outputs?.driveScan?.status === "failed");
    const runLogs: LogStep[] = [
      logStep(run, station.task, now, failed),
      ...ownSteps.slice(0, 16).reverse().map(step => logStep(
        step,
        stepLabels[step.name as keyof typeof stepLabels].task,
        now,
        step.name === "scan_private_drive" && step.outputs?.driveScan?.status === "failed",
      )),
    ];
    const existing = result[station.id];
    if (existing && (!running || existing.status === "working")) {
      if (existing.logs.length < 5) {
        const seen = new Set(existing.logs.map(l => l.id));
        for (const item of runLogs) {
          if (!seen.has(item.id) && existing.logs.length < 16) {
            seen.add(item.id);
            existing.logs.push(item);
          }
        }
      }
      continue;
    }
    const motionSteps = ownSteps.filter(step => Object.hasOwn(phases, step.name));
    const activeStep = motionSteps.find(step => !step.end_time && ["pending", "running"].includes(step.status));
    const check = ownSteps.find(step => step.name === "match_confirmed_job");
    const status = running ? "working" : failed ? "failed" : "idle";
    const step = running ? activeStep : motionSteps[0];
    const phase = step && phases[step.name as keyof typeof phases];
    let task = phase?.task ?? station.task;
    if (!running && scan?.outputs?.driveScan?.status === "failed") task = "Drive scan failed";
    else if (!running && !failed && check?.outputs?.outcome === "already_claimed_or_current") task = "No matching work was available";
    result[station.id] = {
      status, task, startedAt, endedAt,
      logs: runLogs,
      ...(phase && step ? { phase: step.name, ...(running ? { motion: phase.motion } : {}) } : {}),
      traceUrl: run.app_path?.startsWith(`/o/${workspace}/projects/p/`) ? "https://smith.langchain.com" + run.app_path : null,
    };
  }
  return { agents: result, checkedAt: new Date(now).toISOString() };
}

async function readActivity() {
  const key = process.env.LANGSMITH_API_KEY?.trim() || process.env.LANGCHAIN_API_KEY?.trim();
  if (!key) throw new Error("LangSmith dev credentials are unavailable");
  const now = Date.now();
  const query = async (filters: Record<string, unknown>) => {
    const response = await fetch("https://api.smith.langchain.com/runs/query", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json", "x-api-key": key, "x-tenant-id": workspace },
      body: JSON.stringify({
        limit: 100, start_time: new Date(now - 45 * 60_000).toISOString(),
        ...filters,
      }),
    });
    if (!response.ok) throw new Error("LangSmith dev activity query returned HTTP " + response.status);
    return ((await response.json()) as { runs: Run[] }).runs;
  };
  const common = ["id", "trace_id", "session_id", "name", "status", "start_time", "end_time"];
  const filter = (names: string[]) =>
    "or(" + names.map(name => "eq(name, " + JSON.stringify(name) + ")").join(", ") + ")";
  const [runs, steps, otherSteps] = await Promise.all([
    query({ session: Object.values(projects), is_root: true, select: [...common, "app_path", "extra"] }),
    query({ session: [projects.intake, projects.match, projects.coordinator], is_root: false, filter: filter(Object.keys(phases)), select: [...common, "outputs"] }),
    query({ session: [projects.coordinator, projects.discovery, projects.drafting], is_root: false, filter: filter(Object.keys(logSteps)), select: common }),
  ]);
  return officeActivitySnapshot(runs, [...steps, ...otherSteps], now);
}

type Snapshot = Awaited<ReturnType<typeof readActivity>>;
let cached: { expires: number; snapshot: Snapshot | null } | undefined;
let pending: Promise<Snapshot | null> | undefined;

function agentActivity() {
  if (cached && cached.expires > Date.now()) return Promise.resolve(cached.snapshot);
  return pending ??= readActivity().catch((error: unknown) => {
    console.warn("Agent office activity unavailable:", error instanceof Error ? error.message : "Unknown error");
    return null;
  }).then((snapshot) => {
    cached = { expires: Date.now() + (snapshot ? 6000 : 15000), snapshot };
    return snapshot;
  }).finally(() => { pending = undefined; });
}

export function agentOfficeActivityRoutes(app: Express) {
  app.get("/api/agent-office/activity", async (_req, res) => {
    if (!agentServerEnabled() || process.env.TALENTOR_IMMEDIATE_MATCH_DEV !== "true") return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    res.setHeader("Cache-Control", "no-store");
    const snapshot = await agentActivity();
    return snapshot ? res.json(snapshot) : res.status(503).json({ error: "LangSmith activity is temporarily unavailable." });
  });
}
