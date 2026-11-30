import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Briefcase, CaretDown, ChatCircleText, Clock, Globe, ListBullets, MapPin } from "@phosphor-icons/react";
import { api } from "./api";
import { DiscoveryChat } from "./DiscoveryChat";
import { JobRequirementsPanel, type JobScorecard } from "./JobRequirementsPanel";
import { JobDetails } from "./MatchRecords";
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
    level?: string;
    education?: string;
    description?: string;
    vacancyConfirmed?: boolean;
    removedByRecruiter?: boolean;
    retiredDiscoveryProvider?: boolean;
  };
};
type AutoFilters = {
  title: string;
  location: string;
  french: boolean;
  language?: string;
  skills?: string;
  experience?: string;
  notes?: string;
};
type AutoSettings = { job_id: string; filters: AutoFilters; enabled: boolean; search_key: string };
type Run = { id: string; search_key?: string; job_id: string; title: string; company: string; status: string; error?: string; created_at: string; params: { currentJobTitles: string[]; locations: string[]; maxProfiles: number; searchQuery?: "French" }; diagnostics?: { method?: string; httpStatus?: number; durationMs?: number; returned?: number; validProfiles?: number; openProfiles?: number } };
type Result = {
  job_id: string; search_key?: string; source_id: string; title: string; company: string;
  scorecard_revision: number; current_revision: number;
  profile: { name: string; headline: string; location: string; sourceUrl: string; skills: string[] };
  assessment: {
    recommended: boolean;
    coverage: { required: number; supportedRequired: number; preferred: number; supportedPreferred: number };
    checks: { criterion: string; priority?: "must" | "nice"; verdict: string; reason?: string; references: { section: string; text: string; url: string }[] }[];
  };
};

const statuses: Record<string, string> = {
  queued: "Queued", processing: "Processing profiles", submitting: "Starting", waiting: "Awaiting results",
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
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, 15000);
    return () => {
      window.clearInterval(timer);
      latestLoad.current++;
    };
  }, [load]);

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

  const workerStatus = !latestRun ? "Waiting" : isFailed ? "Error" : isWorking ? "Working" : "Request activity";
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
      <div className="discovery-conversation-header">
        <div>
          <Clock size={21} aria-hidden="true" />
          <h2>Auto intake</h2>
        </div>
        <div className="discovery-conversation-actions">
          <button
            type="button"
            className="discovery-header-icon-btn"
            aria-label="Back to options"
            title="Back to options"
            onClick={() => onModeChange(null)}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      <div className="agent-match-job-controls">
        <div className="agent-match-job-selector-wrap">
          <select
            aria-label="Confirmed job"
            value={activeJobId}
            onChange={event => {
              setSelectedJobId(event.target.value);
              setShowDetails(false);
            }}
          >
            {jobs.length ? jobs.map(job => (
              <option key={job.id} value={job.id}>
                {[job.data.title || "Untitled job", job.data.company].filter(Boolean).join(" · ")}
              </option>
            )) : <option value="">No confirmed jobs yet</option>}
          </select>
          <CaretDown size={14} weight="bold" className="agent-match-job-selector-caret" aria-hidden="true" />
        </div>
        <button
          type="button"
          className="secondary"
          aria-expanded={showDetails}
          disabled={!selectedJob}
          onClick={() => setShowDetails(v => !v)}
        >
          Job details
        </button>
      </div>
      {selectedJob && (
        <AutoIntakeSettings key={activeJobId + ":" + (settings?.search_key ?? "")}
          job={selectedJob} settings={settings}
          completed={isCompleted} onSaved={load} />
      )}

      {showDetails && selectedJob && <JobDetails job={selectedJob} />}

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

      <section className="discovery-api-section" aria-labelledby="intake-api-console-title">
        <div className="discovery-api-heading">
          <div>
            <h2 id="intake-api-console-title">API activity</h2>
          </div>
        </div>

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
                    currentJobTitles: latestRun.params.currentJobTitles,
                    searchQuery: latestRun.params.searchQuery,
                    locations: latestRun.params.locations,
                    maxProfiles: latestRun.params.maxProfiles,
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
      </section>
    </div>
  );
}

const LANGUAGE_OPTIONS = ["Any", "English", "French", "Mandarin", "Malay", "Tamil", "Japanese", "Korean", "German", "Spanish"];

function extractFromJd(job: JobRecord): AutoFilters {
  const d = job.data ?? {};
  const desc = d.description ?? "";
  const title = (d.title ?? "").replace(/^JD[ _:-]+/i, "").replace(/\s+-\s+P\d+$/i, "").trim() || "Candidate";
  const rawLocation = (d.location ?? "").trim();
  const location = rawLocation && !/^varies\b/i.test(rawLocation) ? rawLocation : "Singapore";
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
  const french = /\bfrench\b/i.test(desc);
  return {
    title,
    location,
    french,
    language: french ? "French" : "",
    skills,
    experience,
    notes,
  };
}

const LOCATION_PRESETS = ["Singapore", "Remote", "Malaysia", "India", "United States", "United Kingdom"] as const;
const EXPERIENCE_PRESETS = ["Any", "1+ years", "3+ years", "5+ years", "7+ years", "10+ years"] as const;

function AutoIntakeSettings({ job, settings, completed, onSaved }: {
  job: JobRecord;
  settings?: AutoSettings;
  completed: boolean;
  onSaved: () => Promise<void>;
}) {
  const jdDefaults = extractFromJd(job);
  const [filters, setFilters] = useState<AutoFilters>(() => ({
    title: settings?.filters?.title || jdDefaults.title,
    location: settings?.filters?.location || jdDefaults.location,
    french: settings?.filters?.french ?? jdDefaults.french,
    language: settings?.filters?.language || (settings?.filters?.french ? "French" : jdDefaults.language),
    skills: settings?.filters?.skills || jdDefaults.skills,
    experience: settings?.filters?.experience || jdDefaults.experience,
    notes: settings?.filters?.notes || jdDefaults.notes,
  }));
  const [openMenu, setOpenMenu] = useState<"location" | "experience" | "language" | null>(null);
  const [customLocation, setCustomLocation] = useState(filters.location);
  const [customExperience, setCustomExperience] = useState(filters.experience ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [scorecard, setScorecard] = useState<JobScorecard | null>(null);
  const [scorecardError, setScorecardError] = useState("");
  const jobId = job.id;
  useEffect(() => {
    let active = true;
    api("/jobs/" + encodeURIComponent(jobId) + "/match-scorecard")
      .then((updated: JobScorecard) => { if (active) setScorecard(updated); })
      .catch((cause: Error) => { if (active) setScorecardError(cause.message); });
    return () => { active = false; };
  }, [jobId]);
  const enabled = settings?.enabled ?? false;
  const valid = Boolean(filters.title.trim() && filters.location.trim());

  async function save(nextEnabled: boolean, nextFilters: AutoFilters) {
    setBusy(true);
    setMessage("");
    setFilters(nextFilters);
    const lang = (nextFilters.language ?? "").trim();
    const isFrench = Boolean(nextFilters.french || /\bfrench\b/i.test(lang));
    try {
      await api("/talent-sourcing/jobs/" + encodeURIComponent(job.id) + "/auto", "PUT", {
        title: nextFilters.title.trim(),
        location: nextFilters.location.trim(),
        french: isFrench,
        language: lang,
        skills: (nextFilters.skills ?? "").trim(),
        experience: (nextFilters.experience ?? "").trim(),
        notes: (nextFilters.notes ?? "").trim(),
        enabled: nextEnabled,
      });
      await onSaved();
      setMessage(nextEnabled !== enabled ? (nextEnabled ? "Auto intake is on." : "Auto intake is off.") : "Search filters saved.");
    } catch (cause) { setMessage((cause as Error).message); }
    finally { setBusy(false); }
  }

  const activeLanguage = (filters.language ?? "").trim() || (filters.french ? "French" : "");
  const activeExperience = (filters.experience ?? "").trim();

  const targetingBar = (
    <div className="intake-targeting-bar" role="group" aria-label="Candidate search filters">
      <div className="intake-target-wrap">
        <button
          type="button"
          className="secondary intake-target-btn"
          aria-expanded={openMenu === "location"}
          disabled={busy}
          onClick={() => {
            setCustomLocation(filters.location);
            setOpenMenu(v => v === "location" ? null : "location");
          }}
        >
          <MapPin size={14} aria-hidden="true" />
          <span>Location: {filters.location || "Any"}</span>
          <CaretDown size={13} aria-hidden="true" />
        </button>
        {openMenu === "location" && (
          <div className="intake-lang-menu intake-target-menu" role="dialog" aria-label="Location filter">
            {LOCATION_PRESETS.map(option => {
              const selected = filters.location.trim().toLowerCase() === option.toLowerCase();
              return (
                <button
                  key={option}
                  type="button"
                  className={selected ? "is-selected" : ""}
                  onClick={() => {
                    setOpenMenu(null);
                    void save(enabled, { ...filters, location: option });
                  }}
                >
                  {option}
                </button>
              );
            })}
            <form
              className="intake-target-custom"
              onSubmit={event => {
                event.preventDefault();
                const value = customLocation.trim();
                if (!value) return;
                setOpenMenu(null);
                void save(enabled, { ...filters, location: value });
              }}
            >
              <input
                type="text"
                value={customLocation}
                maxLength={100}
                placeholder="Custom location…"
                aria-label="Custom location"
                onChange={event => setCustomLocation(event.target.value)}
              />
              <button type="submit" className="primary" disabled={!customLocation.trim()}>Apply</button>
            </form>
          </div>
        )}
      </div>

      <div className="intake-target-wrap">
        <button
          type="button"
          className={activeExperience ? "primary intake-target-btn" : "secondary intake-target-btn"}
          aria-expanded={openMenu === "experience"}
          disabled={busy}
          onClick={() => {
            setCustomExperience(activeExperience);
            setOpenMenu(v => v === "experience" ? null : "experience");
          }}
        >
          <Briefcase size={14} aria-hidden="true" />
          <span>Experience: {activeExperience || "Any"}</span>
          <CaretDown size={13} aria-hidden="true" />
        </button>
        {openMenu === "experience" && (
          <div className="intake-lang-menu intake-target-menu" role="dialog" aria-label="Experience filter">
            {EXPERIENCE_PRESETS.map(option => {
              const value = option === "Any" ? "" : option;
              const selected = activeExperience.toLowerCase() === value.toLowerCase();
              return (
                <button
                  key={option}
                  type="button"
                  className={selected ? "is-selected" : ""}
                  onClick={() => {
                    setOpenMenu(null);
                    void save(enabled, { ...filters, experience: value });
                  }}
                >
                  {option}
                </button>
              );
            })}
            <form
              className="intake-target-custom"
              onSubmit={event => {
                event.preventDefault();
                setOpenMenu(null);
                void save(enabled, { ...filters, experience: customExperience.trim() });
              }}
            >
              <input
                type="text"
                value={customExperience}
                maxLength={100}
                placeholder="e.g. 5+ years, Senior"
                aria-label="Custom experience"
                onChange={event => setCustomExperience(event.target.value)}
              />
              <button type="submit" className="primary">Apply</button>
            </form>
          </div>
        )}
      </div>

      <div className="intake-lang-wrap">
        <button
          type="button"
          className={activeLanguage ? "primary intake-lang-btn" : "secondary intake-lang-btn"}
          aria-expanded={openMenu === "language"}
          disabled={busy}
          onClick={() => setOpenMenu(v => v === "language" ? null : "language")}
        >
          <Globe size={14} aria-hidden="true" />
          <span>Lang: {activeLanguage || "Any"}</span>
          <CaretDown size={13} aria-hidden="true" />
        </button>
        {openMenu === "language" && (
          <div className="intake-lang-menu" role="menu" aria-label="Candidate language">
            {LANGUAGE_OPTIONS.map(option => {
              const value = option === "Any" ? "" : option;
              const selected = activeLanguage.toLowerCase() === value.toLowerCase();
              return (
                <button
                  key={option}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className={selected ? "is-selected" : ""}
                  onClick={() => {
                    setOpenMenu(null);
                    void save(enabled, { ...filters, language: value, french: value.toLowerCase() === "french" });
                  }}
                >
                  {option}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return <section className="panel intake-search-settings" aria-label="Auto intake controls">
    <div className="section-heading">
      <h2>Auto intake</h2>
      <button type="button" className={"intake-auto-toggle" + (enabled ? " is-on" : "")} role="switch" aria-label="Auto intake"
        aria-checked={enabled} disabled={busy || (!enabled && !valid)}
        onClick={() => void save(!enabled, enabled ? (settings?.filters ?? filters) : filters)}>
        <span className="intake-toggle-track" aria-hidden="true">
          <span className="intake-toggle-thumb" />
        </span>
        <span>Auto {enabled ? "on" : "off"}</span>
      </button>
    </div>

    <details className="intake-preferences-dropdown" open>
      <summary>
        <span>Search preferences</span>
        <CaretDown size={15} aria-hidden="true" />
      </summary>
      {scorecardError ? <p role="alert">{scorecardError}</p> : (
        <JobRequirementsPanel
          job={job}
          jobId={jobId}
          scorecard={scorecard}
          hideAddInput
          targetingBar={targetingBar}
          onSaved={updated => {
            setScorecard(updated);
            void onSaved();
          }}
        />
      )}
    </details>

    {completed && <p className="muted">This search is complete. Edit criteria or filters to queue a new search while Auto intake is on.</p>}
    {message && <p role="status">{message}</p>}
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
