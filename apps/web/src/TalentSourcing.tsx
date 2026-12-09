import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowClockwise, ArrowLeft, ArrowRight, ArrowUp, Briefcase, CaretDown, CaretUp, ChatCircleText, Check, CircleNotch, Clock, Code, Copy, DotsThreeVertical, Globe, Info, ListBullets, MapPin, PencilSimple, PushPin, Sparkle, TerminalWindow, UsersThree, X } from "@phosphor-icons/react";
import { api } from "./api";
import {
  buildSearchSummary,
  JobRequirementsPanel,
  type JobScorecard,
  type SearchChatMessage,
} from "./JobRequirementsPanel";
import { JobDetailsDrawer } from "./MatchRecords";
import { LinkedInCandidatesList } from "./CandidateRecords";
import { EmployerAvatar, PersonInitialsAvatar } from "./AgentAvatar";
import type { SearchMode } from "./workspace-routes";
import { hasJobContact } from "./job-page-labels";
import "./discovery-chat.css";
import "./talent-sourcing.css";

type JobRecord = {
  id: string;
  kind: string;
  data: {
    title?: string;
    company?: string;
    logoUrl?: string;
    companyLogo?: string;
    location?: string;
    skills?: string[];
    experience?: string;
    language?: string;
    languages?: string[];
    level?: string;
    education?: string;
    description?: string;
    requirements?: string[];
    vacancyConfirmed?: boolean;
    removedByRecruiter?: boolean;
    retiredDiscoveryProvider?: boolean;
  };
};
type AutoFilters = {
  title: string;
  searchQuery?: string;
  location: string;
  french: boolean;
  language?: string;
  skills?: string;
  experience?: string;
  notes?: string;
  relatedJobTitles?: string[];
  targetCompanies?: string[];
  customParams?: Record<string, unknown> | null;
};
type TargetingField = "searchQuery" | "location" | "experience" | "language";
type AutoSettings = { job_id: string; filters: AutoFilters; enabled: boolean; search_key: string };
type CandidateSearchParams = {
  searchQuery?: string;
  locations?: string[];
  seniorityLevel?: number[];
  function?: number[];
  industry?: number[];
  yearsOfExperience?: number[];
  yearsAtCompany?: number[];
  companyHeadcount?: string[];
  currentCompanies?: string[];
  pastCompanies?: string[];
  currentJobTitles: string[];
  pastJobTitles?: string[];
  schools?: string[];
  names?: string[];
  companyHQLocations?: string[];
  profileLanguages?: string[];
  recentlyChangedJobs?: boolean;
  recentlyPostedOnLinkedIn?: boolean;
  maxProfiles: number;
};
const mindcaseSteps = [
  ["profiles", "LinkedIn profile search"],
  ["emails", "Email lookup"],
  ["phones", "Phone lookup"],
] as const;
type MindcasePhase = (typeof mindcaseSteps)[number][0];
type MindcaseRequest = { method: string; endpoint: string; body?: object };
type MindcaseActivity = { request?: MindcaseRequest; resultCheck?: MindcaseRequest; response?: object };
type Run = {
  id: string; search_key?: string; scorecard_revision?: number; job_id: string; title: string; company: string; status: string;
  error?: string; created_at: string; params: CandidateSearchParams;
  remote_id?: string | null; email_remote_id?: string | null; phone_remote_id?: string | null;
  email_lookup_done?: boolean; phone_lookup_done?: boolean;
  diagnostics?: {
    phase?: string; httpStatus?: number; returned?: number; validProfiles?: number;
    emailsFound?: number; phonesFound?: number;
    profilesRunId?: string; emailsRunId?: string; phonesRunId?: string;
    profilesHttpStatus?: number; emailsHttpStatus?: number; phonesHttpStatus?: number;
    manualPhoneRequested?: boolean;
    profileOnly?: boolean;
    includeEmail?: boolean;
    activity?: Partial<Record<MindcasePhase, MindcaseActivity>>;
  };
};

function TerminalCopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="icon-button intake-terminal-copy-btn"
      aria-label={copied ? `Copied ${label}` : `Copy ${label}`}
      title={copied ? "Copied" : `Copy ${label}`}
      disabled={!text.trim()}
      onClick={() => {
        if (!text.trim()) return;
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1800);
        }).catch(() => {});
      }}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </button>
  );
}

function IntakeApiActivity({ run }: { run: Run }) {
  const diagnostics = run.diagnostics;
  const summaries = {
    profiles: {
      job_id: diagnostics?.profilesRunId ?? run.remote_id ?? undefined,
      httpStatus: diagnostics?.profilesHttpStatus ?? (!diagnostics?.phase ? diagnostics?.httpStatus : undefined),
      row_count: diagnostics?.returned,
    },
    emails: {
      job_id: diagnostics?.emailsRunId ?? run.email_remote_id ?? undefined,
      httpStatus: diagnostics?.emailsHttpStatus,
      emailsFound: diagnostics?.emailsFound,
    },
    phones: {
      job_id: diagnostics?.phonesRunId ?? run.phone_remote_id ?? undefined,
      httpStatus: diagnostics?.phonesHttpStatus,
      phonesFound: diagnostics?.phonesFound,
    },
  };
  return (
    <>
      {mindcaseSteps.map(([phase, label]) => {
        if (diagnostics?.profileOnly && phase !== "profiles") return null;
        if (diagnostics?.includeEmail === false && phase === "emails") return null;
        const activity = diagnostics?.activity?.[phase];
        const summary = summaries[phase];
        const hasSummary = Object.values(summary).some(value => value != null);
        const requestStatus = activity?.request || activity?.resultCheck || (phase === "profiles" && run.params)
          ? "Sent"
          : "Waiting";
        const responseStatus = activity?.response || hasSummary
          ? "Completed"
          : activity?.request || activity?.resultCheck
            ? "In progress"
            : "Waiting";
        const requestText = activity?.request
          ? [
              `${activity.request.method} ${activity.request.endpoint}`,
              activity.request.body ? JSON.stringify(activity.request.body, null, 2) : "",
              activity.resultCheck ? `${activity.resultCheck.method} ${activity.resultCheck.endpoint}` : "",
            ].filter(Boolean).join("\n\n")
          : phase === "profiles" && run.params
            ? JSON.stringify({ params: run.params }, null, 2)
            : "";
        const responseText = activity?.response
          ? JSON.stringify(activity.response, null, 2)
          : hasSummary
            ? JSON.stringify(summary, null, 2)
            : "";
        return (
          <div className="intake-step-pair" key={phase}>
            <section className="discovery-terminal" aria-label={`${label} request`}>
              <header>
                <div>
                  <span className="discovery-terminal-dots" aria-hidden="true">
                    <span className="discovery-terminal-dot is-red" />
                    <span className="discovery-terminal-dot is-yellow" />
                    <span className="discovery-terminal-dot is-green" />
                  </span>
                  <h3>{label} · Request</h3>
                </div>
                <div className="intake-terminal-header-actions">
                  <span>{requestStatus}</span>
                  <TerminalCopyButton text={requestText} label={`${label} request`} />
                </div>
              </header>
              <div className="discovery-terminal-body intake-api-body">
                <div className="intake-api-pane">
                  {activity?.request ? (
                    <>
                      <p><code>{activity.request.method} {activity.request.endpoint}</code></p>
                      {activity.request.body && <pre>{JSON.stringify(activity.request.body, null, 2)}</pre>}
                    </>
                  ) : phase === "profiles" && run.params ? (
                    <>
                      <p>Saved search parameters</p>
                      <pre>{JSON.stringify({ params: run.params }, null, 2)}</pre>
                    </>
                  ) : <p className="terminal-empty">No request payload recorded.</p>}
                  {activity?.resultCheck && <p><code>{activity.resultCheck.method} {activity.resultCheck.endpoint}</code></p>}
                </div>
              </div>
            </section>
            <section className="discovery-terminal" aria-label={`${label} response`}>
              <header>
                <div>
                  <span className="discovery-terminal-dots" aria-hidden="true">
                    <span className="discovery-terminal-dot is-red" />
                    <span className="discovery-terminal-dot is-yellow" />
                    <span className="discovery-terminal-dot is-green" />
                  </span>
                  <h3>{label} · {activity?.response ? "Response preview" : "Response"}</h3>
                </div>
                <div className="intake-terminal-header-actions">
                  <span>{responseStatus}</span>
                  <TerminalCopyButton text={responseText} label={`${label} response`} />
                </div>
              </header>
              <div className="discovery-terminal-body intake-api-body">
                <div className="intake-api-pane">
                  {activity?.response ? <pre>{JSON.stringify(activity.response, null, 2)}</pre>
                    : hasSummary ? <><p>Saved response summary</p><pre>{JSON.stringify(summary, null, 2)}</pre></>
                    : <p className="terminal-empty">{activity?.request || activity?.resultCheck ? "No response received yet." : "No response recorded."}</p>}
                </div>
              </div>
            </section>
          </div>
        );
      })}
    </>
  );
}
type Result = {
  job_id: string; search_key?: string; source_id: string; title: string; company: string;
  created_at?: string; updated_at?: string;
  scorecard_revision: number; current_revision: number;
  profile: { name: string; headline: string; location: string; sourceUrl: string; skills: string[]; photoUrl?: string; openToWork?: boolean | null };
  assessment: {
    recommended: boolean;
    coverage: { required: number; supportedRequired: number; preferred: number; supportedPreferred: number };
    checks: {
      criterion: string;
      priority?: "must" | "nice";
      verdict: "supported" | "partial" | "not_found" | "unassessable";
      score?: number | null;
      matchedSkills?: string[];
      reason?: string;
      references: { section: string; text: string; url: string }[];
    }[];
  };
};

const verdicts: Record<string, string> = {
  supported: "Supported", partial: "Partial", not_found: "Evidence missing", unassessable: "Needs review",
};

const intakeModes = [
  { id: "auto", label: "Auto", description: "View automatic candidate intake.", icon: Clock },
  { id: "chat", label: "Chat", description: "Describe the candidates you want to find.", icon: ChatCircleText },
] as const;

const SEGMENT_MAP: Record<string, string[]> = {
  "0": ["a", "b", "c", "d", "e", "f"],
  "1": ["b", "c"],
  "2": ["a", "b", "g", "e", "d"],
  "3": ["a", "b", "g", "c", "d"],
  "4": ["f", "g", "b", "c"],
  "5": ["a", "f", "g", "c", "d"],
  "6": ["a", "f", "g", "e", "c", "d"],
  "7": ["a", "b", "c"],
  "8": ["a", "b", "c", "d", "e", "f", "g"],
  "9": ["a", "b", "c", "d", "f", "g"],
};

function SevenSegmentTimer({ value, color = "#eab308" }: { value: string; color?: string }) {
  return (
    <span aria-label={value} style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
      {value.split("").map((ch, idx) => {
        if (ch === ":") {
          return (
            <svg key={idx} width="6" height="22" viewBox="0 0 6 22" aria-hidden="true">
              <circle cx="3" cy="7" r="1.6" fill={color} />
              <circle cx="3" cy="15" r="1.6" fill={color} />
            </svg>
          );
        }
        const on = new Set(SEGMENT_MAP[ch] ?? []);
        const seg = (id: string, d: string) => (
          <path key={id} d={d} fill={color} opacity={on.has(id) ? 1 : 0.12} />
        );
        return (
          <svg key={idx} width="14" height="22" viewBox="0 0 14 22" aria-hidden="true">
            {seg("a", "M2.5,1 L11.5,1 L10,3 L4,3 Z")}
            {seg("b", "M12,1.5 L13,10 L11,9 L10.5,3.2 Z")}
            {seg("c", "M11.5,12 L12.5,20.5 L10,18.8 L10.5,13 Z")}
            {seg("d", "M2.5,21 L11.5,21 L10,19 L4,19 Z")}
            {seg("e", "M1.5,20.5 L2.5,12 L4,13 L3.5,18.8 Z")}
            {seg("f", "M2,10 L3,1.5 L4.5,3.2 L4,9 Z")}
            {seg("g", "M3,11 L4.2,9.7 L9.8,9.7 L11,11 L9.8,12.3 L4.2,12.3 Z")}
          </svg>
        );
      })}
    </span>
  );
}

export function TalentSourcing({
  records,
  saved,
  onResults,
  onOpenCandidate,
  onOpenJobDetails,
  mode,
  onModeChange,
}: {
  records: JobRecord[];
  saved?: () => Promise<void>;
  onResults?: () => void;
  onOpenCandidate: (record: { id: string; kind: string; data: Record<string, unknown> }) => void;
  onOpenJobDetails?: (job: JobRecord) => void;
  mode: SearchMode | null;
  onModeChange: (mode: SearchMode | null) => void;
}) {
  const jobs = records.filter(({ kind, data }) =>
    kind === "job" && hasJobContact(data) && !data.removedByRecruiter && !data.retiredDiscoveryProvider
  );
  const [selectedJobId, setSelectedJobId] = useState("");
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [showRunLogs, setShowRunLogs] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const closeJobDetails = useCallback(() => setShowDetails(false), []);
  const [data, setData] = useState<{ runs: Run[]; candidates: Result[]; batchCounts?: Record<string, number>; linkedinSearchEnabled?: boolean; autoSearchAvailable?: boolean; autoSettings?: AutoSettings[]; manualPhoneLookupAvailable?: boolean }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [refreshingLogs, setRefreshingLogs] = useState(false);
  const [apiOpen, setApiOpen] = useState(true);
  const apiSectionRef = useRef<HTMLDetailsElement>(null);
  const activeJobId = selectedJobId || jobs[0]?.id || "";
  const latestLoad = useRef(0);

  useEffect(() => {
    if (!selectedJobId && jobs.length > 0) {
      setSelectedJobId(jobs[0].id);
    }
  }, [jobs, selectedJobId]);

  const activeSettings = data?.autoSettings?.find(item => item.job_id === activeJobId);
  const activeRuns = data?.runs.filter(run => run.job_id === activeJobId) ?? [];
  const activeRun = activeRuns.find(run => run.id === selectedBatchId)
    ?? activeRuns.find(run => run.search_key === activeSettings?.search_key) ?? activeRuns[0];
  const pollActive = (data?.runs ?? []).some(run =>
    ["queued", "submitting", "waiting", "processing", "working"].includes(run.status),
  );
  const targetBatchSearchKey = (showRunLogs || pollActive) ? (activeRun?.search_key ?? null) : null;

  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    try {
      const params = new URLSearchParams();
      if (mode === "chat" && activeJobId) {
        params.set("jobId", activeJobId);
        if (targetBatchSearchKey) {
          params.set("searchKey", targetBatchSearchKey);
        }
      } else {
        params.set("includeCandidates", "0");
      }
      const query = params.toString();
      const result = await api("/talent-sourcing" + (query ? "?" + query : ""));
      if (latestLoad.current === request) {
        setData(result);
        setError("");
        try {
          const activeIds = (result.autoSettings ?? [])
            .filter((item: AutoSettings) => item.enabled)
            .map((item: AutoSettings) => item.job_id);
          localStorage.setItem("talentor.intake.inProgress", JSON.stringify(activeIds));
        } catch {}
      }
    } catch (cause) {
      if (latestLoad.current === request) setError((cause as Error).message);
    }
  }, [activeJobId, mode, targetBatchSearchKey]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, pollActive ? 4000 : 15000);
    return () => {
      window.clearInterval(timer);
      latestLoad.current++;
    };
  }, [load, pollActive]);

  async function refreshLogs() {
    setRefreshingLogs(true);
    setShowRunLogs(true);
    try { await load(); }
    finally { setRefreshingLogs(false); }
  }

  function openBatchLogs() {
    setApiOpen(true);
    window.requestAnimationFrame(() => {
      apiSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  async function runAction(run: Run, action: "retry" | "phones") {
    setBusy(run.id);
    try { await api("/talent-sourcing/" + encodeURIComponent(run.id) + "/" + action, "POST", {}); await load(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(""); }
  }

  const selectedJob = jobs.find(job => job.id === activeJobId);
  const settings = data?.autoSettings?.find(item => item.job_id === activeJobId);
  const selectedRuns = data?.runs.filter(run => run.job_id === activeJobId) ?? [];
  const pickedRun =
    (selectedBatchId ? selectedRuns.find(run => run.id === selectedBatchId) : undefined) ??
    selectedRuns.find(run => run.search_key === settings?.search_key) ??
    selectedRuns[0];
  const latestRun = showRunLogs || (pickedRun && ["queued", "submitting", "waiting", "processing", "working"].includes(pickedRun.status))
    ? pickedRun
    : undefined;
  const activeBatchKey = latestRun?.search_key ?? settings?.search_key;
  const candidates = data?.candidates.filter(candidate =>
    candidate.job_id === activeJobId && (!activeBatchKey || candidate.search_key === activeBatchKey),
  ) ?? [];
  const isWorking = latestRun ? ["queued", "submitting", "waiting", "processing", "working"].includes(latestRun.status) : false;
  const isCompleted = latestRun?.status === "completed";
  const isFailed = latestRun?.status === "failed";

  const workerStatus = !latestRun ? "Waiting" : isFailed ? "Error" : latestRun.status === "queued" ? "Queued" : isWorking
    ? ({ profiles: "Searching profiles", emails: "Finding work emails", phones: "Finding phone numbers" }[latestRun.diagnostics?.phase ?? ""] ?? "Working")
    : isCompleted ? "Completed" : "Waiting";

  if (mode === "chat" || mode === "preloaded") {
    return (
      <CandidateIntakeChat
        activeJobId={activeJobId}
        onJobChange={(jobId) => {
          setSelectedJobId(jobId);
          setSelectedBatchId("");
          setShowRunLogs(false);
        }}
        onModeChange={onModeChange}
        latestRun={latestRun}
        workerStatus={workerStatus}
        isWorking={isWorking}
        candidates={candidates}
        loaded={Boolean(data)}
        onOpenCandidate={onOpenCandidate}
        onRunStarted={(runId) => {
          if (runId) {
            setSelectedBatchId(runId);
            setShowRunLogs(true);
          }
          void saved?.();
          return load();
        }}
      />
    );
  }

  const [targetsModalJobId, setTargetsModalJobId] = useState<string | null>(null);
  const [candidatesModalJobId, setCandidatesModalJobId] = useState<string | null>(null);
  const [modalBatchSearchKey, setModalBatchSearchKey] = useState("");
  const [modalData, setModalData] = useState<{
    jobId: string;
    runs: Run[];
    candidates: Result[];
    batchCounts?: Record<string, number>;
  } | null>(null);
  const [modalLoading, setModalLoading] = useState(false);

  useEffect(() => {
    if (!candidatesModalJobId) {
      setModalData(null);
      setModalLoading(false);
      return;
    }
    let cancelled = false;
    setModalLoading(true);
    const params = new URLSearchParams({ jobId: candidatesModalJobId });
    if (modalBatchSearchKey) params.set("searchKey", modalBatchSearchKey);
    api(`/talent-sourcing?${params.toString()}`)
      .then((res) => {
        if (cancelled) return;
        const payload = res as { runs?: Run[]; candidates?: Result[]; batchCounts?: Record<string, number> };
        setModalData({
          jobId: candidatesModalJobId,
          runs: Array.isArray(payload.runs) ? payload.runs : [],
          candidates: Array.isArray(payload.candidates) ? payload.candidates : [],
          batchCounts: payload.batchCounts,
        });
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setModalLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [candidatesModalJobId, modalBatchSearchKey]);
  const [togglingJobId, setTogglingJobId] = useState<string | null>(null);
  const [draggedJobId, setDraggedJobId] = useState<string | null>(null);
  const [dropZone, setDropZone] = useState<"progress" | "ready" | null>(null);
  const [openMenuJobId, setOpenMenuJobId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!openMenuJobId) return;
    const closeMenu = () => setOpenMenuJobId(null);
    document.addEventListener("click", closeMenu);
    return () => document.removeEventListener("click", closeMenu);
  }, [openMenuJobId]);
  const [pinnedJobIds, setPinnedJobIds] = useState<string[]>(() => {
    try {
      const savedPins = localStorage.getItem("talentor.intake.pinned");
      const parsed = savedPins ? JSON.parse(savedPins) : [];
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
  const togglePinJob = (jobId: string) => {
    setPinnedJobIds((prev) => {
      const next = prev.includes(jobId) ? prev.filter((id) => id !== jobId) : [jobId, ...prev];
      try {
        localStorage.setItem("talentor.intake.pinned", JSON.stringify(next));
      } catch {}
      return next;
    });
  };
  const orderedJobs = [...jobs].sort((a, b) => {
    const aPinned = pinnedJobIds.includes(a.id);
    const bPinned = pinnedJobIds.includes(b.id);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    return 0;
  });
  const targetsJob = targetsModalJobId ? jobs.find((j) => j.id === targetsModalJobId) : undefined;
  const targetsSettings = targetsJob
    ? data?.autoSettings?.find((item) => item.job_id === targetsJob.id)
    : undefined;

  async function toggleJobAuto(jobItem: JobRecord, nextEnabled: boolean) {
    setTogglingJobId(jobItem.id);
    setError("");
    try {
      const existing = data?.autoSettings?.find((item) => item.job_id === jobItem.id)?.filters;
      const jd = extractFromJd(jobItem);
      await api(
        "/talent-sourcing/jobs/" + encodeURIComponent(jobItem.id) + "/auto" + (nextEnabled ? "?start=1" : ""),
        "PUT",
        {
          title: existing?.title || jd.title,
          searchQuery: existing?.searchQuery ?? jd.searchQuery ?? "",
          location: existing?.location || jd.location,
          french: existing?.french ?? jd.french ?? false,
          language: existing?.language ?? jd.language ?? "",
          skills: existing?.skills ?? jd.skills ?? "",
          experience: existing?.experience ?? jd.experience ?? "",
          notes: existing?.notes ?? jd.notes ?? "",
          enabled: nextEnabled,
          includeEmail: true,
          includeMobile: true,
        },
      );
      await saved?.();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update auto intake.");
    } finally {
      setTogglingJobId(null);
    }
  }

  const [cachedInProgressIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("talentor.intake.inProgress");
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
  const isJobRunning = (jobId: string) => {
    if (!data) return cachedInProgressIds.includes(jobId);
    const jobSettings = data.autoSettings?.find((item) => item.job_id === jobId);
    const activeJobRun = data.runs?.find(
      (run) =>
        run.job_id === jobId &&
        ["queued", "submitting", "waiting", "processing", "working"].includes(run.status),
    );
    return Boolean(jobSettings?.enabled || activeJobRun);
  };
  const inProgressJobs = orderedJobs.filter((j) => isJobRunning(j.id));
  const inReadyJobs = orderedJobs.filter((j) => !isJobRunning(j.id));
  useEffect(() => {
    if (!inProgressJobs.length) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [inProgressJobs.length]);

  const renderJobCard = (jobItem: JobRecord) => {
    const jobSettings = data?.autoSettings?.find((item) => item.job_id === jobItem.id);
    const jobEnabled = Boolean(jobSettings?.enabled);
    const activeJobRun = data?.runs?.find(
      (run) =>
        run.job_id === jobItem.id &&
        ["queued", "submitting", "waiting", "processing", "working"].includes(run.status),
    );
    const isPinned = pinnedJobIds.includes(jobItem.id);
    const jobCandidatesCount = data?.candidates?.filter((c) => c.job_id === jobItem.id).length ?? 0;
    return (
      <div
        key={jobItem.id}
        className={"discovery-job-card" + (draggedJobId === jobItem.id ? " is-dragging" : "")}
        draggable
        onDragStart={(event) => {
          setDraggedJobId(jobItem.id);
          event.dataTransfer.setData("text/plain", jobItem.id);
          event.dataTransfer.effectAllowed = "move";
        }}
        onDragEnd={() => {
          setDraggedJobId(null);
          setDropZone(null);
        }}
      >
        <article
          className="discovery-horizontal-row is-clickable"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest(".discovery-row-actions")) return;
            setTargetsModalJobId(jobItem.id);
          }}
        >
          <div className="discovery-row-lead" style={isJobRunning(jobItem.id) ? { flex: "1 1 0", minWidth: 0 } : undefined}>
            <EmployerAvatar
              company={jobItem.data.company}
              logoUrl={jobItem.data.logoUrl ?? jobItem.data.companyLogo}
              size={68}
            />
            <div className="discovery-row-main">
              <div className="discovery-row-title-line">
                <strong className="discovery-row-title">
                  {jobItem.data.title || "Untitled job"}
                </strong>
                {isPinned && (
                  <span className="rank-pinned-badge" title="Pinned job">
                    <PushPin size={13} weight="fill" aria-label="Pinned" />
                  </span>
                )}
                {isJobRunning(jobItem.id) && (() => {
                  const latestJobRun = data?.runs?.find((r) => r.job_id === jobItem.id);
                  if (latestJobRun?.status !== "completed" || activeJobRun) return null;
                  const ret = latestJobRun.diagnostics?.returned ?? 0;
                  const emails = latestJobRun.diagnostics?.emailsFound ?? 0;
                  return (
                    <span className="muted" style={{ fontSize: 12, marginLeft: 8, whiteSpace: "nowrap" }}>
                      ({ret} profiles{emails ? ` · ${emails} emails` : ""})
                    </span>
                  );
                })()}
              </div>
              <div className="discovery-row-sub">
                <strong>{jobItem.data.company || "Company not stated"}</strong>
                {jobItem.data.location && (
                  <>
                    <span>·</span>
                    <span>{jobItem.data.location}</span>
                  </>
                )}
              </div>
            </div>
          </div>
          {isJobRunning(jobItem.id) && (() => {
            const latestJobRun = data?.runs?.find((r) => r.job_id === jobItem.id);
            const baseMs = latestJobRun?.created_at ? new Date(latestJobRun.created_at).getTime() : nowMs;
            const elapsedSec = Math.max(0, Math.floor((nowMs - baseMs) / 1000));
            const remainingSec = (120 - (elapsedSec % 120)) % 120;
            const mins = Math.floor(remainingSec / 60);
            const secs = remainingSec % 60;
            const countdown = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
            return (
              <div style={{ flex: "1 1 0", display: "flex", justifyContent: "center", alignItems: "center", minWidth: 0 }}>
                {latestJobRun?.status === "failed" && !activeJobRun ? (
                  <span className="muted" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                    {`Failed${latestJobRun.error ? `: ${latestJobRun.error}` : ""}`}
                  </span>
                ) : (
                  <SevenSegmentTimer value={countdown} />
                )}
              </div>
            );
          })()}
          <div className="discovery-row-actions" style={{ position: "relative" }}>
            <button
              type="button"
              className="icon-button"
              aria-haspopup="menu"
              aria-expanded={openMenuJobId === jobItem.id}
              aria-label="Job options"
              onClick={(event) => {
                event.stopPropagation();
                setOpenMenuJobId((prev) => (prev === jobItem.id ? null : jobItem.id));
              }}
            >
              <DotsThreeVertical size={18} weight="bold" aria-hidden="true" />
            </button>
            {openMenuJobId === jobItem.id && (
              <div
                role="menu"
                aria-label="Job actions"
                onClick={(event) => event.stopPropagation()}
                style={{
                  position: "absolute",
                  right: 0,
                  top: "calc(100% + 4px)",
                  zIndex: 20,
                  minWidth: 140,
                  padding: 6,
                  borderRadius: 10,
                  background: "var(--glass-strong, #fff)",
                  border: "1px solid var(--line, #e2e8f0)",
                  boxShadow: "0 8px 24px rgba(15, 23, 42, 0.14)",
                  display: "grid",
                  gap: 2,
                }}
              >
                <button
                  type="button"
                  role="menuitem"
                  className="secondary"
                  style={{ justifyContent: "flex-start", border: 0, background: "transparent", padding: "7px 10px", fontSize: 13 }}
                  onClick={() => {
                    togglePinJob(jobItem.id);
                    setOpenMenuJobId(null);
                  }}
                >
                  <PushPin size={15} weight={isPinned ? "fill" : "regular"} aria-hidden="true" />
                  <span>{isPinned ? "Unpin" : "Pin"}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="secondary"
                  style={{ justifyContent: "flex-start", border: 0, background: "transparent", padding: "7px 10px", fontSize: 13 }}
                  onClick={() => {
                    setOpenMenuJobId(null);
                    if (onOpenJobDetails) onOpenJobDetails(jobItem);
                    else setTargetsModalJobId(jobItem.id);
                  }}
                >
                  <Info size={15} aria-hidden="true" />
                  <span>Details</span>
                </button>
              </div>
            )}
          </div>
        </article>
      </div>
    );
  };

  return (
    <div className="discovery-chat-page">
      <div style={{ display: "flex", justifyContent: "flex-start" }}>
        <div className="candidate-source-tabs" role="tablist" aria-label="Candidate intake mode">
          {(["auto", "chat"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === "auto"}
              className={id === "auto" ? "is-active" : ""}
              onClick={() => onModeChange(id)}
            >
              {id === "auto" ? "Auto" : "Chat"}
            </button>
          ))}
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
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
          const droppedId = event.dataTransfer.getData("text/plain") || draggedJobId;
          setDropZone(null);
          setDraggedJobId(null);
          const jobItem = jobs.find((j) => j.id === droppedId);
          if (jobItem && !isJobRunning(jobItem.id)) {
            void toggleJobAuto(jobItem, true);
          }
        }}
      >
        <div className="intake-stage-header">
          <h2>In Progress</h2>
          <span className="muted">{inProgressJobs.length}</span>
        </div>
        {inProgressJobs.length === 0 ? (
          <div className="intake-drop-placeholder">
            <p className="muted">Drag a job here from In Ready to start running candidate intake API requests.</p>
          </div>
        ) : (
          <div className="discovery-horizontal-list">
            {inProgressJobs.map(renderJobCard)}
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
          const droppedId = event.dataTransfer.getData("text/plain") || draggedJobId;
          setDropZone(null);
          setDraggedJobId(null);
          const jobItem = jobs.find((j) => j.id === droppedId);
          if (jobItem && isJobRunning(jobItem.id)) {
            void toggleJobAuto(jobItem, false);
          }
        }}
      >
        <div className="intake-stage-header">
          <h2>In Ready</h2>
          <span className="muted">{inReadyJobs.length}</span>
        </div>
        {inReadyJobs.length === 0 ? (
          <div className="empty">
            <p>All jobs are currently in progress.</p>
          </div>
        ) : (
          <div className="discovery-horizontal-list">
            {inReadyJobs.map(renderJobCard)}
          </div>
        )}
      </section>
      {targetsJob && (
        <AutoIntakeSettings
          key={targetsJob.id}
          job={targetsJob}
          settings={targetsSettings}
          autoOpen
          onClose={() => setTargetsModalJobId(null)}
          onOpenCandidates={() => {
            setTargetsModalJobId(null);
            setModalBatchSearchKey("");
            setCandidatesModalJobId(targetsJob.id);
          }}
          onOpenCandidate={(cand) => {
            setTargetsModalJobId(null);
            onOpenCandidate?.(cand);
          }}
          onSaved={() => {
            void saved?.();
            return load();
          }}
        />
      )}
      {candidatesModalJobId && (() => {
        const candJob = jobs.find((j) => j.id === candidatesModalJobId);
        const readyModal = modalData?.jobId === candidatesModalJobId ? modalData : null;
        const jobCands = readyModal?.candidates ?? [];
        const batchRuns: Run[] = [];
        const seenKeys = new Set<string>();
        for (const run of readyModal?.runs ?? []) {
          if (run.search_key && !seenKeys.has(run.search_key)) {
            seenKeys.add(run.search_key);
            batchRuns.push(run);
          }
        }
        return createPortal(
          <div
            className="modal-backdrop"
            role="presentation"
            onClick={() => setCandidatesModalJobId(null)}
          >
            <section
              className="modal job-details-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Job candidates"
              onClick={(event) => event.stopPropagation()}
            >
              <header className="modal-header">
                <div>
                  <h2>Candidates{readyModal ? ` (${jobCands.length})` : ""}</h2>
                  <p className="muted">{candJob?.data.title || "Untitled job"}</p>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {batchRuns.length > 0 && (
                    <select
                      aria-label="Filter candidates by batch"
                      value={modalBatchSearchKey}
                      onChange={(event) => setModalBatchSearchKey(event.target.value)}
                      style={{ maxWidth: 220 }}
                    >
                      <option value="">All batches</option>
                      {batchRuns.map((run, idx) => {
                        const key = run.search_key ?? "";
                        const count = readyModal?.batchCounts?.[key] ?? 0;
                        const dateLabel = new Date(run.created_at).toLocaleDateString();
                        return (
                          <option key={run.id} value={key}>
                            {`Batch ${batchRuns.length - idx} · ${dateLabel} (${count})`}
                          </option>
                        );
                      })}
                    </select>
                  )}
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Close candidates"
                    onClick={() => setCandidatesModalJobId(null)}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
              </header>
              <div className="modal-body">
                <LinkedInCandidatesList
                  candidates={jobCands}
                  loaded={!modalLoading && Boolean(readyModal)}
                  hasFilters={Boolean(modalBatchSearchKey)}
                  onOpen={(cand) => {
                    setCandidatesModalJobId(null);
                    onOpenCandidate?.(cand);
                  }}
                />
              </div>
            </section>
          </div>,
          document.body,
        );
      })()}
    </div>
  );
}

const LANGUAGE_OPTIONS = [
  "Arabic", "English", "Spanish", "Portuguese", "Chinese", "French", "Italian", "Russian", "German", "Dutch",
  "Turkish", "Tagalog", "Polish", "Korean", "Japanese", "Malay", "Norwegian", "Danish", "Romanian", "Swedish",
  "Bahasa Indonesia", "Czech",
];
const LANGUAGE_ALIASES: Record<string, string[]> = {
  Chinese: ["Mandarin"],
  "Bahasa Indonesia": ["Indonesian"],
};

function extractFromJd(job: JobRecord): AutoFilters {
  const d = job.data ?? {};
  const desc = d.description ?? "";
  const title = (d.title ?? "").replace(/^JD[ _:-]+/i, "").replace(/\s+-\s+P\d+$/i, "").trim() || "Candidate";
  const rawLocation = (d.location ?? "").trim();
  const location = rawLocation && !/^varies\b/i.test(rawLocation) ? rawLocation : "";
  const skills = Array.isArray(d.skills) && d.skills.length
    ? d.skills.join(", ").slice(0, 300)
    : "";
  const expText = (d.experience ?? "").trim()
    || (desc.match(/(?:^|\n)Experience\s*\r?\n(?:[•*-]\s*)?([^\r\n]+)/i)?.[1]?.trim() ?? "");
  const levelText = (d.level ?? "").trim();
  const experience = [levelText, expText].filter(Boolean).join(" · ").slice(0, 100);
  const eduText = (d.education ?? "").trim()
    || (desc.match(/(?:^|\n)Education\s*\r?\n(?:[•*-]\s*)?([^\r\n]+)/i)?.[1]?.trim() ?? "");
  const overviewText = desc.match(/(?:^|\n)Job Overview\s*\r?\n([^\r\n]+)/i)?.[1]?.trim() ?? "";
  const notesRaw = [eduText ? `Education: ${eduText}` : "", overviewText].filter(Boolean).join(" · ");
  const notes = notesRaw.length <= 1500
    ? notesRaw
    : notesRaw.slice(0, 1500).replace(/\s+\S*$/, "").trim();
  const languageText = [
    d.title, d.description, d.language, d.languages, d.skills, d.experience, d.education, d.requirements,
  ].flatMap(value => typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : []).join("\n");
  const languages = LANGUAGE_OPTIONS.filter(language =>
    [language, ...(LANGUAGE_ALIASES[language] ?? [])]
      .some(name => new RegExp(`\\b${name}\\b`, "iu").test(languageText)));
  const french = languages.some(language => language.toLowerCase() === "french");
  return {
    title,
    searchQuery: "",
    location,
    french,
    language: languages.join(", "),
    skills,
    experience,
    notes,
  };
}

const LOCATION_PRESETS = ["Singapore", "Remote", "Malaysia", "India", "United States", "United Kingdom"] as const;
const EXPERIENCE_PRESETS = ["1+ years", "3+ years", "5+ years", "7+ years", "10+ years"] as const;

function AutoIntakeSettings({ job, settings, onSaved, autoOpen = false, onClose, onOpenCandidates, onOpenCandidate }: {
  job: JobRecord;
  settings?: AutoSettings;
  onSaved: (startedRunId?: string) => Promise<void>;
  autoOpen?: boolean;
  onClose?: () => void;
  onOpenCandidates?: () => void;
  onOpenCandidate?: (record: { id: string; kind: string; data: Record<string, unknown> }) => void;
}) {
  const jdDefaults = extractFromJd(job);
  const [suggestions, setSuggestions] = useState<Partial<AutoFilters>>();
  const [loadingSuggestions, setLoadingSuggestions] = useState(true);
  const [suggestionError, setSuggestionError] = useState("");
  const [schemaPreview, setSchemaPreview] = useState<{ method: string; endpoint: string; body: unknown } | null>(null);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [schemaError, setSchemaError] = useState("");
  const [relatedTitlesDraft, setRelatedTitlesDraft] = useState<string>();
  const [targetEmployersDraft, setTargetEmployersDraft] = useState<string>();
  const [titlesSectionOpen, setTitlesSectionOpen] = useState(false);
  const [titlesExpanded, setTitlesExpanded] = useState(false);
  const [companiesExpanded, setCompaniesExpanded] = useState(false);
  const relatedTitles = relatedTitlesDraft ?? (settings?.filters.relatedJobTitles ?? suggestions?.relatedJobTitles ?? []).join(", ");
  const targetEmployers = targetEmployersDraft ?? (settings?.filters.targetCompanies ?? suggestions?.targetCompanies ?? []).join(", ");
  const parseList = (value: string, max: number) =>
    [...new Set(value.split(",").map(item => item.trim().slice(0, 100)).filter(Boolean))].slice(0, max);
  const relatedTitlesList = parseList(relatedTitles, 49);
  const targetCompaniesList = parseList(targetEmployers, 50);
  const [filters, setFilters] = useState<AutoFilters>(() => ({
    title: settings?.filters?.title || jdDefaults.title,
    searchQuery: settings?.filters?.searchQuery ?? jdDefaults.searchQuery,
    location: settings?.filters?.location || jdDefaults.location,
    french: settings?.filters?.french ?? jdDefaults.french,
    language: settings?.filters?.language || (settings?.filters?.french ? "French" : jdDefaults.language),
    skills: settings?.filters?.skills || jdDefaults.skills,
    experience: settings?.filters?.experience || jdDefaults.experience,
    notes: settings?.filters?.notes || jdDefaults.notes,
  }));
  const targetingValueAtFocus = useRef<Record<TargetingField, string>>({
    searchQuery: filters.searchQuery ?? "",
    location: filters.location,
    experience: filters.experience ?? "",
    language: filters.language ?? (filters.french ? "French" : ""),
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [optimisticEnabled, setOptimisticEnabled] = useState<boolean | null>(null);
  const [scorecard, setScorecard] = useState<JobScorecard | null>(null);
  const [revisions, setRevisions] = useState<JobScorecard[]>([]);
  const [selectedRevision, setSelectedRevision] = useState<number | null>(null);
  const [scorecardError, setScorecardError] = useState("");
  const [revCandidates, setRevCandidates] = useState<Result[]>([]);
  const [revRuns, setRevRuns] = useState<Run[]>([]);
  const [revCandidatesLoaded, setRevCandidatesLoaded] = useState(false);
  const [revCandidatesOpen, setRevCandidatesOpen] = useState(true);
  const [chatMessages, setChatMessages] = useState<SearchChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");
  const jobId = job.id;
  useEffect(() => {
    let active = true;
    api("/talent-sourcing/jobs/" + encodeURIComponent(jobId) + "/auto/suggestions", "POST")
      .then(({ filters }) => {
        if (!active) return;
        setSuggestions(filters);
        void api("/jobs/" + encodeURIComponent(jobId) + "/match-scorecard")
          .then((updated: JobScorecard) => { if (active) setScorecard(updated); })
          .catch(() => {});
      })
      .catch(() => { if (active) setSuggestionError("AI suggestions are unavailable. You can still enter targets."); })
      .finally(() => { if (active) setLoadingSuggestions(false); });
    return () => { active = false; };
  }, [jobId]);
  useEffect(() => {
    const saved = settings?.filters;
    const savedNotes = saved?.notes;
    const defaultNotes = jdDefaults.notes ?? "";
    const notes = savedNotes && defaultNotes.startsWith(savedNotes) && defaultNotes.length > savedNotes.length
      ? defaultNotes
      : (savedNotes ?? defaultNotes);
    setFilters({
      title: saved?.title || jdDefaults.title,
      searchQuery: saved?.searchQuery ?? suggestions?.searchQuery ?? jdDefaults.searchQuery,
      location: saved?.location ?? suggestions?.location ?? jdDefaults.location,
      french: saved?.french ?? suggestions?.french ?? jdDefaults.french,
      language: saved?.language ?? suggestions?.language ?? jdDefaults.language,
      skills: saved?.skills ?? jdDefaults.skills,
      experience: saved?.experience ?? suggestions?.experience ?? jdDefaults.experience,
      notes,
      customParams: saved?.customParams ?? undefined,
    });
  }, [settings?.search_key, suggestions]);
  useEffect(() => {
    setOptimisticEnabled(null);
  }, [settings?.enabled, settings?.search_key]);
  useEffect(() => {
    let active = true;
    api("/jobs/" + encodeURIComponent(jobId) + "/match-scorecard/revisions")
      .then((res: { revisions?: JobScorecard[] }) => {
        if (!active) return;
        const list = Array.isArray(res?.revisions) ? res.revisions : [];
        setRevisions(list);
        if (list.length) setScorecard(list[0]);
      })
      .catch(() => {
        api("/jobs/" + encodeURIComponent(jobId) + "/match-scorecard")
          .then((updated: JobScorecard) => {
            if (!active) return;
            setScorecard(updated);
            setRevisions([updated]);
          })
          .catch((cause: Error) => { if (active) setScorecardError(cause.message); });
      });
    return () => { active = false; };
  }, [jobId]);
  useEffect(() => {
    if (selectedRevision === null) return;
    let active = true;
    setRevCandidatesLoaded(false);
    setRevCandidatesOpen(true);
    api("/talent-sourcing?jobId=" + encodeURIComponent(jobId))
      .then((res: { candidates?: Result[]; runs?: Run[] }) => {
        if (!active) return;
        const all = Array.isArray(res?.candidates) ? res.candidates : [];
        const runsList = Array.isArray(res?.runs) ? res.runs : [];
        setRevRuns(runsList);
        const runForRev = runsList.find((r) => Number(r.scorecard_revision) === selectedRevision && r.params);
        if (runForRev?.params) {
          const expLabels: Record<string, string> = {
            "1": "<1 year",
            "2": "1–2 years",
            "3": "3–5 years",
            "4": "6–10 years",
            "5": "10+ years",
          };
          const p = runForRev.params as Record<string, unknown>;
          const locs = Array.isArray(p.locations) ? p.locations.filter((v): v is string => typeof v === "string").join(", ") : "";
          const langs = Array.isArray(p.profileLanguages) ? p.profileLanguages.filter((v): v is string => typeof v === "string").join(", ") : "";
          const expCodes = Array.isArray(p.yearsOfExperience) ? p.yearsOfExperience.filter((v): v is string => typeof v === "string") : [];
          const expText = expCodes.length ? expCodes.map((c) => expLabels[c] ?? c).join(", ") : "";
          const sq = typeof p.searchQuery === "string" ? p.searchQuery : "";
          const titles = Array.isArray(p.currentJobTitles) ? p.currentJobTitles.filter((v): v is string => typeof v === "string").join(", ") : "";
          const companies = Array.isArray(p.currentCompanies) ? p.currentCompanies.filter((v): v is string => typeof v === "string").join(", ") : "";
          setFilters((prev) => ({
            ...prev,
            location: locs || prev.location,
            language: langs,
            french: /\bfrench\b/i.test(langs),
            experience: expText,
            searchQuery: sq,
          }));
          setRelatedTitlesDraft(titles);
          setTargetEmployersDraft(companies);
        } else {
          setRelatedTitlesDraft(undefined);
          setTargetEmployersDraft(undefined);
        }
        const filtered = selectedRevision > 0
          ? all.filter((c) => Number(c.scorecard_revision) === selectedRevision)
          : all;
        setRevCandidates(filtered);
        setRevCandidatesLoaded(true);
      })
      .catch(() => {
        if (active) {
          setRevCandidates([]);
          setRevCandidatesLoaded(true);
        }
      });
    return () => { active = false; };
  }, [jobId, selectedRevision]);
  const enabled = optimisticEnabled ?? (settings?.enabled ?? false);
  const valid = Boolean(filters.title.trim());
  const [targetsOpen, setTargetsOpen] = useState(autoOpen);
  const [targetsChatInput, setTargetsChatInput] = useState("");
  const [aiWindowOpen, setAiWindowOpen] = useState(false);
  const [schemaEditing, setSchemaEditing] = useState(false);
  const [schemaDraft, setSchemaDraft] = useState("");
  const [schemaCopied, setSchemaCopied] = useState(false);
  const targetsDrawer = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (autoOpen && targetsDrawer.current && !targetsDrawer.current.open) {
      targetsDrawer.current.showModal();
      setTargetsOpen(true);
    }
  }, [autoOpen]);

  async function handleAiSend(prompt: string): Promise<boolean> {
    if (chatBusy || busy) return false;
    setChatBusy(true);
    setChatError("");
    try {
      const result: {
        reply?: string;
        settings?: { filters: AutoFilters; enabled: boolean };
        scorecard?: JobScorecard;
      } = await api("/talent-sourcing/jobs/" + encodeURIComponent(jobId) + "/auto/chat", "POST", {
        message: prompt,
        currentFilters: {
          title: (filters.title.trim() || jdDefaults.title).slice(0, 100),
          searchQuery: (filters.searchQuery ?? "").trim().slice(0, 4000),
          location: (filters.location.trim() || jdDefaults.location).slice(0, 100),
          french: Boolean(filters.french),
          language: (filters.language ?? "").trim().slice(0, 60),
          skills: (filters.skills ?? "").trim().slice(0, 300),
          experience: (filters.experience ?? "").trim().slice(0, 200),
          notes: (filters.notes ?? "").trim().slice(0, 1500),
        },
      });
      if (result.scorecard) setScorecard(result.scorecard);
      if (result.settings?.filters) {
        const next = result.settings.filters;
        setFilters({
          title: next.title || jdDefaults.title,
          searchQuery: next.searchQuery ?? jdDefaults.searchQuery,
          location: next.location || jdDefaults.location,
          french: next.french ?? false,
          language: next.language || (next.french ? "French" : ""),
          skills: next.skills ?? "",
          experience: next.experience ?? "",
          notes: next.notes ?? "",
          customParams: null,
        });
        setRelatedTitlesDraft(undefined);
        setTargetEmployersDraft(undefined);
      }
      await onSaved();
      const reply = typeof result.reply === "string" && result.reply.trim()
        ? result.reply.trim()
        : "Saved updated requirements and targets.";
      setChatMessages(prev => [
        ...prev,
        { id: `${Date.now()}-u`, role: "user", text: prompt },
        { id: `${Date.now()}-a`, role: "assistant", text: reply },
      ]);
      setMessage("Updated requirements and targets.");
      return true;
    } catch (cause) {
      setChatError(cause instanceof Error ? cause.message : "Could not update search settings with AI.");
      return false;
    } finally {
      setChatBusy(false);
    }
  }

  function requestFilters(nextFilters: AutoFilters, nextEnabled: boolean, start = false) {
    const lang = (nextFilters.language ?? "").trim();
    const isFrench = Boolean(nextFilters.french || /\bfrench\b/i.test(lang));
    return {
      title: nextFilters.title.trim().slice(0, 100),
      searchQuery: (nextFilters.searchQuery ?? "").trim().slice(0, 4000),
      location: nextFilters.location.trim().slice(0, 100),
      french: isFrench,
      language: lang.slice(0, 60),
      skills: (nextFilters.skills ?? "").trim().slice(0, 300),
      experience: (nextFilters.experience ?? "").trim().slice(0, 200),
      notes: (nextFilters.notes ?? "").trim().slice(0, 1500),
      enabled: nextEnabled,
      ...(relatedTitlesDraft !== undefined ? { relatedJobTitles: parseList(relatedTitles, 49) } : {}),
      ...(targetEmployersDraft !== undefined ? { targetCompanies: parseList(targetEmployers, 50) } : {}),
      ...(nextFilters.customParams !== undefined ? { customParams: nextFilters.customParams } : {}),
      ...(nextEnabled || start ? { includeEmail: true, includeMobile: true } : {}),
    };
  }

  async function viewSchema() {
    if (schemaPreview) {
      setSchemaPreview(null);
      return;
    }
    if (selectedRevision !== null) {
      const runForRev = revRuns.find((r) => Number(r.scorecard_revision) === selectedRevision && r.params);
      if (runForRev?.params) {
        setSchemaError("");
        setSchemaPreview({
          method: "POST",
          endpoint: "/v1/data/linkedin/profiles/run?wait=true&wait_timeout=15",
          body: { params: runForRev.params },
        });
        return;
      }
    }
    setSchemaLoading(true);
    setSchemaError("");
    try {
      setSchemaPreview(await api("/talent-sourcing/jobs/" + encodeURIComponent(job.id) + "/auto/preview", "POST", requestFilters(filters, enabled)));
    } catch (error) {
      setSchemaError(error instanceof Error ? error.message : "Could not build the request preview.");
    } finally {
      setSchemaLoading(false);
    }
  }

  async function save(nextEnabled: boolean, nextFilters: AutoFilters, start = false): Promise<boolean> {
    const previousEnabled = settings?.enabled ?? false;
    setBusy(true);
    setMessage("");
    setSaveError("");
    setFilters(nextFilters);
    if (nextEnabled !== enabled) setOptimisticEnabled(nextEnabled);
    try {
      const savedResp: { linkedinSearchEnabled?: boolean; runQueued?: boolean; runId?: string } = await api(
        "/talent-sourcing/jobs/" + encodeURIComponent(job.id) + "/auto" + (start ? "?start=1" : ""),
        "PUT",
        requestFilters(nextFilters, nextEnabled, start),
      );
      await onSaved(start ? savedResp.runId : undefined);
      if (nextEnabled && savedResp.linkedinSearchEnabled === false) {
        setSaveError("Auto intake saved, but live LinkedIn API search is paused on the server.");
      } else if (start) {
        if (savedResp.runId) setMessage(savedResp.runQueued ? "New search requested." : "A search is already active.");
        else setSaveError("The server did not return a run for this search request.");
      } else {
        setMessage(
          nextEnabled !== previousEnabled
            ? (nextEnabled ? (savedResp.runQueued ? "Auto intake is on. Search queued." : "Auto intake is on; no new search was queued.") : "Auto intake is off.")
            : "Search filters saved.",
        );
      }
      return true;
    } catch (cause) {
      setOptimisticEnabled(null);
      setSaveError((cause as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  function updateTargetingField(field: TargetingField, value: string) {
    setFilters(current => {
      const next = { ...current, [field]: value };
      if (field === "language") next.french = /\bfrench\b/i.test(value);
      return next;
    });
  }

  function saveTargetingField(field: TargetingField, value: string) {
    const normalized = value.trim();
    if (normalized === targetingValueAtFocus.current[field].trim() && !saveError) return;

    const nextFilters: AutoFilters = { ...filters, [field]: normalized, customParams: null };
    if (field === "language") nextFilters.french = /\bfrench\b/i.test(normalized);
    void save(enabled, nextFilters);
  }

  const activeLanguage = (filters.language ?? "").trim() || (filters.french ? "French" : "");
  const activeExperience = (filters.experience ?? "").trim();

  const targetingBar = (
    <div className="intake-targeting-bar" role="group" aria-label="Candidate search filters">
      <label className="intake-filter-input intake-filter-location">
        <MapPin size={14} aria-hidden="true" />
        <span>Location</span>
        <input
          type="text"
          aria-label="Location"
          list="intake-location-options"
          value={filters.location}
          maxLength={100}
          placeholder="Not specified"
          disabled={busy}
          onFocus={() => { targetingValueAtFocus.current.location = filters.location; }}
          onChange={event => updateTargetingField("location", event.target.value)}
          onBlur={event => saveTargetingField("location", event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      </label>
      <label className="intake-filter-input intake-filter-experience">
        <Briefcase size={14} aria-hidden="true" />
        <span>Experience</span>
        <input
          type="text"
          aria-label="Experience"
          list="intake-experience-options"
          value={filters.experience ?? ""}
          maxLength={100}
          placeholder="Not specified"
          disabled={busy}
          onFocus={() => { targetingValueAtFocus.current.experience = filters.experience ?? ""; }}
          onChange={event => updateTargetingField("experience", event.target.value)}
          onBlur={event => saveTargetingField("experience", event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      </label>
      <label className="intake-filter-input intake-filter-language">
        <Globe size={14} aria-hidden="true" />
        <span>Language</span>
        <input
          type="text"
          aria-label="Language"
          list="intake-language-options"
          value={filters.language ?? (filters.french ? "French" : "")}
          maxLength={60}
          placeholder="Not specified"
          disabled={busy}
          onFocus={() => {
            targetingValueAtFocus.current.language = filters.language ?? (filters.french ? "French" : "");
          }}
          onChange={event => updateTargetingField("language", event.target.value)}
          onBlur={event => saveTargetingField("language", event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      </label>
      <datalist id="intake-location-options">
        {LOCATION_PRESETS.map(option => <option key={option} value={option} />)}
      </datalist>
      <datalist id="intake-experience-options">
        {EXPERIENCE_PRESETS.map(option => <option key={option} value={option} />)}
      </datalist>
      <datalist id="intake-language-options">
        {LANGUAGE_OPTIONS.map(option => <option key={option} value={option} />)}
      </datalist>
    </div>
  );

  const drawerSummaryParts = [
    filters.searchQuery?.trim() ? `Search query: ${filters.searchQuery.trim()}` : "",
    filters.location ? `Location: ${filters.location}` : "",
    activeExperience ? `Experience: ${activeExperience}` : "",
    activeLanguage ? `Language: ${activeLanguage}` : "",
    scorecard ? buildSearchSummary(job, scorecard, filters.notes ?? "") : "",
  ].filter(Boolean);

  return (
    <dialog
      id="intake-preferences-drawer"
      ref={targetsDrawer}
      className="intake-preferences-drawer"
      aria-labelledby="intake-preferences-title"
      onClose={() => { setTargetsOpen(false); setAiWindowOpen(false); setSchemaPreview(null); setSchemaError(""); onClose?.(); }}
      onClick={event => {
        if (event.target === event.currentTarget) targetsDrawer.current?.close();
      }}
    >
      <header className="intake-preferences-header">
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          {selectedRevision !== null && revisions.length > 0 && (
            <button
              type="button"
              className="icon-button"
              aria-label={`Back to all revisions (${revisions.length})`}
              title={`All revisions (${revisions.length})`}
              style={{ marginTop: 2, flexShrink: 0 }}
              onClick={() => {
                setSelectedRevision(null);
                setSchemaPreview(null);
                setSchemaError("");
                setRelatedTitlesDraft(undefined);
                setTargetEmployersDraft(undefined);
              }}
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
          )}
          <div>
            <h2 id="intake-preferences-title">
              Targets{scorecard && scorecard.revision > 0 ? ` · Revision ${scorecard.revision}` : ""}
            </h2>
            <p>{job.data.title || "Untitled job"}</p>
          </div>
        </div>
        <div className="modal-header-actions">
          <button
            type="button"
            className="icon-button"
            aria-label="Close targets"
            autoFocus
            onClick={() => targetsDrawer.current?.close()}
          >
            <X size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={"icon-button" + (schemaPreview ? " is-active" : "")}
            onClick={() => void viewSchema()}
            disabled={schemaLoading || busy || !valid}
            aria-expanded={Boolean(schemaPreview)}
            aria-label={schemaLoading ? "Building API schema preview" : schemaPreview ? "Hide API schema" : "View API schema"}
            title={schemaLoading ? "Building API schema preview" : schemaPreview ? "Hide API schema" : "View API schema"}
          >
            <Code size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={"icon-button" + (aiWindowOpen ? " is-active" : "")}
            onClick={() => setAiWindowOpen((open) => !open)}
            disabled={busy}
            aria-expanded={aiWindowOpen}
            aria-label={aiWindowOpen ? "Hide AI assistant" : "Open AI assistant"}
            title={aiWindowOpen ? "Hide AI assistant" : "AI assistant"}
          >
            <Sparkle size={18} weight="fill" aria-hidden="true" />
          </button>
          {onOpenCandidates && (
            <button
              type="button"
              className="icon-button"
              onClick={() => {
                targetsDrawer.current?.close();
                onOpenCandidates();
              }}
              aria-label="View candidates"
              title="Candidates"
            >
              <UsersThree size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>
      <div className="intake-preferences-body">
        {targetsOpen && revisions.length > 0 && selectedRevision === null && (
          <div style={{ display: "grid", gap: 8, marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <strong style={{ fontSize: 13 }}>Target revisions ({revisions.length})</strong>
            </div>
            <div className="discovery-horizontal-list" role="list" aria-label="Target revisions">
              {revisions.map((rev) => (
                <div
                  key={rev.revision}
                  role="button"
                  tabIndex={0}
                  className="discovery-job-card"
                  style={{ cursor: "pointer", padding: "10px 14px" }}
                  onClick={() => {
                    setScorecard(rev);
                    setSelectedRevision(rev.revision);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setScorecard(rev);
                      setSelectedRevision(rev.revision);
                    }
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                    <strong style={{ fontSize: 13.5 }}>
                      {rev.revision > 0 ? `Revision ${rev.revision}` : "Draft scorecard"}
                    </strong>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {rev.origin === "recruiter" ? "Recruiter edited" : "From job description"}
                      {rev.created_at ? ` · ${new Date(rev.created_at).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}` : ""}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {targetsOpen && loadingSuggestions && <p role="status">Generating targets…</p>}
        {targetsOpen && !loadingSuggestions && schemaPreview && (
          <div className="intake-api-exchange is-full-sidebar" aria-label="LinkedIn API request preview">
            <p className="muted">Preview of the next profile search. Email and mobile lookups are separate.</p>
            <div className="intake-api-schema-toolbar">
              <p className="intake-api-endpoint">{schemaPreview.method} {schemaPreview.endpoint}</p>
              <div className="intake-api-schema-actions">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={schemaCopied ? "Copied API schema" : "Copy API schema"}
                  title={schemaCopied ? "Copied" : "Copy API schema"}
                  onClick={() => {
                    const text = schemaEditing ? schemaDraft : JSON.stringify(schemaPreview.body, null, 2);
                    void navigator.clipboard?.writeText(text).then(() => {
                      setSchemaCopied(true);
                      window.setTimeout(() => setSchemaCopied(false), 1800);
                    }).catch(() => {});
                  }}
                >
                  {schemaCopied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  className={"icon-button" + (schemaEditing ? " is-active" : "")}
                  aria-label={schemaEditing ? "Cancel editing API schema" : "Edit API schema"}
                  aria-pressed={schemaEditing}
                  title={schemaEditing ? "Cancel edit" : "Edit API schema"}
                  onClick={() => {
                    setSchemaError("");
                    if (schemaEditing) {
                      setSchemaEditing(false);
                    } else {
                      setSchemaDraft(JSON.stringify(schemaPreview.body, null, 2));
                      setSchemaEditing(true);
                    }
                  }}
                >
                  <PencilSimple size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
            {(schemaError || saveError) && <p className="error" role="alert">{schemaError || saveError}</p>}
            {schemaEditing ? (
              <div className="intake-api-schema-editor">
                <textarea
                  aria-label="Edit API schema JSON"
                  rows={18}
                  value={schemaDraft}
                  onChange={(event) => {
                    if (schemaError) setSchemaError("");
                    setSchemaDraft(event.target.value);
                  }}
                />
                <div className="intake-api-schema-editor-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setSchemaError("");
                      setSchemaEditing(false);
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={busy}
                    onClick={async () => {
                      let parsed: unknown;
                      try {
                        parsed = JSON.parse(schemaDraft);
                      } catch {
                        setSchemaError("Invalid JSON syntax.");
                        return;
                      }
                      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                        setSchemaError("Schema must be a JSON object.");
                        return;
                      }
                      const rawObj = parsed as Record<string, any>;
                      const paramsObj = (rawObj.params && typeof rawObj.params === "object" && !Array.isArray(rawObj.params))
                        ? rawObj.params as Record<string, unknown>
                        : rawObj;
                      const nextFilters: AutoFilters = {
                        ...filters,
                        customParams: paramsObj,
                      };
                      if (Array.isArray(paramsObj.locations)) {
                        nextFilters.location = paramsObj.locations.filter((v): v is string => typeof v === "string").join(", ").slice(0, 100);
                      }
                      nextFilters.searchQuery = typeof paramsObj.searchQuery === "string"
                        ? paramsObj.searchQuery.slice(0, 4000)
                        : "";
                      if (Array.isArray(paramsObj.profileLanguages)) {
                        const langs = paramsObj.profileLanguages.filter((v): v is string => typeof v === "string").join(", ");
                        nextFilters.language = langs.slice(0, 60);
                        nextFilters.french = /\bfrench\b/i.test(langs);
                      }
                      setRelatedTitlesDraft(undefined);
                      setTargetEmployersDraft(undefined);
                      setSchemaError("");
                      try {
                        const ok = await save(enabled, nextFilters);
                        if (!ok) return;
                        const refreshedPreview = await api(
                          "/talent-sourcing/jobs/" + encodeURIComponent(job.id) + "/auto/preview",
                          "POST",
                          requestFilters(nextFilters, enabled),
                        );
                        setSchemaPreview(refreshedPreview);
                        setSchemaEditing(false);
                      } catch (cause) {
                        setSchemaError(cause instanceof Error ? cause.message : "Could not save schema.");
                      }
                    }}
                  >
                    Save schema
                  </button>
                </div>
              </div>
            ) : (
              <pre tabIndex={0}>{JSON.stringify(schemaPreview.body, null, 2)}</pre>
            )}
          </div>
        )}
        {targetsOpen && !loadingSuggestions && !schemaPreview && selectedRevision !== null && (
          <>
            <section className="intake-preferences-section" aria-labelledby="intake-search-filters-title">
              <div className="intake-preferences-section-heading">
                <h3 id="intake-search-filters-title">Search filters</h3>
                <span className="muted">Up to 25 profiles per search</span>
              </div>
              {targetingBar}
              {schemaError && <p role="alert">{schemaError}</p>}
              {suggestionError && <p role="status">{suggestionError}</p>}
            </section>
            <section className="intake-preferences-section" aria-labelledby="intake-title-employer-title">
              <button
                type="button"
                className="intake-target-section-toggle"
                aria-expanded={titlesSectionOpen}
                onClick={() => setTitlesSectionOpen(open => !open)}
              >
                <h3 id="intake-title-employer-title">Titles and companies</h3>
                {titlesSectionOpen ? <CaretUp size={16} aria-hidden="true" /> : <CaretDown size={16} aria-hidden="true" />}
              </button>
              {titlesSectionOpen && (
                <div className="intake-title-employer-fields">
                  <div className="intake-target-group">
                    <div className="intake-target-group-head">
                      <span className="intake-target-label">Job titles</span>
                      <button
                        type="button"
                        className="discovery-header-icon-btn intake-target-edit-btn"
                        aria-label={titlesExpanded ? "Done editing job titles" : "Edit job titles"}
                        title={titlesExpanded ? "Done" : "Edit"}
                        aria-expanded={titlesExpanded}
                        onClick={() => setTitlesExpanded(open => !open)}
                      >
                        {titlesExpanded ? <Check size={14} aria-hidden="true" /> : <PencilSimple size={14} aria-hidden="true" />}
                      </button>
                    </div>
                    {!titlesExpanded ? (
                      relatedTitlesList.length > 0 ? (
                        <ul className="intake-target-list" aria-label="Job titles in search schema">
                          {relatedTitlesList.map((item, idx) => (
                            <li key={`${item}-${idx}`} className="intake-target-chip">{item}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted">No job titles set</p>
                      )
                    ) : (
                      <label>
                        <span className="sr-only">Edit job titles</span>
                        <textarea
                          value={relatedTitles}
                          rows={4}
                          onChange={event => setRelatedTitlesDraft(event.target.value)}
                          onBlur={() => {
                            if (relatedTitlesDraft !== undefined) void save(enabled, { ...filters, customParams: null });
                          }}
                        />
                      </label>
                    )}
                  </div>
                  <div className="intake-target-group">
                    <div className="intake-target-group-head">
                      <span className="intake-target-label">Companies &amp; organizations</span>
                      <button
                        type="button"
                        className="discovery-header-icon-btn intake-target-edit-btn"
                        aria-label={companiesExpanded ? "Done editing companies and organizations" : "Edit companies and organizations"}
                        title={companiesExpanded ? "Done" : "Edit"}
                        aria-expanded={companiesExpanded}
                        onClick={() => setCompaniesExpanded(open => !open)}
                      >
                        {companiesExpanded ? <Check size={14} aria-hidden="true" /> : <PencilSimple size={14} aria-hidden="true" />}
                      </button>
                    </div>
                    {!companiesExpanded ? (
                      targetCompaniesList.length > 0 ? (
                        <ul className="intake-target-list" aria-label="Companies and organizations in search schema">
                          {targetCompaniesList.map((item, idx) => (
                            <li key={`${item}-${idx}`} className="intake-target-chip">{item}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted">No companies or organizations set</p>
                      )
                    ) : (
                      <label>
                        <span className="sr-only">Edit companies and organizations</span>
                        <textarea
                          value={targetEmployers}
                          rows={4}
                          onChange={event => setTargetEmployersDraft(event.target.value)}
                          onBlur={() => {
                            if (targetEmployersDraft !== undefined) void save(enabled, { ...filters, customParams: null });
                          }}
                        />
                      </label>
                    )}
                  </div>
                </div>
              )}
            </section>
            <section className="intake-preferences-section" aria-label="Job requirements">
              {scorecardError ? <p role="alert">{scorecardError}</p> : (
                <JobRequirementsPanel
                  job={job}
                  jobId={jobId}
                  scorecard={scorecard}
                  title="Job requirements"
                  searchFocus={filters.notes ?? ""}
                  showSearchSummary={false}
                  hideMeta
                  onSaved={async updated => {
                    setScorecard(updated);
                    setSelectedRevision(updated.revision);
                    setRevisions(prev => [updated, ...prev.filter(r => r.revision !== updated.revision)]);
                    try {
                      const refreshed = await api(
                        "/talent-sourcing/jobs/" + encodeURIComponent(jobId) + "/auto/suggestions",
                        "POST",
                        { refresh: true },
                      ) as { filters?: Partial<AutoFilters> };
                      if (refreshed?.filters) {
                        setSuggestions(refreshed.filters);
                        setRelatedTitlesDraft(undefined);
                        setTargetEmployersDraft(undefined);
                        const nextFilters: AutoFilters = {
                          ...filters,
                          searchQuery: refreshed.filters.searchQuery ?? filters.searchQuery,
                          location: refreshed.filters.location ?? filters.location,
                          language: refreshed.filters.language ?? filters.language,
                          french: refreshed.filters.french ?? filters.french,
                          experience: refreshed.filters.experience ?? filters.experience,
                          relatedJobTitles: refreshed.filters.relatedJobTitles,
                          targetCompanies: refreshed.filters.targetCompanies,
                          customParams: null,
                        };
                        setFilters(nextFilters);
                        if (enabled) void save(true, nextFilters);
                        else void onSaved();
                        return;
                      }
                    } catch {}
                    if (enabled) void save(true, filters);
                    else void onSaved();
                  }}
                />
              )}
            </section>
            {saveError && <p className="error" role="alert">{saveError}</p>}
            {message && <p className="muted" role="status">{message}</p>}
          </>
        )}
      </div>
      {selectedRevision !== null && !aiWindowOpen && revCandidatesOpen && (
        <section className="intake-ai-left-window" aria-label="Revision candidates">
          <header className="intake-preferences-header">
            <div>
              <h2>Candidates ({revCandidates.length})</h2>
              <p>
                {selectedRevision > 0 ? `Revision ${selectedRevision}` : "Draft"} · Sourced for {job.data.title || "this job"}
              </p>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Close revision candidates"
              onClick={() => setRevCandidatesOpen(false)}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="intake-ai-left-window-body">
            <LinkedInCandidatesList
              candidates={revCandidates}
              loaded={revCandidatesLoaded}
              hasFilters={false}
              hideContacts
              hideScores
              onOpen={(cand) => {
                targetsDrawer.current?.close();
                onOpenCandidate?.(cand);
              }}
            />
          </div>
        </section>
      )}
      {aiWindowOpen && (
        <section className="intake-ai-left-window" aria-label="AI target assistant">
          <header className="intake-preferences-header">
            <div>
              <h2>AI Assistant</h2>
              <p>Chat with Gemini to manage targets</p>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Close AI assistant"
              onClick={() => setAiWindowOpen(false)}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="intake-ai-left-window-body" role="log" aria-label="AI conversation">
            {chatMessages.length === 0 ? (
              <p className="muted">Ask AI to adjust location, experience, titles, employers, or requirements.</p>
            ) : (
              chatMessages.map((entry) => (
                <div key={entry.id} className={`intake-preferences-chat-msg is-${entry.role}`}>
                  <strong>{entry.role === "user" ? "You" : "AI"}</strong>
                  <span>{entry.text}</span>
                </div>
              ))
            )}
            {chatError && <p className="error" role="alert">{chatError}</p>}
          </div>
          <footer className="intake-preferences-footer">
            <form
              className="intake-preferences-chat-form"
              onSubmit={async (event) => {
                event.preventDefault();
                const prompt = targetsChatInput.trim();
                if (!prompt) return;
                const sent = await handleAiSend(prompt);
                if (sent) setTargetsChatInput("");
              }}
            >
              <input
                type="text"
                aria-label="Chat with AI to update targets"
                placeholder="Ask AI to update targets (e.g. only Singapore candidates)…"
                maxLength={16000}
                value={targetsChatInput}
                disabled={chatBusy || busy || loadingSuggestions}
                onChange={(event) => {
                  if (chatError) setChatError("");
                  setTargetsChatInput(event.target.value);
                }}
              />
              <button
                type="submit"
                className="primary intake-preferences-chat-send"
                disabled={chatBusy || busy || loadingSuggestions || !targetsChatInput.trim()}
              >
                <Sparkle size={15} weight="fill" aria-hidden="true" />
                <span>{chatBusy ? "Updating…" : "Ask AI"}</span>
              </button>
            </form>
          </footer>
        </section>
      )}
      <footer className="intake-preferences-footer-removed" hidden />
    </dialog>
  );
}

export function LinkedInEvidence({ checks }: { checks: Result["assessment"]["checks"] }) {
  const verdictOrder: Record<string, number> = { supported: 0, partial: 1 };
  const priorityOrder: Record<string, number> = { must: 0, nice: 1 };
  const withEvidence = checks
    .filter(check => check.verdict === "supported" || check.verdict === "partial")
    .sort((a, b) =>
      (verdictOrder[a.verdict] ?? 9) - (verdictOrder[b.verdict] ?? 9)
      || (priorityOrder[a.priority ?? ""] ?? 9) - (priorityOrder[b.priority ?? ""] ?? 9)
    );
  const missing = checks.filter(check => check.verdict !== "supported" && check.verdict !== "partial");
  const priorityLabel = { must: "Required", nice: "Preferred" };
  return <div className="agent-match-evidence sourcing-evidence">
    {withEvidence.length > 0 && <ul className="agent-evidence-grid match-evidence-list">
      {withEvidence.map(check => <li className="agent-evidence-card" key={check.criterion}>
        <details>
          <summary className="agent-evidence-heading" data-verdict={check.verdict}>
            <span className="agent-evidence-title-group">
              {check.priority && <span className="agent-req-priority-pill">{priorityLabel[check.priority]}</span>}
              <strong>{check.criterion}</strong>
            </span>
            <span className="sr-only">{verdicts[check.verdict]}</span>
          </summary>
          {check.references.length > 0 ? <div className="agent-citations-list">
            {check.references.map(reference => <div className="agent-citation" key={reference.section + ":" + reference.text}>
              <blockquote>“{reference.text}”</blockquote>
            </div>)}
          </div> : <p className="agent-evidence-missing muted">{check.reason || "No LinkedIn excerpt available."}</p>}
        </details>
      </li>)}
    </ul>}
    {missing.length > 0 && <details className="match-missing-evidence">
      <summary className="agent-evidence-heading" data-verdict="not_found">
        <strong>No matching evidence</strong>
        <span>{missing.length}</span>
      </summary>
      <ul aria-label="Criteria without matching evidence">
        {missing.map(check => <li key={check.criterion}>
          {check.priority && <span className="agent-req-priority-pill">{priorityLabel[check.priority]}</span>}
          <div>
            <strong>{check.criterion}</strong>
            {check.verdict === "unassessable" && check.reason && <small>{check.reason}</small>}
          </div>
        </li>)}
      </ul>
    </details>}
    {checks.length === 0 && <p className="muted">No criteria have been assessed.</p>}
  </div>;
}

function CandidateIntakeChat({
  activeJobId,
  onJobChange,
  onModeChange,
  latestRun,
  workerStatus,
  isWorking,
  candidates,
  loaded,
  onOpenCandidate,
  onRunStarted,
}: {
  activeJobId: string;
  onJobChange: (jobId: string) => void;
  onModeChange: (mode: SearchMode | null) => void;
  latestRun?: Run;
  workerStatus: string;
  isWorking: boolean;
  candidates: Result[];
  loaded: boolean;
  onOpenCandidate?: (candidate: any) => void;
  onRunStarted: (runId?: string) => Promise<void>;
}) {
  const [messages, setMessages] = useState<Array<{ id: string; role: "user" | "assistant"; text: string }>>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const tailRef = useRef<HTMLDivElement>(null);

  async function sendPrompt(rawText?: string) {
    const prompt = (rawText ?? input).trim();
    if (!prompt || sending) return;
    setSending(true);
    setError("");
    if (!rawText) setInput("");
    setMessages((prev) => [...prev, { id: `${Date.now()}-u`, role: "user", text: prompt }]);
    try {
      const result: {
        reply?: string;
        runId?: string;
        jobId?: string;
        linkedinSearchEnabled?: boolean;
      } = await api("/talent-sourcing/chat", "POST", {
        message: prompt,
        ...(activeJobId ? { jobId: activeJobId } : {}),
      });
      if (result.jobId && result.jobId !== activeJobId) {
        onJobChange(result.jobId);
      }
      const statusNote = result.linkedinSearchEnabled === false
        ? " (Live LinkedIn search is currently paused.)"
        : "";
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-a`,
          role: "assistant",
          text: (result.reply?.trim() || "Started LinkedIn candidate search.") + statusNote,
        },
      ]);
      await onRunStarted(result.runId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start candidate search.");
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    tailRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [messages.length, candidates.length]);

  return (
    <div className="discovery-chat-page">
      <div style={{ display: "flex", justifyContent: "flex-start" }}>
        <div className="candidate-source-tabs" role="tablist" aria-label="Candidate intake mode">
          {(["auto", "chat"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === "chat"}
              className={id === "chat" ? "is-active" : ""}
              onClick={() => onModeChange(id)}
            >
              {id === "auto" ? "Auto" : "Chat"}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="error" role="alert">{error}</p>}

      <section className="discovery-conversation is-chat-mode" aria-label="Candidate intake chat">
        {messages.length > 0 && (
          <div className="discovery-transcript">
            {messages.map((msg) => (
              <div key={msg.id} className={`discovery-message is-${msg.role}`}>
                <div className="discovery-message-bubble">
                  <p>{msg.text}</p>
                </div>
              </div>
            ))}
            {latestRun && (
              <div className="discovery-message is-assistant">
                <div className="discovery-message-bubble">
                  <p>
                    <strong>Search status:</strong> {workerStatus}
                    {latestRun.error ? ` — ${latestRun.error}` : ""}
                    {!isWorking && candidates.length > 0 ? ` · ${candidates.length} candidates` : ""}
                  </p>
                </div>
              </div>
            )}
            <div ref={tailRef} />
          </div>
        )}

        {candidates.length > 0 && (
          <div style={{ marginTop: 14, marginBottom: 18 }}>
            <LinkedInCandidatesList
              candidates={candidates}
              loaded={loaded}
              hasFilters={false}
              onOpen={onOpenCandidate ?? (() => {})}
            />
          </div>
        )}
      </section>

      <form
        className="discovery-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void sendPrompt();
        }}
      >
        <textarea
          rows={1}
          value={input}
          placeholder="Describe the candidates you want to source on LinkedIn (role, skills, location, companies)..."
          disabled={sending}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void sendPrompt();
            }
          }}
        />
        <div className="discovery-composer-footer">
          <span>
            {isWorking
              ? workerStatus
              : "LinkedIn candidate search · Up to 25 profiles per run"}
          </span>
          <button
            type="submit"
            className="discovery-send"
            aria-label="Send candidate search"
            disabled={sending || !input.trim()}
          >
            {sending ? (
              <CircleNotch size={18} className="chat-spinner" />
            ) : (
              <ArrowUp size={19} />
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
