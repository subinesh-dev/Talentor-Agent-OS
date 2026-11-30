import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, CaretDown, ChatCircleText, Clock, ListBullets } from "@phosphor-icons/react";
import { api } from "./api";
import { DiscoveryChat } from "./DiscoveryChat";
import { JobDetails } from "./MatchRecords";
import { LinkedInCandidatesList } from "./CandidateRecords";
import "./discovery-chat.css";
import "./talent-sourcing.css";

type JobRecord = { id: string; kind: string; data: { title?: string; company?: string; vacancyConfirmed?: boolean; removedByRecruiter?: boolean; retiredDiscoveryProvider?: boolean } };
type AutoFilters = { title: string; location: string; french: boolean };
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
}: {
  records: JobRecord[];
  saved?: () => Promise<void>;
  onResults?: () => void;
}) {
  const jobs = records.filter(({ kind, data }) =>
    kind === "job" && data.vacancyConfirmed && !data.removedByRecruiter && !data.retiredDiscoveryProvider
  );
  const [mode, setMode] = useState<(typeof intakeModes)[number]["id"] | null>(null);
  const [selectedJobId, setSelectedJobId] = useState("");
  const [showDetails, setShowDetails] = useState(false);
  const [data, setData] = useState<{ runs: Run[]; candidates: Result[]; linkedinSearchEnabled?: boolean; autoSearchAvailable?: boolean; autoSettings?: AutoSettings[] }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (!selectedJobId && jobs.length > 0) {
      setSelectedJobId(jobs[0].id);
    }
  }, [jobs, selectedJobId]);

  async function load() {
    try { setData(await api("/talent-sourcing")); setError(""); }
    catch (cause) { setError((cause as Error).message); }
  }
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  async function retry(run: Run) {
    setBusy(run.id);
    try { await api("/talent-sourcing/" + encodeURIComponent(run.id) + "/retry", "POST", {}); await load(); }
    catch (cause) { setError((cause as Error).message); }
    finally { setBusy(""); }
  }

  const activeJobId = selectedJobId || jobs[0]?.id || "";
  const selectedJob = jobs.find(job => job.id === activeJobId);
  const frenchEvidence = (candidate: Result) => candidate.assessment.checks.some(check =>
    check.verdict === "supported" && check.references.some(reference => reference.section === "Languages"),
  );
  const settings = data?.autoSettings?.find(item => item.job_id === activeJobId);
  const candidates = (data?.candidates.filter(candidate => candidate.job_id === activeJobId && (!settings || candidate.search_key === settings.search_key)) ?? [])
    .sort((a, b) => Number(b.assessment.recommended) - Number(a.assessment.recommended)
      || Number(frenchEvidence(b)) - Number(frenchEvidence(a)));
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
        initialMode={mode}
        onBack={() => setMode(null)}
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
            onClick={() => setMode(null)}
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
      {data?.autoSearchAvailable && selectedJob && (
        <AutoIntakeSettings key={activeJobId + ":" + (settings?.search_key ?? "")}
          job={selectedJob} settings={settings} available={Boolean(data.linkedinSearchEnabled)}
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

function AutoIntakeSettings({ job, settings, available, completed, onSaved }: {
  job: JobRecord;
  settings?: AutoSettings;
  available: boolean;
  completed: boolean;
  onSaved: () => Promise<void>;
}) {
  const [filters, setFilters] = useState<AutoFilters>(() => settings?.filters ?? {
    title: (job.data.title ?? "").replace(/^JD[ _:-]+/i, "").replace(/\s+-\s+P\d+$/i, "").trim(),
    location: "Singapore",
    french: false,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const enabled = settings?.enabled ?? false;
  const valid = Boolean(filters.title.trim() && filters.location.trim());

  async function save(nextEnabled: boolean, nextFilters: AutoFilters) {
    setBusy(true);
    setMessage("");
    try {
      await api("/talent-sourcing/jobs/" + encodeURIComponent(job.id) + "/auto", "PUT", {
        ...nextFilters, enabled: nextEnabled,
      });
      await onSaved();
      setMessage(nextEnabled ? "Auto intake is on." : "Auto intake is off.");
    } catch (cause) { setMessage((cause as Error).message); }
    finally { setBusy(false); }
  }

  return <form className="panel intake-search-settings" onSubmit={event => {
    event.preventDefault();
    void save(enabled, filters);
  }}>
    <div className="section-heading">
      <h2>Candidate search settings</h2>
      <button type="button" className={enabled ? "primary" : "secondary"} role="switch" aria-label="Auto intake"
        aria-checked={enabled} disabled={busy || (!enabled && (!valid || !available))}
        onClick={() => void save(!enabled, enabled ? (settings?.filters ?? filters) : filters)}>
        Auto {enabled ? "on" : "off"}
      </button>
    </div>
    <div className="intake-search-fields">
      <label>Current job title
        <input value={filters.title} maxLength={100} required onChange={event => setFilters({ ...filters, title: event.target.value })} />
      </label>
      <label>Location
        <input value={filters.location} maxLength={100} required onChange={event => setFilters({ ...filters, location: event.target.value })} />
      </label>
      <label className="intake-language-option">
        <input type="checkbox" checked={filters.french} onChange={event => setFilters({ ...filters, french: event.target.checked })} />
        Require French evidence
      </label>
      <button type="submit" className="secondary" disabled={busy || !valid || (enabled && !available)}>Save search settings</button>
    </div>
    <p className="muted">Includes all availability statuses. Each set of filters requests up to 25 profiles once. Intake assesses up to 10 per minute.</p>
    {completed && <p className="muted">This search is complete. Change the filters to queue another search.</p>}
    {message && <p role="status">{message}</p>}
  </form>;
}

function LinkedInEvidence({ checks }: { checks: Result["assessment"]["checks"] }) {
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
