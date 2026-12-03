
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowClockwise,
  ArrowLeft,
  Briefcase,
  CaretDown,
  Check,
  CircleNotch,
  MagnifyingGlass,
  X,
} from "@phosphor-icons/react";
import { ApiError, api, apiUrl } from "./api";
import { PersonInitialsAvatar, SampleCompanyAvatar } from "./AgentAvatar";
import { mergePlacementRecords, setLocalPlacementPassed } from "./agent-placements";
import { CandidateAiSummary, ResumePreviewCard, jobFitSummary } from "./CandidateAiSummary";
import { JobRequirementsPanel, type JobScorecard } from "./JobRequirementsPanel";
import { LinkedInEvidence } from "./TalentSourcing";
import { SkillTagsList } from "./CandidateRecords";
import { JobDetailsDrawer } from "./MatchRecords";
import { jobBasicDetails, candidateNeedSummary } from "./DiscoveryMonitor";
import "./agent-match.css";

type Job = {
  id: string;
  kind: string;
  data: {
    title?: string;
    company?: string;
    location?: string;
    category?: string;
    vacancyConfirmed?: boolean;
    removedByRecruiter?: boolean;
    retiredDiscoveryProvider?: boolean;
  };
};
type Evidence = { page: number; text: string };
type Candidate = {
  resumeHash: string;
  candidateName: string;
  fileName: string;
  cvScore?: number | null;
  summary?: {
    fit:
      | "required_covered"
      | "partial_fit"
      | "preferred_only"
      | "limited_evidence";
    partialRequired: number;
    skills: string[];
  };
  coverage: {
    supportedRequired: number;
    required: number;
    supportedPreferred: number;
    preferred: number;
    partialRequired: number;
  };
  criteria: Array<{
    criterion: string;
    priority: "must" | "nice" | "focus";
    verdict: "supported" | "partial" | "not_found" | "unassessable";
    reason: string;
    score?: number | null;
    evidence: Evidence | null;
    matchedSkills?: string[];
    citations?: Evidence[];
  }>;
};
type MatchReport = {
  matches: Candidate[];
  needsReview?: Candidate[];
  recommendedCount?: number;
  needsReviewCount?: number;
};
type LinkedInMatch = {
  source_id: string;
  profile: { sourceUrl: string; name: string; headline: string; location?: string; photoUrl?: string; skills?: string[]; openToWork?: boolean | null };
  assessment: {
    recommended: boolean;
    overallScore: number | null;
    coverage: Pick<Candidate["coverage"], "required" | "supportedRequired" | "preferred" | "supportedPreferred">;
    checks: Parameters<typeof LinkedInEvidence>[0]["checks"];
  };
};

const linkedInEvidenceListFormat = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

function linkedInCandidateSummary(
  profile: LinkedInMatch["profile"],
  assessment: LinkedInMatch["assessment"],
  jobLabel: string,
) {
  const sentences: string[] = [];
  const headline = profile.headline.trim().replace(/^[\s\-–—]+/u, "").replace(/^at\s+/iu, "");
  if (headline) sentences.push(headline.endsWith(".") ? headline : headline + ".");
  if (profile.location?.trim()) sentences.push(`Based in ${profile.location.trim()}.`);

  const { required, supportedRequired, preferred, supportedPreferred } = assessment.coverage;
  const criteriaCount = required + preferred;
  if (criteriaCount) {
    sentences.push(
      `For ${jobLabel}, profile evidence supports ${supportedRequired} of ${required} required and ${supportedPreferred} of ${preferred} preferred criteria.`,
    );
  } else {
    sentences.push(`No scorecard criteria are available yet for ${jobLabel}, so fit cannot be assessed.`);
  }

  const statusCounts = [
    assessment.checks.filter(({ verdict }) => verdict === "partial").length,
    assessment.checks.filter(({ verdict }) => verdict === "not_found").length,
    assessment.checks.filter(({ verdict }) => verdict === "unassessable").length,
  ];
  const statusSummary = [
    statusCounts[0] > 0 && `${statusCounts[0]} partial`,
    statusCounts[1] > 0 && `${statusCounts[1]} not found`,
    statusCounts[2] > 0 && `${statusCounts[2]} needing follow-up`,
  ].filter((status): status is string => Boolean(status));
  if (statusSummary.length) {
    sentences.push(`Evidence review: ${linkedInEvidenceListFormat.format(statusSummary)}.`);
  } else if (criteriaCount && !assessment.checks.length) {
    sentences.push("Criterion-level evidence is not available yet.");
  }
  if (!sentences.length) sentences.push("No summary or scorecard evidence is available from this profile yet.");
  return sentences.join(" ");
}
type AgentResponse = {
  jobId: string;
  state: "needs_scorecard" | "ready" | "queued" | "running" | "retrying";
  scorecard?: JobScorecard;
  report: MatchReport | null;
  matchedAt: string | null;
  indexed?: number;
  linkedInCount?: number;
  linkedInMatches?: LinkedInMatch[];
};
const states = {
  needs_scorecard: "No criteria identified in this listing",
  ready: "Review ready",
  queued: "Queued for the next agent run",
  running: "Checking resume evidence",
  retrying: "The agent will retry",
};
const decisions = {
  supported: "Supported",
  partial: "Partial",
  not_found: "Needs review",
  unassessable: "Needs review",
};
const resumeUrl = (candidate: Candidate) =>
  apiUrl("/resume-index/resumes/" + encodeURIComponent(candidate.resumeHash));

type JobMatchStatus = {
  linkedInCount?: number;
  indexed?: number;
  state: AgentResponse["state"];
  count: number | null;
  needsReview: number | null;
  criteriaCount: number | null;
  matchedAt: string | null;
};

function AgentMatchJobs({
  jobs,
  available,
  onOpen,
}: {
  jobs: Job[];
  available: boolean;
  onOpen: (id: string) => void;
}) {
  const [statuses, setStatuses] = useState<
    Record<string, JobMatchStatus | "unavailable">
  >({});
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
          const entries = await Promise.all(
            ids.slice(offset, offset + 4).map(async (id) => {
              try {
                const result: AgentResponse = await api(
                  "/jobs/" + encodeURIComponent(id) + "/agent-match",
                );
                return [
                  id,
                  {
                    state: result.state,
                    linkedInCount: result.linkedInCount,
                    indexed: result.indexed,
                    count:
                      result.report?.recommendedCount ??
                      result.report?.matches.length ??
                      (result.state === "ready" ? 0 : null),
                    needsReview:
                      result.report?.needsReviewCount ??
                      result.report?.needsReview?.length ??
                      null,
                    criteriaCount: result.scorecard
                      ? result.scorecard.criteria.mustHaves.length +
                        result.scorecard.criteria.niceToHaves.length
                      : null,
                    matchedAt: result.matchedAt,
                  },
                ] as const;
              } catch {
                return [id, "unavailable"] as const;
              }
            }),
          );
          if (!cancelled)
            setStatuses((previous) => ({
              ...previous,
              ...Object.fromEntries(entries),
            }));
        }
      }
      if (!cancelled) timer = window.setTimeout(refresh, 12000);
    }
    void refresh();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [available, jobKey]);

  const [search, setSearch] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [companyFilter, setCompanyFilter] = useState("");

  const companies = [
    ...new Set(jobs.map((j) => j.data.company).filter(Boolean) as string[]),
  ].sort();

  const visibleJobs = jobs.filter((job) => {
    const status = available ? statuses[job.id] : "unavailable";
    const state = typeof status === "object" ? status.state : undefined;
    const count = typeof status === "object" ? status.count : null;
    if (companyFilter && job.data.company !== companyFilter) return false;
    if (statusFilter === "with_recommendations" && !(count && count > 0)) return false;
    if (statusFilter !== "all" && statusFilter !== "with_recommendations" && state !== statusFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = [job.data.title, job.data.company, job.data.location, job.data.category]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <section className="panel agent-match-jobs-panel" aria-labelledby="agent-match-jobs">
      <div className="section-heading discovery-monitor-heading">
        <div className="discovery-monitor-heading-left">
          <h2 id="agent-match-jobs">Jobs</h2>
        </div>
        <div className="discovery-monitor-heading-right">
          <div className="search">
            <MagnifyingGlass size={18} aria-hidden="true" />
            <input
              aria-label="Search jobs"
              placeholder="Search jobs…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="secondary"
            aria-expanded={showFilters}
            aria-controls="agent-match-job-filters"
            onClick={() => setShowFilters((x) => !x)}
          >
            Filters
          </button>
        </div>
      </div>
      {showFilters && (
        <div id="agent-match-job-filters" className="job-filter-controls">
          <label>
            Match status
            <select
              aria-label="Match status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All jobs</option>
              <option value="with_recommendations">With recommendations</option>
              <option value="ready">Review ready</option>
              <option value="running">Running</option>
              <option value="queued">Queued</option>
            </select>
          </label>
          <label>
            Company
            <select
              aria-label="Company"
              value={companyFilter}
              onChange={(e) => setCompanyFilter(e.target.value)}
            >
              <option value="">All companies</option>
              {companies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="secondary clear-job-filters"
            onClick={() => {
              setSearch("");
              setStatusFilter("all");
              setCompanyFilter("");
            }}
          >
            Clear filters
          </button>
        </div>
      )}
      {visibleJobs.length ? (
        <div className="discovery-horizontal-list" aria-label="Jobs">
          {visibleJobs.map((job) => {
            const status = available ? statuses[job.id] : "unavailable";
            const linkedInCount = typeof status === "object" ? status.linkedInCount ?? 0 : 0;
            const title = job.data.title || "Untitled job";
            return (
              <div
                key={job.id}
                className={
                  "discovery-job-card" +
                  (available ? " is-clickable agent-job-card" : "")
                }
                role={available ? "button" : undefined}
                tabIndex={available ? 0 : undefined}
                aria-label={available ? "View matches for " + title : undefined}
                onClick={() => {
                  if (available) onOpen(job.id);
                }}
                onKeyDown={(event) => {
                  if (
                    available &&
                    event.target === event.currentTarget &&
                    (event.key === "Enter" || event.key === " ")
                  ) {
                    event.preventDefault();
                    onOpen(job.id);
                  }
                }}
              >
                <article className="discovery-horizontal-row">
                  <div className="discovery-row-lead">
                    <SampleCompanyAvatar company={job.data.company} size={68} />
                    <div className="discovery-row-main">
                      <div className="discovery-row-title-line">
                        <strong className="discovery-row-title">{title}</strong>
                      </div>
                      <div className="discovery-row-sub">
                        <strong>{job.data.company || "Company not stated"}</strong>
                        {job.data.location && (
                          <>
                            <span>·</span>
                            <span>{job.data.location}</span>
                          </>
                        )}
                        {job.data.category && job.data.category !== "General" && (
                          <>
                            <span>·</span>
                            <span className="discovery-category-tag">
                              {job.data.category}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  {linkedInCount > 0 && (
                    <div className="discovery-row-actions agent-job-actions">
                      <span className="agent-metric-col">
                        <small>LinkedIn profiles</small>
                        <span className="agent-metric-value"><strong>{linkedInCount}</strong></span>
                      </span>
                    </div>
                  )}
                </article>
                <div className="job-quality">
                  <ul className="job-quality-checks">
                    {jobBasicDetails(job.data).map(([labelText, value]) => (
                      <li key={labelText}>
                        <span>{labelText}</span>
                        <strong data-present={value !== "Not published"}>{value}</strong>
                      </li>
                    ))}
                  </ul>
                  <div className="job-candidate-summary">
                    <span>Candidates needed</span>
                    <p>{candidateNeedSummary(job.data)}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="empty">
          <p>
            {jobs.length
              ? "No jobs match your search or filters."
              : "Confirm a job to start agent matching."}
          </p>
        </div>
      )}
    </section>
  );
}

function documentedSkills(candidate: Candidate) {
  return [
    ...new Set(
      candidate.criteria.flatMap((criterion) => criterion.matchedSkills ?? []),
    ),
  ];
}

export function AgentMatch({
  records,
  available,
  initialJobId,
  onSelectJob,
  onRefresh,
}: {
  records: Array<{ id: string; kind: string; data: Record<string, any> }>;
  available: boolean;
  initialJobId?: string;
  onSelectJob: (jobId?: string) => void;
  onRefresh?: () => Promise<void>;
}) {
  const jobs = records.filter(
    (record): record is Job =>
      record.kind === "job" &&
      Boolean(record.data.vacancyConfirmed) &&
      !record.data.removedByRecruiter &&
      !record.data.retiredDiscoveryProvider,
  );
  const [details, setDetails] = useState(false);
  const closeJobDetails = useCallback(() => setDetails(false), []);
  const [showRequirements, setShowRequirements] = useState(false);
  const [scorecard, setScorecard] = useState<JobScorecard | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [rerunning, setRerunning] = useState(false);
  const [stuck, setStuck] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setDetails(false);
    setShowRequirements(false);
    setScorecard(null);
  }, [initialJobId]);
  const job = jobs.find(({ id }) => id === initialJobId);
  useEffect(() => {
    if (!job) {
      setStuck(false);
      return;
    }
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const scrollRoot = el.closest(".main");
    const observer = new IntersectionObserver(
      ([entry]) => {
        const rootTop = entry.rootBounds?.top ?? 0;
        setStuck(!entry.isIntersecting && entry.boundingClientRect.top <= rootTop);
      },
      { root: scrollRoot, threshold: 0 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [job?.id]);
  const passedResumes = new Set(
    job
      ? mergePlacementRecords(records)
          .filter(
            (record) =>
              record.data.jobId === job.id &&
              record.data.status === "Passed",
          )
          .flatMap((record) =>
            [record.data.resumeHash, record.data.candidateId].filter(
              (v): v is string => typeof v === "string" && !!v,
            ),
          )
      : [],
  );
  return (
    <section className="agent-match-page" aria-label="Agent’s Match">
      {!job ? (
        <AgentMatchJobs
          jobs={jobs}
          available={available}
          onOpen={onSelectJob}
        />
      ) : (
        <>
          <div ref={sentinelRef} className="agent-sticky-sentinel" aria-hidden="true" />
          <div className={"panel agent-match-top agent-selected-job" + (stuck ? " is-stuck" : "")}>
            <button
              type="button"
              className="secondary agent-jobs-back"
              onClick={() => onSelectJob()}
            >
              <ArrowLeft size={16} aria-hidden="true" /> Jobs
            </button>
            <label className="sr-only" htmlFor="agent-match-job">
              Confirmed job
            </label>
            {job ? (
              <>
                <div className="agent-match-job-controls">
                  <div className="agent-match-job-selector-wrap">
                    <select
                      id="agent-match-job"
                      value={job.id}
                      onChange={(event) => onSelectJob(event.target.value)}
                    >
                      {jobs.map(({ id, data }) => (
                        <option key={id} value={id}>
                          {data.title}
                          {data.company ? " · " + data.company : ""}
                        </option>
                      ))}
                    </select>
                    <CaretDown size={14} weight="bold" className="agent-match-job-selector-caret" aria-hidden="true" />
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    disabled={!available || rerunning}
                    onClick={async () => {
                      if (rerunning) return;
                      setRerunning(true);
                      try {
                        await api("/jobs/" + encodeURIComponent(job.id) + "/agent-match/rerun", "POST");
                        setReloadNonce((value) => value + 1);
                      } catch {
                        // Retry state will reflect any failure on next poll.
                      } finally {
                        setRerunning(false);
                      }
                    }}
                  >
                    <ArrowClockwise size={15} aria-hidden="true" /> {rerunning ? "Rerunning…" : "Rerun"}
                  </button>
                  <button
                    type="button"
                    className={"secondary agent-search-details-btn" + (showRequirements ? " is-open" : "")}
                    aria-expanded={showRequirements}
                    aria-controls="agent-match-search-details"
                    disabled={!available}
                    onClick={() => {
                      setShowRequirements(!showRequirements);
                      setDetails(false);
                    }}
                  >
                    <span>Search details</span>
                    <CaretDown size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    aria-expanded={details}
                    aria-controls="agent-match-job-details"
                    onClick={() => {
                      setDetails(!details);
                      setShowRequirements(false);
                    }}
                  >
                    Job details
                  </button>
                </div>
                {details && (
                  <JobDetailsDrawer
                    job={job}
                    onClose={closeJobDetails}
                    id="agent-match-job-details"
                  />
                )}
              </>
            ) : (
              <p className="muted">Confirm a job to start agent matching.</p>
            )}
          </div>
          {job && showRequirements && (
            <section
              id="agent-match-search-details"
              className="panel match-job-detail-panel agent-search-details-expanded"
              aria-label="Candidate search details"
            >
              <JobRequirementsPanel
                job={job}
                jobId={job.id}
                scorecard={scorecard}
                onSaved={(updated) => {
                  setScorecard(updated);
                  setReloadNonce((value) => value + 1);
                }}
              />
            </section>
          )}
          {job &&
            (available ? (
              <JobAgentReview
                key={job.id}
                job={job}
                jobId={job.id}
                jobLabel={[job.data.title, job.data.company].filter(Boolean).join(" at ")}
                reloadNonce={reloadNonce}
                records={records}
                passedResumes={passedResumes}
                onRefresh={onRefresh}
                onScorecard={setScorecard}
              />
            ) : (
              <p className="panel muted">
                Agent matching becomes available when the dev backend supports
                saved scorecards.
              </p>
            ))}
        </>
      )}
    </section>
  );
}

function JobAgentReview({
  job,
  jobId,
  jobLabel,
  reloadNonce,
  records,
  passedResumes,
  onRefresh,
  onScorecard,
}: {
  job: Job;
  jobId: string;
  jobLabel: string;
  reloadNonce: number;
  records: Array<{ id: string; kind: string; data: Record<string, any> }>;
  passedResumes: Set<string>;
  onRefresh?: () => Promise<void>;
  onScorecard: (scorecard: JobScorecard | null) => void;
}) {
  const [view, setView] = useState<AgentResponse>();
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [candidateId, setCandidateId] = useState("");
  const [placementOverrides, setPlacementOverrides] = useState<Record<string, boolean>>({});
  const [togglingHash, setTogglingHash] = useState("");
  const endpoint = "/jobs/" + encodeURIComponent(jobId);

  useEffect(() => {
    if (!candidateId) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setCandidateId("");
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [candidateId]);

  async function handleTogglePlacement(
    target: { key: string; candidateName: string; fileName?: string; cvScore: number | null },
    nextPassed: boolean,
  ) {
    setTogglingHash(target.key);
    setPlacementOverrides((prev) => ({ ...prev, [target.key]: nextPassed }));
    setError("");
    const placementMeta = {
      jobId,
      clientId: typeof (job.data as Record<string, any>).clientId === "string"
        ? ((job.data as Record<string, any>).clientId as string)
        : "",
      jobTitle: job.data.title ?? "",
      company: job.data.company ?? "",
      location: job.data.location ?? "",
      resumeHash: target.key,
      candidateName: target.candidateName,
      fileName: target.fileName ?? "",
      cvScore: target.cvScore ?? null,
    };
    try {
      await api(endpoint + "/agent-match/placement", "PUT", {
        resumeHash: target.key,
        candidateName: target.candidateName,
        fileName: target.fileName ?? "",
        cvScore: target.cvScore ?? null,
        passed: nextPassed,
      });
      setLocalPlacementPassed(placementMeta, false);
      await onRefresh?.();
      setPlacementOverrides((prev) => {
        const next = { ...prev };
        delete next[target.key];
        return next;
      });
    } catch (cause) {
      const missingRoute =
        (cause instanceof ApiError && cause.status === 404) ||
        (cause instanceof Error &&
          /did not return a valid response|empty or invalid response/i.test(cause.message));
      if (missingRoute) {
        setLocalPlacementPassed(placementMeta, nextPassed);
        setPlacementOverrides((prev) => {
          const next = { ...prev };
          delete next[target.key];
          return next;
        });
      } else {
        setPlacementOverrides((prev) => {
          const next = { ...prev };
          delete next[target.key];
          return next;
        });
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not update placement status.",
        );
      }
    } finally {
      setTogglingHash("");
    }
  }
  useEffect(() => {
    let active = true;
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const result: AgentResponse = await api(endpoint + "/agent-match?details=1");
        if (active) {
          setView(result);
          onScorecard(result.scorecard ?? null);
          setError("");
        }
      } catch (cause) {
        if (active)
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load the agent review.",
          );
      } finally {
        pending = false;
      }
    }
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 12000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [endpoint, reload, reloadNonce]);

  if (!view)
    return (
      <div className="panel">
        {error ? (
          <div role="alert">
            {error}{" "}
            <button
              className="secondary"
              type="button"
              onClick={() => setReload((value) => value + 1)}
            >
              Retry
            </button>
          </div>
        ) : (
          <p role="status" className="agent-match-loading">
            <CircleNotch size={18} aria-hidden="true" /> Loading agent review…
          </p>
        )}
      </div>
    );

  const { report, state, matchedAt } = view;
  const matches = report?.matches ?? [];
  const hasRecommendationGroups = report?.recommendedCount !== undefined;
  const candidates = [...matches, ...(report?.needsReview ?? [])];
  const linkedInMatches = view.linkedInMatches ?? [];
  const selectedLinkedIn = candidateId.startsWith("linkedin:")
    ? linkedInMatches.find((item) => "linkedin:" + item.source_id === candidateId) ?? null
    : null;
  const selectedCandidateIndex = !candidateId || candidateId.startsWith("linkedin:")
    ? -1
    : candidates.findIndex((c) => c.resumeHash === candidateId);
  const selectedCandidate = selectedCandidateIndex >= 0 ? candidates[selectedCandidateIndex] : null;

  return (
    <section
      className="panel agent-results"
      aria-label="Candidate matches"
    >
      {error && (
        <p className="error" role="status">
          {error}
        </p>
      )}
      {Boolean(linkedInMatches.length) && (
        <section className="agent-sourced-evidence" aria-label="LinkedIn profile evidence">
          <h2>LinkedIn profile evidence</h2>
          <ul className="workspace-record-list">
            {linkedInMatches.map(({ source_id, profile, assessment }) => {
              const rowId = "linkedin:" + source_id;
              const selected = candidateId === rowId;
              const { required, preferred } = assessment.coverage;
              const overallScore = assessment.overallScore ?? null;
              const placementKey = "linkedin:" + source_id;
              const isPassed = placementOverrides[placementKey] ?? passedResumes.has(placementKey);
              return (
                <li className="workspace-record-row confirmed-record-row agent-result-row" key={source_id}>
                  <div
                    className="agent-sourced-trigger"
                    role="button"
                    tabIndex={0}
                    aria-expanded={selected}
                    aria-label={(selected ? "Hide evidence for " : "View evidence for ") + profile.name}
                    onClick={() => setCandidateId(selected ? "" : rowId)}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        setCandidateId(selected ? "" : rowId);
                      }
                    }}
                  >
                    <span className="list-card-lead">
                      <PersonInitialsAvatar name={profile.name} photoUrl={profile.photoUrl} openToWork={profile.openToWork} />
                      <span className="workspace-record-copy">
                        <span className="agent-candidate-title-row">
                          <strong>{profile.name}</strong>
                          <span className={"agent-recommendation-pill " + (assessment.recommended ? "is-recommended" : "is-review")}>
                            {assessment.recommended && <Check size={12} weight="bold" aria-hidden="true" />}
                            {assessment.recommended ? "Recommended" : "Needs review"}
                          </span>
                        </span>
                        {profile.headline && <small>{profile.headline}</small>}
                      </span>
                    </span>
                    <span className="workspace-record-actions agent-result-actions">
                      {(required > 0 || preferred > 0 || overallScore != null) && (
                        <span className="agent-row-metrics">
                          <EvidenceCoverage coverage={assessment.coverage} />
                          {overallScore != null && (
                            <span
                              className="agent-metric-col"
                              aria-label={"Overall Score " + overallScore.toFixed(1) + " out of 10"}
                              title="Overall Score. Required criteria count twice as much as preferred criteria."
                            >
                              <small>Overall Score</small>
                              <span className="agent-metric-value">
                                <strong>{overallScore.toFixed(1)}</strong>
                                <span>/ 10</span>
                              </span>
                            </span>
                          )}
                        </span>
                      )}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isPassed}
                        aria-label={`${profile.name}: ${isPassed ? "Passed" : "Waiting"}. Click to mark as ${isPassed ? "Waiting" : "Passed"}`}
                        className={"agent-status-toggle" + (isPassed ? " is-passed" : "")}
                        disabled={togglingHash === placementKey}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleTogglePlacement(
                            {
                              key: placementKey,
                              candidateName: profile.name,
                              fileName: profile.sourceUrl,
                              cvScore: overallScore,
                            },
                            !isPassed,
                          );
                        }}
                      >
                        <span className="agent-status-track" aria-hidden="true">
                          <span className="agent-status-thumb" />
                        </span>
                        <span>{isPassed ? "Passed" : "Waiting"}</span>
                      </button>
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {candidates.length ? (
        <ul className="workspace-record-list" aria-label="Candidate matches">
          {candidates.map((candidate, index) => {
            const skills = documentedSkills(candidate);
            const selected = candidate.resumeHash === candidateId;
            const { required, supportedRequired } = candidate.coverage;
            const isRecommended = hasRecommendationGroups
              ? index < matches.length
              : required > 0 && supportedRequired === required;
            const isPassed =
              placementOverrides[candidate.resumeHash] ??
              passedResumes.has(candidate.resumeHash);
            return (
              <li
                key={candidate.resumeHash}
                className="workspace-record-row confirmed-record-row agent-result-row"
                role="button"
                tabIndex={0}
                aria-expanded={selected}
                aria-label={
                  (selected ? "Hide evidence for " : "View evidence for ") +
                  candidate.candidateName
                }
                onClick={() =>
                  setCandidateId(selected ? "" : candidate.resumeHash)
                }
                onKeyDown={(e) => {
                  if (
                    e.target === e.currentTarget &&
                    (e.key === "Enter" || e.key === " ")
                  ) {
                    e.preventDefault();
                    setCandidateId(selected ? "" : candidate.resumeHash);
                  }
                }}
              >
                <div className="list-card-lead">
                  <PersonInitialsAvatar name={candidate.candidateName} sampleFile={candidate.fileName} />
                  <div className="workspace-record-copy">
                    <div className="agent-candidate-title-row">
                      <strong>{candidate.candidateName}</strong>
                      <span
                        className={
                          "agent-recommendation-pill " +
                          (isRecommended ? "is-recommended" : "is-review")
                        }
                      >
                        {isRecommended ? (
                          <Check size={12} weight="bold" aria-hidden="true" />
                        ) : null}
                        {isRecommended ? "Recommended" : "Needs review"}
                      </span>
                    </div>
                    {skills.length > 0 && (
                      <small>
                        {[
                          ...skills.slice(0, 2),
                          skills.length > 2 &&
                            "+" + (skills.length - 2) + " more",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    )}
                  </div>
                </div>
                <div className="workspace-record-actions agent-result-actions">
                  <div className="agent-row-metrics">
                    <EvidenceCoverage coverage={candidate.coverage} />
                    {candidate.cvScore != null && (
                      <span
                        className="agent-metric-col"
                        aria-label={
                          "Overall Score " +
                          candidate.cvScore.toFixed(1) +
                          " out of 10"
                        }
                        title="Overall Score. Required criteria count twice as much as preferred criteria."
                      >
                        <small>Overall Score</small>
                        <span className="agent-metric-value">
                          <strong>{candidate.cvScore.toFixed(1)}</strong>
                          <span>/ 10</span>
                        </span>
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isPassed}
                    aria-label={`${candidate.candidateName}: ${isPassed ? "Passed" : "Waiting"}. Click to mark as ${isPassed ? "Waiting" : "Passed"}`}
                    className={"agent-status-toggle" + (isPassed ? " is-passed" : "")}
                    disabled={togglingHash === candidate.resumeHash}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleTogglePlacement(
                        {
                          key: candidate.resumeHash,
                          candidateName: candidate.candidateName,
                          fileName: candidate.fileName,
                          cvScore: candidate.cvScore ?? null,
                        },
                        !isPassed,
                      );
                    }}
                  >
                    <span className="agent-status-track" aria-hidden="true">
                      <span className="agent-status-thumb" />
                    </span>
                    <span>{isPassed ? "Passed" : "Waiting"}</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="empty agent-result-empty">
          <p>
            {view.indexed === 0 ? "No résumés are indexed in this workspace."
              : report ? "No résumés met the evidence threshold for this job."
              : "Résumé matches will appear after the agent completes a review."}
          </p>
        </div>
      )}
      {selectedLinkedIn && (() => {
        const { source_id, profile, assessment } = selectedLinkedIn;
        const { required, preferred } = assessment.coverage;
        const overallScore = assessment.overallScore ?? null;
        const summaryCriteria = assessment.checks.map(
          ({ criterion, score, priority, verdict, matchedSkills }) => ({
            criterion,
            score: score ?? null,
            priority,
            verdict,
            matchedSkills,
          }),
        );
        const partialRequired = assessment.checks.filter(
          ({ priority, verdict, score }) => priority === "must" && verdict === "partial" && (score ?? 0) > 0,
        ).length;
        const fit = required > 0 && assessment.coverage.supportedRequired === required
          ? "required_covered"
          : assessment.coverage.supportedRequired > 0 || partialRequired > 0
            ? "partial_fit"
            : assessment.coverage.supportedPreferred > 0
              ? "preferred_only"
              : "limited_evidence";
        const matchedCount =
          assessment.coverage.supportedRequired + assessment.coverage.supportedPreferred;
        const totalCount = required + preferred;
        const placementKey = "linkedin:" + source_id;
        const isPassed = placementOverrides[placementKey] ?? passedResumes.has(placementKey);
        return (
          <div className="modal-backdrop" onClick={() => setCandidateId("")}>
            <section
              className="modal job-details-drawer"
              role="dialog"
              aria-modal="true"
              aria-labelledby="rank-candidate-drawer-title"
              onClick={(e) => e.stopPropagation()}
            >
              <header>
                <div className="list-card-lead">
                  <PersonInitialsAvatar
                    name={profile.name}
                    photoUrl={profile.photoUrl}
                    openToWork={profile.openToWork}
                  />
                  <div className="workspace-record-copy">
                    <div className="agent-candidate-title-row">
                      <h2 id="rank-candidate-drawer-title">{profile.name}</h2>
                      <span className={"agent-recommendation-pill " + (assessment.recommended ? "is-recommended" : "is-review")}>
                        {assessment.recommended && <Check size={12} weight="bold" aria-hidden="true" />}
                        {assessment.recommended ? "Recommended" : "Needs review"}
                      </span>
                    </div>
                    {profile.headline && <small>{profile.headline}</small>}
                  </div>
                </div>
                <div className="modal-header-actions">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isPassed}
                    aria-label={`${profile.name}: ${isPassed ? "Passed" : "Waiting"}. Click to mark as ${isPassed ? "Waiting" : "Passed"}`}
                    className={"agent-status-toggle" + (isPassed ? " is-passed" : "")}
                    disabled={togglingHash === placementKey}
                    onClick={() =>
                      void handleTogglePlacement(
                        {
                          key: placementKey,
                          candidateName: profile.name,
                          cvScore: overallScore,
                        },
                        !isPassed,
                      )
                    }
                  >
                    <span className="agent-status-track" aria-hidden="true">
                      <span className="agent-status-thumb" />
                    </span>
                    <span>{isPassed ? "Passed" : "Waiting"}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Close"
                    onClick={() => setCandidateId("")}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
              </header>
              <div className="agent-sourced-body">
                <div className="candidate-profile-details candidate-details-structured">
                  <div className="candidate-details-main">
                    {profile.skills?.length ? (
                      <section className="candidate-detail-section" aria-label="Skills and expertise">
                        <span className="candidate-detail-label">Skills &amp; expertise</span>
                        <SkillTagsList skills={profile.skills} />
                      </section>
                    ) : null}
                    <section className="candidate-detail-section" aria-label="Candidate summary">
                      <span className="candidate-detail-label">Candidate summary</span>
                      <p className="agent-ai-summary-copy">
                        {linkedInCandidateSummary(profile, assessment, jobLabel)}
                      </p>
                    </section>
                  </div>
                  <section className="candidate-detail-section candidate-profile-fit-section" aria-label="Capability profile">
                    <CandidateAiSummary
                      candidateName={profile.name}
                      jobLabel={jobLabel}
                      scoreOutOf10={overallScore}
                      matchedCount={matchedCount}
                      totalCount={totalCount}
                      summary={{ fit, partialRequired, skills: profile.skills ?? [] }}
                      coverage={assessment.coverage}
                      criteria={summaryCriteria}
                      evidenceType="profile"
                      showHeader={false}
                      showSummary={false}
                    />
                    <CandidateMetrics coverage={assessment.coverage} overallScore={overallScore} className="agent-drawer-metrics" />
                  </section>
                </div>
                <LinkedInEvidence checks={assessment.checks} />
              </div>
            </section>
          </div>
        );
      })()}
      {selectedCandidate && (() => {
        const candidate = selectedCandidate;
        const skills = documentedSkills(candidate);
        const { required, preferred, supportedRequired, supportedPreferred } = candidate.coverage;
        const isRecommended = hasRecommendationGroups
          ? selectedCandidateIndex < matches.length
          : required > 0 && supportedRequired === required;
        const verdictOrder: Record<string, number> = {
          supported: 0,
          partial: 1,
          not_found: 2,
          unassessable: 3,
        };
        const orderedCriteria = [...candidate.criteria].sort((a, b) => {
          const prioA = a.priority === "must" ? 0 : 1;
          const prioB = b.priority === "must" ? 0 : 1;
          if (prioA !== prioB) return prioA - prioB;
          return (verdictOrder[a.verdict] ?? 9) - (verdictOrder[b.verdict] ?? 9);
        });
        const missingCriteria = orderedCriteria.filter(({ verdict }) => verdict === "not_found" || verdict === "unassessable");
        const totalCriteria = required + preferred;
        const matchedTotal = supportedRequired + supportedPreferred;
        const isPassed =
          placementOverrides[candidate.resumeHash] ??
          passedResumes.has(candidate.resumeHash);
        const summaryCriteria = candidate.criteria.map(
          ({ criterion, score, priority, verdict, matchedSkills }) => ({
            criterion,
            score: score ?? null,
            priority,
            verdict,
            matchedSkills,
          }),
        );
        const candidateSkills = candidate.summary?.skills?.length
          ? candidate.summary.skills
          : Array.from(new Set(candidate.criteria.flatMap((c) => c.matchedSkills ?? [])));
        const fitSummaryText = jobFitSummary({
          jobLabel,
          coverage: candidate.coverage,
          criteria: summaryCriteria,
          summary: candidate.summary,
        });
        return (
          <div className="modal-backdrop" onClick={() => setCandidateId("")}>
            <section
              className="modal job-details-drawer"
              role="dialog"
              aria-modal="true"
              aria-labelledby="rank-candidate-drawer-title"
              onClick={(e) => e.stopPropagation()}
            >
              <header>
                <div className="list-card-lead">
                  <PersonInitialsAvatar name={candidate.candidateName} sampleFile={candidate.fileName} />
                  <div className="workspace-record-copy">
                    <div className="agent-candidate-title-row">
                      <h2 id="rank-candidate-drawer-title">{candidate.candidateName}</h2>
                      <span className={"agent-recommendation-pill " + (isRecommended ? "is-recommended" : "is-review")}>
                        {isRecommended ? <Check size={12} weight="bold" aria-hidden="true" /> : null}
                        {isRecommended ? "Recommended" : "Needs review"}
                      </span>
                    </div>
                    {skills.length > 0 && (
                      <small>
                        {[
                          ...skills.slice(0, 2),
                          skills.length > 2 && "+" + (skills.length - 2) + " more",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    )}
                  </div>
                </div>
                <div className="modal-header-actions">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isPassed}
                    aria-label={`${candidate.candidateName}: ${isPassed ? "Passed" : "Waiting"}. Click to mark as ${isPassed ? "Waiting" : "Passed"}`}
                    className={"agent-status-toggle" + (isPassed ? " is-passed" : "")}
                    disabled={togglingHash === candidate.resumeHash}
                    onClick={() =>
                      void handleTogglePlacement(
                        {
                          key: candidate.resumeHash,
                          candidateName: candidate.candidateName,
                          fileName: candidate.fileName,
                          cvScore: candidate.cvScore ?? null,
                        },
                        !isPassed,
                      )
                    }
                  >
                    <span className="agent-status-track" aria-hidden="true">
                      <span className="agent-status-thumb" />
                    </span>
                    <span>{isPassed ? "Passed" : "Waiting"}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Close"
                    onClick={() => setCandidateId("")}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
              </header>
              <div className="agent-match-evidence">
                <div className="candidate-details-structured has-resume">
                  <div className="candidate-details-main">
                    {candidateSkills.length > 0 && (
                      <section className="candidate-detail-section" aria-label="Skills and expertise">
                        <span className="candidate-detail-label">Skills &amp; expertise</span>
                        <SkillTagsList skills={candidateSkills} />
                      </section>
                    )}
                    {fitSummaryText && (
                      <section className="candidate-detail-section" aria-label="Candidate summary">
                        <span className="candidate-detail-label">Candidate summary</span>
                        <p className="agent-ai-summary-copy">{fitSummaryText}</p>
                      </section>
                    )}
                    <section className="candidate-detail-section" aria-label="Capability profile">
                      <CandidateAiSummary
                        candidateName={candidate.candidateName}
                        jobLabel={jobLabel}
                        scoreOutOf10={candidate.cvScore ?? null}
                        matchedCount={matchedTotal}
                        totalCount={totalCriteria}
                        summary={candidate.summary}
                        coverage={candidate.coverage}
                        criteria={summaryCriteria}
                        showHeader={false}
                        showSummary={false}
                      />
                      <CandidateMetrics coverage={candidate.coverage} overallScore={candidate.cvScore ?? null} className="agent-drawer-metrics" />
                    </section>
                  </div>
                  <div className="candidate-details-resume">
                    <ResumePreviewCard
                      candidateName={candidate.candidateName}
                      fileName={candidate.fileName}
                      url={resumeUrl(candidate)}
                    />
                  </div>
                </div>
                <div className="agent-evidence-section-head">
                  <h3>Requirement evidence &amp; source excerpts</h3>
                  <span className="muted">
                    {orderedCriteria.length} {orderedCriteria.length === 1 ? "criterion" : "criteria"}
                  </span>
                </div>
                <ul className="agent-evidence-grid match-evidence-list">
                  {orderedCriteria.filter(({ verdict }) => verdict === "supported" || verdict === "partial").map((criterion) => {
                    const citations =
                      criterion.citations && criterion.citations.length > 0
                        ? criterion.citations
                        : criterion.evidence
                          ? [criterion.evidence]
                          : [];
                    const priorityLabel =
                      criterion.priority === "must"
                        ? "Required"
                        : criterion.priority === "nice"
                          ? "Preferred"
                          : "Focus";
                    return (
                      <li
                        key={criterion.criterion}
                        className="agent-evidence-card"
                      >
                        <details open={citations.length > 0} onClick={(event) => event.stopPropagation()}>
                          <summary className="agent-evidence-heading" data-verdict={criterion.verdict}>
                            <span className="agent-evidence-title-group">
                              <span className="agent-req-priority-pill">
                                {priorityLabel}
                              </span>
                              <strong>{criterion.criterion}</strong>
                            </span>
                            <span className="sr-only">{decisions[criterion.verdict]}</span>
                          </summary>
                          {citations.length > 0 ? (
                            <div className="agent-citations-list">
                              {citations.map(({ page, text }) => (
                                <div
                                  key={page + ":" + text}
                                  className="agent-citation"
                                >
                                  <blockquote>“{text}”</blockquote>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="agent-evidence-missing muted">
                              {criterion.reason ||
                                "No supporting passage found in the résumé."}
                            </p>
                          )}
                        </details>
                      </li>
                    );
                  })}
                </ul>
                {missingCriteria.length > 0 && (
                  <details className="match-missing-evidence" onClick={(event) => event.stopPropagation()}>
                    <summary className="agent-evidence-heading" data-verdict="not_found">
                      <strong>No matching evidence</strong>
                      <span>{missingCriteria.length}</span>
                    </summary>
                    <ul aria-label="Criteria without matching evidence">
                      {missingCriteria.map(({ criterion, priority, reason, verdict }) => (
                        <li key={criterion}>
                          <span className="agent-req-priority-pill">
                            {priority === "must" ? "Required" : priority === "nice" ? "Preferred" : "Focus"}
                          </span>
                          <div>
                            <strong>{criterion}</strong>
                            {verdict === "unassessable" && reason && <small>{reason}</small>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            </section>
          </div>
        );
      })()}
    </section>
  );
}

function CandidateMetrics({
  coverage,
  overallScore,
  className = "",
}: {
  coverage: LinkedInMatch["assessment"]["coverage"];
  overallScore: number | null;
  className?: string;
}) {
  const { required, preferred } = coverage;
  if (!required && !preferred && overallScore == null) return null;

  return (
    <div className={className ? `agent-row-metrics ${className}` : "agent-row-metrics"}>
      <EvidenceCoverage coverage={coverage} />
      {overallScore != null && (
        <span
          className="agent-metric-col"
          aria-label={`Overall Score ${overallScore.toFixed(1)} out of 10`}
          title="Overall Score. Required criteria count twice as much as preferred criteria."
        >
          <small>Overall Score</small>
          <span className="agent-metric-value">
            <strong>{overallScore.toFixed(1)}</strong>
            <span>/ 10</span>
          </span>
        </span>
      )}
    </div>
  );
}

function EvidenceCoverage({ coverage }: { coverage: LinkedInMatch["assessment"]["coverage"] }) {
  const { required, supportedRequired, preferred, supportedPreferred } = coverage;
  if (!required && !preferred) return null;

  return (
    <>
      <span className="agent-metric-col" aria-label={`${supportedRequired} of ${required} required criteria supported`}>
        <small>Required</small>
        <span className="agent-metric-value"><strong>{supportedRequired}</strong><span>of {required}</span></span>
      </span>
      {preferred > 0 && (
        <span className="agent-metric-col" aria-label={`${supportedPreferred} of ${preferred} preferred criteria supported`}>
          <small>Preferred</small>
          <span className="agent-metric-value"><strong>{supportedPreferred}</strong><span>of {preferred}</span></span>
        </span>
      )}
    </>
  );
}
