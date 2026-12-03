
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  CaretDown,
  Check,
  Clock,
  ClockCounterClockwise,
  ListBullets,
  PencilSimple,
  Stop,
  ChatCircleText,
  CircleNotch,
} from "@phosphor-icons/react";
import {
  EmployerAvatar,
  LinkedInIcon,
  formatSourceLabel,
} from "./AgentAvatar";
import { RecentFetchedJobs, type JobHistoryRecord } from "./RecentFetchedJobs";
import "./discovery-chat.css";

type SearchPlanItem = {
  provider: string;
  source?: string;
  maxJobs: number;
  keyword: string;
  location: string;
};
type Run = {
  id: string;
  message: string;
  reply?: string;
  status: string;
  created_at: string;
  updated_at?: string;
  plan?: {
    clarification?: boolean;
    searches: SearchPlanItem[];
  };
};
type Event = {
  id: string;
  request_id?: string | null;
  provider: string;
  kind: string;
  payload: any;
  created_at: string;
};
type ChatRequestRecord = {
  id: string;
  position: number;
  provider: string;
  source?: string | null;
  status: string;
  attempts: number;
  summary?: { staged?: number; duplicates?: number; error?: string } | null;
};
type SavedRunJob = {
  id: string;
  provider?: string | null;
  source?: string | null;
  retrieved_at?: string;
  run_id?: string;
  request_id?: string;
  data?: {
    title?: string;
    company?: string;
    location?: string;
    salary?: string;
    employmentType?: string;
    companyLogoUrl?: string;
    sourceUrl?: string;
  };
};
type Capability = { provider: string; name: string; ready: boolean };
export type DiscoveryChatProps = {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  saved: () => Promise<void>;
  records: JobHistoryRecord[];
  onResults: () => void;
  initialMode?: "auto" | "chat" | "preloaded" | null;
  routedMode?: "auto" | "chat" | "preloaded" | null;
  onModeChange?: (mode: "auto" | "chat" | "preloaded" | null) => void;
  onBack?: () => void;
  scope?: "discovery" | "intake";
};
const working = (status: string) =>
  ["queued", "planning", "running", "waiting"].includes(status);
const names: Record<string, string> = {
  gemini: "Gemini",
  mindcase: "Mindcase",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  system: "Search worker",
};
const statusLabel: Record<string, string> = {
  queued: "Queued",
  planning: "Plan search",
  running: "Searching",
  waiting: "Waiting for source",
  completed: "Completed",
  partial: "Partially complete",
  failed: "Failed",
  clarification: "Your input needed",
  cancelled: "Stopped",
};
const discoveryModes = [
  { id: "auto", label: "Auto", description: "Schedule recurring job searches.", icon: Clock },
  { id: "chat", label: "Chat", description: "Describe the jobs you want to find.", icon: ChatCircleText },
  { id: "preloaded", label: "Pre-loaded", description: "Choose or edit a saved search prompt.", icon: ListBullets },
] as const;

type StepState = "pending" | "active" | "waiting" | "done" | "failed" | "stopped";

function deriveSearchSteps(run: Run, runEvents: Event[]): Array<{ label: string; state: StepState }> {
  const hasPlan = Boolean(run.plan) || runEvents.some((e) => e.provider === "gemini" && e.kind === "plan");
  const hasSourceActivity = runEvents.some((e) => e.provider !== "gemini" && e.provider !== "system");
  const hasSourceDone = ["completed", "partial"].includes(run.status);

  let planState: StepState = "pending";
  if (hasPlan) planState = "done";
  else if (run.status === "planning") planState = "active";
  else if (run.status === "failed") planState = "failed";
  else if (run.status === "cancelled") planState = "stopped";
  else if (run.status === "queued") planState = "pending";

  let searchState: StepState = "pending";
  if (run.plan?.clarification) {
    searchState = "stopped";
  } else if (hasSourceDone) {
    searchState = "done";
  } else if (run.status === "waiting") {
    searchState = "waiting";
  } else if (run.status === "running" || (hasPlan && hasSourceActivity && working(run.status))) {
    searchState = "active";
  } else if (run.status === "failed" && hasPlan) {
    searchState = "failed";
  } else if (run.status === "cancelled" && hasPlan) {
    searchState = "stopped";
  }

  let saveState: StepState = "pending";
  if (["completed", "partial"].includes(run.status)) {
    saveState = "done";
  } else if (run.status === "failed" && hasSourceActivity) {
    saveState = "failed";
  } else if (run.status === "cancelled" && hasSourceActivity) {
    saveState = "stopped";
  }

  return [
    { label: "Plan search", state: planState },
    { label: "Search sources", state: searchState },
    { label: "Save results", state: saveState },
  ];
}

function savedReviewCount(run: Run, savedJobsCount: number, runRequests: ChatRequestRecord[], runEvents: Event[]): number | null {
  if (runRequests.length > 0 && runRequests.some((r) => r.summary && typeof r.summary.staged === "number")) {
    return runRequests.reduce((sum, r) => sum + Number(r.summary?.staged || 0), 0);
  }
  const replyMatch = run.reply?.match(/(\d+)\s+new\s+jobs?\s+saved/i);
  if (replyMatch) return Number(replyMatch[1]);
  const stagedEvents = runEvents.filter((e) => e.kind === "result" && typeof e.payload?.staged === "number");
  if (stagedEvents.length > 0) {
    return stagedEvents.reduce((sum, e) => sum + Number(e.payload.staged || 0), 0);
  }
  return savedJobsCount > 0 ? savedJobsCount : null;
}

type CompactJob = {
  id: string;
  title: string;
  company: string;
  location: string;
  source: string;
  provider: string;
  salary?: string;
  employmentType?: string;
  logoUrl?: string;
  runId?: string;
  requestId?: string;
  savedAt?: string;
};

function compactJobsForRun(run: Run, savedJobs: SavedRunJob[]): CompactJob[] {
  return savedJobs.slice(0, 6).map((job) => {
    const provider = job.provider || run.plan?.searches?.[0]?.provider || "mindcase";
    const source = job.source || run.plan?.searches?.[0]?.source || provider;
    return {
      id: job.id,
      title: job.data?.title || "Untitled role",
      company: job.data?.company || "Employer unlisted",
      location: job.data?.location || "Singapore",
      source,
      provider,
      salary: job.data?.salary && job.data.salary !== "Not published" ? job.data.salary : undefined,
      employmentType:
        job.data?.employmentType && job.data.employmentType !== "Not published"
          ? job.data.employmentType
          : undefined,
      logoUrl: job.data?.companyLogoUrl,
      runId: job.run_id,
      requestId: job.request_id,
      savedAt: job.retrieved_at,
    };
  });
}

function sourceFromRequestEvent(ev: Event, run?: Run): string {
  const url = typeof ev.payload?.url === "string" ? ev.payload.url : "";
  const urlMatch = url.match(/\/v1\/data\/([a-z0-9_-]+)\//i);
  if (urlMatch?.[1]) return urlMatch[1].toLowerCase();
  const matchingSearch = run?.plan?.searches?.find((s) => s.provider === ev.provider);
  return (matchingSearch?.source || ev.provider || "mindcase").toLowerCase();
}

function isResultCheckEvent(ev: Event, indexForRequest: number): boolean {
  const op = String(ev.payload?.operation || "").toLowerCase();
  const method = String(ev.payload?.method || "").toUpperCase();
  const url = String(ev.payload?.url || "");
  if (op === "poll" || /\/results\b/i.test(url)) return true;
  if (method === "GET" && indexForRequest > 0) return true;
  if (method === "GET" && ev.provider === "mindcase") return true;
  return false;
}

function formatDurationMs(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "";
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`;
}

function deriveProviderActivity(
  run: Run | undefined,
  runEvents: Event[],
  runRequests: ChatRequestRecord[],
) {
  if (!run) return null;
  const providerEvents = runEvents.filter((e) => e.provider !== "gemini" && e.provider !== "system");
  const requestEvents = providerEvents.filter((e) => e.kind === "request");
  const responseEvents = providerEvents.filter((e) => e.kind === "response");
  const errorEvents = providerEvents.filter((e) => e.kind === "error");

  const plannedSearch = run.plan?.searches?.[0];
  const primaryProvider =
    requestEvents.at(-1)?.provider ||
    runRequests[0]?.provider ||
    plannedSearch?.provider ||
    "";
  if (!primaryProvider) return null;
  const latestRequest = requestEvents.at(-1);
  const primarySource =
    runRequests.find(({ id }) => id === latestRequest?.request_id)?.source ||
    (latestRequest ? sourceFromRequestEvent(latestRequest, run) : null) ||
    runRequests[0]?.source ||
    plannedSearch?.source ||
    "";

  const perRequestSeen = new Map<string, number>();
  let newSearchCount = 0;
  let resultCheckCount = 0;
  let lastRequestKind: "new_search" | "result_check" | null = null;

  for (const ev of requestEvents) {
    const key = ev.request_id || "default";
    const count = perRequestSeen.get(key) ?? 0;
    perRequestSeen.set(key, count + 1);
    const check = isResultCheckEvent(ev, count);
    if (check) {
      resultCheckCount++;
      lastRequestKind = "result_check";
    } else {
      newSearchCount++;
      lastRequestKind = "new_search";
    }
  }

  const lastResponse = responseEvents.at(-1);
  let elapsedMs: number | null =
    typeof lastResponse?.payload?.durationMs === "number"
      ? lastResponse.payload.durationMs
      : null;
  if (elapsedMs == null && requestEvents.length > 0 && lastResponse) {
    const firstReqTs = Date.parse(requestEvents[0].created_at);
    const lastResTs = Date.parse(lastResponse.created_at);
    if (Number.isFinite(firstReqTs) && Number.isFinite(lastResTs) && lastResTs >= firstReqTs) {
      elapsedMs = lastResTs - firstReqTs;
    }
  } else if (elapsedMs == null && errorEvents.length > 0) {
    const lastErr = errorEvents.at(-1);
    if (typeof lastErr?.payload?.durationMs === "number") {
      elapsedMs = lastErr.payload.durationMs;
    }
  }

  let statusText = statusLabel[run.status] || run.status;
  let tone: "neutral" | "active" | "waiting" | "good" | "bad" = "neutral";
  if (run.status === "completed") tone = "good";
  else if (run.status === "partial") tone = "waiting";
  else if (run.status === "failed") tone = "bad";
  else if (run.status === "cancelled") tone = "neutral";
  else if (run.status === "waiting") tone = "waiting";
  else if (working(run.status)) tone = "active";

  if (runRequests.some((r) => r.status === "waiting") && working(run.status)) {
    statusText = "Waiting for source";
    tone = "waiting";
  }

  return {
    providerLabel: names[primaryProvider] || primaryProvider,
    providerKey: primaryProvider,
    sourceLabel: primarySource && primarySource !== primaryProvider ? formatSourceLabel(primarySource) : "",
    sourceKey: primarySource,
    newSearchCount,
    resultCheckCount,
    lastRequestKind,
    statusText,
    tone,
    elapsed: formatDurationMs(elapsedMs),
  };
}

const INTAKE_RUN_IDS_KEY = "talentor.intake.runIds";
function readIntakeRunIds(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(INTAKE_RUN_IDS_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function DiscoveryChat({ api, saved, records, onResults, initialMode = null, routedMode, onModeChange, onBack, scope = "discovery" }: DiscoveryChatProps) {
  const promptStorageKey = scope === "intake" ? "talentor.intake.prompts" : "talentor.discovery.prompts";
  const [runs, setRuns] = useState<Run[]>([]),
    [capabilities, setCapabilities] = useState<Capability[]>([]),
    [gemini, setGemini] = useState<{
      configured: boolean;
      model: string;
    } | null>(null);
  const [localMode, setLocalMode] = useState<(typeof discoveryModes)[number]["id"] | null>(initialMode);
  const mode = routedMode === undefined ? localMode : routedMode;
  const setMode = onModeChange ?? setLocalMode;
  const [savingAuto, setSavingAuto] = useState(false);
  const heading = useRef<HTMLElement>(null);
  const lastMode = useRef<typeof mode>(null);
  const modeButtons = useRef<Partial<Record<NonNullable<typeof mode>, HTMLButtonElement>>>({});
  useEffect(() => {
    if (mode) heading.current?.focus();
    else if (lastMode.current) modeButtons.current[lastMode.current]?.focus();
    lastMode.current = mode;
  }, [mode]);
  const [prompts, setPrompts] = useState<string[]>(() => {
    const defaults = scope === "intake" ? [
      "Find 10 senior AI/ML engineers in Singapore on LinkedIn with LLM and RAG production experience",
      "Source 10 full-stack TypeScript and React engineers in Singapore from growing SaaS companies",
      "Find 10 enterprise B2B sales directors in Singapore with cloud software experience",
      "Find 10 corporate finance managers and senior accountants in Singapore CBD",
      "Search for 10 product designers in Singapore with B2B SaaS design system portfolios",
    ] : [
      "Find 10 senior software engineering and AI infrastructure jobs in Singapore using Mindcase with recruiter contact details",
      "Find 10 corporate accounting, financial reporting, and audit manager roles across Singapore’s central business district",
      "Search for 10 enterprise B2B SaaS sales and account executive positions in Singapore with hiring manager contacts",
      "Find 10 supply chain, logistics operations, and procurement lead vacancies around Jurong and Tuas in Singapore",
      "Search for 10 product design, UX research, and frontend engineering roles in Singapore at growing technology companies",
    ];
    const previousDefaults = [
      "Find 10 jobs in Singapore using Mindcase",
      "Find 10 accounting jobs in Singapore",
      "Find 10 sales jobs in Singapore",
    ];
    try {
      const saved = JSON.parse(localStorage.getItem(promptStorageKey) || "null");
      if (
        Array.isArray(saved) &&
        saved.every((p) => typeof p === "string" && p.length <= 1200) &&
        !(
          saved.length === previousDefaults.length &&
          saved.every((p, index) => p === previousDefaults[index])
        )
      ) {
        return saved;
      }
      return defaults;
    } catch {
      return defaults;
    }
  });
  const [editingPrompts, setEditingPrompts] = useState(false);
  const [promptDrafts, setPromptDrafts] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [openResultsRunId, setOpenResultsRunId] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [autoError, setAutoError] = useState("");
  const [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [connectionError, setConnectionError] = useState(""),
    [sending, setSending] = useState(false),
    [selected, setSelected] = useState<string | null>(null),
    [events, setEvents] = useState<Event[]>([]),
    [runRequests, setRunRequests] = useState<ChatRequestRecord[]>([]),
    [runJobs, setRunJobs] = useState<SavedRunJob[]>([]),
    [selectedBatchId, setSelectedBatchId] = useState<string>(""),
    [batchJobs, setBatchJobs] = useState<SavedRunJob[]>([]),
    [loaded, setLoaded] = useState(false),
    [workerRequired, setWorkerRequired] = useState(false);
  const clientKey = useRef<{ message: string; key: string } | null>(null),
    done = useRef(new Map<string, string>()),
    tail = useRef<HTMLDivElement>(null);
  const active = runs.find((r) => working(r.status));
  const current = runs.find((r) => r.id === selected) || runs.at(-1);
  const load = useCallback(async () => {
    const result = await api("/discovery/chat");
    const allRuns: Run[] = result.runs || [];
    const intakeIds = readIntakeRunIds();
    const scopedRuns = scope === "intake"
      ? allRuns.filter((r) => intakeIds.has(r.id))
      : allRuns.filter((r) => !intakeIds.has(r.id));
    setRuns(scopedRuns);
    setAuto(!!result.auto?.enabled);
    setAutoError(typeof result.auto?.last_error === "string" ? result.auto.last_error : "");
    setCapabilities(result.capabilities || []);
    setGemini(result.gemini || null);
    setWorkerRequired(
      !!result.workerRequired || result.workerEnabled === false,
    );
    setLoaded(true);
  }, [api]);
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      try {
        await load();
        if (live) setConnectionError("");
      } catch (e) {
        if (live) setConnectionError((e as Error).message);
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 2500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [load]);
  useEffect(() => {
    let live = true;
    if (!current) {
      setEvents([]);
      setRunRequests([]);
      setRunJobs([]);
      return;
    }
    const refresh = async () => {
      try {
        const result = await api(`/discovery/chat/${current.id}/events`);
        if (live) {
          setEvents(result.events || []);
          setRunRequests(result.requests || []);
          setRunJobs(result.jobs || []);
        }
      } catch (e) {
        if (live) setConnectionError((e as Error).message);
      }
    };
    setEvents([]);
    setRunRequests([]);
    setRunJobs([]);
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [api, current?.id]);
  const activeBatchRun =
    (selectedBatchId ? runs.find((run) => run.id === selectedBatchId) : undefined) ??
    current ??
    runs.at(-1);
  useEffect(() => {
    let live = true;
    if (!activeBatchRun || activeBatchRun.id === current?.id) {
      setBatchJobs(runJobs);
      return;
    }
    void api(`/discovery/chat/${activeBatchRun.id}/events`)
      .then((result: { jobs?: SavedRunJob[] }) => {
        if (live) setBatchJobs(result.jobs || []);
      })
      .catch(() => {
        if (live) setBatchJobs([]);
      });
    return () => {
      live = false;
    };
  }, [api, activeBatchRun?.id, current?.id, runJobs]);
  useEffect(() => {
    if (mode !== "chat") return;
    tail.current?.scrollIntoView({ block: "nearest" });
  }, [mode, runs.length, runs.at(-1)?.reply]);
  useEffect(() => {
    for (const r of runs) {
      if (
        working(done.current.get(r.id) || "") &&
        ["completed", "partial"].includes(r.status)
      )
        void saved();
      done.current.set(r.id, r.status);
    }
  }, [runs, saved]);
  const send = async () => {
    const text = message.trim();
    if (!text || sending || active) return;
    setSending(true);
    setError("");
    if (clientKey.current?.message !== text)
      clientKey.current = { message: text, key: crypto.randomUUID() };
    try {
      const result = await api("/discovery/chat", "POST", {
        message: text,
        clientKey: clientKey.current.key,
        ...(runs.at(-1) ? { parentId: runs.at(-1)!.id } : {}),
      });
      if (scope === "intake" && result?.run?.id) {
        const ids = readIntakeRunIds();
        ids.add(result.run.id);
        try { localStorage.setItem(INTAKE_RUN_IDS_KEY, JSON.stringify([...ids])); } catch {}
      }
      setSelected(result.id);
      setRuns((prev) =>
        prev.some((r) => r.id === result.id)
          ? prev
          : [
              ...prev,
              {
                id: result.id,
                message: text,
                status: "queued",
                created_at: new Date().toISOString(),
              },
            ],
      );
      setMessage("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const toggleAuto = async () => {
    setSavingAuto(true);
    setError("");
    try {
      const result = await api("/discovery/auto", "PUT", { enabled: !auto });
      setAuto(result.enabled);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingAuto(false);
    }
  };


  const providers = [
    "system",
    "gemini",
    ...new Set([
      ...(current?.plan?.searches?.map((s) => s.provider) || []),
      ...events.map((e) => e.provider).filter((p) => p !== "gemini" && p !== "system"),
    ]),
  ];
  const activitySummary = deriveProviderActivity(current, events, runRequests);
  return (
    <div className="discovery-chat-page">
      {!mode ? (
        <>
        <div className="discovery-mode-grid" role="group" aria-label="Job discovery options">
          {discoveryModes.map(({ id, label, description, icon: Icon }) => (
            <button
              key={id}
              ref={(button) => { if (button) modeButtons.current[id] = button; }}
              type="button"
              className="discovery-mode-card"
              onClick={() => setMode(id)}
            >
              <span className="discovery-mode-card-top">
                <Icon size={28} aria-hidden="true" />
                <ArrowRight size={20} aria-hidden="true" />
              </span>
              <strong>{label}</strong>
              <span>{description}</span>
            </button>
          ))}
        </div>
        <RecentFetchedJobs api={api} records={records} onResults={onResults} />
        </>
      ) : (
      <>
      <section ref={heading} tabIndex={-1} className="discovery-conversation" aria-label="Discovery workspace">
        {mode !== "auto" && (
          <div className="discovery-conversation-header">
            <div className="discovery-conversation-actions">
              {mode === "chat" && runs.length > 1 && (
                <button
                  type="button"
                  className={"discovery-header-icon-btn" + (expanded ? " is-active" : "")}
                  aria-label={expanded ? "Show latest exchange" : "Show conversation history"}
                  title={expanded ? "Show latest exchange" : "Show conversation history"}
                  aria-expanded={expanded}
                  aria-controls="discovery-transcript"
                  onClick={() => setExpanded((value) => !value)}
                >
                  <ClockCounterClockwise size={18} aria-hidden="true" />
                </button>
              )}
              {mode === "preloaded" && (
                <button
                  type="button"
                  className={"discovery-header-icon-btn" + (editingPrompts ? " is-active" : "")}
                  aria-label={editingPrompts ? "Close suggestion editor" : "Edit saved suggestions"}
                  title={editingPrompts ? "Close suggestion editor" : "Edit saved suggestions"}
                  aria-expanded={editingPrompts}
                  onClick={() => {
                    if (editingPrompts) {
                      setEditingPrompts(false);
                    } else {
                      setPromptDrafts([...prompts]);
                      setEditingPrompts(true);
                    }
                  }}
                >
                  <PencilSimple size={18} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                className="discovery-header-icon-btn"
                aria-label="Back to options"
                title="Back to options"
                onClick={() => { setError(""); setEditingPrompts(false); if (onBack) onBack(); else setMode(null); }}
              >
                <ArrowLeft size={18} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
        {mode === "auto" && (
          <div className="discovery-auto-panel">
            <button
              type="button"
              className="discovery-auto-back-btn discovery-header-icon-btn"
              aria-label="Back to options"
              title="Back to options"
              onClick={() => { setError(""); setEditingPrompts(false); if (onBack) onBack(); else setMode(null); }}
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
            <div className="discovery-auto-flow-wrap">
              <ol className={"discovery-auto-steps" + (auto ? " is-enabled" : "")} aria-label="Automatic job search workflow">
                {[
                  {
                    title: "Every 10 min",
                    detail: "Queues search if idle",
                    state: active ? "done" : auto ? "active" : "idle",
                  },
                  {
                    title: "Plan search",
                    detail: "Up to 10 SG jobs",
                    state: active
                      ? deriveSearchSteps(active, current?.id === active.id ? events : [])[0].state
                      : auto
                        ? "ready"
                        : "idle",
                  },
                  {
                    title: "Search Mindcase",
                    detail: "Queries & checks results",
                    state: active
                      ? deriveSearchSteps(active, current?.id === active.id ? events : [])[1].state
                      : auto
                        ? "ready"
                        : "idle",
                  },
                  {
                    title: "Save for review",
                    detail: "Adds to Leads",
                    state: active
                      ? deriveSearchSteps(active, current?.id === active.id ? events : [])[2].state
                      : auto
                        ? "ready"
                        : "idle",
                  },
                ].map((step, index) => (
                  <li key={step.title} className={`discovery-auto-step is-${step.state}`}>
                    <span className="discovery-auto-step-num" aria-hidden="true">
                      {step.state === "done" ? (
                        <Check size={12} weight="bold" />
                      ) : step.state === "active" || step.state === "waiting" ? (
                        <CircleNotch size={12} className="chat-spinner" />
                      ) : (
                        index + 1
                      )}
                    </span>
                    <div className="discovery-auto-step-copy">
                      <strong>{step.title}</strong>
                      <span>{step.detail}</span>
                    </div>
                  </li>
                ))}
              </ol>
              {autoError && <p className="discovery-auto-error" role="status">{autoError}</p>}
            </div>
            <button
              type="button"
              className={"discovery-auto-toggle" + (auto ? " enabled" : "")}
              role="switch"
              aria-checked={auto}
              aria-label="Automatic job search"
              disabled={!loaded || savingAuto}
              onClick={() => void toggleAuto()}
            >
              <span className="discovery-auto-track" aria-hidden="true"><span /></span>
              <span>{loaded ? (auto ? "Auto On" : "Auto Off") : "Loading…"}</span>
            </button>
          </div>
        )}
        {mode === "chat" && <div id="discovery-transcript" className={"discovery-transcript" + (expanded ? " expanded" : "")} aria-label="Search conversation">
          {(expanded ? runs : runs.slice(-1)).map((run) => {
            const isCurrentRun = current?.id === run.id;
            const runEvents = isCurrentRun ? events : [];
            const activeRequests = isCurrentRun ? runRequests : [];
            const activeJobs = isCurrentRun ? runJobs : [];
            const steps = deriveSearchSteps(run, runEvents);
            const compactRows = isCurrentRun ? compactJobsForRun(run, activeJobs) : [];
            const isWorking = working(run.status);
            const canToggleResults = !isWorking && compactRows.length > 0;
            const resultsOpen = canToggleResults && openResultsRunId === run.id;
            const latestEvent = runEvents.at(-1);
            const liveTimelineText = latestEvent
              ? `${names[latestEvent.provider] || latestEvent.provider} · ${
                  latestEvent.kind === "request" && latestEvent.provider === "mindcase"
                    ? isResultCheckEvent(latestEvent, Math.max(0, runEvents.length - 1))
                      ? "Result check"
                      : "New search"
                    : latestEvent.kind.replace(/_/g, " ")
                }`
              : statusLabel[run.status] || run.status;

            const userTime = run.created_at
              ? new Date(run.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
              : "";
            const agentTimestamp = run.updated_at || run.created_at;
            const agentTime = agentTimestamp
              ? new Date(agentTimestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
              : "";

            return (
              <article key={run.id} className="discovery-turn">
                <div className="discovery-user-message">
                  <div className="discovery-msg-meta">
                    <span>You</span>
                    {userTime && <time dateTime={run.created_at}>{userTime}</time>}
                  </div>
                  <p>{run.message}</p>
                </div>
                <div
                  className={"discovery-agent-message discovery-response-card" + (canToggleResults ? " is-expandable" : "")}
                  role={canToggleResults ? "button" : undefined}
                  tabIndex={canToggleResults ? 0 : undefined}
                  aria-expanded={canToggleResults ? resultsOpen : undefined}
                  onClick={
                    canToggleResults
                      ? (e) => {
                          if ((e.target as HTMLElement).closest(".discovery-compact-results")) return;
                          setOpenResultsRunId((prev) => (prev === run.id ? null : run.id));
                        }
                      : undefined
                  }
                  onKeyDown={
                    canToggleResults
                      ? (e) => {
                          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                            e.preventDefault();
                            setOpenResultsRunId((prev) => (prev === run.id ? null : run.id));
                          }
                        }
                      : undefined
                  }
                >
                  <div className="discovery-msg-meta">
                    <span>Agent</span>
                    {agentTime && <time dateTime={agentTimestamp}>{agentTime}</time>}
                  </div>
                  {isWorking && (
                    <div className="discovery-live-status-bar" role="status" aria-live="polite">
                      <span className="discovery-live-timeline-pill">
                        <CircleNotch size={13} className="chat-spinner" aria-hidden="true" />
                        <span>{liveTimelineText}</span>
                      </span>
                      <ol className="discovery-steps" aria-label="Search progress">
                        {steps.map((step) => (
                          <li key={step.label} className={`discovery-step is-${step.state}`}>
                            <span className="discovery-step-label">
                              {step.label}
                              {step.state === "waiting" && <small> · Waiting</small>}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  {(run.reply || !isWorking) && (
                    <div className="discovery-response-copy-row">
                      <p className="discovery-response-copy">
                        {run.reply || "No response was saved."}
                      </p>
                      {canToggleResults && (
                        <CaretDown
                          size={15}
                          className={"discovery-response-caret" + (resultsOpen ? " is-open" : "")}
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  )}

                  {resultsOpen && (
                    <div
                      className="discovery-compact-results"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <ul className="discovery-compact-list" aria-label="Jobs saved for review">
                        {compactRows.map((job) => (
                          <li key={job.id} className="discovery-compact-row">
                            <div className="discovery-compact-lead">
                              <EmployerAvatar
                                company={job.company}
                                logoUrl={job.logoUrl}
                                size={34}
                              />
                              <div className="discovery-compact-copy">
                                <strong>{job.title}</strong>
                                <small>
                                  {[job.company, job.location, job.salary]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </small>
                              </div>
                            </div>
                            <div className="discovery-compact-tags">
                              {job.employmentType && (
                                <span className="discovery-compact-pill">
                                  {job.employmentType}
                                </span>
                              )}
                              <span className="discovery-compact-source">
                                {job.source.toLowerCase() === "linkedin" && (
                                  <LinkedInIcon size={13} />
                                )}
                                {formatSourceLabel(job.source, job.provider)}
                              </span>
                              {job.runId && (
                                <details>
                                  <summary>Saved · source details</summary>
                                  {job.savedAt && <time dateTime={job.savedAt}>{new Date(job.savedAt).toLocaleString()}</time>}
                                  <div>Search run {job.runId}</div>
                                  {job.requestId && <div>Provider request {job.requestId}</div>}
                                </details>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                      <div className="discovery-compact-footer">
                        <button
                          type="button"
                          className="secondary discovery-view-results-btn"
                          onClick={onResults}
                        >
                          Open Leads for review <ArrowRight size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                {isCurrentRun && activitySummary && (
                  <div className="discovery-agent-status-row">
                    <span className={`discovery-provider-status is-${activitySummary.tone}`}>
                      <span className="discovery-provider-indicator" aria-hidden="true" />
                      {activitySummary.statusText}
                      {activitySummary.elapsed && ` in ${activitySummary.elapsed}`}
                    </span>
                  </div>
                )}
              </article>
            );
          })}
          <div ref={tail} />
        </div>}
        {(error || connectionError) && (
          <div className="discovery-chat-error" role="alert">
            {error || connectionError}
          </div>
        )}
        {workerRequired && active && (
          <p className="discovery-chat-note">
            This deployment needs a persistent worker to process the saved
            search.
          </p>
        )}
        {mode === "preloaded" && <section className="saved-search-prompts" aria-label="Saved search suggestions">
          {editingPrompts ? <div className="suggestion-editor">
            {promptDrafts.map((prompt, index) => <div key={index}><label>Suggestion {index + 1}<textarea rows={2} maxLength={1200} value={prompt} onChange={e => setPromptDrafts(rows => rows.map((row, i) => i === index ? e.target.value : row))} /></label><button type="button" className="secondary" onClick={() => setPromptDrafts(rows => rows.filter((_, i) => i !== index))}>Remove suggestion {index + 1}</button></div>)}
            <div className="discovery-header-controls"><button type="button" className="secondary" disabled={promptDrafts.length >= 30} onClick={() => setPromptDrafts(rows => [...rows, ""])}>Add suggestion</button><button type="button" className="secondary" onClick={() => { const next = promptDrafts.map(p => p.trim()).filter(Boolean); try { localStorage.setItem(promptStorageKey, JSON.stringify(next)); setPrompts(next); setEditingPrompts(false); } catch { setError("Suggestions could not be saved in this browser."); } }}>Save suggestions</button><button type="button" className="secondary" onClick={() => setEditingPrompts(false)}>Cancel</button></div>
            <p className="muted">Saved in this browser.</p>
          </div> : <div className="discovery-chat-examples">{prompts.map((prompt, index) => <button type="button" className="secondary" key={index} onClick={() => { setMessage(prompt); setMode("chat"); }}>{prompt}</button>)}{!prompts.length && <p>No suggestions yet. Choose Edit suggestions to add one.</p>}</div>}
        </section>}

        {mode === "chat" && <form
          className="discovery-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label className="sr-only" htmlFor="discovery-prompt">
            Describe the jobs to search for
          </label>
          <textarea
            id="discovery-prompt"
            rows={1}
            maxLength={1200}
            value={message}
            disabled={sending || !!active}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Find 10 accounting jobs in Singapore…"
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="discovery-composer-footer">
            <span>
              {active
                ? statusLabel[active.status]
                : "Search instructions only · Up to 50 jobs per request"}
            </span>
            {active ? (
              <button
                className="discovery-stop"
                type="button"
                onClick={() => {
                  void api(`/discovery/chat/${active.id}/cancel`, "POST", {})
                    .then(load)
                    .catch((e) => setError(e.message));
                }}
              >
                <Stop size={15} /> Stop search
              </button>
            ) : (
              <button
                className="discovery-send"
                type="submit"
                aria-label="Send job search"
                disabled={!message.trim() || sending || !loaded}
              >
                {sending ? (
                  <CircleNotch size={18} className="chat-spinner" />
                ) : (
                  <ArrowUp size={19} />
                )}
              </button>
            )}
          </div>
        </form>}
      </section>

      {runs.length > 0 && (() => {
        const batchRows = activeBatchRun
          ? compactJobsForRun(activeBatchRun, activeBatchRun.id === current?.id ? runJobs : batchJobs)
          : [];
        const newestFirstRuns = [...runs].reverse();
        return (
          <details className="discovery-api-section" aria-labelledby="fetch-batch-title">
            <summary className="discovery-api-heading">
              <span className="discovery-api-title-btn">
                <h2 id="fetch-batch-title">Batch</h2>
                <CaretDown size={18} className="discovery-api-arrow" aria-hidden="true" />
              </span>
              <span className="intake-batch-controls" onClick={(e) => e.stopPropagation()}>
                <select
                  className="intake-batch-select"
                  aria-label="Select batch"
                  value={activeBatchRun?.id ?? ""}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                >
                  {newestFirstRuns.map((run, index) => {
                    const batchNumber = newestFirstRuns.length - index;
                    const dateLabel = run.created_at
                      ? new Date(run.created_at).toLocaleDateString()
                      : "";
                    return (
                      <option key={run.id} value={run.id}>
                        Batch {batchNumber}{dateLabel ? ` · ${dateLabel}` : ""}
                      </option>
                    );
                  })}
                </select>
                <span>{batchRows.length} {batchRows.length === 1 ? "job" : "jobs"}</span>
              </span>
            </summary>
            {batchRows.length > 0 ? (
              <ul className="discovery-compact-list" aria-label="Fetched jobs in batch">
                {batchRows.map((job) => (
                  <li key={job.id} className="discovery-compact-row">
                    <div className="discovery-compact-lead">
                      <EmployerAvatar
                        company={job.company}
                        logoUrl={job.logoUrl}
                        size={68}
                      />
                      <div className="discovery-compact-copy">
                        <strong>{job.title}</strong>
                        <small>
                          {[job.company, job.location, job.salary]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </div>
                    </div>
                    <div className="discovery-compact-tags">
                      {job.employmentType && (
                        <span className="discovery-compact-pill">
                          {job.employmentType}
                        </span>
                      )}
                      <span className="discovery-compact-source">
                        {job.source.toLowerCase() === "linkedin" && (
                          <LinkedInIcon size={13} />
                        )}
                        {formatSourceLabel(job.source, job.provider)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No jobs saved in this batch.</p>
            )}
          </details>
        );
      })()}

      <details
        className="discovery-api-section"
        aria-labelledby="api-console-title"
        open
      >
        <summary className="discovery-api-heading">
          <span className="discovery-api-title-btn">
            <h2 id="api-console-title">API activity</h2>
            <CaretDown size={18} className="discovery-api-arrow" aria-hidden="true" />
          </span>
          <span>
            {capabilities.filter((c) => c.ready).length} job source
            {capabilities.filter((c) => c.ready).length === 1 ? "" : "s"} ready
          </span>
        </summary>
        <div className="discovery-console-grid">
          {providers.map((provider) => {
            const entries = events.filter((e) => e.provider === provider);
            const last = entries.at(-1);
            let reqSeen = 0;
            return (
              <section
                key={provider}
                className={"discovery-terminal" + (provider === "system" ? " discovery-worker-terminal" : "")}
                aria-label={`${names[provider] || provider} API console`}
              >
                <header>
                  <div>
                    <span className="discovery-terminal-dots" aria-hidden="true">
                      <span className="discovery-terminal-dot is-red" />
                      <span className="discovery-terminal-dot is-yellow" />
                      <span className="discovery-terminal-dot is-green" />
                    </span>
                    <h3>{names[provider] || provider}</h3>
                  </div>
                  <span>
                    {last?.kind === "error"
                      ? "Error"
                      : entries.length
                        ? "Request activity"
                        : "Waiting"}
                  </span>
                </header>
                <div className="discovery-terminal-body">
                  {!entries.length ? (
                    <p className="terminal-empty">
                      {current
                        ? "No API request recorded yet."
                        : "Requests will appear when you start a search."}
                    </p>
                  ) : (
                    entries.map((entry) => {
                      const isReq = entry.kind === "request" && provider !== "gemini" && provider !== "system";
                      const reqKind = isReq
                        ? isResultCheckEvent(entry, reqSeen++)
                          ? "Result check"
                          : "New search"
                        : null;
                      return (
                        <div
                          key={entry.id}
                          className={`terminal-entry ${entry.kind}`}
                        >
                          <div className="terminal-entry-line">
                            <time dateTime={entry.created_at}>
                              {new Date(entry.created_at).toLocaleTimeString()}
                            </time>
                            <strong>{entry.kind.toUpperCase()}</strong>
                            {reqKind && <span className="terminal-op-tag">{reqKind}</span>}
                            {entry.kind === "response" && <span>Preview</span>}
                          </div>
                          <pre>{JSON.stringify(entry.payload, null, 2)}</pre>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </details>
      </>
      )}
    </div>
  );
}
