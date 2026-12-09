
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  CaretDown,
  Check,
  Clock,
  Code,
  EnvelopeSimple,
  ListBullets,
  PencilSimple,
  Phone,
  Plus,
  PushPin,
  Stop,
  ChatCircleText,
  CircleNotch,
  User,
  X,
} from "@phosphor-icons/react";
import {
  EmployerAvatar,
  LinkedInIcon,
  formatSourceLabel,
} from "./AgentAvatar";
import { JobSourceButton, RecruiterContactButtons } from "./DiscoveryMonitor";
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
    logoUrl?: string;
    companyLogo?: string;
    sourceUrl?: string;
    contactEmail?: string;
    email?: string;
    contactPhone?: string;
    phone?: string;
    contactProfileUrl?: string;
    contactName?: string;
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
  sourceUrl?: string;
  contactEmail?: string;
  contactPhone?: string;
  contactProfileUrl?: string;
  contactName?: string;
  runId?: string;
  requestId?: string;
  savedAt?: string;
};

function compactJobsForRun(run: Run, savedJobs: SavedRunJob[]): CompactJob[] {
  return savedJobs.map((job) => {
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
      logoUrl: job.data?.logoUrl ?? job.data?.companyLogo ?? job.data?.companyLogoUrl,
      sourceUrl:
        (typeof job.data?.sourceUrl === "string" && job.data.sourceUrl.trim()) ||
        undefined,
      contactEmail:
        (typeof job.data?.contactEmail === "string" && job.data.contactEmail.trim()) ||
        (typeof job.data?.email === "string" && job.data.email.trim()) ||
        undefined,
      contactPhone:
        (typeof job.data?.contactPhone === "string" && job.data.contactPhone.trim()) ||
        (typeof job.data?.phone === "string" && job.data.phone.trim()) ||
        undefined,
      contactProfileUrl:
        (typeof job.data?.contactProfileUrl === "string" && job.data.contactProfileUrl.trim()) ||
        undefined,
      contactName:
        (typeof job.data?.contactName === "string" && job.data.contactName.trim()) ||
        undefined,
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
    [capabilities, setCapabilities] = useState<Capability[]>([]);
  const [localMode, setLocalMode] = useState<(typeof discoveryModes)[number]["id"] | null>(
    initialMode === "preloaded" ? "chat" : initialMode,
  );
  const normalizedRouted = routedMode === "preloaded" ? "chat" : routedMode;
  const mode = normalizedRouted === undefined ? localMode : normalizedRouted;
  const effectiveMode: "auto" | "chat" = mode ?? "auto";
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
  const [openResultsRunId, setOpenResultsRunId] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [autoRoles, setAutoRoles] = useState<string[]>([]);
  const [autoError, setAutoError] = useState("");
  const [batchesModalRole, setBatchesModalRole] = useState<string | null>(null);
  const [roleDrawerTab, setRoleDrawerTab] = useState<"batch" | "schema">("batch");
  const [modalBatchRunId, setModalBatchRunId] = useState<string>("");
  const [modalBatchJobs, setModalBatchJobs] = useState<SavedRunJob[]>([]);
  const [modalBatchLoading, setModalBatchLoading] = useState(false);
  const [draggedRole, setDraggedRole] = useState<string | null>(null);
  const [dropZone, setDropZone] = useState<"progress" | "ready" | null>(null);
  const [newRoleInput, setNewRoleInput] = useState("");
  const [customRoles, setCustomRoles] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("talentor.discovery.customRoles") || "[]");
      return Array.isArray(saved) ? saved.filter((r): r is string => typeof r === "string" && r.trim().length > 0) : [];
    } catch {
      return [];
    }
  });
  const [pinnedRoles, setPinnedRoles] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("talentor.discovery.pinned") || "[]");
      return Array.isArray(saved) ? saved.filter((r): r is string => typeof r === "string") : [];
    } catch {
      return [];
    }
  });
  const [nextRunAt, setNextRunAt] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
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
    const serverRoles = Array.isArray(result.auto?.roles)
      ? result.auto.roles.filter((r: unknown): r is string => typeof r === "string" && r.trim().length > 0)
      : [];
    setAutoRoles(result.auto?.enabled && serverRoles.length === 0 ? ["Finance Manager"] : serverRoles);
    setAutoError(typeof result.auto?.last_error === "string" ? result.auto.last_error : "");
    setNextRunAt(typeof result.auto?.next_run_at === "string" ? result.auto.next_run_at : null);
    setCapabilities(result.capabilities || []);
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
  useEffect(() => {
    if (!auto || !nextRunAt) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [auto, nextRunAt]);
  const autoCountdownLabel = (() => {
    if (active) return "Running now";
    if (!auto) return "Queues search if idle";
    if (!nextRunAt) return "Queues search if idle";
    const targetMs = new Date(nextRunAt).getTime();
    if (!Number.isFinite(targetMs)) return "Queues search if idle";
    const remainingSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
    if (remainingSec === 0) return "Starting soon…";
    const mins = Math.floor(remainingSec / 60);
    const secs = remainingSec % 60;
    return `Next run in ${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  })();
  const updateAutoRoles = async (nextRoles: string[]) => {
    const deduped = [...new Set(nextRoles.map((r) => r.trim()).filter(Boolean))];
    setSavingAuto(true);
    setAutoError("");
    setError("");
    try {
      const result = await api("/discovery/auto", "PUT", {
        enabled: deduped.length > 0,
        roles: deduped,
      });
      setAuto(!!result.enabled);
      setAutoRoles(Array.isArray(result.roles) ? result.roles : deduped);
      setNextRunAt(typeof result.next_run_at === "string" ? result.next_run_at : null);
      void load();
    } catch (e) {
      setAutoError((e as Error).message);
    } finally {
      setSavingAuto(false);
    }
  };
  const togglePinRole = (role: string) => {
    setPinnedRoles((prev) => {
      const next = prev.includes(role) ? prev.filter((r) => r !== role) : [role, ...prev];
      try {
        localStorage.setItem("talentor.discovery.pinned", JSON.stringify(next));
      } catch {}
      return next;
    });
  };
  const addCustomRole = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setCustomRoles((prev) => {
      if (prev.some((r) => r.toLowerCase() === trimmed.toLowerCase())) return prev;
      const next = [trimmed, ...prev];
      try {
        localStorage.setItem("talentor.discovery.customRoles", JSON.stringify(next));
      } catch {}
      return next;
    });
    setNewRoleInput("");
  };
  const defaultRoleCatalog = [
    "Finance Manager",
    "Operations Manager",
    "Head of Cybersecurity",
    "Software Engineer",
    "Product Manager",
    "HR Manager",
    "Sales Manager",
    "Marketing Manager",
    "Data Analyst",
    "Accountant",
    "Project Manager",
    "Business Development Manager",
  ];
  const runRoleKeywords = runs.flatMap((run) =>
    (run.plan?.searches ?? []).map((s) => s.keyword).filter((k): k is string => typeof k === "string" && k.trim().length > 0),
  );
  const allRolesMap = new Map<string, string>();
  for (const role of [...customRoles, ...autoRoles, ...runRoleKeywords, ...defaultRoleCatalog]) {
    const key = role.trim().toLowerCase();
    if (key && !allRolesMap.has(key)) allRolesMap.set(key, role.trim());
  }
  const orderedRoles = [...allRolesMap.values()].sort((a, b) => {
    const aPin = pinnedRoles.includes(a);
    const bPin = pinnedRoles.includes(b);
    if (aPin !== bPin) return aPin ? -1 : 1;
    return 0;
  });
  const activeRoleSet = new Set(auto ? autoRoles.map((r) => r.toLowerCase()) : []);
  const inProgressRoles = orderedRoles.filter((role) => activeRoleSet.has(role.toLowerCase()));
  const inReadyRoles = orderedRoles.filter((role) => !activeRoleSet.has(role.toLowerCase()));
  const runsForRole = useCallback(
    (role: string) => {
      const target = role.trim().toLowerCase();
      return runs.filter((run) => {
        if (run.plan?.searches?.length) {
          return run.plan.searches.some((s) => (s.keyword || "").trim().toLowerCase() === target);
        }
        return run.message.toLowerCase().includes(target);
      });
    },
    [runs],
  );
  const modalRoleRuns = batchesModalRole ? [...runsForRole(batchesModalRole)].reverse() : [];
  const modalTargetRunId = (modalRoleRuns.find((r) => r.id === modalBatchRunId) ?? modalRoleRuns[0])?.id ?? "";
  useEffect(() => {
    if (!batchesModalRole || !modalTargetRunId) {
      setModalBatchJobs([]);
      setModalBatchLoading(false);
      return;
    }
    let cancelled = false;
    setModalBatchLoading(true);
    api(`/discovery/chat/${modalTargetRunId}/events`)
      .then((detail) => {
        if (!cancelled) setModalBatchJobs(Array.isArray(detail.jobs) ? detail.jobs : []);
      })
      .catch(() => {
        if (!cancelled) setModalBatchJobs([]);
      })
      .finally(() => {
        if (!cancelled) setModalBatchLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, batchesModalRole, modalTargetRunId]);

  const renderRoleCard = (role: string) => {
    const isRunning = activeRoleSet.has(role.toLowerCase());
    const isPinned = pinnedRoles.includes(role);
    const isDragging = draggedRole === role;
    return (
      <div
        key={role}
        role="button"
        tabIndex={0}
        className={"discovery-job-card intake-job-draggable" + (isDragging ? " is-dragging" : "")}
        style={{ cursor: "pointer" }}
        draggable={!savingAuto}
        onDragStart={(event) => {
          setDraggedRole(role);
          event.dataTransfer.setData("text/plain", role);
          event.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={() => {
          setDraggedRole(null);
          setDropZone(null);
        }}
        onClick={() => {
          setModalBatchRunId("");
          setRoleDrawerTab("batch");
          setBatchesModalRole(role);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setModalBatchRunId("");
            setRoleDrawerTab("batch");
            setBatchesModalRole(role);
          }
        }}
      >
        <article className="discovery-horizontal-row">
          <div className="discovery-row-lead">
            <div className="discovery-row-main">
              <div className="discovery-row-title-line">
                <strong className="discovery-row-title">{role}</strong>
                {isPinned && (
                  <span className="rank-pinned-badge" title="Pinned role">
                    <PushPin size={13} weight="fill" aria-label="Pinned" />
                  </span>
                )}
                {isRunning && (
                  <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                    {active ? "Fetching…" : autoCountdownLabel}
                  </span>
                )}
              </div>
              <div className="discovery-row-sub">
                <span>Singapore</span>
                <span>·</span>
                <span>Mindcase LinkedIn</span>
                <span>·</span>
                <span>24h · Max 10</span>
              </div>
            </div>
          </div>
          <div className="discovery-row-actions">
            <button
              type="button"
              className={"icon-button" + (isPinned ? " is-active" : "")}
              aria-pressed={isPinned}
              aria-label={isPinned ? "Unpin role" : "Pin role"}
              title={isPinned ? "Unpin role" : "Pin role"}
              onClick={(event) => {
                event.stopPropagation();
                togglePinRole(role);
              }}
            >
              <PushPin size={18} weight={isPinned ? "fill" : "regular"} aria-hidden="true" />
            </button>
          </div>
        </article>
      </div>
    );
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
      <div style={{ display: "flex", justifyContent: "flex-start" }}>
        <div className="candidate-source-tabs" role="tablist" aria-label="Search mode">
          {(["auto", "chat"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={effectiveMode === id}
              className={effectiveMode === id ? "is-active" : ""}
              onClick={() => setMode(id)}
            >
              {id === "auto" ? "Auto" : "Chat"}
            </button>
          ))}
        </div>
      </div>
      {effectiveMode === "auto" && (
        <>
          {autoError && <p className="discovery-auto-error" role="status">{autoError}</p>}
          <section
            className={"intake-stage-section" + (dropZone === "progress" ? " is-drop-target" : "")}
            aria-label="In progress"
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              if (dropZone !== "progress") setDropZone("progress");
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                setDropZone(null);
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              const droppedRole = event.dataTransfer.getData("text/plain") || draggedRole;
              setDropZone(null);
              setDraggedRole(null);
              if (droppedRole && !activeRoleSet.has(droppedRole.toLowerCase())) {
                void updateAutoRoles([...autoRoles, droppedRole]);
              }
            }}
          >
            <div className="intake-stage-header">
              <h2>In Progress</h2>
              <span className="muted">{inProgressRoles.length}</span>
            </div>
            {inProgressRoles.length === 0 ? (
              <div className="intake-drop-placeholder">
                <p className="muted">Drag a job role here from In Ready to start running vacancy fetch API requests.</p>
              </div>
            ) : (
              <div className="discovery-horizontal-list">
                {inProgressRoles.map(renderRoleCard)}
              </div>
            )}
          </section>

          <hr className="intake-section-divider" />

          <section
            className={"intake-stage-section" + (dropZone === "ready" ? " is-drop-target" : "")}
            aria-label="In ready"
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              if (dropZone !== "ready") setDropZone("ready");
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                setDropZone(null);
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              const droppedRole = event.dataTransfer.getData("text/plain") || draggedRole;
              setDropZone(null);
              setDraggedRole(null);
              if (droppedRole && activeRoleSet.has(droppedRole.toLowerCase())) {
                void updateAutoRoles(autoRoles.filter((r) => r.toLowerCase() !== droppedRole.toLowerCase()));
              }
            }}
          >
            <div className="intake-stage-header" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <h2>In Ready</h2>
                <span className="muted">{inReadyRoles.length}</span>
              </div>
              <form
                style={{ display: "flex", alignItems: "center", gap: 6 }}
                onSubmit={(event) => {
                  event.preventDefault();
                  addCustomRole(newRoleInput);
                }}
              >
                <input
                  type="text"
                  value={newRoleInput}
                  onChange={(event) => setNewRoleInput(event.target.value)}
                  placeholder="Add job role…"
                  aria-label="Add job role"
                  style={{ height: 32, minWidth: 180, fontSize: 13 }}
                />
                <button type="submit" className="secondary job-row-action" disabled={!newRoleInput.trim()}>
                  <Plus size={14} aria-hidden="true" />
                  <span>Add</span>
                </button>
              </form>
            </div>
            <div className="discovery-horizontal-list">
              {inReadyRoles.map(renderRoleCard)}
            </div>
          </section>
        </>
      )}
      {effectiveMode === "chat" && (
      <section
        ref={heading}
        tabIndex={-1}
        className="discovery-conversation is-chat-mode"
        aria-label="Discovery workspace"
      >
        {mode === "chat" && <div id="discovery-transcript" className="discovery-transcript expanded" aria-label="Search conversation">
          {runs.map((run) => {
            const isCurrentRun = current?.id === run.id;
            const runEvents = isCurrentRun ? events : [];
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
      </section>
      )}

      {effectiveMode === "chat" && (
        <form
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
        </form>
      )}

      {batchesModalRole && typeof document !== "undefined" && createPortal((() => {
        const roleRuns = [...runsForRole(batchesModalRole)].reverse();
        const activeRoleRun = roleRuns.find((r) => r.id === modalBatchRunId) ?? roleRuns[0];
        const batchRows = activeRoleRun ? compactJobsForRun(activeRoleRun, modalBatchJobs) : [];
        const lastPostedMindcaseReq = [...events]
          .reverse()
          .find(
            (ev) =>
              ev.provider === "mindcase" &&
              ev.kind === "request" &&
              String(ev.payload?.method || "").toUpperCase() === "POST" &&
              ev.payload?.url,
          );
        const lastMindcaseResult = [...events]
          .reverse()
          .find((ev) => ev.provider === "mindcase" && ev.kind === "result");
        const configuredAutoSchema = {
          url: "https://api.mindcase.co/v1/data/linkedin/jobs/run",
          method: "POST",
          body: {
            params: {
              jobTitles: batchesModalRole,
              locations: "Singapore",
              maxResults: 10,
              postedLimit: "24h",
            },
          },
        };
        return (
          <div className="modal-backdrop" role="presentation" onClick={() => setBatchesModalRole(null)}>
            <section
              className="modal job-details-drawer"
              role="dialog"
              aria-modal="true"
              aria-label={`${batchesModalRole} details`}
              onClick={(event) => event.stopPropagation()}
            >
              <header className="modal-header">
                <div>
                  <h2>{batchesModalRole}</h2>
                  <div className="candidate-source-tabs" role="tablist" aria-label="Role drawer view" style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={roleDrawerTab === "batch"}
                      className={roleDrawerTab === "batch" ? "is-active" : ""}
                      onClick={() => setRoleDrawerTab("batch")}
                    >
                      Batch{activeRoleRun ? ` (${batchRows.length})` : ""}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={roleDrawerTab === "schema"}
                      className={roleDrawerTab === "schema" ? "is-active" : ""}
                      onClick={() => setRoleDrawerTab("schema")}
                    >
                      Schema
                    </button>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {roleDrawerTab === "batch" && roleRuns.length > 0 && (
                    <select
                      className="intake-batch-select"
                      aria-label="Select batch"
                      value={activeRoleRun?.id ?? ""}
                      onChange={(e) => setModalBatchRunId(e.target.value)}
                    >
                      {roleRuns.map((run, index) => {
                        const batchNumber = roleRuns.length - index;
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
                  )}
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Close role sidebar"
                    onClick={() => setBatchesModalRole(null)}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
              </header>
              <div className="modal-body">
                {roleDrawerTab === "schema" ? (
                  <div style={{ display: "grid", gap: 18, alignContent: "start" }}>
                    <div>
                      <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>Auto Fetch Schema (Configured)</h3>
                      <pre style={{ margin: 0, padding: 14, borderRadius: 10, background: "#0f172a", color: "#e2e8f0", overflow: "auto", fontSize: 12.5 }}>
                        {JSON.stringify(configuredAutoSchema, null, 2)}
                      </pre>
                    </div>
                    {lastPostedMindcaseReq?.payload && (
                      <div>
                        <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>Last Posted Request</h3>
                        <pre style={{ margin: 0, padding: 14, borderRadius: 10, background: "#0f172a", color: "#e2e8f0", overflow: "auto", fontSize: 12.5 }}>
                          {JSON.stringify(lastPostedMindcaseReq.payload, null, 2)}
                        </pre>
                      </div>
                    )}
                    {lastMindcaseResult?.payload && (
                      <div>
                        <h3 style={{ margin: "0 0 8px", fontSize: 14 }}>Last Run Summary &amp; Timing</h3>
                        <pre style={{ margin: 0, padding: 14, borderRadius: 10, background: "#0f172a", color: "#e2e8f0", overflow: "auto", fontSize: 12.5 }}>
                          {JSON.stringify(lastMindcaseResult.payload, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                ) : modalBatchLoading ? (
                  <p className="muted">Loading fetched jobs…</p>
                ) : batchRows.length > 0 ? (
                  <div className="discovery-horizontal-list" aria-label="Fetched jobs in batch">
                    {batchRows.map((job) => (
                      <div key={job.id} className="discovery-job-card">
                        <article className="discovery-horizontal-row">
                          <div className="discovery-row-lead">
                            <EmployerAvatar
                              company={job.company}
                              logoUrl={job.logoUrl}
                              size={68}
                            />
                            <div className="discovery-row-main">
                              <div className="discovery-row-title-line">
                                <strong className="discovery-row-title">{job.title}</strong>
                              </div>
                              <div className="discovery-row-sub">
                                <strong>{job.company}</strong>
                                {job.location && (
                                  <>
                                    <span>·</span>
                                    <span>{job.location}</span>
                                  </>
                                )}
                                {job.salary && (
                                  <>
                                    <span>·</span>
                                    <span>{job.salary}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="discovery-row-actions">
                            <JobSourceButton source={job.sourceUrl} />
                            <RecruiterContactButtons
                              email={job.contactEmail}
                              profile={job.contactProfileUrl}
                              openDraft={false}
                              onOpen={(medium) => {
                                if (medium === "email" && job.contactEmail) {
                                  window.open(`mailto:${job.contactEmail}`, "_blank", "noopener,noreferrer");
                                } else if (job.contactProfileUrl) {
                                  window.open(job.contactProfileUrl, "_blank", "noopener,noreferrer");
                                }
                              }}
                            />
                          </div>
                        </article>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted">
                    {roleRuns.length === 0
                      ? `No fetch batches yet for ${batchesModalRole}. Drag this role to In Progress to start fetching.`
                      : "No jobs saved in this batch."}
                  </p>
                )}
              </div>
            </section>
          </div>
        );
      })(), document.body)}
    </div>
  );
}
