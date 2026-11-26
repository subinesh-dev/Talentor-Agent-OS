import { useEffect, useState } from "react";
import { ArrowLeft, ArrowUpRight, CircleNotch } from "@phosphor-icons/react";
import { api, apiUrl } from "./api";
import { JobDetails } from "./MatchRecords";
import "./agent-match.css";

type Job = { id: string; kind: string; data: {
  title?: string; company?: string; location?: string; category?: string; vacancyConfirmed?: boolean; removedByRecruiter?: boolean; retiredDiscoveryProvider?: boolean;
} };
type Evidence = { page: number; text: string };
type Candidate = {
  resumeHash: string; candidateName: string; fileName: string; cvScore?: number | null;
  coverage: { supportedRequired: number; required: number; supportedPreferred: number; preferred: number; partialRequired: number };
  criteria: Array<{ criterion: string; priority: "must" | "nice" | "focus"; verdict: "supported" | "partial" | "not_found" | "unassessable"; reason: string; score?: number | null; evidence: Evidence | null; matchedSkills?: string[]; citations?: Evidence[] }>;
};
type MatchReport = { matches: Candidate[] };
type AgentResponse = {
  jobId: string; state: "needs_scorecard" | "ready" | "queued" | "running" | "retrying";
  report: MatchReport | null; matchedAt: string | null;
};
const states = {
  needs_scorecard: "No criteria identified in this listing",
  ready: "Review ready",
  queued: "Queued for the next agent run",
  running: "Checking résumé evidence",
  retrying: "The agent will retry",
};
const decisions = { supported: "Supported", partial: "Partial", not_found: "Not found", unassessable: "Unable to assess" };
const resumeUrl = (candidate: Candidate, page?: number) =>
  apiUrl("/resume-index/resumes/" + encodeURIComponent(candidate.resumeHash)) + (page ? "#page=" + page : "");

type JobMatchStatus = { state: AgentResponse["state"]; count: number | null };
const jobStates = {
  needs_scorecard: "Awaiting job criteria",
  ready: "Review ready",
  queued: "Queued for search",
  running: "Agent searching",
  retrying: "Retry scheduled",
};

function AgentMatchJobs({ jobs, available, onOpen }: { jobs: Job[]; available: boolean; onOpen: (id: string) => void }) {
  const [statuses, setStatuses] = useState<Record<string, JobMatchStatus | "unavailable">>({});
  const jobKey = JSON.stringify(jobs.map(({ id }) => id));
  useEffect(() => {
    if (!available) return;
    const ids: string[] = JSON.parse(jobKey);
    if (!ids.length) return;
    let cancelled = false;
    let timer: number;
    async function refresh() {
      if (!document.hidden) {
        for (let offset = 0; offset < ids.length && !cancelled; offset += 4) {
          const entries = await Promise.all(ids.slice(offset, offset + 4).map(async (id) => {
            try {
              const result: AgentResponse = await api("/jobs/" + encodeURIComponent(id) + "/agent-match");
              return [id, { state: result.state, count: result.report?.matches.length ?? (result.state === "ready" ? 0 : null) }] as const;
            } catch {
              return [id, "unavailable"] as const;
            }
          }));
          if (!cancelled) setStatuses((previous) => ({ ...previous, ...Object.fromEntries(entries) }));
        }
      }
      if (!cancelled) timer = window.setTimeout(refresh, 12000);
    }
    void refresh();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [available, jobKey]);

  return <section className="panel" aria-labelledby="agent-match-jobs">
    <h2 id="agent-match-jobs">Confirmed jobs</h2>
    {jobs.length ? <ul className="workspace-record-list" aria-label="Confirmed jobs">
      {jobs.map((job) => {
        const status = available ? statuses[job.id] : "unavailable";
        const state = typeof status === "object" ? status.state : undefined;
        const count = typeof status === "object" ? status.count : null;
        const title = job.data.title || "Untitled job";
        return <li key={job.id} className="workspace-record-row confirmed-record-row">
          <div className="workspace-record-copy">
            <strong>{title}</strong>
            <small>{[job.data.company, job.data.location, job.data.category !== "General" && job.data.category].filter(Boolean).join(" · ")}</small>
          </div>
          <div className="workspace-record-actions agent-job-actions">
            <span className="agent-job-status" data-state={state}>
              {state === "running" && <CircleNotch size={15} aria-hidden="true" />}
              {state ? jobStates[state] : status === "unavailable" ? "Status unavailable" : "Checking status…"}
            </span>
            <span className="agent-job-count">{count === null ? "—" : count === 20 ? "20 matches shown" : count + (count === 1 ? " match found" : " matches found")}</span>
            <button className="secondary" type="button" aria-label={"View matches for " + title} onClick={() => onOpen(job.id)} disabled={!available}>View matches</button>
          </div>
        </li>;
      })}
    </ul> : <p className="muted">Confirm a job to start agent matching.</p>}
  </section>;
}

function documentedSkills(candidate: Candidate) {
  return [...new Set(candidate.criteria.flatMap((criterion) => criterion.matchedSkills ?? []))];
}

export function AgentMatch({ records, available }: { records: Job[]; available: boolean }) {
  const jobs = records.filter(({ kind, data }) => kind === "job" && data.vacancyConfirmed &&
    !data.removedByRecruiter && !data.retiredDiscoveryProvider);
  const [selection, setSelection] = useState("");
  const [details, setDetails] = useState(false);
  const job = jobs.find(({ id }) => id === selection);
  return (
    <section className="agent-match-page" aria-label="Agent’s Match">
      {!job ? <AgentMatchJobs jobs={jobs} available={available} onOpen={(id) => { setSelection(id); setDetails(false); }} /> : <>
      <div className="panel agent-match-top agent-selected-job">
        <button type="button" className="secondary agent-jobs-back" onClick={() => setSelection("")}>
          <ArrowLeft size={16} aria-hidden="true" /> Confirmed jobs
        </button>
        <label className="sr-only" htmlFor="agent-match-job">Confirmed job</label>
        {job ? <>
          <div className="agent-match-job-controls">
            <select id="agent-match-job" value={job.id} onChange={(event) => { setSelection(event.target.value); setDetails(false); }}>
              {jobs.map(({ id, data }) => <option key={id} value={id}>
                {data.title}{data.company ? " · " + data.company : ""}
              </option>)}
            </select>
            <button type="button" className="secondary" aria-expanded={details} aria-controls="agent-match-job-details"
              onClick={() => setDetails(!details)}>View details</button>
          </div>
          {details && <section id="agent-match-job-details" className="match-job-detail-panel" aria-label="Selected job details">
            <JobDetails job={job} />
          </section>}
        </> : <p className="muted">Confirm a job to start agent matching.</p>}
      </div>
      {job && (available ? <JobAgentReview key={job.id} jobId={job.id} /> :
        <p className="panel muted">Agent matching becomes available when the dev backend supports saved scorecards.</p>)}
      </>}
    </section>
  );
}

function JobAgentReview({ jobId }: { jobId: string }) {
  const [view, setView] = useState<AgentResponse>();
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [candidateId, setCandidateId] = useState("");
  const endpoint = "/jobs/" + encodeURIComponent(jobId);
  useEffect(() => {
    let active = true;
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const result: AgentResponse = await api(endpoint + "/agent-match");
        if (active) {
          setView(result);
          setError("");
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load the agent review.");
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 12000);
    return () => { active = false; window.clearInterval(timer); };
  }, [endpoint, reload]);

  if (!view) return <div className="panel">
    {error ? <div role="alert">{error} <button className="secondary" type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>
      : <p role="status" className="agent-match-loading"><CircleNotch size={18} aria-hidden="true" /> Loading agent review…</p>}
  </div>;

  const { report, state, matchedAt } = view;
  const matches = report?.matches ?? [];

  return (
    <section className="panel agent-results" aria-labelledby="agent-results-heading">
      <header className="agent-results-header">
        <div>
          <h2 id="agent-results-heading">Candidate matches</h2>
          <p className="muted">{report ? matches.length + (matches.length === 1 ? " candidate" : " candidates") : states[state]}</p>
        </div>
        <div className="agent-results-status">
          <span className="agent-job-status" data-state={state}>
            {state === "running" && <CircleNotch size={15} aria-hidden="true" />}
            {jobStates[state]}
          </span>
          {matchedAt && <time className="muted" dateTime={matchedAt}>Updated {new Date(matchedAt).toLocaleString()}</time>}
        </div>
      </header>
      {error && <p className="error" role="status">{error}</p>}
      {matches.length ? <ul className="workspace-record-list" aria-label="Candidate matches">
        {matches.map((candidate) => {
          const skills = documentedSkills(candidate);
          const expanded = candidate.resumeHash === candidateId;
          const evidenceId = "match-evidence-" + candidate.resumeHash;
          const { required, preferred, supportedRequired, supportedPreferred } = candidate.coverage;
          return <li
            key={candidate.resumeHash}
            className="workspace-record-row confirmed-record-row agent-result-row"
            role="button"
            tabIndex={0}
            aria-expanded={expanded}
            aria-controls={expanded ? evidenceId : undefined}
            aria-label={(expanded ? "Hide evidence for " : "View evidence for ") + candidate.candidateName}
            onClick={() => setCandidateId(expanded ? "" : candidate.resumeHash)}
            onKeyDown={(e) => {
              if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                setCandidateId(expanded ? "" : candidate.resumeHash);
              }
            }}
          >
            <div className="workspace-record-copy">
              <strong>{candidate.candidateName}</strong>
              <small>{[candidate.fileName, ...skills.slice(0, 3), skills.length > 3 && "+" + (skills.length - 3) + " in evidence"].filter(Boolean).join(" · ")}</small>
            </div>
            <div className="workspace-record-actions agent-result-actions">
              {candidate.cvScore != null && <span className="agent-result-score" aria-label={"CV score " + candidate.cvScore.toFixed(1) + " out of 10"} title="CV score. Required criteria count twice as much as preferred criteria."><strong>{candidate.cvScore.toFixed(1)}</strong><span>/ 10</span></span>}
              {(required > 0 || preferred > 0) && <span className="agent-result-coverage">
                {required > 0 && <span>{supportedRequired} / {required} required</span>}
                {preferred > 0 && <small>{supportedPreferred} / {preferred} preferred</small>}
              </span>}
              <a
                className="secondary agent-resume-link"
                href={resumeUrl(candidate)}
                target="_blank"
                rel="noreferrer"
                aria-label={"Open résumé for " + candidate.candidateName}
                title="Open résumé"
                onClick={(e) => e.stopPropagation()}
              >
                <ArrowUpRight size={16} aria-hidden="true" />
              </a>
            </div>
            {expanded && <div className="agent-match-evidence" id={evidenceId} onClick={(e) => e.stopPropagation()}>
              <h3>Résumé evidence</h3>
              <ul>
                {candidate.criteria
                  .filter(({ verdict }) => verdict === "supported" || verdict === "partial")
                  .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
                  .map((criterion, index) => (
                    <li key={criterion.criterion} className="agent-evidence-card">
                      <details open={index === 0 && !!criterion.evidence}>
                        <summary className="agent-evidence-heading">
                          <h3>{criterion.criterion}</h3>
                          <span data-verdict={criterion.verdict}>{decisions[criterion.verdict]}
                            {criterion.score != null && criterion.score > 0 ? " · " + criterion.score + "/10" : ""}
                          </span>
                        </summary>
                        {(criterion.citations ?? (criterion.evidence ? [criterion.evidence] : [])).map(({ page, text }) => (
                          <div key={page + ":" + text} className="agent-citation">
                            <blockquote>{text}</blockquote>
                          </div>
                      ))}
                      </details>
                    </li>
                  ))}
              </ul>
            </div>}
          </li>;
        })}
      </ul> : <p className="agent-result-empty muted">{report ? "No candidates had documented evidence for this job." : "Candidates will appear after the agent completes a review."}</p>}
    </section>
  );
}
