import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Briefcase, CaretDown, ChatCircleText, Clock, Globe, ListBullets, MapPin, Sparkle } from "@phosphor-icons/react";
import { api } from "./api";
import { DiscoveryChat } from "./DiscoveryChat";
import {
  buildSearchSummary,
  JobRequirementsPanel,
  RefineSearchDrawer,
  type JobScorecard,
  type SearchChatMessage,
} from "./JobRequirementsPanel";
import { JobDetailsDrawer } from "./MatchRecords";
import { LinkedInCandidatesList } from "./CandidateRecords";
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
type Run = { id: string; search_key?: string; job_id: string; title: string; company: string; status: string; error?: string; created_at: string; params: CandidateSearchParams; diagnostics?: { method?: string; phase?: string; httpStatus?: number; durationMs?: number; returned?: number; validProfiles?: number; openProfiles?: number; emailsFound?: number; phonesFound?: number; contactCompleteProfiles?: number } };
type Result = {
  job_id: string; search_key?: string; source_id: string; title: string; company: string;
  scorecard_revision: number; current_revision: number;
  profile: { name: string; headline: string; location: string; sourceUrl: string; skills: string[] };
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

const statuses: Record<string, string> = {
  queued: "Queued", processing: "Enriching profiles", submitting: "Starting", waiting: "Awaiting results",
  completed: "Completed", failed: "Failed", working: "Working", idle: "Idle",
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
  mode,
  onModeChange,
}: {
  records: JobRecord[];
  saved?: () => Promise<void>;
  onResults?: () => void;
  mode: SearchMode | null;
  onModeChange: (mode: SearchMode | null) => void;
}) {
  const jobs = records.filter(({ kind, data }) =>
    kind === "job" && data.vacancyConfirmed && !data.removedByRecruiter && !data.retiredDiscoveryProvider
  );
  const [selectedJobId, setSelectedJobId] = useState("");
  const [showDetails, setShowDetails] = useState(false);
  const closeJobDetails = useCallback(() => setShowDetails(false), []);
  const [data, setData] = useState<{ runs: Run[]; candidates: Result[]; linkedinSearchEnabled?: boolean; autoSearchAvailable?: boolean; autoSettings?: AutoSettings[] }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const activeJobId = selectedJobId || jobs[0]?.id || "";
  const latestLoad = useRef(0);

  useEffect(() => {
    if (!selectedJobId && jobs.length > 0) {
      setSelectedJobId(jobs[0].id);
    }
  }, [jobs, selectedJobId]);

  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    try {
      const result = await api("/talent-sourcing" + (activeJobId ? "?jobId=" + encodeURIComponent(activeJobId) : ""));
      if (latestLoad.current === request) {
        setData(result);
        setError("");
      }
    } catch (cause) {
      if (latestLoad.current === request) setError((cause as Error).message);
    }
  }, [activeJobId]);
  const activeSettings = data?.autoSettings?.find(item => item.job_id === activeJobId);
  const activeRuns = data?.runs.filter(run => run.job_id === activeJobId) ?? [];
  const activeRun = activeSettings ? activeRuns.find(run => run.search_key === activeSettings.search_key) : activeRuns[0];
  const pollActive = activeRun ? ["queued", "submitting", "waiting", "processing", "working"].includes(activeRun.status) : false;

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, pollActive ? 4000 : 15000);
    return () => {
      window.clearInterval(timer);
      latestLoad.current++;
    };
  }, [load, pollActive]);

  async function retry(run: Run) {
    setBusy(run.id);
    try { await api("/talent-sourcing/" + encodeURIComponent(run.id) + "/retry", "POST", {}); await load(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(""); }
  }

  const selectedJob = jobs.find(job => job.id === activeJobId);
  const settings = data?.autoSettings?.find(item => item.job_id === activeJobId);
  const candidates = data?.candidates.filter(candidate =>
    candidate.job_id === activeJobId && (!settings || candidate.search_key === settings.search_key),
  ) ?? [];
  const selectedRuns = data?.runs.filter(run => run.job_id === activeJobId) ?? [];
  const latestRun = settings ? selectedRuns.find(run => run.search_key === settings.search_key) : selectedRuns[0];
  const isWorking = latestRun ? ["queued", "submitting", "waiting", "processing", "working"].includes(latestRun.status) : false;
  const isCompleted = latestRun?.status === "completed";
  const isFailed = latestRun?.status === "failed";

  const workerStatus = !latestRun ? "Waiting" : isFailed ? "Error" : isWorking
    ? ({ profiles: "Searching profiles", emails: "Finding work emails", phones: "Finding phone numbers" }[latestRun.diagnostics?.phase ?? ""] ?? "Working")
    : "Request activity";
  const recommendedCount = candidates.filter(c => c.assessment.recommended).length;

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
    const recentRuns = data?.runs?.slice(0, 6) ?? [];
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
          {recentRuns.length > 0 ? (
            <ul className="discovery-recent-list">
              {recentRuns.map((item) => (
                <li key={item.id}>
                  <div className="discovery-recent-item">
                    <span className="discovery-recent-copy">
                      <strong>{item.title || "Candidate intake"}</strong>
                      <span>
                        {[item.company, statuses[item.status] ?? item.status, item.diagnostics?.returned != null ? `${item.diagnostics.returned} returned` : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </div>
                  <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>
                </li>
              ))}
            </ul>
          ) : (
            data && <p className="discovery-recent-status muted">No intake logs recorded yet.</p>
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
            setShowDetails(false);
          }}
          onToggleDetails={() => setShowDetails(value => !value)}
          onBack={() => onModeChange(null)}
          completed={isCompleted} onSaved={load} />
      )}

      {showDetails && selectedJob && (
        <JobDetailsDrawer
          job={selectedJob}
          onClose={closeJobDetails}
          id="intake-job-details"
        />
      )}

      {candidates.length > 0 && (
        <section className="intake-candidates-section" aria-labelledby="intake-candidates-title">
          <div className="discovery-api-heading">
            <div>
              <h2 id="intake-candidates-title">Sourced candidates</h2>
            </div>
            <span>{candidates.length} {candidates.length === 1 ? "candidate" : "candidates"}</span>
          </div>
          <div className={"intake-candidates-wrap" + (candidates.length > 4 ? " has-overflow" : "")}>
            <div className="intake-candidates-scroll">
              <LinkedInCandidatesList candidates={candidates} loaded={Boolean(data)} hasFilters={false} />
            </div>
          </div>
        </section>
      )}

      <details className="discovery-api-section" aria-labelledby="intake-api-console-title" open>
        <summary className="discovery-api-heading">
          <span className="discovery-api-title-btn">
            <h2 id="intake-api-console-title">API activity</h2>
            <CaretDown size={18} className="discovery-api-arrow" aria-hidden="true" />
          </span>
        </summary>

        <div className="discovery-console-grid">
          <section className="discovery-terminal discovery-worker-terminal" aria-label="Intake worker API console">
            <header>
              <div>
                <span className="discovery-terminal-dots" aria-hidden="true">
                  <span className="discovery-terminal-dot is-red" />
                  <span className="discovery-terminal-dot is-yellow" />
                  <span className="discovery-terminal-dot is-green" />
                </span>
                <h3>Intake worker</h3>
              </div>
              <span>{workerStatus}</span>
            </header>
            <div className="discovery-terminal-body">
              {!latestRun ? (
                <p className="terminal-empty">
                  {selectedJob ? "No intake run recorded for this job yet." : "Select a confirmed job to inspect intake activity."}
                </p>
              ) : (
                <div className="discovery-log-entry">
                  <div className="discovery-log-meta">
                    <time dateTime={latestRun.created_at}>{new Date(latestRun.created_at).toLocaleTimeString()}</time>{" "}
                    <span className={`discovery-log-kind is-${isFailed ? "error" : isCompleted ? "complete" : "request"}`}>
                      {(statuses[latestRun.status] ?? latestRun.status).toUpperCase()}
                    </span>
                  </div>
                  <pre>{JSON.stringify({
                    job: latestRun.title,
                    company: latestRun.company,
                    status: latestRun.status,
                    ...(latestRun.error ? { error: latestRun.error } : {}),
                    ...(latestRun.diagnostics?.returned != null ? {
                      returned: latestRun.diagnostics.returned,
                      validProfiles: latestRun.diagnostics.validProfiles ?? null,
                      openProfiles: latestRun.diagnostics.openProfiles ?? null,
                    } : {}),
                    ...(latestRun.diagnostics?.phase ? { phase: latestRun.diagnostics.phase } : {}),
                    ...(latestRun.diagnostics?.contactCompleteProfiles != null
                      ? { contactCompleteProfiles: latestRun.diagnostics.contactCompleteProfiles }
                      : {}),
                  }, null, 2)}</pre>
                  {latestRun.error && data?.linkedinSearchEnabled !== false && latestRun.error.startsWith("Mindcase balance is insufficient") && (
                    <button type="button" className="secondary" disabled={busy === latestRun.id} onClick={() => void retry(latestRun)}>
                      Retry search
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>

          <section className="discovery-terminal" aria-label="LinkedIn API console">
            <header>
              <div>
                <span className="discovery-terminal-dots" aria-hidden="true">
                  <span className="discovery-terminal-dot is-red" />
                  <span className="discovery-terminal-dot is-yellow" />
                  <span className="discovery-terminal-dot is-green" />
                </span>
                <h3>LinkedIn</h3>
              </div>
              <span>{latestRun ? "Request activity" : "Waiting"}</span>
            </header>
            <div className="discovery-terminal-body">
              {!latestRun ? (
                <p className="terminal-empty">LinkedIn profile search requests will appear here.</p>
              ) : (
                <div className="discovery-log-entry">
                  <div className="discovery-log-meta">
                    <time dateTime={latestRun.created_at}>{new Date(latestRun.created_at).toLocaleTimeString()}</time>{" "}
                    <span className="discovery-log-kind is-request">REQUEST</span>
                  </div>
                  <pre>{JSON.stringify({
                    ...latestRun.params,
                    ...(latestRun.diagnostics?.httpStatus ? {
                      response: {
                        httpStatus: latestRun.diagnostics.httpStatus,
                        method: latestRun.diagnostics.method,
                        durationMs: latestRun.diagnostics.durationMs,
                      },
                    } : {}),
                  }, null, 2)}</pre>
                </div>
              )}
            </div>
          </section>

          <section className="discovery-terminal" aria-label="Assessment API console">
            <header>
              <div>
                <span className="discovery-terminal-dots" aria-hidden="true">
                  <span className="discovery-terminal-dot is-red" />
                  <span className="discovery-terminal-dot is-yellow" />
                  <span className="discovery-terminal-dot is-green" />
                </span>
                <h3>Assessment</h3>
              </div>
              <span>{candidates.length ? "Request activity" : "Waiting"}</span>
            </header>
            <div className="discovery-terminal-body">
              {!candidates.length ? (
                <p className="terminal-empty">Candidate scorecard assessments will appear here.</p>
              ) : (
                <div className="discovery-log-entry">
                  <div className="discovery-log-meta">
                    <span className="discovery-log-kind is-complete">COMPLETE</span>
                  </div>
                  <pre>{JSON.stringify({
                    jobId: activeJobId,
                    savedCandidates: candidates.length,
                    recommended: recommendedCount,
                    needsAssessment: candidates.length - recommendedCount,
                  }, null, 2)}</pre>
                </div>
              )}
            </div>
          </section>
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
  const notes = [eduText ? `Education: ${eduText}` : "", overviewText].filter(Boolean).join(" · ").slice(0, 400);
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

function AutoIntakeSettings({ job, settings, jobs, activeJobId, showDetails, onJobChange, onToggleDetails, onBack, completed, onSaved }: {
  job: JobRecord;
  settings?: AutoSettings;
  jobs: JobRecord[];
  activeJobId: string;
  showDetails: boolean;
  onJobChange: (jobId: string) => void;
  onToggleDetails: () => void;
  onBack: () => void;
  completed: boolean;
  onSaved: () => Promise<void>;
}) {
  const jdDefaults = extractFromJd(job);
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
  const [aiOpen, setAiOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<SearchChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");
  const jobId = job.id;
  useEffect(() => {
    if (!settings?.filters) return;
    setFilters({
      title: settings.filters.title || jdDefaults.title,
      searchQuery: settings.filters.searchQuery ?? jdDefaults.searchQuery,
      location: settings.filters.location || jdDefaults.location,
      french: settings.filters.french ?? jdDefaults.french,
      language: settings.filters.language || (settings.filters.french ? "French" : jdDefaults.language),
      skills: settings.filters.skills ?? jdDefaults.skills,
      experience: settings.filters.experience ?? jdDefaults.experience,
      notes: settings.filters.notes ?? jdDefaults.notes,
    });
  }, [settings?.search_key]);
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
        });
      }
      await onSaved();
      const reply = typeof result.reply === "string" && result.reply.trim()
        ? result.reply.trim()
        : "Saved updated requirements and search preferences.";
      setChatMessages(prev => [
        ...prev,
        { id: `${Date.now()}-u`, role: "user", text: prompt },
        { id: `${Date.now()}-a`, role: "assistant", text: reply },
      ]);
      setMessage("Updated requirements and search preferences.");
      return true;
    } catch (cause) {
      setChatError(cause instanceof Error ? cause.message : "Could not update search settings with AI.");
      return false;
    } finally {
      setChatBusy(false);
    }
  }

  async function save(nextEnabled: boolean, nextFilters: AutoFilters) {
    const previousEnabled = settings?.enabled ?? false;
    setBusy(true);
    setMessage("");
    setSaveError("");
    setFilters(nextFilters);
    if (nextEnabled !== enabled) setOptimisticEnabled(nextEnabled);
    const lang = (nextFilters.language ?? "").trim();
    const isFrench = Boolean(nextFilters.french || /\bfrench\b/i.test(lang));
    try {
      const savedResp: { linkedinSearchEnabled?: boolean; runQueued?: boolean } = await api(
        "/talent-sourcing/jobs/" + encodeURIComponent(job.id) + "/auto",
        "PUT",
        {
          title: nextFilters.title.trim().slice(0, 100),
          searchQuery: (nextFilters.searchQuery ?? "").trim().slice(0, 4000),
          location: nextFilters.location.trim().slice(0, 100),
          french: isFrench,
          language: lang.slice(0, 60),
          skills: (nextFilters.skills ?? "").trim().slice(0, 300),
          experience: (nextFilters.experience ?? "").trim().slice(0, 200),
          notes: (nextFilters.notes ?? "").trim().slice(0, 1500),
          enabled: nextEnabled,
        },
      );
      await onSaved();
      if (nextEnabled && savedResp.linkedinSearchEnabled === false) {
        setSaveError("Auto intake saved, but live LinkedIn API search is paused on the server.");
      } else {
        setMessage(
          nextEnabled !== previousEnabled
            ? (nextEnabled ? "Auto intake is on. Searching profiles and checking contact details…" : "Auto intake is off.")
            : "Search filters saved.",
        );
      }
    } catch (cause) {
      setOptimisticEnabled(null);
      setSaveError((cause as Error).message);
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

    const nextFilters: AutoFilters = { ...filters, [field]: normalized };
    if (field === "language") nextFilters.french = /\bfrench\b/i.test(normalized);
    void save(enabled, nextFilters);
  }

  const activeLanguage = (filters.language ?? "").trim() || (filters.french ? "French" : "");
  const activeExperience = (filters.experience ?? "").trim();

  const targetingBar = (
    <div className="intake-targeting-bar" role="group" aria-label="Candidate search filters">
      <label className="intake-filter-input intake-filter-search-query">
        <span>Search query</span>
        <input
          type="text"
          aria-label="Search query override"
          value={filters.searchQuery ?? ""}
          maxLength={4000}
          placeholder="Auto from job details"
          disabled={busy}
          onFocus={() => { targetingValueAtFocus.current.searchQuery = filters.searchQuery ?? ""; }}
          onChange={event => updateTargetingField("searchQuery", event.target.value)}
          onBlur={event => saveTargetingField("searchQuery", event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
      </label>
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
      <small className="intake-target-hint">Defaults come from the job description. Edits save when you leave a field.</small>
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
      <button
        type="button"
        className="secondary"
        aria-expanded={showDetails}
        aria-controls="intake-job-details"
        onClick={onToggleDetails}
      >
        Job details
      </button>
      <div className="intake-control-actions">
        <details className="intake-preferences-dropdown">
          <summary>
            <span>Search preferences</span>
            <CaretDown size={15} aria-hidden="true" />
          </summary>
          <div className="intake-preferences-menu">
            {scorecardError ? <p role="alert">{scorecardError}</p> : (
              <JobRequirementsPanel
                job={job}
                jobId={jobId}
                scorecard={scorecard}
                targetingBar={targetingBar}
                searchFocus={filters.notes ?? ""}
                onSaved={updated => {
                  setScorecard(updated);
                  if (enabled) void save(true, filters);
                  else void onSaved();
                }}
              />
            )}
          </div>
        </details>
        <button
          type="button"
          className="secondary intake-ai-icon-btn"
          aria-label="Refine search with AI"
          title="Refine search with AI"
          onClick={() => setAiOpen(true)}
        >
          <Sparkle size={16} weight="fill" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={"discovery-auto-toggle" + (enabled ? " enabled" : "")}
          role="switch"
          aria-label="Automatic candidate intake"
          aria-checked={enabled}
          disabled={busy || (!enabled && !valid)}
          onClick={() => void save(!enabled, filters)}
        >
          <span className="discovery-auto-track" aria-hidden="true"><span /></span>
          <span>{enabled ? "Auto On" : "Auto Off"}</span>
        </button>
      </div>
    </div>

    {completed && <p className="muted">This search is complete. Edit criteria or filters to queue a new search while automatic intake is on.</p>}
    <p className="intake-contact-requirement">
      Auto intake keeps only LinkedIn profiles with both a work email and an international phone number.
      Phone lookups run only for profiles with a work email. Mindcase charges separately: US$0.004 per profile, US$0.025 per email, US$0.25 per phone number, plus US$0.05 per search page.
      If all 25 profiles return both contacts, that is about US$7.03 for one search.
    </p>
    {saveError && <p className="error" role="alert">{saveError}</p>}
    {message && <p className="muted" role="status">{message}</p>}

    <RefineSearchDrawer
      open={aiOpen}
      onClose={() => setAiOpen(false)}
      jobTitle={[job.data.title || "Untitled job", job.data.company].filter(Boolean).join(" · ")}
      searchSummary={drawerSummaryParts.join(" · ")}
      messages={chatMessages}
      busy={chatBusy}
      error={chatError}
      onClearError={() => setChatError("")}
      onSend={handleAiSend}
    />
  </section>;
}

export function LinkedInEvidence({ checks }: { checks: Result["assessment"]["checks"] }) {
  const withEvidence = checks.filter(check => check.verdict === "supported" || check.verdict === "partial");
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
              <div className="agent-citation-meta">
                <a href={reference.url} target="_blank" rel="noreferrer">{reference.section}</a>
              </div>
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
