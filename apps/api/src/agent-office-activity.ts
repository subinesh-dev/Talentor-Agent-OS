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
const agentIds = Object.keys(projects) as AgentId[];
const activityWindowMs = 45 * 60_000;
const bucketMs = 5 * 60_000;
const queryLimit = 100;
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
  outputs?: { driveScan?: { status?: string }; outcome?: string; officeOutcome?: string };
};
type LogStep = {
  id: string;
  label: string;
  status: "running" | "completed" | "failed" | "stopped";
  startedAt: string;
  endedAt: string | null;
};

type DiscoveryWork = { id: string; state: "searching" | "saving" | "done" | "empty" | "failed" };

type DeskAgent = "intake" | "match" | "drafting";
type OfficeWork = {
  id: string;
  state: "working" | "saved" | "review" | "failed" | "empty" | "handoff";
  motion?: "reading" | "typing" | "compare";
  target?: DeskAgent | "discovery";
};

type Activity = {
  officeWork?: OfficeWork;
  discoveryWork?: DiscoveryWork;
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
  office_intake_resume: { agent: "intake", task: "Indexing a claimed résumé", motion: "typing" },
  office_draft_save: { agent: "drafting", task: "Preparing and saving drafts for review", motion: "typing" },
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
  office_discovery_search: { agent: "discovery", task: "Fetching jobs from the provider" },
  office_discovery_save: { agent: "discovery", task: "Validating and saving job leads" },
  queue_due_searches: { agent: "discovery", task: "Queue due searches" },
  process_queued_searches: { agent: "discovery", task: "Process queued searches" },
  prepare_confirmed_job_drafts: { agent: "drafting", task: "Prepare confirmed job drafts" },
  prepare_review_outreach: { agent: "drafting", task: "Prepare outreach draft" },
} as const;

const stepLabels = { ...phases, ...logSteps };

const normalizeTime = (value: string) => new Date(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(value) ? value : value + "Z").toISOString();

function classify(run: Run): { id: AgentId; task: string } | undefined {
  const project = agentIds.find((id) => projects[id] === run.session_id);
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

type RunLog = LogStep & { durationMs: number | null; traceUrl: string | null };
type StepLog = LogStep & { runId: string; step: string; durationMs: number | null };
type RunStatusCounts = Record<LogStep["status"], number>;
type AgentHistory = { runs: RunLog[]; steps: StepLog[] };

const emptyCounts = (): RunStatusCounts => ({ running: 0, completed: 0, failed: 0, stopped: 0 });

type Timing = { timed: number; totalMs: number; maxDurationMs: number | null };
const emptyTiming = (): Timing => ({ timed: 0, totalMs: 0, maxDurationMs: null });

function recordDuration(timing: Timing, durationMs: number | null) {
  if (durationMs === null) return;
  timing.timed++;
  timing.totalMs += durationMs;
  timing.maxDurationMs = Math.max(timing.maxDurationMs ?? 0, durationMs);
}

function timingSummary({ timed, totalMs, maxDurationMs }: Timing) {
  return { timed, meanDurationMs: timed ? Math.round(totalMs / timed) : null, maxDurationMs };
}

const newestEvent = (a: LogStep, b: LogStep) =>
  Date.parse(b.endedAt ?? b.startedAt) - Date.parse(a.endedAt ?? a.startedAt);

function elapsed(step: LogStep) {
  if (!step.endedAt) return null;
  const durationMs = Date.parse(step.endedAt) - Date.parse(step.startedAt);
  return Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : null;
}

function summarizeHistory(history: AgentHistory, windowStart: number, now: number) {
  const counts = emptyCounts();
  const buckets = new Map<number, { counts: RunStatusCounts; duration: Timing }>();
  for (let start = Math.floor(windowStart / bucketMs) * bucketMs; start <= now; start += bucketMs) {
    buckets.set(start, { counts: emptyCounts(), duration: emptyTiming() });
  }

  for (const run of history.runs) {
    counts[run.status]++;
    const start = Math.floor(Date.parse(run.startedAt) / bucketMs) * bucketMs;
    const bucket = buckets.get(start);
    if (bucket) {
      bucket.counts[run.status]++;
      recordDuration(bucket.duration, run.durationMs);
    }
  }

  const timings = new Map<string, { label: string; counts: RunStatusCounts; duration: Timing }>();
  for (const step of history.steps) {
    let entry = timings.get(step.step);
    if (!entry) {
      entry = { label: step.label, counts: emptyCounts(), duration: emptyTiming() };
      timings.set(step.step, entry);
    }
    entry.counts[step.status]++;
    recordDuration(entry.duration, step.durationMs);
  }

  return {
    counts,
    recentRuns: history.runs.slice(0, 12),
    activityBuckets: [...buckets].map(([start, { counts, duration }]) => ({
      startedAt: new Date(start).toISOString(), counts, runTiming: timingSummary(duration),
    })),
    recentSteps: [...history.steps].sort(newestEvent).slice(0, 40),
    recentIssues: [
      ...history.runs.filter(run => run.status === "failed" || run.status === "stopped")
        .map(run => ({ kind: "run" as const, ...run })),
      ...history.steps.filter(step => step.status === "failed" || step.status === "stopped")
        .map(step => ({ kind: "step" as const, ...step })),
    ].sort(newestEvent).slice(0, 20),
    stepTimings: [...timings].map(([step, { label, counts, duration }]) => ({
      step, label, counts, ...timingSummary(duration),
    })),
  };
}

function deskOfficeWork(agent: DeskAgent, run: Run, spans: Run[], now: number): OfficeWork | undefined {
  const candidates = spans.filter(span => agent === "intake" ? span.name === "office_intake_resume"
    : agent === "drafting" ? span.name === "office_draft_save"
    : span.name.startsWith("office_match_"));
  const step = candidates[0];
  if (!step) return;
  const stepStatus = logStep(step, "", now).status;
  const terminal = ["success", "completed", "error", "failed"].includes(run.status);
  const failed = stepStatus === "failed" || stepStatus === "stopped" || ["failed", "error"].includes(run.status);
  let state: OfficeWork["state"] = "working";
  if (failed) state = "failed";
  else if (agent === "drafting" && stepStatus === "completed")
    state = step.outputs?.officeOutcome === "saved" ? "saved" : "empty";
  else if (agent === "match" && step.name === "office_match_save" && stepStatus === "completed")
    state = step.outputs?.officeOutcome === "review" ? "review" : "saved";
  else if (terminal) state = agent === "intake"
    ? candidates.some(span => span.outputs?.officeOutcome === "indexed") ? "saved" : "failed"
    : "empty";
  const motion = agent === "match" && step.name === "office_match_verify" ? "compare"
    : agent === "match" && step.name === "office_match_scorecard" ? "reading" : "typing";
  return { id: run.id, state, motion };
}

export function officeActivitySnapshot(runs: Run[], steps: Run[], now: number, stepLimitReached = false, rootLimitReached = runs.length >= queryLimit) {
  const result: Partial<Record<AgentId, Activity>> = {};
  const histories = new Map<AgentId, AgentHistory>(agentIds.map(id => [id, { runs: [], steps: [] }]));
  const stepsByTrace = new Map<string, Run[]>();
  const seenSteps = new Set<string>();
  for (const step of steps.filter(step => step.start_time).sort(chronologicalNewest)) {
    if (seenSteps.has(step.id)) continue;
    seenSteps.add(step.id);
    const traceSteps = stepsByTrace.get(step.trace_id) ?? [];
    traceSteps.push(step);
    stepsByTrace.set(step.trace_id, traceSteps);
  }

  const windowStart = now - activityWindowMs;
  const seenRuns = new Set<string>();
  let discoveryWork: { work: DiscoveryWork; time: number } | undefined;
  const officeWork = new Map<DeskAgent, OfficeWork>();
  let handoff: { work: OfficeWork; time: number } | undefined;
  function rememberHandoff(run: Run, work: OfficeWork, target: OfficeWork["target"], time: number) {
    if (run.extra?.metadata?.purpose !== "talentor-coordinator-schedule" ||
        work.state === "failed" || work.state === "empty" ||
        (handoff && handoff.time >= time)) return;
    handoff = { work: { id: work.id, state: "handoff", target }, time };
  }
  for (const run of runs.filter(run => run.start_time).sort(chronologicalNewest)) {
    const station = classify(run);
    if (!station || seenRuns.has(run.id)) continue;
    const startedAt = normalizeTime(run.start_time);
    const start = Date.parse(startedAt);
    if (start < windowStart || start > now) continue;
    seenRuns.add(run.id);
    const endedAt = run.end_time ? normalizeTime(run.end_time) : null;
    const running = !endedAt && ["pending", "running"].includes(run.status) && now - Date.parse(startedAt) < 15 * 60_000;
    const traceId = run.trace_id || run.id;
    const ownSteps = (stepsByTrace.get(traceId) ?? []).filter(step =>
      stepLabels[step.name as keyof typeof stepLabels]?.agent === station.id
    );
    const motionSteps = ownSteps.filter(step => Object.hasOwn(phases, step.name));
    const activeStep = motionSteps.find(step => !step.end_time && ["pending", "running"].includes(step.status));
    const scan = ownSteps.find(step => step.name === "scan_private_drive");
    const check = ownSteps.find(step => step.name === "match_confirmed_job");
    const failed = ["error", "failed"].includes(run.status) || (!running && scan?.outputs?.driveScan?.status === "failed");
    const traceUrl = run.app_path?.startsWith(`/o/${workspace}/projects/p/`) ? "https://smith.langchain.com" + run.app_path : null;
    const rootLog = logStep(run, station.task, now, failed);
    const childLogs = ownSteps.map(step => logStep(
      step,
      stepLabels[step.name as keyof typeof stepLabels].task,
      now,
      step.name === "scan_private_drive" && step.outputs?.driveScan?.status === "failed",
    ));
    if (station.id === "intake" || station.id === "match" || station.id === "drafting") {
      const work = deskOfficeWork(station.id, run, ownSteps, now);
      if (work && !officeWork.has(station.id)) {
        officeWork.set(station.id, work);
        rememberHandoff(run, work, station.id, start);
      }
    }
    if (station.id === "discovery") {
      const search = childLogs.find(step => step.label === logSteps.office_discovery_search.task);
      const save = childLogs.find(step => step.label === logSteps.office_discovery_save.task &&
        (!search || step.startedAt >= search.startedAt));
      const active = save ?? search;
      if (active) {
        const time = Date.parse(active.startedAt);
        if (!discoveryWork || time > discoveryWork.time) {
          const state = active.status === "failed" || active.status === "stopped" ? "failed"
            : save ? save.status === "running" ? "saving" : "done"
            : running || active.status === "running" ? "searching" : "empty";
          discoveryWork = { work: { id: (search ?? active).id, state }, time };
          if (state !== "failed" && state !== "empty") {
            rememberHandoff(run, { id: discoveryWork.work.id, state: "working" }, "discovery", time);
          }
        }
      }
    }
    const history = histories.get(station.id)!;
    history.runs.push({ ...rootLog, traceUrl, durationMs: elapsed(rootLog) });
    history.steps.push(...childLogs.map((step, index) => ({
      ...step, runId: run.id, step: ownSteps[index].name, durationMs: elapsed(step),
    })));

    const recentLogs = [rootLog, ...childLogs.slice(0, 16).reverse()];
    const existing = result[station.id];
    if (existing && (!running || existing.status === "working")) {
      if (existing.logs.length < 5) {
        const seen = new Set(existing.logs.map(l => l.id));
        for (const item of recentLogs) {
          if (!seen.has(item.id) && existing.logs.length < 16) {
            seen.add(item.id);
            existing.logs.push(item);
          }
        }
      }
      continue;
    }

    const status = running ? "working" : failed ? "failed" : "idle";
    const step = running ? activeStep : motionSteps[0];
    const phase = step && phases[step.name as keyof typeof phases];
    let task = phase?.task ?? station.task;
    if (!running && scan?.outputs?.driveScan?.status === "failed") task = "Drive scan failed";
    else if (!running && !failed && check?.outputs?.outcome === "already_claimed_or_current") task = "No matching work was available";
    result[station.id] = {
      status, task, startedAt, endedAt,
      logs: recentLogs,
      ...(phase && step ? { phase: step.name, ...(running ? { motion: phase.motion } : {}) } : {}),
      traceUrl,
    };
  }
  if (result.discovery && discoveryWork) result.discovery.discoveryWork = discoveryWork.work;
  for (const [id, task] of officeWork) {
    if (result[id]) result[id].officeWork = task;
  }
  if (result.coordinator && handoff) result.coordinator.officeWork = handoff.work;
  const checkedAt = new Date(now).toISOString();
  return {
    agents: result,
    checkedAt,
    telemetry: {
      windowStart: new Date(windowStart).toISOString(),
      windowEnd: checkedAt,
      bucketMinutes: bucketMs / 60_000,
      runLimitReached: rootLimitReached,
      stepLimitReached,
      agents: Object.fromEntries([...histories].map(([id, history]) => [id, summarizeHistory(history, windowStart, now)])),
    },
  };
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
        limit: queryLimit, start_time: new Date(now - activityWindowMs).toISOString(),
        ...filters,
      }),
    });
    if (!response.ok) throw new Error("LangSmith dev activity query returned HTTP " + response.status);
    return ((await response.json()) as { runs: Run[] }).runs;
  };
  const common = ["id", "trace_id", "session_id", "name", "status", "start_time", "end_time"];
  const filter = (names: string[]) =>
    "or(" + names.map(name => "eq(name, " + JSON.stringify(name) + ")").join(", ") + ")";
  const roots = (session: string[]) => query({ session, is_root: true, select: [...common, "app_path", "extra"] });
  // Minute-by-minute Discovery checks should not crowd out the other agents.
  const [discoveryRuns, otherRuns, steps, otherSteps] = await Promise.all([
    roots([projects.discovery]),
    roots([projects.coordinator, projects.drafting, projects.intake, projects.match]),
    query({ session: [projects.intake, projects.match, projects.drafting, projects.coordinator], is_root: false, filter: filter(Object.keys(phases)), select: [...common, "outputs"] }),
    query({ session: [projects.coordinator, projects.discovery, projects.drafting], is_root: false, filter: filter(Object.keys(logSteps)), select: common }),
  ]);
  return officeActivitySnapshot([...discoveryRuns, ...otherRuns], [...steps, ...otherSteps], now,
    steps.length >= queryLimit || otherSteps.length >= queryLimit,
    discoveryRuns.length >= queryLimit || otherRuns.length >= queryLimit);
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
  app.get("/api/agent-office/activity", async (req, res) => {
    if (!agentServerEnabled() || process.env.TALENTOR_IMMEDIATE_MATCH_DEV !== "true") return res.sendStatus(404);
    requireRole(res.locals.user.role, ["admin", "recruiter"]);
    res.setHeader("Cache-Control", "no-store");
    const snapshot = await agentActivity();
    if (!snapshot) return res.status(503).json({ error: "LangSmith activity is temporarily unavailable." });
    const { agents, checkedAt, telemetry } = snapshot;
    return res.json(req.query.include === "telemetry" ? { agents, checkedAt, telemetry } : { agents, checkedAt });
  });
}
