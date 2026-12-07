import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowClockwise, ArrowLeft, ArrowRight, Briefcase, CaretDown, CaretUp, ChatCircleText, Check, Clock, Code, Copy, DeviceMobile, EnvelopeSimple, Globe, Info, ListBullets, MapPin, PencilSimple, SlidersHorizontal, Sparkle, TerminalWindow, X } from "@phosphor-icons/react";
import { api } from "./api";
import { DiscoveryChat } from "./DiscoveryChat";
import {
  buildSearchSummary,
  JobRequirementsPanel,
  type JobScorecard,
  type SearchChatMessage,
} from "./JobRequirementsPanel";
import { JobDetailsDrawer } from "./MatchRecords";
import { LinkedInCandidatesList } from "./CandidateRecords";
import { PersonInitialsAvatar } from "./AgentAvatar";
import type { SearchMode } from "./workspace-routes";
import "./discovery-chat.css";
import "./talent-sourcing.css";

type JobRecord = {
  id: string;
  kind: string;
  data: {
    title?: string;
    company?: string;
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
  id: string; search_key?: string; job_id: string; title: string; company: string; status: string;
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
  { id: "auto", label: "Auto", description: "View automatic candidate intake and API activity.", icon: Clock },
  { id: "chat", label: "Chat", description: "Describe the candidates you want to find.", icon: ChatCircleText },
  { id: "preloaded", label: "Pre-loaded", description: "Choose or edit a saved search prompt.", icon: ListBullets },
] as const;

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
    kind === "job" && data.vacancyConfirmed && !data.removedByRecruiter && !data.retiredDiscoveryProvider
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
  const pollActive = activeRun ? ["queued", "submitting", "waiting", "processing", "working"].includes(activeRun.status) : false;
  const targetBatchSearchKey = (showRunLogs || pollActive) ? (activeRun?.search_key ?? null) : null;

  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    try {
      const params = new URLSearchParams();
      if (activeJobId) params.set("jobId", activeJobId);
      if (targetBatchSearchKey) {
        params.set("searchKey", targetBatchSearchKey);
      } else {
        params.set("includeCandidates", "0");
      }
      const query = params.toString();
      const result = await api("/talent-sourcing" + (query ? "?" + query : ""));
      if (latestLoad.current === request) {
        setData(result);
        setError("");
      }
    } catch (cause) {
      if (latestLoad.current === request) setError((cause as Error).message);
    }
  }, [activeJobId, targetBatchSearchKey]);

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
      <DiscoveryChat
        api={api}
        saved={saved ?? (async () => {})}
        records={records as any}
        onResults={onResults ?? (() => {})}
        routedMode={mode}
        onModeChange={onModeChange}
        scope="intake"
      />
    );
  }

  if (mode === null) {
    const recentCandidates = (data?.candidates ?? []).slice(0, 5);
    return (
      <div className="discovery-chat-page">
        <div className="discovery-mode-grid" role="group" aria-label="Candidate intake options">
          {intakeModes.map(({ id, label, description, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className="discovery-mode-card"
              onClick={() => onModeChange(id)}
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
        <section className="panel discovery-recent-jobs" aria-labelledby="intake-recent-logs-title">
          <div className="section-heading">
            <div className="discovery-recent-heading-title">
              <h2 id="intake-recent-logs-title">Recently sourced logs</h2>
              {!data && !error && (
                <span className="discovery-recent-inline-loading muted" role="status">
                  <span aria-hidden="true">·</span>
                  <span>Loading</span>
                </span>
              )}
            </div>
            {onResults && (
              <button type="button" className="secondary" onClick={onResults}>View Results</button>
            )}
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          {recentCandidates.length > 0 ? (
            <ul className="discovery-recent-list">
              {recentCandidates.map((item) => {
                const skills = item.profile.skills ?? [];
                const skillsLine = [
                  ...skills.slice(0, 3),
                  skills.length > 3 ? `+${skills.length - 3} more` : "",
                ].filter(Boolean).join(" · ") || item.profile.headline;
                const timestamp = item.updated_at || item.created_at;
                const parsedTime = timestamp ? Date.parse(timestamp) : NaN;
                return (
                  <li key={`${item.job_id}:${item.source_id}`}>
                    <div className="discovery-recent-lead">
                      <PersonInitialsAvatar
                        name={item.profile.name}
                        photoUrl={item.profile.photoUrl}
                        openToWork={item.profile.openToWork}
                        className="intake-recent-avatar"
                      />
                      <div>
                        <strong>{item.profile.name}</strong>
                        {skillsLine && <p>{skillsLine}</p>}
                      </div>
                    </div>
                    <div className="discovery-recent-meta">
                      {Number.isFinite(parsedTime) && (
                        <time dateTime={timestamp}>
                          {new Intl.DateTimeFormat("en-SG", { dateStyle: "medium", timeStyle: "short" }).format(parsedTime)}
                        </time>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            data && <p className="discovery-recent-status muted">No sourced candidates recorded yet.</p>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="discovery-chat-shell">
      {error && <p className="error" role="alert">{error}</p>}
      {selectedJob && (
        <AutoIntakeSettings key={activeJobId}
          job={selectedJob} settings={settings} jobs={jobs}
          activeJobId={activeJobId}
          showDetails={showDetails}
          onJobChange={jobId => {
            setSelectedJobId(jobId);
            setSelectedBatchId("");
            setShowRunLogs(false);
            setShowDetails(false);
          }}
          onToggleDetails={() => {
            if (onOpenJobDetails && selectedJob) {
              setShowDetails(false);
              onOpenJobDetails(selectedJob);
            } else {
              setShowDetails(value => !value);
            }
          }}
          onBack={() => onModeChange(null)}
          onSaved={(startedRunId) => {
            if (startedRunId) {
              setSelectedBatchId(startedRunId);
              setShowRunLogs(true);
            }
            void saved?.();
            return load();
          }}
          canStartNewSearch={Boolean(settings?.enabled && !isWorking && data?.linkedinSearchEnabled !== false)} />
      )}

      {showDetails && selectedJob && (
        <JobDetailsDrawer
          job={selectedJob}
          onClose={closeJobDetails}
          id="intake-job-details"
        />
      )}

      {(candidates.length > 0 || selectedRuns.length > 0) && (
        <details className="discovery-api-section" aria-labelledby="intake-batch-title">
          <summary className="discovery-api-heading">
            <span className="discovery-api-title-btn">
              <h2 id="intake-batch-title">Batch</h2>
              <CaretDown size={18} className="discovery-api-arrow" aria-hidden="true" />
            </span>
            <span
              className="intake-batch-controls"
              onClick={(event) => event.stopPropagation()}
            >
              {selectedRuns.length > 0 && (
                <span className="intake-batch-select-wrap">
                  <select
                    className="intake-batch-select"
                    aria-label="Select batch"
                    value={showRunLogs ? (latestRun?.id ?? "") : ""}
                    onChange={(event) => {
                      const nextId = event.target.value;
                      setSelectedBatchId(nextId);
                      setShowRunLogs(Boolean(nextId));
                    }}
                  >
                    {!showRunLogs && <option value="">Select batch…</option>}
                    {selectedRuns.map((run, index) => {
                      const batchNumber = selectedRuns.length - index;
                      const batchCount = (run.search_key ? data?.batchCounts?.[run.search_key] : undefined) ?? data?.candidates.filter(
                        candidate => candidate.job_id === activeJobId && candidate.search_key === run.search_key,
                      ).length ?? 0;
                      return (
                        <option key={run.id} value={run.id}>
                          Batch {batchNumber} · {new Date(run.created_at).toLocaleDateString()} ({batchCount})
                        </option>
                      );
                    })}
                  </select>
                  <CaretDown size={14} weight="bold" className="intake-batch-select-caret" aria-hidden="true" />
                </span>
              )}
              {latestRun && (
                <button
                  type="button"
                  className="secondary"
                  onClick={openBatchLogs}
                >
                  <TerminalWindow size={15} aria-hidden="true" />
                  <span>Logs</span>
                </button>
              )}
            </span>
          </summary>
          <LinkedInCandidatesList candidates={candidates} loaded={Boolean(data)} hasFilters={false} onOpen={onOpenCandidate} />
        </details>
      )}

      <details
        ref={apiSectionRef}
        className="discovery-api-section"
        aria-labelledby="intake-api-console-title"
        open={apiOpen}
        onToggle={(event) => setApiOpen(event.currentTarget.open)}
      >
        <summary className="discovery-api-heading">
          <span className="discovery-api-title-btn">
            <h2 id="intake-api-console-title">API activity</h2>
            <CaretDown size={18} className="discovery-api-arrow" aria-hidden="true" />
          </span>
          <button
            type="button"
            className="icon-button"
            aria-label="Refresh terminal logs"
            title="Refresh terminal logs"
            disabled={refreshingLogs}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              void refreshLogs();
            }}
          >
            <ArrowClockwise size={18} aria-hidden="true" />
          </button>
        </summary>

        <div className="discovery-console-grid">
          <section className="discovery-terminal discovery-worker-terminal" aria-label="Auto intake activity">
            <header>
              <div>
                <span className="discovery-terminal-dots" aria-hidden="true">
                  <span className="discovery-terminal-dot is-red" />
                  <span className="discovery-terminal-dot is-yellow" />
                  <span className="discovery-terminal-dot is-green" />
                </span>
                <h3>Auto intake</h3>
              </div>
              <div className="intake-terminal-header-actions">
                <span>{latestRun ? workerStatus : settings?.enabled ? "Waiting" : "Off"}</span>
                <TerminalCopyButton
                  text={
                    !latestRun
                      ? (settings?.enabled ? "Waiting for a search to be queued." : "Auto intake is off.")
                      : [
                          isFailed
                            ? "Intake failed."
                            : isCompleted
                              ? "Intake completed."
                              : latestRun.status === "queued"
                                ? "Search queued. Waiting for the worker to submit it to Mindcase."
                                : "Intake is in progress.",
                          latestRun.error ?? "",
                          latestRun.diagnostics?.profileOnly ? "Profile-only search. Email and phone lookups are skipped." : "",
                        ].filter(Boolean).join("\n")
                  }
                  label="Auto intake log"
                />
              </div>
            </header>
            <div className="discovery-terminal-body intake-api-body">
              {!latestRun ? <p className="terminal-empty">{settings?.enabled ? "Waiting for a search to be queued." : "Auto intake is off."}</p> : (
                <div className="discovery-log-entry">
                  <p role="status">{isFailed ? "Intake failed." : isCompleted ? "Intake completed."
                    : latestRun.status === "queued" ? "Search queued. Waiting for the worker to submit it to Mindcase." : "Intake is in progress."}</p>
                  {latestRun.error && <p className="error">{latestRun.error}</p>}
                  {latestRun.diagnostics?.profileOnly && <p>Profile-only search. Email and phone lookups are skipped.</p>}
                  {latestRun.error && data?.linkedinSearchEnabled !== false && latestRun.error.startsWith("Mindcase balance is insufficient") && (
                    <button type="button" className="secondary" disabled={busy === latestRun.id} onClick={() => void runAction(latestRun, "retry")}>
                      {latestRun.diagnostics?.manualPhoneRequested ? "Retry phone lookup" : "Retry search"}
                    </button>
                  )}
                  {data?.manualPhoneLookupAvailable && isCompleted && latestRun.email_lookup_done && !latestRun.phone_lookup_done && (
                    <>
                      <p>Look up phone numbers for profiles without an email or phone. Mindcase charges per number found.</p>
                      <button type="button" className="secondary" disabled={busy === latestRun.id || data.linkedinSearchEnabled === false}
                        onClick={() => void runAction(latestRun, "phones")}>
                        {busy === latestRun.id ? "Starting phone lookup…" : "Run phone lookup"}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          </section>
          {latestRun && <IntakeApiActivity key={latestRun.id} run={latestRun} />}
        </div>
      </details>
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

function AutoIntakeSettings({ job, settings, jobs, activeJobId, showDetails, onJobChange, onToggleDetails, onBack, onSaved, canStartNewSearch }: {
  job: JobRecord;
  settings?: AutoSettings;
  jobs: JobRecord[];
  activeJobId: string;
  showDetails: boolean;
  onJobChange: (jobId: string) => void;
  onToggleDetails: () => void;
  onBack: () => void;
  onSaved: (startedRunId?: string) => Promise<void>;
  canStartNewSearch: boolean;
}) {
  const jdDefaults = extractFromJd(job);
  const [emailChoice, setEmailChoice] = useState<boolean>();
  const [includeMobile, setIncludeMobile] = useState(false);
  const includeWorkEmail = emailChoice ?? false;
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
  const [scorecardError, setScorecardError] = useState("");
  const [chatMessages, setChatMessages] = useState<SearchChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");
  const jobId = job.id;
  useEffect(() => {
    let active = true;
    api("/talent-sourcing/jobs/" + encodeURIComponent(jobId) + "/auto/suggestions", "POST")
      .then(({ filters }) => { if (active) setSuggestions(filters); })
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
    api("/jobs/" + encodeURIComponent(jobId) + "/match-scorecard")
      .then((updated: JobScorecard) => { if (active) setScorecard(updated); })
      .catch((cause: Error) => { if (active) setScorecardError(cause.message); });
    return () => { active = false; };
  }, [jobId]);
  const enabled = optimisticEnabled ?? (settings?.enabled ?? false);
  const valid = Boolean(filters.title.trim());
  const [targetsOpen, setTargetsOpen] = useState(false);
  const [targetsChatInput, setTargetsChatInput] = useState("");
  const [chatExpanded, setChatExpanded] = useState(false);
  const [schemaEditing, setSchemaEditing] = useState(false);
  const [schemaDraft, setSchemaDraft] = useState("");
  const [schemaCopied, setSchemaCopied] = useState(false);
  const targetsDrawer = useRef<HTMLDialogElement>(null);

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
      ...(start ? { includeEmail: includeWorkEmail, includeMobile } : {}),
    };
  }

  async function viewSchema() {
    if (schemaPreview) {
      setSchemaPreview(null);
      return;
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
      if (savedResp.runQueued && start) {
        setEmailChoice(undefined);
        setIncludeMobile(false);
      }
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

  return <section className="panel intake-search-settings" aria-label="Candidate intake controls">
    <div className="intake-control-row">
      <button
        type="button"
        className="discovery-header-icon-btn"
        aria-label="Back to options"
        title="Back to options"
        onClick={onBack}
      >
        <ArrowLeft size={18} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="discovery-header-icon-btn"
        aria-label="Job details"
        title="Job details"
        aria-expanded={showDetails}
        aria-controls="intake-job-details"
        onClick={onToggleDetails}
      >
        <Info size={18} aria-hidden="true" />
      </button>
      <div className="agent-match-job-selector-wrap intake-job-selector">
        <select
          aria-label="Confirmed job"
          value={activeJobId}
          onChange={event => onJobChange(event.target.value)}
        >
          {jobs.length ? jobs.map(jobOption => (
            <option key={jobOption.id} value={jobOption.id}>
              {[jobOption.data.title || "Untitled job", jobOption.data.company].filter(Boolean).join(" · ")}
            </option>
          )) : <option value="">No confirmed jobs yet</option>}
        </select>
        <CaretDown size={14} weight="bold" className="agent-match-job-selector-caret" aria-hidden="true" />
      </div>
      <div className="intake-control-actions">
        <button
          type="button"
          className="secondary intake-preferences-btn"
          aria-haspopup="dialog"
          aria-expanded={targetsOpen}
          aria-controls="intake-preferences-drawer"
          onClick={() => {
            targetsDrawer.current?.showModal();
            setTargetsOpen(true);
          }}
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span>Targets</span>
        </button>
        <button
          type="button"
          className={"discovery-auto-toggle" + (enabled ? " enabled" : "")}
          role="switch"
          aria-label="Automatic candidate intake"
          aria-checked={enabled}
          disabled={busy || (!enabled && (!valid || loadingSuggestions))}
          onClick={() => void save(!enabled, filters, !enabled)}
        >
          <span className="discovery-auto-track" aria-hidden="true"><span /></span>
          <span>{enabled ? "Auto On" : "Auto Off"}</span>
        </button>
        {canStartNewSearch && (
          <button type="button" className="secondary" disabled={busy || !valid || loadingSuggestions}
            onClick={() => void save(true, filters, true)}>Run new search</button>
        )}
      </div>
    </div>

    <dialog
      id="intake-preferences-drawer"
      ref={targetsDrawer}
      className={"intake-preferences-drawer" + (chatExpanded ? " has-expanded-chat" : "")}
      aria-labelledby="intake-preferences-title"
      onClose={() => { setTargetsOpen(false); setSchemaPreview(null); setSchemaError(""); }}
      onClick={event => {
        if (event.target === event.currentTarget) targetsDrawer.current?.close();
      }}
    >
      <header className="intake-preferences-header">
        <div>
          <h2 id="intake-preferences-title">Targets</h2>
          <p>{job.data.title || "Untitled job"}</p>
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
        </div>
      </header>
      <div className="intake-preferences-body">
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
        {targetsOpen && !loadingSuggestions && !schemaPreview && (
          <>
            {scorecard && !scorecardError && (
              <div className="agent-search-summary">
                <span className="agent-search-section-label">Candidate search summary</span>
                <p>{buildSearchSummary(job, scorecard, filters.notes ?? "")}</p>
              </div>
            )}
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
            <section className="intake-preferences-section" aria-labelledby="intake-contact-search-title">
              <h3 id="intake-contact-search-title">Contact lookup</h3>
              <div className="intake-contact-buttons" role="group" aria-label="Contact lookup options">
                <button type="button" className="secondary" aria-pressed={includeWorkEmail} disabled={busy}
                  onClick={() => setEmailChoice(!includeWorkEmail)}>
                  <EnvelopeSimple size={18} aria-hidden="true" />
                  <span>Email search</span>
                  <span className="intake-contact-state" aria-hidden="true">{includeWorkEmail ? "On" : "Off"}</span>
                </button>
                <button type="button" className="secondary" aria-pressed={includeMobile} disabled={busy}
                  onClick={() => setIncludeMobile(on => !on)}>
                  <DeviceMobile size={18} aria-hidden="true" />
                  <span>Mobile search</span>
                  <span className="intake-contact-state" aria-hidden="true">{includeMobile ? "On" : "Off"}</span>
                </button>
              </div>
              {includeWorkEmail && includeMobile && <p className="muted">Mobile search checks profiles that still have no work email.</p>}
            </section>
            <section className="intake-preferences-section" aria-labelledby="intake-requirements-title">
              <h3 id="intake-requirements-title">Job requirements</h3>
              {scorecardError ? <p role="alert">{scorecardError}</p> : (
                <JobRequirementsPanel
                  job={job}
                  jobId={jobId}
                  scorecard={scorecard}
                  searchFocus={filters.notes ?? ""}
                  showSearchSummary={false}
                  onSaved={updated => {
                    setScorecard(updated);
                    if (enabled) void save(true, filters);
                    else void onSaved();
                  }}
                />
              )}
            </section>
            {saveError && <p className="error" role="alert">{saveError}</p>}
            {message && <p className="muted" role="status">{message}</p>}
            {!chatExpanded && chatError && <p className="error" role="alert">{chatError}</p>}
            {!chatExpanded && chatMessages.length > 0 && (
              <section className="intake-preferences-chat-log" aria-label="AI preference updates">
                {chatMessages.slice(-4).map((entry) => (
                  <div key={entry.id} className={`intake-preferences-chat-msg is-${entry.role}`}>
                    <strong>{entry.role === "user" ? "You" : "AI"}</strong>
                    <span>{entry.text}</span>
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </div>
      {chatExpanded && (
        <section className="intake-preferences-chat-expanded" aria-label="AI preferences chat">
          <div className="intake-preferences-chat-expanded-head">
            <span>
              <Sparkle size={14} weight="fill" aria-hidden="true" /> AI Assistant
            </span>
            <button
              type="button"
              className="icon-button"
              aria-label="Collapse AI chat"
              onClick={() => setChatExpanded(false)}
            >
              <CaretDown size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="intake-preferences-chat-expanded-body" role="log" aria-label="AI conversation">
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
        </section>
      )}
      <footer className="intake-preferences-footer">
        <button
          type="button"
          className="icon-button intake-preferences-chat-toggle"
          aria-expanded={chatExpanded}
          aria-label={chatExpanded ? "Collapse AI chat" : "Expand AI chat"}
          title={chatExpanded ? "Collapse AI chat" : "Expand AI chat"}
          onClick={() => setChatExpanded((open) => !open)}
        >
          {chatExpanded ? <CaretDown size={16} aria-hidden="true" /> : <CaretUp size={16} aria-hidden="true" />}
        </button>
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
            placeholder="Ask AI to update preferences (e.g. only Singapore candidates)…"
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
        <button type="button" className="secondary" onClick={() => targetsDrawer.current?.close()}>Done</button>
      </footer>
    </dialog>
    {!targetsOpen && saveError && <p className="error" role="alert">{saveError}</p>}
    {!targetsOpen && message && <p className="muted" role="status">{message}</p>}
  </section>;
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
