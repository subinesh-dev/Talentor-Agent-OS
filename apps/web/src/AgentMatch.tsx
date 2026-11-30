
import { useEffect, useRef, useState } from "react";
import {
  ArrowClockwise,
  ArrowLeft,
  Briefcase,
  CaretDown,
  Check,
  CircleNotch,
  MagnifyingGlass,
  PaperPlaneRight,
  Plus,
  Sparkle,
  X,
} from "@phosphor-icons/react";
import { ApiError, api, apiUrl } from "./api";
import { PersonInitialsAvatar, SampleCompanyAvatar } from "./AgentAvatar";
import { mergePlacementRecords, setLocalPlacementPassed } from "./agent-placements";
import { CandidateAiSummary, ResumePreviewCard, jobFitSummary } from "./CandidateAiSummary";
import { LinkedInEvidence } from "./TalentSourcing";
import { SkillTagsList } from "./CandidateRecords";
import { JobDetails } from "./MatchRecords";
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
type JobScorecard = {
  revision: number;
  criteria: { mustHaves: string[]; niceToHaves: string[] };
  origin: "job" | "recruiter";
};
type MatchReport = {
  matches: Candidate[];
  needsReview?: Candidate[];
  recommendedCount?: number;
  needsReviewCount?: number;
};
type LinkedInMatch = {
  source_id: string;
  profile: { sourceUrl: string; name: string; headline: string; location?: string; openToWork?: boolean | null };
  assessment: {
    recommended: boolean;
    coverage: Pick<Candidate["coverage"], "required" | "supportedRequired" | "preferred" | "supportedPreferred">;
    checks: Parameters<typeof LinkedInEvidence>[0]["checks"];
  };
};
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
const jobStates = {
  needs_scorecard: "Awaiting job criteria",
  ready: "Review ready",
  queued: "Queued for search",
  running: "Agent searching",
  retrying: "Retry scheduled",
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
            const state = typeof status === "object" ? status.state : undefined;
            const count = typeof status === "object" ? status.count : null;
            const needsReview = typeof status === "object" ? status.needsReview : null;
            const criteriaCount = typeof status === "object" ? status.criteriaCount : null;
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
                    <SampleCompanyAvatar company={job.data.company} />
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
                  <div className="discovery-row-actions agent-job-actions">
                    {((state && state !== "ready") || status === "unavailable" || !status) && (
                      <span className="agent-job-status" data-state={state}>
                        {state === "running" && (
                          <CircleNotch size={15} aria-hidden="true" />
                        )}
                        {state
                          ? jobStates[state]
                          : status === "unavailable"
                            ? "Status unavailable"
                            : "Checking status…"}
                      </span>
                    )}
                    {criteriaCount !== null && (
                      <span className="agent-metric-col">
                        <small>Criteria</small>
                        <span className="agent-metric-value">
                          <strong>{criteriaCount}</strong>
                        </span>
                      </span>
                    )}
                    {needsReview !== null && (
                      <span className="agent-metric-col">
                        <small>To review</small>
                        <span className="agent-metric-value">
                          <strong>{needsReview}</strong>
                        </span>
                      </span>
                    )}
                    {linkedInCount > 0 && <span className="agent-metric-col">
                      <small>LinkedIn profiles</small>
                      <span className="agent-metric-value"><strong>{linkedInCount}</strong></span>
                    </span>}
                    <span className="agent-metric-col">
                      <small>Résumé recommendations</small>
                      <span className="agent-metric-value">
                        <strong>{count === null ? "—" : count}</strong>
                        {count === 20 && <span>shown</span>}
                      </span>
                    </span>
                  </div>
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
  onRefresh,
}: {
  records: Array<{ id: string; kind: string; data: Record<string, any> }>;
  available: boolean;
  initialJobId?: string;
  onRefresh?: () => Promise<void>;
}) {
  const jobs = records.filter(
    (record): record is Job =>
      record.kind === "job" &&
      Boolean(record.data.vacancyConfirmed) &&
      !record.data.removedByRecruiter &&
      !record.data.retiredDiscoveryProvider,
  );
  const [selection, setSelection] = useState(initialJobId ?? "");
  const [details, setDetails] = useState(false);
  const [showRequirements, setShowRequirements] = useState(false);
  const [scorecard, setScorecard] = useState<JobScorecard | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [rerunning, setRerunning] = useState(false);
  const [stuck, setStuck] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!initialJobId) return;
    setSelection(initialJobId);
    setDetails(false);
    setShowRequirements(false);
    setScorecard(null);
  }, [initialJobId]);
  const job = jobs.find(({ id }) => id === selection);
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
          onOpen={(id) => {
            setSelection(id);
            setDetails(false);
            setShowRequirements(false);
            setScorecard(null);
          }}
        />
      ) : (
        <>
          <div ref={sentinelRef} className="agent-sticky-sentinel" aria-hidden="true" />
          <div className={"panel agent-match-top agent-selected-job" + (stuck ? " is-stuck" : "")}>
            <button
              type="button"
              className="secondary agent-jobs-back"
              onClick={() => setSelection("")}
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
                      onChange={(event) => {
                        setSelection(event.target.value);
                        setDetails(false);
                        setShowRequirements(false);
                        setScorecard(null);
                      }}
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
                    className="secondary"
                    aria-expanded={showRequirements}
                    aria-controls="agent-match-search-details"
                    disabled={!available}
                    onClick={() => {
                      setShowRequirements(!showRequirements);
                      setDetails(false);
                    }}
                  >
                    Search details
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
                {showRequirements && (
                  <section
                    id="agent-match-search-details"
                    className="match-job-detail-panel"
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
                {details && (
                  <section
                    id="agent-match-job-details"
                    className="match-job-detail-panel"
                    aria-label="Selected job details"
                  >
                    <JobDetails job={job} />
                  </section>
                )}
              </>
            ) : (
              <p className="muted">Confirm a job to start agent matching.</p>
            )}
          </div>
          {job &&
            (available ? (
              <JobAgentReview
                key={job.id}
                job={job}
                jobId={job.id}
                jobLabel={[job.data.title, job.data.company].filter(Boolean).join(" at ")}
                reloadNonce={reloadNonce}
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

function formatCriteriaPhrase(items: string[], limit = 3) {
  const clean = items.map((item) => item.trim()).filter(Boolean);
  if (!clean.length) return "";
  if (clean.length === 1) return clean[0];
  if (clean.length <= limit) {
    return `${clean.slice(0, -1).join(", ")} and ${clean[clean.length - 1]}`;
  }
  const extra = clean.length - limit;
  return `${clean.slice(0, limit).join(", ")}, plus ${extra} more`;
}

function buildSearchSummary(
  job: Job,
  scorecard: JobScorecard,
  focus: string,
) {
  const title = job.data.title?.trim() || "this role";
  const company = job.data.company?.trim();
  const rolePhrase = company ? `${title} candidates for ${company}` : `${title} candidates`;
  const mustPhrase = formatCriteriaPhrase(scorecard.criteria.mustHaves);
  const nicePhrase = formatCriteriaPhrase(scorecard.criteria.niceToHaves, 2);
  const parts = [`Searching for ${rolePhrase}`];
  if (mustPhrase) parts.push(`with required background in ${mustPhrase}`);
  if (nicePhrase) {
    parts.push(
      mustPhrase
        ? `and preferred experience in ${nicePhrase}`
        : `with preferred experience in ${nicePhrase}`,
    );
  }
  let summary = parts.join(", ") + ".";
  if (!mustPhrase && !nicePhrase) {
    summary = `Searching for ${rolePhrase}. Add requirements below or ask the AI assistant to define what to look for.`;
  }
  if (focus.trim()) {
    summary += ` Search focus: ${focus.trim()}.`;
  }
  return summary;
}

type SearchChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

function JobRequirementsPanel({
  job,
  jobId,
  scorecard,
  onSaved,
}: {
  job: Job;
  jobId: string;
  scorecard: JobScorecard | null;
  onSaved: (updated: JobScorecard) => void;
}) {
  const [newText, setNewText] = useState("");
  const [newBucket, setNewBucket] = useState<"mustHaves" | "niceToHaves">(
    "mustHaves",
  );
  const [editing, setEditing] = useState<{
    bucket: "mustHaves" | "niceToHaves";
    index: number;
  } | null>(null);
  const [draft, setDraft] = useState("");
  const [editBucket, setEditBucket] = useState<"mustHaves" | "niceToHaves">("mustHaves");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [searchFocus, setSearchFocus] = useState("");
  const [chatPrompt, setChatPrompt] = useState("");
  const [chatMessages, setChatMessages] = useState<SearchChatMessage[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatError, setChatError] = useState("");

  useEffect(() => {
    setSearchFocus("");
    setChatPrompt("");
    setChatMessages([]);
    setChatError("");
  }, [jobId]);

  if (!scorecard) {
    return <p className="muted">Loading search details…</p>;
  }

  const items: Array<{
    bucket: "mustHaves" | "niceToHaves";
    index: number;
    label: string;
    text: string;
  }> = [
    ...scorecard.criteria.mustHaves.map((text, index) => ({
      bucket: "mustHaves" as const,
      index,
      label: "Required",
      text,
    })),
    ...scorecard.criteria.niceToHaves.map((text, index) => ({
      bucket: "niceToHaves" as const,
      index,
      label: "Preferred",
      text,
    })),
  ];
  const remaining = Math.max(0, 12 - items.length);

  const saveCriteria = async (mustHaves: string[], niceToHaves: string[]) => {
    setSaving(true);
    setError("");
    try {
      const updated: JobScorecard = await api(
        "/jobs/" + encodeURIComponent(jobId) + "/match-scorecard",
        "PUT",
        {
          revision: scorecard.revision,
          criteria: { mustHaves, niceToHaves },
        },
      );
      onSaved(updated);
      return true;
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save requirement.",
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleAdd = async () => {
    if (saving) return;
    const trimmed = newText.trim();
    if (!trimmed) return;
    if (remaining <= 0) {
      setError("Maximum 12 requirements reached.");
      return;
    }
    if (
      items.some((item) => item.text.toLowerCase() === trimmed.toLowerCase())
    ) {
      setError("That requirement is already listed.");
      return;
    }
    const nextMust = [...scorecard.criteria.mustHaves];
    const nextNice = [...scorecard.criteria.niceToHaves];
    if (newBucket === "mustHaves") nextMust.push(trimmed);
    else nextNice.push(trimmed);
    if (await saveCriteria(nextMust, nextNice)) {
      setNewText("");
    }
  };

  const handleSaveEdit = async () => {
    if (!editing || saving) return;
    const trimmed = draft.trim();
    if (!trimmed) {
      setError("Requirement text cannot be empty.");
      return;
    }
    const nextMust = [...scorecard.criteria.mustHaves];
    const nextNice = [...scorecard.criteria.niceToHaves];
    if (items.some((item) => (
      (item.bucket !== editing.bucket || item.index !== editing.index) &&
      item.text.toLowerCase() === trimmed.toLowerCase()
    ))) {
      setError("That requirement is already listed.");
      return;
    }
    const source = editing.bucket === "mustHaves" ? nextMust : nextNice;
    const target = editBucket === "mustHaves" ? nextMust : nextNice;
    if (source === target) {
      source[editing.index] = trimmed;
    } else {
      source.splice(editing.index, 1);
      target.push(trimmed);
    }
    if (await saveCriteria(nextMust, nextNice)) {
      setEditing(null);
      setDraft("");
    }
  };

  const handleDelete = async (
    bucket: "mustHaves" | "niceToHaves",
    index: number,
  ) => {
    if (saving) return;
    const nextMust = scorecard.criteria.mustHaves.filter(
      (_, i) => !(bucket === "mustHaves" && i === index),
    );
    const nextNice = scorecard.criteria.niceToHaves.filter(
      (_, i) => !(bucket === "niceToHaves" && i === index),
    );
    if (editing?.bucket === bucket && editing.index === index) {
      setEditing(null);
      setDraft("");
    }
    await saveCriteria(nextMust, nextNice);
  };

  const handleChatSend = async () => {
    const prompt = chatPrompt.trim();
    if (!prompt || chatBusy || saving) return;
    setChatBusy(true);
    setChatError("");
    try {
      const result: {
        criteria?: { mustHaves?: string[]; niceToHaves?: string[] };
        focus?: string;
        message?: string;
      } = await api("/matches/revise-criteria", "POST", {
        jobId,
        prompt,
        criteria: scorecard.criteria,
        focus: searchFocus,
      });
      const nextMust = Array.isArray(result.criteria?.mustHaves)
        ? result.criteria.mustHaves
        : scorecard.criteria.mustHaves;
      const nextNice = Array.isArray(result.criteria?.niceToHaves)
        ? result.criteria.niceToHaves
        : scorecard.criteria.niceToHaves;
      const criteriaChanged =
        JSON.stringify(nextMust) !== JSON.stringify(scorecard.criteria.mustHaves) ||
        JSON.stringify(nextNice) !== JSON.stringify(scorecard.criteria.niceToHaves);
      if (criteriaChanged) {
        const updated: JobScorecard = await api(
          "/jobs/" + encodeURIComponent(jobId) + "/match-scorecard",
          "PUT",
          {
            revision: scorecard.revision,
            criteria: { mustHaves: nextMust, niceToHaves: nextNice },
          },
        );
        onSaved(updated);
      }
      if (typeof result.focus === "string") {
        setSearchFocus(result.focus);
      }
      const reply =
        typeof result.message === "string" && result.message.trim()
          ? result.message.trim()
          : "Updated search criteria.";
      setChatMessages((prev) => [
        ...prev,
        { id: `${Date.now()}-u`, role: "user", text: prompt },
        { id: `${Date.now()}-a`, role: "assistant", text: reply },
      ]);
      setChatPrompt("");
    } catch (cause) {
      setChatError(
        cause instanceof Error
          ? cause.message
          : "Could not update search criteria with AI.",
      );
    } finally {
      setChatBusy(false);
    }
  };

  return (
    <div className="agent-req-panel">
      <div className="agent-search-summary">
        <span className="agent-search-section-label">Candidate search summary</span>
        <p>{buildSearchSummary(job, scorecard, searchFocus)}</p>
      </div>
      <p className="muted">
        {scorecard.revision > 0 ? `Revision ${scorecard.revision} · ${scorecard.origin === "recruiter" ? "Recruiter edited" : "From job description"}` : "Draft scorecard"}
      </p>
      <div className="agent-req-input-row">
        <input
          type="text"
          value={newText}
          maxLength={350}
          disabled={saving || remaining <= 0}
          placeholder="Requirement (ex: Python programming)"
          aria-label="Add requirement"
          onChange={(event) => {
            setError("");
            setNewText(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void handleAdd();
            }
          }}
        />
        <select
          aria-label="Requirement priority"
          value={newBucket}
          disabled={saving || remaining <= 0}
          onChange={(event) =>
            setNewBucket(event.target.value as "mustHaves" | "niceToHaves")
          }
        >
          <option value="mustHaves">Required</option>
          <option value="niceToHaves">Preferred</option>
        </select>
        <button
          type="button"
          className="primary"
          disabled={saving || remaining <= 0 || !newText.trim()}
          onClick={() => void handleAdd()}
        >
          <Plus size={15} aria-hidden="true" /> Add
        </button>
      </div>
      <small className="muted agent-req-hint">
        {remaining > 0
          ? `You can add ${remaining} more requirement${remaining === 1 ? "" : "s"} · Click any tag to edit`
          : "Maximum 12 requirements reached · Click any tag to edit or remove"}
      </small>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {items.length ? (
        <div
          className="agent-req-tags"
          role="list"
          aria-label="Job requirements"
        >
          {items.map(({ bucket, index, label, text }) => {
            const isEditing =
              editing?.bucket === bucket && editing.index === index;
            if (isEditing) {
              return (
                <div
                  key={`${bucket}-${index}`}
                  className="agent-req-tag-editor"
                  role="listitem"
                >
                  <input
                    type="text"
                    value={draft}
                    maxLength={350}
                    disabled={saving}
                    autoFocus
                    aria-label={`Edit ${label.toLowerCase()} requirement`}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleSaveEdit();
                      } else if (event.key === "Escape") {
                        setEditing(null);
                        setError("");
                      }
                    }}
                  />
                  <select
                    aria-label="Updated requirement priority"
                    value={editBucket}
                    disabled={saving}
                    onChange={(event) => setEditBucket(event.target.value as "mustHaves" | "niceToHaves")}
                  >
                    <option value="mustHaves">Required</option>
                    <option value="niceToHaves">Preferred</option>
                  </select>
                  <button
                    type="button"
                    className="primary"
                    disabled={saving}
                    onClick={() => void handleSaveEdit()}
                    aria-label="Save requirement"
                  >
                    <Check size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={saving}
                    onClick={() => {
                      setEditing(null);
                      setError("");
                    }}
                    aria-label="Cancel editing"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              );
            }
            return (
              <div
                key={`${bucket}-${index}`}
                className={
                  "agent-req-tag" +
                  (bucket === "niceToHaves" ? " is-preferred" : "")
                }
                role="listitem"
              >
                <button
                  type="button"
                  className="agent-req-tag-text"
                  title={`Click to edit (${label})`}
                  disabled={saving}
                  onClick={() => {
                    setEditing({ bucket, index });
                    setEditBucket(bucket);
                    setDraft(text);
                    setError("");
                  }}
                >
                  <span className="agent-req-tag-kind">
                    {label === "Required" ? "Req" : "Pref"}
                  </span>
                  <span>{text}</span>
                </button>
                <button
                  type="button"
                  className="agent-req-tag-remove"
                  aria-label={`Remove ${text}`}
                  title="Remove requirement"
                  disabled={saving}
                  onClick={() => void handleDelete(bucket, index)}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="muted">No requirements added yet. Add one above.</p>
      )}
      <div className="agent-search-chat" aria-label="AI search assistant">
        <div className="agent-search-chat-head">
          <Sparkle size={15} weight="fill" aria-hidden="true" />
          <span>Refine search with AI</span>
        </div>
        {chatMessages.length > 0 ? (
          <div className="agent-search-chat-messages" role="log" aria-live="polite">
            {chatMessages.map((msg) => (
              <div
                key={msg.id}
                className={"agent-search-chat-bubble is-" + msg.role}
              >
                {msg.text}
              </div>
            ))}
          </div>
        ) : (
          <p className="muted agent-search-chat-empty">
            Chat with the AI to add, remove, or switch required and preferred points, or adjust how candidates are searched.
          </p>
        )}
        {chatError && (
          <p className="error" role="alert">
            {chatError}
          </p>
        )}
        <form
          className="agent-search-chat-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void handleChatSend();
          }}
        >
          <textarea
            rows={2}
            maxLength={600}
            disabled={chatBusy || saving}
            aria-label="Ask AI to adjust search requirements and preferred skills"
            placeholder="e.g. Make Docker preferred instead of required, and add RAG pipeline experience…"
            value={chatPrompt}
            onChange={(event) => {
              setChatError("");
              setChatPrompt(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void handleChatSend();
              }
            }}
          />
          <button
            type="submit"
            className="primary agent-search-chat-send"
            disabled={chatBusy || saving || !chatPrompt.trim()}
          >
            {chatBusy ? (
              <CircleNotch size={15} className="agent-chat-spin" aria-hidden="true" />
            ) : (
              <PaperPlaneRight size={15} weight="fill" aria-hidden="true" />
            )}
            <span>{chatBusy ? "Updating…" : "Send"}</span>
          </button>
        </form>
      </div>
    </div>
  );
}

function JobAgentReview({
  job,
  jobId,
  jobLabel,
  reloadNonce,
  passedResumes,
  onRefresh,
  onScorecard,
}: {
  job: Job;
  jobId: string;
  jobLabel: string;
  reloadNonce: number;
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

  async function handleTogglePlacement(candidate: Candidate, nextPassed: boolean) {
    setTogglingHash(candidate.resumeHash);
    setPlacementOverrides((prev) => ({ ...prev, [candidate.resumeHash]: nextPassed }));
    setError("");
    const placementMeta = {
      jobId,
      clientId: typeof (job.data as Record<string, any>).clientId === "string"
        ? ((job.data as Record<string, any>).clientId as string)
        : "",
      jobTitle: job.data.title ?? "",
      company: job.data.company ?? "",
      location: job.data.location ?? "",
      resumeHash: candidate.resumeHash,
      candidateName: candidate.candidateName,
      fileName: candidate.fileName,
      cvScore: candidate.cvScore ?? null,
    };
    try {
      await api(endpoint + "/agent-match/placement", "PUT", {
        resumeHash: candidate.resumeHash,
        candidateName: candidate.candidateName,
        fileName: candidate.fileName,
        cvScore: candidate.cvScore ?? null,
        passed: nextPassed,
      });
      setLocalPlacementPassed(placementMeta, false);
      await onRefresh?.();
      setPlacementOverrides((prev) => {
        const next = { ...prev };
        delete next[candidate.resumeHash];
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
          delete next[candidate.resumeHash];
          return next;
        });
      } else {
        setPlacementOverrides((prev) => {
          const next = { ...prev };
          delete next[candidate.resumeHash];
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
      {Boolean(view.linkedInMatches?.length) && (
        <section className="agent-sourced-evidence" aria-label="LinkedIn profile evidence">
          <h2>LinkedIn profile evidence</h2>
          <ul className="workspace-record-list">
            {view.linkedInMatches?.map(({ source_id, profile, assessment }) => {
              const rowId = "linkedin:" + source_id;
              const expanded = candidateId === rowId;
              const evidenceId = "match-linkedin-evidence-" + encodeURIComponent(source_id);
              const { required, preferred } = assessment.coverage;
              const availability = profile.openToWork === true
                ? "Open to work"
                : profile.openToWork === false ? "Not marked open to work" : "Availability unknown";
              return (
                <li className="workspace-record-row confirmed-record-row agent-result-row" key={source_id}>
                  <button
                    type="button"
                    className="agent-sourced-trigger"
                    aria-expanded={expanded}
                    aria-controls={evidenceId}
                    aria-label={(expanded ? "Hide evidence for " : "View evidence for ") + profile.name}
                    onClick={() => setCandidateId(expanded ? "" : rowId)}
                  >
                    <span className="list-card-lead">
                      <PersonInitialsAvatar name={profile.name} />
                      <span className="workspace-record-copy">
                        <span className="agent-candidate-title-row">
                          <strong>{profile.name}</strong>
                          <span className={"agent-recommendation-pill " + (assessment.recommended ? "is-recommended" : "is-review")}>
                            {assessment.recommended && <Check size={12} weight="bold" aria-hidden="true" />}
                            {assessment.recommended ? "Recommended" : "Needs review"}
                          </span>
                        </span>
                        {profile.headline && <small>{profile.headline}</small>}
                        <small>{availability}</small>
                      </span>
                    </span>
                    <span className="workspace-record-actions agent-result-actions">
                      {(required > 0 || preferred > 0) && (
                        <span className="agent-row-metrics">
                          <EvidenceCoverage coverage={assessment.coverage} />
                        </span>
                      )}
                      <CaretDown size={16} className={"candidate-row-caret" + (expanded ? " is-open" : "")} aria-hidden="true" />
                    </span>
                  </button>
                  <div className="agent-sourced-body" id={evidenceId} hidden={!expanded}>
                    {expanded && (
                      <>
                        <LinkedInEvidence checks={assessment.checks} />
                        <a href={profile.sourceUrl} target="_blank" rel="noreferrer">Open LinkedIn profile</a>
                      </>
                    )}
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
            const expanded = candidate.resumeHash === candidateId;
            const evidenceId = "match-evidence-" + candidate.resumeHash;
            const { required, preferred, supportedRequired, supportedPreferred } = candidate.coverage;
            const isRecommended = hasRecommendationGroups
              ? index < matches.length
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
            return (
              <li
                key={candidate.resumeHash}
                className="workspace-record-row confirmed-record-row agent-result-row"
                role="button"
                tabIndex={0}
                aria-expanded={expanded}
                aria-controls={expanded ? evidenceId : undefined}
                aria-label={
                  (expanded ? "Hide evidence for " : "View evidence for ") +
                  candidate.candidateName
                }
                onClick={() =>
                  setCandidateId(expanded ? "" : candidate.resumeHash)
                }
                onKeyDown={(e) => {
                  if (
                    e.target === e.currentTarget &&
                    (e.key === "Enter" || e.key === " ")
                  ) {
                    e.preventDefault();
                    setCandidateId(expanded ? "" : candidate.resumeHash);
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
                    {(required > 0 || preferred > 0) && (
                      <>
                        <span
                          className="agent-metric-col"
                          aria-label={`${supportedRequired} of ${required} required criteria supported`}
                        >
                          <small>Required</small>
                          <span className="agent-metric-value">
                            <strong>{supportedRequired}</strong>
                            <span>of {required}</span>
                          </span>
                        </span>
                        {preferred > 0 && (
                          <span
                            className="agent-metric-col"
                            aria-label={`${supportedPreferred} of ${preferred} preferred criteria supported`}
                          >
                            <small>Preferred</small>
                            <span className="agent-metric-value">
                              <strong>{supportedPreferred}</strong>
                              <span>of {preferred}</span>
                            </span>
                          </span>
                        )}
                      </>
                    )}
                    {candidate.cvScore != null && (
                      <span
                        className="agent-metric-col"
                        aria-label={
                          "CV evidence score " +
                          candidate.cvScore.toFixed(1) +
                          " out of 10"
                        }
                        title="CV evidence score. Required criteria count twice as much as preferred criteria."
                      >
                        <small>CV evidence</small>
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
                      void handleTogglePlacement(candidate, !isPassed);
                    }}
                  >
                    <span className="agent-status-track" aria-hidden="true">
                      <span className="agent-status-thumb" />
                    </span>
                    <span>{isPassed ? "Passed" : "Waiting"}</span>
                  </button>
                  <CaretDown
                    size={16}
                    className={"candidate-row-caret" + (expanded ? " is-open" : "")}
                    aria-hidden="true"
                  />
                </div>
                {expanded && (() => {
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
                  <div
                    className="agent-match-evidence"
                    id={evidenceId}
                    onClick={(e) => e.stopPropagation()}
                  >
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
                  );
                })()}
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
    </section>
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
