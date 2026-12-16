
import { useCallback, useEffect, useRef, useState } from "react";
import { hasJobContact } from "./job-page-labels";
import { createPortal } from "react-dom";
import {
  ArrowClockwise,
  ArrowLeft,
  ArrowSquareOut,
  ArrowsDownUp,
  CaretDown,
  CaretUp,
  Check,
  CheckCircle,
  CircleNotch,
  DownloadSimple,
  DotsThreeVertical,
  Info,
  List,
  MagnifyingGlass,
  PushPin,
  SlidersHorizontal,
  Sparkle,
  SquaresFour,
  User,
  X,
} from "@phosphor-icons/react";
import { ApiError, api, apiUrl } from "./api";
import { PersonInitialsAvatar, EmployerAvatar } from "./AgentAvatar";
import { mergePlacementRecords, setLocalPlacementPassed } from "./agent-placements";
import { CandidateAiSummary, ResumePreviewCard, jobFitSummary } from "./CandidateAiSummary";
import { JobRequirementsPanel, buildSearchSummary, type JobScorecard } from "./JobRequirementsPanel";
import { RankCriteriaLists, useRankCriteriaChat, type RankExcludeAction } from "./RankCriteriaChat";
import { LinkedInEvidence } from "./TalentSourcing";
import { CandidateResumeProfile, SkillTagsList } from "./CandidateRecords";
import { CandidateSidebarProfile, candidateProfileLocation } from "./CandidateSidebarProfile";
import { JobDetailsDrawer } from "./MatchRecords";
import GlassFolder, { type ArtPreset, type FolderFile } from "./components/ui/glass-folder-cards";
import { jobBasicDetails, JobFolderContactActions } from "./DiscoveryMonitor";
import "./agent-match.css";

type Job = {
  id: string;
  kind: string;
  data: {
    title?: string;
    company?: string;
    logoUrl?: string | null;
    companyLogo?: string | null;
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
  method?: "gemini";
  matches: Candidate[];
  needsReview?: Candidate[];
  recommendedCount?: number;
  needsReviewCount?: number;
};
type LinkedInMatch = {
  source_id: string;
  profile: Record<string, unknown> & { sourceUrl: string; name: string; headline: string; location?: string; photoUrl?: string; skills?: string[]; openToWork?: boolean | null };
  assessment: {
    method?: "gemini" | "rules";
    recommended: boolean;
    overallScore: number | null;
    coverage: Pick<Candidate["coverage"], "required" | "supportedRequired" | "preferred" | "supportedPreferred">;
    checks: Parameters<typeof LinkedInEvidence>[0]["checks"];
    roleEvidence?: Array<{
      criterion: string;
      verdict: string;
      reason: string;
      references: Array<{ section?: string; text: string; url: string }>;
    }>;
  };
};

function linkedInCandidateSummary(
  profile: LinkedInMatch["profile"],
) {
  const sentences: string[] = [];
  const headline = profile.headline.trim().replace(/^[\s\-–—]+/u, "").replace(/^at\s+/iu, "");
  if (headline) sentences.push(headline.endsWith(".") ? headline : headline + ".");
  if (profile.location?.trim()) sentences.push(`Based in ${profile.location.trim()}.`);
  if (!sentences.length) sentences.push("No summary is available from this profile yet.");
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
  excludedLinkedInCount?: number;
  excludedLinkedInMatches?: Array<LinkedInMatch & { exclusionReason?: string }>;
  searchDetails?: RankParameters;
};
type RankParameters = {
  jobInputs: Record<string, string | string[]>;
  jobSource: string | null;
  indexedResumes: number;
  linkedInProfiles: number;
  geminiProfiles: number;
  geminiEnabled?: boolean;
  resumeMethod: "gemini" | "rules" | null;
};
type RankParametersStatus = RankParameters & { state: AgentResponse["state"] };

function RankSearchOverview({ details, scorecard }: { details: RankParametersStatus | null; scorecard: JobScorecard | null }) {
  if (!details) return null;
  const { jobInputs, indexedResumes, linkedInProfiles, geminiProfiles, geminiEnabled, resumeMethod, state } = details;
  const fields = [
    ["Role", jobInputs.title],
    ["Employer", jobInputs.company],
    ["Location", jobInputs.location],
    ["Level", jobInputs.level],
    ["Experience", jobInputs.experience],
    ["Education", jobInputs.education],
  ].flatMap(([label, value]) => typeof label === "string" && typeof value === "string" && value.trim() ? [[label, value]] : []);
  const description = typeof jobInputs.description === "string" ? jobInputs.description : "";
  const explicitOverview = description.match(/(?:^|\n)(?:job overview|role overview|role summary|about the role)[ \t]*:?\s*\n([\s\S]+?)(?=\n(?:duties(?:\s*(?:&|and)\s*responsibilities)?|(?:key\s+)?responsibilities|job description|requirements|qualifications)\b|\n\s*\n|$)/i)?.[1];
  const excerpt = (explicitOverview ?? description)
    .replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const overview = excerpt.length > 340 ? excerpt.slice(0, 340).replace(/\s+\S*$/, "") + "…" : excerpt;
  const reviewStatus = state === "running" ? "A review is running. The last available results are shown."
    : state === "retrying" ? "The latest review needs to retry. The last available results are shown."
    : state === "queued" ? "A review is queued."
    : state === "needs_scorecard" ? "Add scorecard criteria to evaluate candidates."
    : null;

  return (
    <div className="rank-search-overview">
      <section className="agent-search-summary">
        <h3>What Rank reads from the job</h3>
        {overview && <p>{overview}</p>}
        {fields.length > 0 && (
          <dl className="rank-search-job-fields">
            {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
        )}
      </section>
      <section className="agent-search-summary">
        <h3>What Rank looks for in Talent</h3>
        <p>Rank checks these criteria against saved résumés and LinkedIn profiles for this job.</p>
        {scorecard ? <RankCriteriaLists criteria={scorecard.criteria} /> : <p className="muted">Loading candidate criteria…</p>}
        <dl className="rank-search-job-fields rank-search-review-fields">
          <div>
            <dt>Indexed résumés</dt>
            <dd>{indexedResumes} in scope · {resumeMethod === "gemini" ? "Gemini evidence review" : geminiEnabled ? "Awaiting Gemini review" : "Gemini unavailable"}</dd>
          </div>
          <div>
            <dt>Saved LinkedIn profiles</dt>
            <dd>{linkedInProfiles} in scope{linkedInProfiles > 0 && ` · ${geminiProfiles} with Gemini assessments`}</dd>
          </div>
        </dl>
        {!(geminiProfiles > 0 || resumeMethod === "gemini") && linkedInProfiles > 0 && !geminiEnabled && (
          <p>The available LinkedIn assessments use rule-based evidence checks.</p>
        )}
        {reviewStatus && <p role="status">{reviewStatus}</p>}
      </section>
    </div>
  );
}

function RankParametersDrawer({
  job,
  scorecard,
  parameters,
  onSaved,
  onRefresh,
  onExcludeAction,
  onClose,
}: {
  job: Job;
  scorecard: JobScorecard | null;
  parameters: RankParametersStatus | null;
  onSaved: (updated: JobScorecard) => void;
  onRefresh?: () => Promise<void> | void;
  onExcludeAction: (action: RankExcludeAction) => void;
  onClose: () => void;
}) {
  const initialExperience =
    typeof (job.data as Record<string, unknown>).experience === "string"
      ? String((job.data as Record<string, unknown>).experience).trim()
      : "";
  const initialLanguage =
    typeof (job.data as Record<string, unknown>).language === "string"
      ? String((job.data as Record<string, unknown>).language).trim()
      : Array.isArray((job.data as Record<string, unknown>).languages)
        ? ((job.data as Record<string, unknown>).languages as unknown[]).filter((v): v is string => typeof v === "string").join(", ")
        : "";
  const [searchFocus, setSearchFocus] = useState("");
  const [scopeLocation, setScopeLocation] = useState(job.data.location ?? "");
  const [scopeExperience, setScopeExperience] = useState(initialExperience);
  const [scopeLanguage, setScopeLanguage] = useState(initialLanguage);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatExpanded, setChatExpanded] = useState(false);
  const { messages, prompt, setPrompt, proposal, currentProposal, setProposal, pending, error, send, apply } =
    useRankCriteriaChat(job.id, scorecard, onSaved, {
      focus: searchFocus,
      location: scopeLocation,
      experience: scopeExperience,
      language: scopeLanguage,
      onApplied: (patch) => {
        setSearchFocus(patch.focus);
        setScopeLocation(patch.location);
        setScopeExperience(patch.experience);
        setScopeLanguage(patch.language);
        void onRefresh?.();
        if (patch.excludeAction && patch.excludeAction.type !== "none") {
          onExcludeAction(patch.excludeAction);
        }
      },
    });

  const content = (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-drawer-floating-actions rank-preferences-floating-actions" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header-actions">
          <button
            type="button"
            className="icon-button"
            aria-label="Close parameters"
            title="Close parameters"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
          >
            <X size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={"icon-button" + (chatOpen ? " is-active" : "")}
            aria-label={chatOpen ? "Close AI chat" : "Open AI chat"}
            aria-expanded={chatOpen}
            title={chatOpen ? "Close AI chat" : "Open AI chat"}
            onClick={(e) => {
              e.stopPropagation();
              setChatOpen((open) => !open);
            }}
          >
            <Sparkle size={18} weight={chatOpen ? "fill" : "regular"} aria-hidden="true" />
          </button>
        </div>
      </div>
      {chatOpen && (
        <section
          className={"rank-floating-ai-chat" + (chatExpanded ? " is-expanded" : "")}
          aria-label="AI requirements chat"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="rank-floating-ai-chat-head">
            <span>
              <Sparkle size={14} weight="fill" aria-hidden="true" /> Refine with Gemini
            </span>
            <div className="rank-floating-ai-chat-head-actions">
              <button
                type="button"
                className="icon-button"
                aria-expanded={chatExpanded}
                aria-label={chatExpanded ? "Collapse AI chat" : "Expand AI chat"}
                title={chatExpanded ? "Collapse AI chat" : "Expand AI chat"}
                onClick={() => setChatExpanded((open) => !open)}
              >
                {chatExpanded ? <CaretDown size={16} aria-hidden="true" /> : <CaretUp size={16} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Close AI chat"
                title="Close AI chat"
                onClick={() => setChatOpen(false)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
          {(chatExpanded || messages.length > 0 || currentProposal || proposal || error) && (
            <div className="rank-floating-ai-chat-body" role="log" aria-label="Gemini conversation log">
              {messages.length === 0 ? (
                <p className="muted">Ask what Rank checks or propose changes to the job’s Required and Preferred criteria.</p>
              ) : (
                (chatExpanded ? messages : messages.slice(-4)).map(({ id, role, text }) => (
                  <div key={id} className={`intake-preferences-chat-msg is-${role}`}>
                    <strong>{role === "user" ? "You" : "AI"}</strong>
                    <span>{text}</span>
                  </div>
                ))
              )}
              {currentProposal && (
                <div className="rank-chat-proposal">
                  <h4>Proposed changes</h4>
                  {(currentProposal.location !== scopeLocation ||
                    currentProposal.experience !== scopeExperience ||
                    currentProposal.language !== scopeLanguage ||
                    currentProposal.focus !== searchFocus ||
                    currentProposal.excludeAction) && (
                    <ul className="muted" style={{ margin: "0 0 8px", paddingLeft: "18px", fontSize: "12px" }}>
                      {currentProposal.location !== scopeLocation && (
                        <li><strong>Location:</strong> {currentProposal.location || "Any"}</li>
                      )}
                      {currentProposal.experience !== scopeExperience && (
                        <li><strong>Experience:</strong> {currentProposal.experience || "Not specified"}</li>
                      )}
                      {currentProposal.language !== scopeLanguage && (
                        <li><strong>Language:</strong> {currentProposal.language || "Any"}</li>
                      )}
                      {currentProposal.focus !== searchFocus && (
                        <li><strong>Summary focus:</strong> {currentProposal.focus}</li>
                      )}
                      {currentProposal.excludeAction && (
                        <li>
                          <strong>Candidate list:</strong>{" "}
                          {currentProposal.excludeAction.type === "keep_only_locations"
                            ? `Move candidates outside ${currentProposal.excludeAction.values.join(", ")} to Excluded`
                            : currentProposal.excludeAction.type === "exclude_locations"
                              ? `Move candidates in ${currentProposal.excludeAction.values.join(", ")} to Excluded`
                              : currentProposal.excludeAction.type === "exclude_names"
                                ? `Exclude ${currentProposal.excludeAction.values.join(", ")}`
                                : "Restore all manually excluded candidates"}
                        </li>
                      )}
                    </ul>
                  )}
                  <RankCriteriaLists criteria={currentProposal.criteria} />
                  <div className="rank-chat-actions">
                    <button type="button" className="primary" disabled={!!pending} onClick={() => void apply()}>
                      {pending === "apply" ? "Applying…" : "Apply changes"}
                    </button>
                    <button type="button" className="secondary" disabled={!!pending} onClick={() => setProposal(null)}>Dismiss</button>
                  </div>
                </div>
              )}
              {proposal && !currentProposal && <p className="muted" role="status">The scorecard changed. Ask Gemini to revise the latest version.</p>}
              {error && <p className="error" role="alert">{error}</p>}
            </div>
          )}
          <form
            className="intake-preferences-chat-form rank-floating-ai-chat-form"
            onSubmit={event => {
              event.preventDefault();
              void send();
            }}
          >
            <textarea
              aria-label="Message Gemini"
              placeholder="Ask AI to update requirements (e.g. only Singapore candidates)…"
              rows={3}
              maxLength={16000}
              value={prompt}
              disabled={!scorecard || !!pending}
              onChange={event => setPrompt(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }}
            />
            <button
              type="submit"
              className="primary intake-preferences-chat-send"
              disabled={!scorecard || !!pending || !prompt.trim()}
            >
              <Sparkle size={15} weight="fill" aria-hidden="true" />
              <span>{pending === "send" ? "Updating…" : "Ask AI"}</span>
            </button>
          </form>
        </section>
      )}
      <section
        id="agent-match-search-details"
        className="intake-preferences-drawer rank-preferences-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rank-search-details-drawer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="intake-preferences-header">
          <div>
            <h2 id="rank-search-details-drawer-title">Parameters</h2>
            <p>{job.data.title || "Untitled job"}</p>
          </div>
        </header>
        <div className="intake-preferences-body">
          {scorecard && (
            <div className="agent-search-summary">
              <span className="agent-search-section-label">Candidate search summary</span>
              <p>{buildSearchSummary(job, scorecard, searchFocus)}</p>
            </div>
          )}
          {parameters && (
            <section className="intake-preferences-section" aria-labelledby="rank-scope-title">
              <div className="intake-preferences-section-heading">
                <h3 id="rank-scope-title">Search scope</h3>
                <span className="muted">
                  {parameters.indexedResumes} résumés · {parameters.linkedInProfiles} LinkedIn profiles
                </span>
              </div>
              <div className="intake-targeting-bar">
                <div className="intake-filter-input" title={scopeLocation || "Any"}>
                  <span>Location</span>
                  <strong className="rank-scope-value">{scopeLocation || "Any"}</strong>
                </div>
                <div className="intake-filter-input" title={scopeExperience || "Not specified"}>
                  <span>Experience</span>
                  <strong className="rank-scope-value">{scopeExperience || "Not specified"}</strong>
                </div>
                <div className="intake-filter-input" title={scopeLanguage || "Any"}>
                  <span>Language</span>
                  <strong className="rank-scope-value">{scopeLanguage || "Any"}</strong>
                </div>
              </div>
            </section>
          )}
          <section className="intake-preferences-section" aria-labelledby="rank-requirements-title">
            <h3 id="rank-requirements-title">Job requirements</h3>
            <JobRequirementsPanel
              job={job}
              jobId={job.id}
              scorecard={scorecard}
              searchFocus={searchFocus}
              showSearchSummary={false}
              hideMeta
              onSaved={onSaved}
            />
          </section>
        </div>
      </section>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}

const decisions = {
  supported: "Supported",
  partial: "Partial",
  not_found: "Needs review",
  unassessable: "Needs review",
};
const resumeUrl = (candidate: Candidate) =>
  apiUrl("/resume-index/resumes/" + encodeURIComponent(candidate.resumeHash));

type JobMatchStatus = {
  id: string;
  geminiProfiles: number;
  rankedCount: number;
  state: AgentResponse["state"];
  count: number | null;
};

function AgentMatchJobs({
  jobs,
  available,
  selectedCounts,
  onOpen,
  inProgressJobIds,
  stageError,
  onSaveStage,
  jobStatuses: statuses,
}: {
  jobs: Job[];
  available: boolean;
  selectedCounts: Map<string, number>;
  onOpen: (id: string) => void;
  inProgressJobIds: ReadonlySet<string> | null;
  stageError: string;
  onSaveStage: (id: string, enabled: boolean) => Promise<void>;
  jobStatuses: Record<string, JobMatchStatus>;
}) {

  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [companyFilter, setCompanyFilter] = useState("");
  const [pinnedJobIds, setPinnedJobIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("talentor.rank.pinned");
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
  const [openJobMenuId, setOpenJobMenuId] = useState<string | null>(null);
  const togglePinJob = (jobId: string) => {
    setPinnedJobIds((prev) => {
      const next = prev.includes(jobId) ? prev.filter((id) => id !== jobId) : [jobId, ...prev];
      try {
        localStorage.setItem("talentor.rank.pinned", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const companies = [
    ...new Set(jobs.map((j) => j.data.company).filter(Boolean) as string[]),
  ].sort();

  const visibleJobs = jobs
    .filter((job) => {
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
    })
    .sort((a, b) => {
      const aPin = pinnedJobIds.includes(a.id);
      const bPin = pinnedJobIds.includes(b.id);
      if (aPin !== bPin) return aPin ? -1 : 1;
      return 0;
    });

  const [draggedJobId, setDraggedJobId] = useState<string | null>(null);
  const [dropZone, setDropZone] = useState<"progress" | "ready" | null>(null);
  const [togglingJobId, setTogglingJobId] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState("");

  async function toggleRankEnabled(jobItem: Job, nextEnabled: boolean) {
    if (!inProgressJobIds || togglingJobId || inProgressJobIds.has(jobItem.id) === nextEnabled) return;
    setTogglingJobId(jobItem.id);
    setToggleError("");
    try {
      await onSaveStage(jobItem.id, nextEnabled);
    } catch (cause) {
      setToggleError(cause instanceof Error ? cause.message : "Could not save the job stage.");
    } finally {
      setTogglingJobId(null);
    }
  }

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
          <div className="rank-view-toggle" role="group" aria-label="View mode">
            <button
              type="button"
              className={"secondary" + (viewMode === "list" ? " is-active" : "")}
              aria-label="List view"
              title="List view"
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
            >
              <List size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={"secondary" + (viewMode === "grid" ? " is-active" : "")}
              aria-label="Grid view"
              title="Grid view"
              aria-pressed={viewMode === "grid"}
              onClick={() => setViewMode("grid")}
            >
              <SquaresFour size={18} aria-hidden="true" />
            </button>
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
      {toggleError && <p className="error" role="alert">{toggleError}</p>}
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
      {stageError && <p className="error" role="status">{stageError}</p>}
      {jobs.length > 0 && inProgressJobIds === null && viewMode === "list" ? (
        !stageError && <p className="muted" role="status">Loading saved Rank stages…</p>
      ) : visibleJobs.length ? (
        viewMode === "grid" ? (
          <div className="rank-jobs-folder-grid" aria-label="Jobs grid">
            {visibleJobs.map((job, index) => {
              const status = available ? statuses[job.id] : "unavailable";
              const selectedCount = selectedCounts.get(job.id) ?? 0;
              const title = job.data.title || "Untitled job";
              const artPresets: ArtPreset[] = ["aurora", "glacier", "dusk", "verdant", "ember"];
              const isDarkTheme =
                typeof document !== "undefined" &&
                (document.documentElement.dataset.theme === "dark" ||
                  ["sketch-black", "carbon", "graphite", "tahoe-obsidian", "clay-charcoal", "clay-navy", "clay-espresso", "aurora", "cobalt", "midnight", "indigo", "plum", "formal-dark"].includes(
                    document.documentElement.dataset.talentTheme ?? "",
                  ));
              const folderFiles: FolderFile[] = [
                {
                  name: job.data.location?.trim() || "Location unspecified",
                  meta: "Location",
                },
                {
                  name: job.data.company?.trim() || "Company not stated",
                  meta: "Company",
                },
                {
                  name: title,
                  meta: "Role",
                },
              ];
              return (
                <div
                  key={job.id}
                  className="rank-jobs-folder-cell"
                  style={{ flexDirection: "column", alignItems: "center", gap: 12 }}
                >
                  <GlassFolder
                    label={title}
                    meta={[job.data.company, selectedCount > 0 ? `${selectedCount} selected` : undefined].filter(Boolean).join(" · ") || undefined}
                    tone={isDarkTheme ? "dark" : "light"}
                    art={artPresets[index % artPresets.length]}
                    seed={index + 3}
                    width={300}
                    appearDelay={Math.min(index * 70, 350)}
                    action="none"
                    logo={<EmployerAvatar company={job.data.company} logoUrl={job.data.logoUrl ?? job.data.companyLogo} size={40} />}
                    files={folderFiles}
                    menu={[]}
                    open={false}
                    onOpenChange={() => {
                      if (available) onOpen(job.id);
                    }}
                    onFileSelect={() => {
                      if (available) onOpen(job.id);
                    }}
                  />
                  <button
                    type="button"
                    className="icon-button job-card-menu-trigger"
                    aria-expanded={openJobMenuId === job.id}
                    aria-haspopup="menu"
                    aria-label="Job actions"
                    title="Job actions"
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenJobMenuId((current) => current === job.id ? null : job.id);
                    }}
                  >
                    <DotsThreeVertical size={20} weight="bold" aria-hidden="true" />
                  </button>
                  {openJobMenuId === job.id && (
                    <div className="job-card-action-menu" role="menu">
                      <button type="button" role="menuitem" onClick={() => { togglePinJob(job.id); setOpenJobMenuId(null); }}>
                        <PushPin size={16} weight={pinnedJobIds.includes(job.id) ? "fill" : "regular"} />
                        {pinnedJobIds.includes(job.id) ? "Unpin job" : "Pin job"}
                      </button>
                    </div>
                  )}
                  <JobFolderContactActions
                    profileUrl={(job.data as Record<string, unknown>)?.contactProfileUrl ?? (job.data as Record<string, unknown>)?.sourceUrl}
                    email={(job.data as Record<string, unknown>)?.contactEmail}
                    phone={(job.data as Record<string, unknown>)?.contactPhone ?? (job.data as Record<string, unknown>)?.phone}
                  />
                </div>
              );
            })}
          </div>
        ) : (
        <div className="discovery-horizontal-list" aria-label="Jobs">
          {(() => {
            const inProgressJobs = visibleJobs.filter(({ id }) => inProgressJobIds?.has(id));
            const inReadyJobs = visibleJobs.filter(({ id }) => !inProgressJobIds?.has(id));
            const renderRankJobCard = (job: Job, inProgress: boolean) => {
              const status = available ? statuses[job.id] : "unavailable";
              const geminiProfiles = typeof status === "object" ? status.geminiProfiles : "—";
              const rankedCount = typeof status === "object" ? status.rankedCount : "—";
              const selectedCount = selectedCounts.get(job.id) ?? 0;
              const title = job.data.title || "Untitled job";
              const stateLabel = typeof status === "object"
                ? (status.state === "running" ? "Ranking…" : status.state === "queued" ? "Queued" : status.state === "retrying" ? "Retrying…" : "Ready")
                : "";
              return (
                <div
                  key={job.id}
                  draggable={available}
                  onDragStart={(event) => {
                    setDraggedJobId(job.id);
                    event.dataTransfer.setData("text/plain", job.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    setDraggedJobId(null);
                    setDropZone(null);
                  }}
                  className={
                    "discovery-job-card" +
                    (available ? " is-clickable agent-job-card" : "") +
                    (draggedJobId === job.id ? " is-dragging" : "")
                  }
                  role={available ? "button" : undefined}
                  tabIndex={available ? 0 : undefined}
                  aria-label={available ? "View matches for " + title : undefined}
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest(".discovery-row-actions")) return;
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
                      <EmployerAvatar company={job.data.company} logoUrl={job.data.logoUrl ?? job.data.companyLogo} size={68} />
                      <div className="discovery-row-main">
                        <div className="discovery-row-title-line">
                          <strong className="discovery-row-title">{title}</strong>
                          {pinnedJobIds.includes(job.id) && (
                            <span className="rank-pinned-badge" title="Pinned job">
                              <PushPin size={13} weight="fill" aria-label="Pinned" />
                            </span>
                          )}
                          {inProgress && stateLabel && (
                            <span className="muted" style={{ fontSize: 12, marginLeft: 8, whiteSpace: "nowrap" }}>
                              {stateLabel}
                            </span>
                          )}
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
                      <span className="agent-metric-col">
                        <small>Gemini reviewed</small>
                        <span className="agent-metric-value"><strong>{geminiProfiles}</strong></span>
                      </span>
                      <span className="agent-metric-col">
                        <small>Ranked</small>
                        <span className="agent-metric-value"><strong>{rankedCount}</strong></span>
                      </span>
                      <button
                        type="button"
                        className="icon-button job-card-menu-trigger"
                        aria-expanded={openJobMenuId === job.id}
                        aria-haspopup="menu"
                        aria-label="Job actions"
                        title="Job actions"
                        onClick={(event) => {
                          event.stopPropagation();
                          setOpenJobMenuId((current) => current === job.id ? null : job.id);
                        }}
                      >
                        <DotsThreeVertical size={20} weight="bold" aria-hidden="true" />
                      </button>
                      {openJobMenuId === job.id && (
                        <div className="job-card-action-menu" role="menu" onClick={(event) => event.stopPropagation()}>
                          {inProgress && (
                            <button type="button" role="menuitem" disabled={togglingJobId === job.id} onClick={() => { void toggleRankEnabled(job, false); setOpenJobMenuId(null); }}>
                              {togglingJobId === job.id ? "Pausing…" : "Pause ranking"}
                            </button>
                          )}
                          {!inProgress && available && (
                            <button type="button" role="menuitem" disabled={togglingJobId === job.id} onClick={() => { void toggleRankEnabled(job, true); setOpenJobMenuId(null); }}>
                              {togglingJobId === job.id ? "Resuming…" : "Resume ranking"}
                            </button>
                          )}
                          <button type="button" role="menuitem" onClick={() => { togglePinJob(job.id); setOpenJobMenuId(null); }}>
                            <PushPin size={16} weight={pinnedJobIds.includes(job.id) ? "fill" : "regular"} />
                            {pinnedJobIds.includes(job.id) ? "Unpin job" : "Pin job"}
                          </button>
                        </div>
                      )}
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
                  </div>
                </div>
              );
            };
            return (
              <>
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
                    if (jobItem) void toggleRankEnabled(jobItem, true);
                  }}
                >
                  <div className="intake-stage-header">
                    <h2>In Progress</h2>
                    <span className="muted">{inProgressJobs.length}</span>
                  </div>
                  {inProgressJobs.length === 0 ? (
                    <div className="intake-drop-placeholder">
                      <p className="muted">Drag a job here from In Ready to enable ranking and seek new candidates from the talent list.</p>
                    </div>
                  ) : (
                    <div className="discovery-horizontal-list">
                      {inProgressJobs.map((j) => renderRankJobCard(j, true))}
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
                    if (jobItem) void toggleRankEnabled(jobItem, false);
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
                      {inReadyJobs.map((j) => renderRankJobCard(j, false))}
                    </div>
                  )}
                </section>
              </>
            );
          })()}
        </div>
        )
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
  onOpenJobDetails,
  onMovedToPitch,
}: {
  records: Array<{ id: string; kind: string; data: Record<string, any> }>;
  available: boolean;
  initialJobId?: string;
  onSelectJob: (jobId?: string) => void;
  onRefresh?: () => Promise<void>;
  onOpenJobDetails?: (job: Job) => void;
  onMovedToPitch: (jobId: string) => void;
}) {
  const jobs = records.filter(
    (record): record is Job =>
      record.kind === "job" &&
      hasJobContact(record.data) &&
      !record.data.removedByRecruiter &&
      !record.data.retiredDiscoveryProvider,
  );
  const [details, setDetails] = useState(false);
  const closeJobDetails = useCallback(() => setDetails(false), []);
  const [showRequirements, setShowRequirements] = useState(false);
  const [scorecard, setScorecard] = useState<JobScorecard | null>(null);
  const saveRankCriteria = useCallback((updated: JobScorecard) => {
    setScorecard(updated);
    setReloadNonce(value => value + 1);
  }, []);
  const [parameters, setParameters] = useState<RankParametersStatus | null>(null);
  const [inProgressJobIds, setInProgressJobIds] = useState<Set<string> | null>(null);
  const [stageError, setStageError] = useState("");
  const stageWriteVersion = useRef(0);
  const stageSavePending = useRef(false);
  async function saveRankStage(id: string, enabled: boolean) {
    if (stageSavePending.current) throw new Error("A Rank stage change is already being saved.");
    stageSavePending.current = true;
    try {
      const saved: { rankEnabled: boolean } = await api(
        "/jobs/" + encodeURIComponent(id) + "/agent-match/enabled", "PUT", { enabled },
      );
      stageWriteVersion.current++;
      setInProgressJobIds((previous) => {
        if (!previous) return previous;
        const next = new Set(previous);
        if (saved.rankEnabled) next.add(id);
        else next.delete(id);
        return next;
      });
    } finally {
      stageSavePending.current = false;
    }
  }
  const [showReviewRequests, setShowReviewRequests] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [rerunning, setRerunning] = useState(false);
  const [movingToPitch, setMovingToPitch] = useState(false);
  const [pitchError, setPitchError] = useState("");
  const [stuck, setStuck] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setDetails(false);
    setShowRequirements(false);
    setScorecard(null);
    setParameters(null);
    setPitchError("");
  }, [initialJobId]);
  const job = jobs.find(({ id }) => id === initialJobId);
  const [jobStatuses, setJobStatuses] = useState<Record<string, JobMatchStatus>>({});
  const reviewCache = useRef(new Map<string, AgentResponse>());
  const cacheReview = useCallback((result: AgentResponse) => {
    reviewCache.current.delete(result.jobId);
    reviewCache.current.set(result.jobId, result);
    if (reviewCache.current.size > 3) {
      const oldest = reviewCache.current.keys().next();
      if (!oldest.done) reviewCache.current.delete(oldest.value);
    }
  }, []);
  useEffect(() => {
    if (!available || job) return;
    let cancelled = false;
    let timer: number;
    async function refreshStatuses() {
      try {
        if (!document.hidden) {
          const result: { jobs: JobMatchStatus[] } = await api("/rank/job-statuses");
          if (!cancelled) setJobStatuses(Object.fromEntries(result.jobs.map((status) => [status.id, status])));
        }
      } catch {
        // Preserve the last successful board snapshot during transient failures.
      } finally {
        if (!cancelled) timer = window.setTimeout(refreshStatuses, 12000);
      }
    }
    void refreshStatuses();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [available, job?.id]);
  useEffect(() => {
    if (!available) return;
    let cancelled = false;
    let timer: number;
    async function refreshStage() {
      const version = stageWriteVersion.current;
      try {
        const saved: { inProgressJobIds: string[] } = await api("/rank/stages");
        if (!cancelled && version === stageWriteVersion.current) {
          setInProgressJobIds(new Set(saved.inProgressJobIds));
          setStageError("");
        }
      } catch {
        if (!cancelled) setStageError("Could not refresh saved Rank stages. Retrying…");
      } finally {
        if (!cancelled) timer = window.setTimeout(refreshStage, 12000);
      }
    }
    void refreshStage();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [available]);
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
  useEffect(() => {
    if (!showRequirements) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setShowRequirements(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showRequirements]);

  const [pendingExcludeAction, setPendingExcludeAction] = useState<{ nonce: number; action: RankExcludeAction } | null>(null);
  const allPlacements = mergePlacementRecords(records);
  const selectedCounts = new Map<string, number>();
  for (const placement of allPlacements) {
    if (placement.data.status === "Passed" && typeof placement.data.jobId === "string") {
      selectedCounts.set(placement.data.jobId, (selectedCounts.get(placement.data.jobId) ?? 0) + 1);
    }
  }
  const passedResumes = new Set(
    job
      ? allPlacements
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
          selectedCounts={selectedCounts}
          onOpen={onSelectJob}
          inProgressJobIds={inProgressJobIds}
          stageError={available ? stageError : "Saved Rank stages are unavailable."}
          onSaveStage={saveRankStage}
          jobStatuses={jobStatuses}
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
                  <button
                    type="button"
                    className="discovery-header-icon-btn"
                    aria-label="Job details"
                    title="Job details"
                    aria-expanded={onOpenJobDetails ? undefined : details}
                    aria-controls={onOpenJobDetails ? undefined : "agent-match-job-details"}
                    onClick={() => {
                      setShowRequirements(false);
                      if (onOpenJobDetails) {
                        setDetails(false);
                        onOpenJobDetails(job);
                      } else {
                        setDetails(!details);
                      }
                    }}
                  >
                    <Info size={18} aria-hidden="true" />
                  </button>
                  <div className="agent-match-job-selector-wrap">
                    <select
                      id="agent-match-job"
                      value={job.id}
                      onChange={(event) => onSelectJob(event.target.value)}
                    >
                      {!inProgressJobIds?.has(job.id) && (
                        <option value={job.id} hidden>{[job.data.title, job.data.company].filter(Boolean).join(" · ")}</option>
                      )}
                      {jobs.filter(({ id }) => inProgressJobIds?.has(id)).map(({ id, data }) => (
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
                    className="discovery-header-icon-btn"
                    aria-label="View live Gemini review requests"
                    title="View live Gemini review requests"
                    aria-expanded={showReviewRequests}
                    aria-controls="rank-live-review-requests"
                    disabled={!available}
                    onClick={() => {
                      setShowReviewRequests((open) => !open);
                      setDetails(false);
                    }}
                  >
                    <List size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    aria-expanded={showRequirements}
                    aria-controls="agent-match-search-details"
                    disabled={!available}
                    onClick={() => {
                      setShowRequirements(true);
                      setDetails(false);
                    }}
                  >
                    Parameters
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={movingToPitch}
                    onClick={async () => {
                      setPitchError("");
                      setMovingToPitch(true);
                      try {
                        await api("/pitch/jobs/" + encodeURIComponent(job.id), "PUT");
                        try { window.sessionStorage.setItem("talentor.pitch.openJob", job.id); } catch { /* URL fallback still opens the conversation. */ }
                        onMovedToPitch(job.id);
                      } catch (error) {
                        setPitchError(error instanceof Error ? error.message : "Could not move job to Pitch.");
                      } finally {
                        setMovingToPitch(false);
                      }
                    }}
                  >
                    {movingToPitch ? "Moving…" : "Move to Pitch"}
                  </button>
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
                </div>
                {pitchError && <p className="error" role="alert">{pitchError}</p>}
                {!onOpenJobDetails && details && (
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
            <RankParametersDrawer
              key={"search-details:" + job.id}
              job={job}
              scorecard={scorecard}
              parameters={parameters}
              onSaved={saveRankCriteria}
              onRefresh={onRefresh}
              onExcludeAction={(action) => setPendingExcludeAction({ nonce: Date.now(), action })}
              onClose={() => setShowRequirements(false)}
            />
          )}
          {job && showReviewRequests && (
            <aside id="rank-live-review-requests" className="rank-live-review-requests" aria-label="Live Gemini review requests">
              <header className="rank-terminal-titlebar">
                <div className="rank-terminal-lights" aria-hidden="true"><span /><span /><span /></div>
                <strong>{job.data.title || "Gemini review"}</strong>
                <span aria-hidden="true" />
              </header>
              <div className="rank-terminal-body">
                <div className="rank-terminal-prompt">[rank] worker attached · job="{job.data.title || "current"}"</div>
                <div className="rank-terminal-line">[api] agent-match state={parameters?.state ?? "idle"}</div>
                <div className="rank-terminal-line">[gemini] evidence batches reviewed={parameters?.geminiProfiles ?? 0}/{parameters?.linkedInProfiles ?? 0}</div>
                <div className="rank-terminal-line">[worker] lease {parameters?.state === "retrying" ? "released; retry scheduled" : parameters?.state === "running" ? "active" : parameters?.state === "queued" ? "queued" : "idle"}</div>
                <div className="rank-terminal-line">[rank] review checkpoint={parameters?.geminiProfiles ?? 0} candidates</div>
                <div className="rank-terminal-cursor">_</div>
              </div>
            </aside>
          )}
          {job &&
            (available ? (
              <JobAgentReview
                key={"agent-review:" + job.id}
                job={job}
                jobId={job.id}
                jobLabel={[job.data.title, job.data.company].filter(Boolean).join(" at ")}
                reloadNonce={reloadNonce}
                pendingExcludeAction={pendingExcludeAction}
                records={records}
                passedResumes={passedResumes}
                onRefresh={onRefresh}
                onScorecard={setScorecard}
                onParameters={setParameters}
                cachedReview={reviewCache.current.get(job.id)}
                onReviewLoaded={cacheReview}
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
  pendingExcludeAction,
  records,
  passedResumes,
  onRefresh,
  onScorecard,
  onParameters,
  cachedReview,
  onReviewLoaded,
}: {
  job: Job;
  jobId: string;
  jobLabel: string;
  reloadNonce: number;
  pendingExcludeAction?: { nonce: number; action: RankExcludeAction } | null;
  records: Array<{ id: string; kind: string; data: Record<string, any> }>;
  passedResumes: Set<string>;
  onRefresh?: () => Promise<void>;
  onScorecard: (scorecard: JobScorecard | null) => void;
  onParameters: (details: RankParametersStatus | null) => void;
  cachedReview?: AgentResponse;
  onReviewLoaded: (result: AgentResponse) => void;
}) {
  const [view, setView] = useState<AgentResponse | undefined>(cachedReview);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const lastHandledExcludeNonce = useRef(0);
  const [candidateId, setCandidateId] = useState("");
  const candidateDrawer = useRef<HTMLElement>(null);
  const [drawerMode, setDrawerMode] = useState<"match" | "profile">("match");
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(`talentor.rank.pinned.${jobId}`);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`talentor.rank.pinned.${jobId}`);
      setPinnedIds(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      setPinnedIds([]);
    }
  }, [jobId]);
  const togglePin = useCallback((id: string) => {
    setPinnedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [id, ...prev];
      try {
        localStorage.setItem(`talentor.rank.pinned.${jobId}`, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors.
      }
      return next;
    });
  }, [jobId]);
  const [placementOverrides, setPlacementOverrides] = useState<Record<string, boolean>>({});
  const [togglingHash, setTogglingHash] = useState("");
  const [candidateQuery, setCandidateQuery] = useState("");
  const [locationFilter, setLocationFilter] = useState("");
  const [skillFilter, setSkillFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [minimumYears, setMinimumYears] = useState("");
  const [recommendationFilter, setRecommendationFilter] = useState<"all" | "recommended" | "needs_review">("all");
  const [placementFilter, setPlacementFilter] = useState<"all" | "passed" | "waiting">("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | "linkedin" | "resume">("all");
  const [minScoreFilter, setMinScoreFilter] = useState("");
  const [openToWorkOnly, setOpenToWorkOnly] = useState(false);
  const [showFilterDrawer, setShowFilterDrawer] = useState(false);
  const [showExcludedDrawer, setShowExcludedDrawer] = useState(false);
  const [excludeNamesInput, setExcludeNamesInput] = useState("");
  const [excludeNamesFeedback, setExcludeNamesFeedback] = useState("");
  const [selectedExcludedIds, setSelectedExcludedIds] = useState<string[]>([]);
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const downloadMenuRef = useRef<HTMLDivElement>(null);
  const [sortOrder, setSortOrder] = useState<"score_desc" | "score_asc">("score_desc");
  const excludedStorageKey = `talentor:excluded-candidates:${jobId}`;
  const restoredStorageKey = `talentor:restored-candidates:${jobId}`;
  const readStoredIds = (key: string): string[] => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
    } catch {
      return [];
    }
  };
  const [manuallyExcludedIds, setManuallyExcludedIds] = useState<string[]>(() => readStoredIds(excludedStorageKey));
  const [manuallyRestoredIds, setManuallyRestoredIds] = useState<string[]>(() => readStoredIds(restoredStorageKey));
  useEffect(() => {
    setManuallyExcludedIds(readStoredIds(excludedStorageKey));
    setManuallyRestoredIds(readStoredIds(restoredStorageKey));
  }, [excludedStorageKey, restoredStorageKey]);
  const updateStoredIds = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    key: string,
    updater: (prev: string[]) => string[],
  ) => {
    setter((prev) => {
      const next = updater(prev);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(key, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
      }
      return next;
    });
  };
  const updateManuallyExcluded = useCallback(
    (updater: (prev: string[]) => string[]) => updateStoredIds(setManuallyExcludedIds, excludedStorageKey, updater),
    [excludedStorageKey],
  );
  const updateManuallyRestored = useCallback(
    (updater: (prev: string[]) => string[]) => updateStoredIds(setManuallyRestoredIds, restoredStorageKey, updater),
    [restoredStorageKey],
  );
  const endpoint = "/jobs/" + encodeURIComponent(jobId);

  useEffect(() => {
    setDrawerMode("match");
  }, [candidateId]);

  useEffect(() => {
    candidateDrawer.current?.scrollTo({ top: 0 });
  }, [candidateId, drawerMode]);

  useEffect(() => {
    if (!candidateId) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setCandidateId("");
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [candidateId]);

  useEffect(() => {
    if (!showFilterDrawer) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setShowFilterDrawer(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showFilterDrawer]);

  useEffect(() => {
    if (!showExcludedDrawer) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setShowExcludedDrawer(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showExcludedDrawer]);

  useEffect(() => {
    if (!downloadMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setDownloadMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDownloadMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [downloadMenuOpen]);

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
          onReviewLoaded(result);
          onScorecard(result.scorecard ?? null);
          onParameters(result.searchDetails ? { ...result.searchDetails, state: result.state } : null);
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

  useEffect(() => {
    if (!pendingExcludeAction || pendingExcludeAction.nonce === lastHandledExcludeNonce.current || !view) return;
    lastHandledExcludeNonce.current = pendingExcludeAction.nonce;
    const rawLinkedIn = view.linkedInMatches ?? [];
    const rawExcluded = view.excludedLinkedInMatches ?? [];
    const excludedSet = new Set(manuallyExcludedIds);
    const restoredSet = new Set(manuallyRestoredIds);
    const currentMatches = [
      ...rawLinkedIn.filter(({ source_id }) => !excludedSet.has(source_id)),
      ...rawExcluded.filter(({ source_id }) => restoredSet.has(source_id) && !excludedSet.has(source_id)),
    ];
    const currentManualExcluded = rawLinkedIn.filter(({ source_id }) => excludedSet.has(source_id));
    const applyExclude = (sourceIds: string[]) => {
      if (!sourceIds.length) return;
      const idSet = new Set(sourceIds);
      updateManuallyRestored((prev) => prev.filter((id) => !idSet.has(id)));
      updateManuallyExcluded((prev) => {
        const next = new Set(prev);
        for (const id of sourceIds) next.add(id);
        return [...next];
      });
    };
    const { type, values } = pendingExcludeAction.action;
    const needles = values.map((v) => v.trim().toLowerCase()).filter(Boolean);
    if (type === "keep_only_locations" && needles.length) {
      applyExclude(
        currentMatches
          .filter(({ profile }) => {
            const loc = (profile.location ?? "").toLowerCase();
            return !needles.some((needle) => loc.includes(needle));
          })
          .map(({ source_id }) => source_id),
      );
    } else if (type === "exclude_locations" && needles.length) {
      applyExclude(
        currentMatches
          .filter(({ profile }) => {
            const loc = (profile.location ?? "").toLowerCase();
            return needles.some((needle) => loc.includes(needle));
          })
          .map(({ source_id }) => source_id),
      );
    } else if (type === "exclude_names" && needles.length) {
      applyExclude(
        currentMatches
          .filter(({ profile }) => {
            const name = (profile.name ?? "").toLowerCase();
            return needles.some((needle) => name.includes(needle));
          })
          .map(({ source_id }) => source_id),
      );
    } else if (type === "restore_all") {
      const ids = currentManualExcluded.map(({ source_id }) => source_id);
      if (ids.length) {
        const idSet = new Set(ids);
        updateManuallyExcluded((prev) => prev.filter((id) => !idSet.has(id)));
      }
    }
  }, [pendingExcludeAction, view]);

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

  const { report, state } = view;
  const matches = report?.matches ?? [];
  const recommendedSet = new Set(matches);
  const hasRecommendationGroups = report?.recommendedCount !== undefined;
  const candidates = [...matches, ...(report?.needsReview ?? [])];
  const rawLinkedInMatches = view.linkedInMatches ?? [];
  const rawApiExcluded = view.excludedLinkedInMatches ?? [];
  const manualExcludedSet = new Set(manuallyExcludedIds);
  const manualRestoredSet = new Set(manuallyRestoredIds);
  const linkedInMatches = [
    ...rawLinkedInMatches.filter(({ source_id }) => !manualExcludedSet.has(source_id)),
    ...rawApiExcluded.filter(({ source_id }) => manualRestoredSet.has(source_id) && !manualExcludedSet.has(source_id)),
  ];
  const manuallyExcludedMatches = rawLinkedInMatches
    .filter(({ source_id }) => manualExcludedSet.has(source_id))
    .map((item) => ({ ...item, exclusionReason: "Excluded by recruiter", isManual: true }));
  const apiExcludedMatches = rawApiExcluded
    .filter(({ source_id }) => !manualRestoredSet.has(source_id) || manualExcludedSet.has(source_id))
    .map((item) => ({ ...item, isManual: false }));
  const excludedLinkedInMatches = [...manuallyExcludedMatches, ...apiExcludedMatches];
  const restoreExcludedCandidates = (sourceIds: string[]) => {
    if (!sourceIds.length) return;
    const idSet = new Set(sourceIds);
    updateManuallyExcluded((prev) => prev.filter((id) => !idSet.has(id)));
    const apiIds = sourceIds.filter((id) => rawApiExcluded.some((item) => item.source_id === id));
    if (apiIds.length) {
      updateManuallyRestored((prev) => {
        const next = new Set(prev);
        for (const id of apiIds) next.add(id);
        return [...next];
      });
    }
    setSelectedExcludedIds((prev) => prev.filter((id) => !idSet.has(id)));
  };
  const restoreExcludedCandidate = (sourceId: string) => restoreExcludedCandidates([sourceId]);
  const excludeRankedCandidates = (sourceIds: string[]) => {
    if (!sourceIds.length) return;
    const idSet = new Set(sourceIds);
    updateManuallyRestored((prev) => prev.filter((id) => !idSet.has(id)));
    updateManuallyExcluded((prev) => {
      const next = new Set(prev);
      for (const id of sourceIds) next.add(id);
      return [...next];
    });
  };
  const excludeRankedCandidate = (sourceId: string) => excludeRankedCandidates([sourceId]);
  const handleBatchExcludeByName = (event: React.FormEvent) => {
    event.preventDefault();
    const queries = excludeNamesInput
      .split(/[\n,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (!queries.length) {
      setExcludeNamesFeedback("Enter one or more candidate names to exclude.");
      return;
    }
    const matchedIds = linkedInMatches
      .filter(({ profile }) => {
        const name = (profile.name ?? "").trim().toLowerCase();
        return name && queries.some((q) => name === q || name.includes(q));
      })
      .map(({ source_id }) => source_id);
    if (!matchedIds.length) {
      setExcludeNamesFeedback("No matching ranked candidates found.");
      return;
    }
    excludeRankedCandidates(matchedIds);
    setExcludeNamesInput("");
    setExcludeNamesFeedback(
      `Excluded ${matchedIds.length} ${matchedIds.length === 1 ? "candidate" : "candidates"}.`,
    );
  };
  const activeDrawerFilterCount = [
    locationFilter.trim(),
    skillFilter.trim(),
    roleFilter.trim(),
    minimumYears,
    recommendationFilter !== "all" ? recommendationFilter : "",
    placementFilter !== "all" ? placementFilter : "",
    sourceFilter !== "all" ? sourceFilter : "",
    minScoreFilter,
    openToWorkOnly ? "open" : "",
  ].filter(Boolean).length;
  const hasCandidateFilters = Boolean(candidateQuery.trim() || activeDrawerFilterCount > 0);
  const clearDrawerFilters = () => {
    setLocationFilter("");
    setSkillFilter("");
    setRoleFilter("");
    setMinimumYears("");
    setRecommendationFilter("all");
    setPlacementFilter("all");
    setSourceFilter("all");
    setMinScoreFilter("");
    setOpenToWorkOnly(false);
  };
  const phrase = candidateQuery.trim().toLowerCase();
  const locationNeedle = locationFilter.trim().toLowerCase();
  const skillNeedle = skillFilter.trim().toLowerCase();
  const roleNeedle = roleFilter.trim().toLowerCase();
  const minYearsNum = minimumYears ? Number(minimumYears) : 0;
  const minScoreNum = minScoreFilter ? Number(minScoreFilter) : 0;

  const availableLocations = Array.from(
    new Set(
      [
        ...linkedInMatches.map(({ source_id, profile }) => {
          const saved = records.find(
            (record) => record.kind === "candidate" && (record.id === source_id || record.data.sourceId === source_id),
          );
          const loc = typeof saved?.data.location === "string" ? saved.data.location : profile.location;
          return typeof loc === "string" ? loc.trim() : "";
        }),
        ...candidates.map((candidate) => {
          const saved = records.find(
            (record) =>
              record.kind === "candidate" &&
              (record.data.resumeHash === candidate.resumeHash || record.data.resumeId === candidate.resumeHash),
          );
          return typeof saved?.data.location === "string" ? saved.data.location.trim() : "";
        }),
      ].filter(Boolean),
    ),
  ).sort((a, b) => a.localeCompare(b));

  const extractYears = (data: Record<string, unknown>, fallbackText = ""): number | undefined => {
    if (typeof data.yearsExperience === "number" && Number.isFinite(data.yearsExperience) && data.yearsExperience >= 0) {
      return data.yearsExperience;
    }
    const text = [
      typeof data.summary === "string" ? data.summary : "",
      typeof data.headline === "string" ? data.headline : "",
      typeof data.about === "string" ? data.about : "",
      fallbackText,
    ].filter(Boolean).join(" ");
    const match = text.match(/\b(\d{1,2})\s*\+?\s*years?(?:\s+of\s+(?:professional|work|relevant)\s+experience)?\b/i);
    return match ? Number(match[1]) : undefined;
  };

  const matchesLocationFilter = (location: string, extraText?: string) => {
    if (!locationNeedle) return true;
    const hay = [location, extraText].filter(Boolean).join(" ").toLowerCase();
    if (hay.includes(locationNeedle)) return true;
    if (locationNeedle === "singapore" && /\bsg\b/i.test(hay)) return true;
    return false;
  };

  const matchesFilters = ({
    name,
    role,
    location,
    skills,
    years,
    score,
    isRecommended,
    isPassed,
    openToWork,
    extraText,
  }: {
    name: string;
    role: string;
    location: string;
    skills: string[];
    years: number | undefined;
    score: number | null;
    isRecommended: boolean;
    isPassed: boolean;
    openToWork: boolean;
    extraText?: string;
  }) =>
    (!phrase || [name, role, location, extraText, ...skills].filter(Boolean).join(" ").toLowerCase().includes(phrase)) &&
    matchesLocationFilter(location, extraText) &&
    (!skillNeedle || skills.some((s) => s.toLowerCase().includes(skillNeedle))) &&
    (!roleNeedle || role.toLowerCase().includes(roleNeedle)) &&
    (!minimumYears || (years !== undefined && years >= minYearsNum)) &&
    (!minScoreFilter || (score !== null && score >= minScoreNum)) &&
    (recommendationFilter === "all" || (recommendationFilter === "recommended" ? isRecommended : !isRecommended)) &&
    (placementFilter === "all" || (placementFilter === "passed" ? isPassed : !isPassed)) &&
    (!openToWorkOnly || openToWork);

  const filteredLinkedInMatches = linkedInMatches.filter(({ source_id, profile, assessment }) => {
    if (sourceFilter === "resume") return false;
    if (!hasCandidateFilters) return true;
    const saved = records.find(
      (record) => record.kind === "candidate" && (record.id === source_id || record.data.sourceId === source_id),
    );
    const data = { ...profile, ...saved?.data } as Record<string, unknown>;
    const skills = [
      ...(Array.isArray(data.skills) ? data.skills : []),
      ...(Array.isArray(data.topSkills) ? data.topSkills : []),
    ].filter((s): s is string => typeof s === "string");
    const role = [profile.headline, typeof data.title === "string" ? data.title : ""].filter(Boolean).join(" ");
    const location = [
      typeof data.location === "string" ? data.location : profile.location,
      typeof data.city === "string" ? data.city : "",
      typeof data.state === "string" ? data.state : "",
      typeof data.country === "string" ? data.country : "",
    ].filter(Boolean).join(" ");
    const expSection = Array.isArray((data.profileSections as Record<string, unknown> | undefined)?.experience)
      ? ((data.profileSections as Record<string, unknown>).experience as Array<Record<string, unknown>>)
          .map((e) => [e.subtitle, e.location, e.text].filter((v) => typeof v === "string").join(" "))
          .join(" ")
      : "";
    const placementKey = "linkedin:" + source_id;
    const isPassed = placementOverrides[placementKey] ?? passedResumes.has(placementKey);
    return matchesFilters({
      name: profile.name,
      role,
      location,
      skills,
      years: extractYears(data, profile.headline),
      score: assessment.overallScore ?? null,
      isRecommended: assessment.recommended,
      isPassed,
      openToWork: data.openToWork === true,
      extraText: [
        location,
        profile.headline,
        typeof data.about === "string" ? data.about : "",
        expSection,
      ].filter(Boolean).join(" "),
    });
  });

  const filteredCandidates = candidates.filter((candidate) => {
    if (sourceFilter === "linkedin") return false;
    if (!hasCandidateFilters) return true;
    const normalizedName = candidate.candidateName.trim().toLowerCase();
    const saved = records.find(
      (record) =>
        record.kind === "candidate" &&
        (record.data.resumeHash === candidate.resumeHash ||
          record.data.resumeId === candidate.resumeHash ||
          (normalizedName && typeof record.data.name === "string" && record.data.name.trim().toLowerCase() === normalizedName)),
    );
    const evidenceText = candidate.criteria
      .map((c) => [c.criterion, c.reason, c.evidence?.text].filter(Boolean).join(" "))
      .join(" ");
    const role = typeof saved?.data.title === "string" ? saved.data.title : candidate.fileName;
    const location = [
      typeof saved?.data.location === "string" ? saved.data.location : "",
      typeof saved?.data.city === "string" ? saved.data.city : "",
      typeof saved?.data.country === "string" ? saved.data.country : "",
      typeof saved?.data.address === "string" ? saved.data.address : "",
    ].filter(Boolean).join(" ");
    const { required, supportedRequired } = candidate.coverage;
    const isRecommended = hasRecommendationGroups
      ? recommendedSet.has(candidate)
      : required > 0 && supportedRequired === required;
    const isPassed = placementOverrides[candidate.resumeHash] ?? passedResumes.has(candidate.resumeHash);
    return matchesFilters({
      name: candidate.candidateName,
      role,
      location,
      skills: documentedSkills(candidate),
      years: extractYears(saved?.data ?? {}, evidenceText),
      score: candidate.cvScore ?? null,
      isRecommended,
      isPassed,
      openToWork: saved?.data.openToWork === true,
      extraText: [
        candidate.fileName,
        location,
        typeof saved?.data.summary === "string" ? saved.data.summary : "",
        evidenceText,
      ].filter(Boolean).join(" "),
    });
  });

  const sortedLinkedInMatches = [...filteredLinkedInMatches].sort((a, b) => {
    const pinDiff = Number(pinnedIds.includes("linkedin:" + b.source_id)) - Number(pinnedIds.includes("linkedin:" + a.source_id));
    if (pinDiff !== 0) return pinDiff;
    const scoreA = a.assessment.overallScore ?? -1;
    const scoreB = b.assessment.overallScore ?? -1;
    if (scoreA !== scoreB) {
      return sortOrder === "score_desc" ? scoreB - scoreA : scoreA - scoreB;
    }
    return (
      Number(b.assessment.recommended) - Number(a.assessment.recommended) ||
      b.assessment.coverage.supportedRequired - a.assessment.coverage.supportedRequired ||
      b.assessment.coverage.supportedPreferred - a.assessment.coverage.supportedPreferred
    );
  });
  const sortedCandidates = [...filteredCandidates].sort((a, b) => {
    const pinDiff = Number(pinnedIds.includes(b.resumeHash)) - Number(pinnedIds.includes(a.resumeHash));
    if (pinDiff !== 0) return pinDiff;
    const scoreA = a.cvScore ?? -1;
    const scoreB = b.cvScore ?? -1;
    if (scoreA !== scoreB) {
      return sortOrder === "score_desc" ? scoreB - scoreA : scoreA - scoreB;
    }
    return 0;
  });

  const totalCandidateCount = linkedInMatches.length + candidates.length;
  const filteredCandidateCount = sortedLinkedInMatches.length + sortedCandidates.length;

  const totalLinkedInProfiles =
    view.searchDetails?.linkedInProfiles ?? (rawLinkedInMatches.length + rawApiExcluded.length);
  const isAgentReviewing =
    state === "running" ||
    state === "queued" ||
    state === "retrying";
  const downloadRankedCandidatesCsv = () => {
    const csvCell = (value: string | number | null | undefined) => {
      const text = value == null ? "" : String(value);
      return `"${text.replace(/"/g, '""')}"`;
    };
    const headers = [
      "Rank",
      "Name",
      "Overall Score",
      "Recommendation",
      "Current Status",
      "Required Met",
      "Preferred Met",
      "Headline",
      "Location",
      "LinkedIn Profile Link",
      "Source",
    ];
    const rows: string[][] = [];
    let rank = 1;
    for (const { source_id, profile, assessment } of sortedLinkedInMatches) {
      const placementKey = "linkedin:" + source_id;
      const isPassed = placementOverrides[placementKey] ?? passedResumes.has(placementKey);
      rows.push([
        String(rank++),
        profile.name ?? "",
        assessment.overallScore != null ? assessment.overallScore.toFixed(1) : "",
        assessment.recommended ? "Recommended" : "Needs review",
        isPassed ? "Passed" : "Waiting",
        `${assessment.coverage.supportedRequired} of ${assessment.coverage.required}`,
        `${assessment.coverage.supportedPreferred} of ${assessment.coverage.preferred}`,
        profile.headline ?? "",
        candidateProfileLocation(profile) ?? "",
        profile.sourceUrl ?? "",
        "LinkedIn",
      ]);
    }
    for (const candidate of sortedCandidates) {
      const isPassed = placementOverrides[candidate.resumeHash] ?? passedResumes.has(candidate.resumeHash);
      const isRecommended = hasRecommendationGroups
        ? recommendedSet.has(candidate)
        : candidate.coverage.required > 0 && candidate.coverage.supportedRequired === candidate.coverage.required;
      rows.push([
        String(rank++),
        candidate.candidateName ?? "",
        candidate.cvScore != null ? candidate.cvScore.toFixed(1) : "",
        isRecommended ? "Recommended" : "Needs review",
        isPassed ? "Passed" : "Waiting",
        `${candidate.coverage.supportedRequired} of ${candidate.coverage.required}`,
        `${candidate.coverage.supportedPreferred} of ${candidate.coverage.preferred}`,
        candidate.fileName ?? "",
        "",
        "",
        "Resume",
      ]);
    }
    const csv = "\uFEFF" + [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const slug = (jobLabel || "ranked-candidates").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const link = document.createElement("a");
    link.href = url;
    link.download = `${slug || "ranked-candidates"}-ranked.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };
  const downloadRankedCandidatesPdf = async () => {
    const [{ jsPDF }, { default: autoTable }] = await Promise.all([
      import("jspdf"),
      import("jspdf-autotable"),
    ]);
    const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
    const title = jobLabel ? `${jobLabel} — Ranked Candidates` : "Ranked Candidates";
    doc.setFontSize(14);
    doc.text(title, 40, 36);
    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(
      `${sortedLinkedInMatches.length + sortedCandidates.length} candidates · Generated ${new Date().toLocaleString()}`,
      40,
      52,
    );
    const body: string[][] = [];
    let rank = 1;
    for (const { source_id, profile, assessment } of sortedLinkedInMatches) {
      const placementKey = "linkedin:" + source_id;
      const isPassed = placementOverrides[placementKey] ?? passedResumes.has(placementKey);
      body.push([
        String(rank++),
        profile.name ?? "",
        assessment.overallScore != null ? `${assessment.overallScore.toFixed(1)} / 10` : "",
        assessment.recommended ? "Recommended" : "Needs review",
        isPassed ? "Passed" : "Waiting",
        `${assessment.coverage.supportedRequired}/${assessment.coverage.required}`,
        `${assessment.coverage.supportedPreferred}/${assessment.coverage.preferred}`,
        profile.sourceUrl ?? "",
      ]);
    }
    for (const candidate of sortedCandidates) {
      const isPassed = placementOverrides[candidate.resumeHash] ?? passedResumes.has(candidate.resumeHash);
      const isRecommended = hasRecommendationGroups
        ? recommendedSet.has(candidate)
        : candidate.coverage.required > 0 && candidate.coverage.supportedRequired === candidate.coverage.required;
      body.push([
        String(rank++),
        candidate.candidateName ?? "",
        candidate.cvScore != null ? `${candidate.cvScore.toFixed(1)} / 10` : "",
        isRecommended ? "Recommended" : "Needs review",
        isPassed ? "Passed" : "Waiting",
        `${candidate.coverage.supportedRequired}/${candidate.coverage.required}`,
        `${candidate.coverage.supportedPreferred}/${candidate.coverage.preferred}`,
        candidate.fileName ?? "",
      ]);
    }
    autoTable(doc, {
      startY: 64,
      head: [["#", "Name", "Score", "Fit", "Status", "Required", "Preferred", "LinkedIn Profile / Source"]],
      body,
      styles: { fontSize: 8, cellPadding: 5, overflow: "linebreak" },
      headStyles: { fillColor: [15, 23, 42] },
      columnStyles: {
        0: { cellWidth: 28 },
        1: { cellWidth: 120 },
        2: { cellWidth: 55 },
        3: { cellWidth: 78 },
        4: { cellWidth: 55 },
        5: { cellWidth: 52 },
        6: { cellWidth: 52 },
        7: { cellWidth: "auto" },
      },
    });
    const slug = (jobLabel || "ranked-candidates").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    doc.save(`${slug || "ranked-candidates"}-ranked.pdf`);
  };
  const selectedLinkedIn = candidateId.startsWith("linkedin:")
    ? (linkedInMatches.find((item) => "linkedin:" + item.source_id === candidateId) ??
       excludedLinkedInMatches.find((item) => "linkedin:" + item.source_id === candidateId) ??
       null)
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
      {(linkedInMatches.length > 0 || candidates.length > 0) && (
        <div className="rank-results-header">
          {Boolean(sortedLinkedInMatches.length) && (
            <div className="agent-sourced-evidence-title" style={{ flexDirection: "column", alignItems: "flex-start", gap: "4px" }}>
              <h2>Preferred Candidates</h2>
              <span className="muted rank-progress-status">
                {isAgentReviewing ? (
                  <CircleNotch size={14} className="rank-status-spinner" aria-label="Reviewing candidates" />
                ) : (
                  <CheckCircle size={14} weight="fill" className="rank-status-done" aria-label="Review complete" />
                )}
                {view.searchDetails && view.searchDetails.linkedInProfiles > 0
                  ? `Gemini ${view.searchDetails.geminiProfiles ?? 0}/${view.searchDetails.linkedInProfiles} reviewed · ${sortedLinkedInMatches.length}/${totalLinkedInProfiles} ranked`
                  : `${sortedLinkedInMatches.length}/${totalLinkedInProfiles} ranked`}
              </span>
            </div>
          )}
          <div className="candidate-filter-bar rank-candidate-filter-bar">
          <div className="search">
            <MagnifyingGlass size={18} aria-hidden="true" />
            <input
              aria-label="Search candidates"
              placeholder="Search candidates…"
              maxLength={200}
              value={candidateQuery}
              onChange={(event) => setCandidateQuery(event.target.value)}
            />
          </div>
          <button
            type="button"
            className="discovery-header-icon-btn rank-toolbar-icon-btn"
            aria-expanded={showFilterDrawer}
            aria-controls="rank-candidate-filter-drawer"
            aria-label="Filter candidates"
            title="Filter candidates"
            onClick={() => setShowFilterDrawer(true)}
          >
            <SlidersHorizontal size={16} aria-hidden="true" />
            {activeDrawerFilterCount > 0 && (
              <span className="rank-filter-count">{activeDrawerFilterCount}</span>
            )}
          </button>
          <div ref={downloadMenuRef} style={{ position: "relative" }}>
            <button
              type="button"
              className="discovery-header-icon-btn rank-toolbar-icon-btn"
              disabled={sortedLinkedInMatches.length === 0 && sortedCandidates.length === 0}
              aria-expanded={downloadMenuOpen}
              aria-haspopup="menu"
              aria-label="Download ranked candidates"
              title="Download ranked candidates"
              onClick={() => setDownloadMenuOpen((open) => !open)}
            >
              <DownloadSimple size={16} aria-hidden="true" />
              <CaretDown size={13} aria-hidden="true" />
            </button>
            {downloadMenuOpen && (
              <div
                className="topbar-settings-dropdown"
                role="menu"
                aria-label="Download format"
                style={{ right: 0, minWidth: "170px" }}
              >
                <button
                  type="button"
                  role="menuitem"
                  className="topbar-settings-item"
                  onClick={() => {
                    setDownloadMenuOpen(false);
                    downloadRankedCandidatesCsv();
                  }}
                >
                  <span>Download CSV (.csv)</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="topbar-settings-item"
                  onClick={() => {
                    setDownloadMenuOpen(false);
                    void downloadRankedCandidatesPdf();
                  }}
                >
                  <span>Download PDF (.pdf)</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            className="discovery-header-icon-btn rank-toolbar-icon-btn"
            aria-label={sortOrder === "score_desc" ? "Sorted by highest score first" : "Sorted by lowest score first"}
            title={sortOrder === "score_desc" ? "Sorted by highest score first (click to reverse)" : "Sorted by lowest score first (click to reverse)"}
            onClick={() => setSortOrder((prev) => (prev === "score_desc" ? "score_asc" : "score_desc"))}
          >
            <ArrowsDownUp size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="secondary rank-filter-trigger"
            aria-expanded={showExcludedDrawer}
            aria-controls="rank-excluded-candidates-drawer"
            onClick={() => {
              setExcludeNamesFeedback("");
              setShowExcludedDrawer(true);
            }}
          >
            Excluded
            {excludedLinkedInMatches.length > 0 && (
              <span className="rank-filter-count">{excludedLinkedInMatches.length}</span>
            )}
          </button>
          {hasCandidateFilters && (
            <button
              className="secondary candidate-clear-filters"
              type="button"
              onClick={() => {
                setCandidateQuery("");
                clearDrawerFilters();
              }}
            >
              Clear
            </button>
          )}
          </div>
        </div>
      )}
      {showExcludedDrawer && (typeof document !== "undefined" ? createPortal(
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowExcludedDrawer(false);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowExcludedDrawer(false);
          }}
        >
          <section
            id="rank-excluded-candidates-drawer"
            className="modal job-details-drawer rank-excluded-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rank-excluded-drawer-title"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="modal-header">
              <div>
                <h2 id="rank-excluded-drawer-title">Excluded candidates</h2>
                <p className="muted">
                  {excludedLinkedInMatches.length} {excludedLinkedInMatches.length === 1 ? "candidate" : "candidates"} excluded from ranking
                </p>
              </div>
              <div className="modal-header-actions">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Close excluded candidates"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowExcludedDrawer(false);
                  }}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </header>
            <div className="rank-excluded-drawer-body">
              <form className="rank-excluded-add-form" onSubmit={handleBatchExcludeByName}>
                <label htmlFor="rank-exclude-names-input" className="muted" style={{ fontSize: "12px", fontWeight: 500 }}>
                  Exclude candidates by name (comma or new line separated)
                </label>
                <div className="rank-excluded-add-row">
                  <textarea
                    id="rank-exclude-names-input"
                    rows={2}
                    placeholder="e.g. John Doe, Jane Smith"
                    value={excludeNamesInput}
                    onChange={(e) => setExcludeNamesInput(e.target.value)}
                  />
                  <button type="submit" className="primary" disabled={!excludeNamesInput.trim()}>
                    Exclude
                  </button>
                </div>
                {excludeNamesFeedback && (
                  <p className="muted" role="status" style={{ margin: 0, fontSize: "12px" }}>
                    {excludeNamesFeedback}
                  </p>
                )}
              </form>

              {excludedLinkedInMatches.length > 0 && (
                <div className="rank-excluded-bulk-bar">
                  <label className="rank-excluded-select-all">
                    <input
                      type="checkbox"
                      checked={
                        excludedLinkedInMatches.length > 0 &&
                        excludedLinkedInMatches.every(({ source_id }) => selectedExcludedIds.includes(source_id))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedExcludedIds(excludedLinkedInMatches.map(({ source_id }) => source_id));
                        } else {
                          setSelectedExcludedIds([]);
                        }
                      }}
                    />
                    <span>Select all ({selectedExcludedIds.length}/{excludedLinkedInMatches.length})</span>
                  </label>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button
                      type="button"
                      className="secondary"
                      disabled={selectedExcludedIds.length === 0}
                      onClick={() => restoreExcludedCandidates(selectedExcludedIds)}
                    >
                      Restore selected{selectedExcludedIds.length > 0 ? ` (${selectedExcludedIds.length})` : ""}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => restoreExcludedCandidates(excludedLinkedInMatches.map(({ source_id }) => source_id))}
                    >
                      Restore all
                    </button>
                  </div>
                </div>
              )}

              {excludedLinkedInMatches.length === 0 ? (
                <p className="muted" style={{ textAlign: "center", padding: "24px 0" }}>
                  No candidates are currently excluded.
                </p>
              ) : (
                <ul className="workspace-record-list">
                  {excludedLinkedInMatches.map(({ source_id, profile, assessment }) => {
                    const isChecked = selectedExcludedIds.includes(source_id);
                    const openProfile = () => {
                      setShowExcludedDrawer(false);
                      setCandidateId("linkedin:" + source_id);
                    };
                    return (
                      <li
                        className="workspace-record-row confirmed-record-row rank-excluded-row"
                        key={source_id}
                        role="button"
                        tabIndex={0}
                        aria-label={`Inspect ${profile.name}`}
                        onClick={openProfile}
                        onKeyDown={(e) => {
                          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                            e.preventDefault();
                            openProfile();
                          }
                        }}
                      >
                        <span className="list-card-lead" style={{ minWidth: 0, flex: "1 1 auto" }}>
                          <input
                            type="checkbox"
                            aria-label={`Select ${profile.name}`}
                            checked={isChecked}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedExcludedIds((prev) => (prev.includes(source_id) ? prev : [...prev, source_id]));
                              } else {
                                setSelectedExcludedIds((prev) => prev.filter((id) => id !== source_id));
                              }
                            }}
                          />
                          <PersonInitialsAvatar name={profile.name} photoUrl={profile.photoUrl} openToWork={profile.openToWork} />
                          <span className="workspace-record-copy">
                            <strong>{profile.name}</strong>
                          </span>
                        </span>
                        <span className="rank-excluded-row-actions">
                          <span className="agent-metric-value" style={{ whiteSpace: "nowrap" }}>
                            <strong>{(assessment.overallScore ?? 0).toFixed(1)}</strong>
                            <span>/ 10</span>
                          </span>
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={`Restore ${profile.name}`}
                            title="Restore to ranked"
                            onClick={(e) => {
                              e.stopPropagation();
                              restoreExcludedCandidate(source_id);
                            }}
                          >
                            <ArrowClockwise size={17} aria-hidden="true" />
                          </button>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <footer className="intake-preferences-footer">
              <span />
              <button
                type="button"
                className="secondary"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowExcludedDrawer(false);
                }}
              >
                Done
              </button>
            </footer>
          </section>
        </div>,
        document.body,
      ) : null)}
      {showFilterDrawer && (
        <div className="modal-backdrop" onClick={() => setShowFilterDrawer(false)}>
          <section
            id="rank-candidate-filter-drawer"
            className="modal job-details-drawer rank-filter-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rank-filter-drawer-title"
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <div>
                <h2 id="rank-filter-drawer-title">Filters</h2>
                <p className="modal-subtitle">
                  Showing {filteredCandidateCount} of {totalCandidateCount} {totalCandidateCount === 1 ? "candidate" : "candidates"}
                </p>
              </div>
              <div className="modal-header-actions">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Close filters"
                  onClick={() => setShowFilterDrawer(false)}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </header>
            <div className="rank-filter-drawer-body">
              <label className="rank-filter-drawer-field">
                <span>Location</span>
                <input
                  list="rank-filter-locations"
                  value={locationFilter}
                  placeholder="e.g. Singapore, London"
                  onChange={(event) => setLocationFilter(event.target.value)}
                />
                {availableLocations.length > 0 && (
                  <datalist id="rank-filter-locations">
                    {availableLocations.map((loc) => (
                      <option key={loc} value={loc} />
                    ))}
                  </datalist>
                )}
              </label>
              <label className="rank-filter-drawer-field">
                <span>Skill</span>
                <input
                  value={skillFilter}
                  placeholder="e.g. Python, SQL"
                  onChange={(event) => setSkillFilter(event.target.value)}
                />
              </label>
              <label className="rank-filter-drawer-field">
                <span>Role</span>
                <input
                  value={roleFilter}
                  placeholder="e.g. Operations Manager"
                  onChange={(event) => setRoleFilter(event.target.value)}
                />
              </label>
              <label className="rank-filter-drawer-field">
                <span>Experience</span>
                <select
                  value={minimumYears}
                  onChange={(event) => setMinimumYears(event.target.value)}
                >
                  <option value="">Any</option>
                  <option value="1">1+ yrs</option>
                  <option value="3">3+ yrs</option>
                  <option value="5">5+ yrs</option>
                  <option value="10">10+ yrs</option>
                </select>
              </label>
              <label className="rank-filter-drawer-field">
                <span>Fit status</span>
                <select
                  value={recommendationFilter}
                  onChange={(event) => setRecommendationFilter(event.target.value as "all" | "recommended" | "needs_review")}
                >
                  <option value="all">All</option>
                  <option value="recommended">Recommended</option>
                  <option value="needs_review">Needs review</option>
                </select>
              </label>
              <label className="rank-filter-drawer-field">
                <span>Review status</span>
                <select
                  value={placementFilter}
                  onChange={(event) => setPlacementFilter(event.target.value as "all" | "passed" | "waiting")}
                >
                  <option value="all">All</option>
                  <option value="passed">Passed</option>
                  <option value="waiting">Waiting</option>
                </select>
              </label>
              <label className="rank-filter-drawer-field">
                <span>Source</span>
                <select
                  value={sourceFilter}
                  onChange={(event) => setSourceFilter(event.target.value as "all" | "linkedin" | "resume")}
                >
                  <option value="all">All sources</option>
                  <option value="linkedin">LinkedIn profiles</option>
                  <option value="resume">Résumés</option>
                </select>
              </label>
              <label className="rank-filter-drawer-field">
                <span>Minimum score</span>
                <select
                  value={minScoreFilter}
                  onChange={(event) => setMinScoreFilter(event.target.value)}
                >
                  <option value="">Any</option>
                  <option value="5">5+ / 10</option>
                  <option value="6">6+ / 10</option>
                  <option value="7">7+ / 10</option>
                  <option value="8">8+ / 10</option>
                  <option value="9">9+ / 10</option>
                </select>
              </label>
              <label className="rank-filter-drawer-checkbox">
                <input
                  type="checkbox"
                  checked={openToWorkOnly}
                  onChange={(event) => setOpenToWorkOnly(event.target.checked)}
                />
                <span>Open to work only</span>
              </label>
              <div className="rank-filter-drawer-actions">
                {activeDrawerFilterCount > 0 && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={clearDrawerFilters}
                  >
                    Clear filters
                  </button>
                )}
                <button
                  type="button"
                  className="primary"
                  onClick={() => setShowFilterDrawer(false)}
                >
                  Done
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
      {error && (
        <p className="error" role="status">
          {error}
        </p>
      )}
      {Boolean(sortedLinkedInMatches.length) && (
        <section className="agent-sourced-evidence" aria-label="Preferred Candidates">
          <ul className="workspace-record-list">
            {sortedLinkedInMatches.map(({ source_id, profile, assessment }) => {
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
                          {pinnedIds.includes(rowId) && (
                            <span className="rank-pinned-badge" title="Pinned candidate">
                              <PushPin size={13} weight="fill" aria-label="Pinned" />
                            </span>
                          )}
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
      {sortedCandidates.length ? (
        <ul className="workspace-record-list" aria-label="Candidate matches">
          {sortedCandidates.map((candidate) => {
            const skills = documentedSkills(candidate);
            const selected = candidate.resumeHash === candidateId;
            const { required, supportedRequired } = candidate.coverage;
            const isRecommended = hasRecommendationGroups
              ? recommendedSet.has(candidate)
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
                  <PersonInitialsAvatar name={candidate.candidateName} />
                  <div className="workspace-record-copy">
                    <div className="agent-candidate-title-row">
                      <strong>{candidate.candidateName}</strong>
                      {pinnedIds.includes(candidate.resumeHash) && (
                        <span className="rank-pinned-badge" title="Pinned candidate">
                          <PushPin size={13} weight="fill" aria-label="Pinned" />
                        </span>
                      )}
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
            {hasCandidateFilters && (candidates.length > 0 || linkedInMatches.length > 0)
              ? "No candidates match your current search or filters."
              : state === "retrying" || view.searchDetails?.geminiEnabled === false
                ? "Ranking isn't available right now because Gemini evaluation is unavailable."
              : state === "running" || state === "queued"
                ? "Ranking with Gemini is in progress. Candidates will appear as Gemini finishes evaluating them."
              : view.indexed === 0 ? "No résumés are indexed in this workspace."
              : report ? "No résumés met the evidence threshold for this job."
              : "Ranking isn't available until Gemini completes an evaluation."}
          </p>
        </div>
      )}
      {selectedLinkedIn && (() => {
        const { source_id, profile, assessment } = selectedLinkedIn;
        const savedCandidate = records.find((record) => record.kind === "candidate" &&
          (record.id === source_id || record.data.sourceId === source_id));
        const profileData = { ...profile, ...savedCandidate?.data };
        const profileLocation = candidateProfileLocation(profileData);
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
        const isPinned = pinnedIds.includes(placementKey);
        return (
          <div className="modal-backdrop" onClick={() => setCandidateId("")}>
            <div className="modal-drawer-floating-actions" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header-actions">
                {profile.sourceUrl && /^https?:\/\//i.test(profile.sourceUrl.trim()) && (
                  <a
                    className="icon-button"
                    href={profile.sourceUrl.trim()}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open LinkedIn profile"
                    title="Open LinkedIn profile"
                  >
                    <ArrowSquareOut size={18} aria-hidden="true" />
                  </a>
                )}
                <button
                  type="button"
                  className={"icon-button" + (drawerMode === "profile" ? " is-active" : "")}
                  aria-pressed={drawerMode === "profile"}
                  aria-label={drawerMode === "profile" ? "Show match review" : "View candidate profile"}
                  title={drawerMode === "profile" ? "Show match review" : "View candidate profile"}
                  onClick={() => setDrawerMode((mode) => (mode === "profile" ? "match" : "profile"))}
                >
                  <User size={18} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={"icon-button" + (isPinned ? " is-active" : "")}
                  aria-pressed={isPinned}
                  aria-label={isPinned ? "Unpin candidate" : "Pin candidate"}
                  title={isPinned ? "Unpin candidate" : "Pin candidate"}
                  onClick={() => togglePin(placementKey)}
                >
                  <PushPin size={18} weight={isPinned ? "fill" : "regular"} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Close"
                  title="Close"
                  onClick={() => setCandidateId("")}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </div>
            <section
              ref={candidateDrawer}
              className={(drawerMode === "profile" ? "modal modal-linkedin-drawer" : "modal job-details-drawer") + " rank-candidate-drawer"}
              role="dialog"
              aria-modal="true"
              aria-labelledby="rank-candidate-drawer-title"
              onClick={(e) => e.stopPropagation()}
            >
              <header>
                {drawerMode === "profile" ? (
                  <div className="modal-header-title-wrap">
                    <span className="li-header-badge" aria-hidden="true">in</span>
                    <div>
                      <h2 id="rank-candidate-drawer-title">{profile.name}</h2>
                      {profileLocation && <p className="modal-subtitle">{profileLocation}</p>}
                    </div>
                  </div>
                ) : (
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
                      {profileLocation && <small>{profileLocation}</small>}
                    </div>
                  </div>
                )}
                <div className="modal-header-actions">
                  {excludedLinkedInMatches.some((item) => item.source_id === selectedLinkedIn.source_id) ? (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        restoreExcludedCandidate(selectedLinkedIn.source_id);
                      }}
                    >
                      Restore to ranked
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        excludeRankedCandidate(selectedLinkedIn.source_id);
                        setCandidateId("");
                      }}
                    >
                      Exclude
                    </button>
                  )}
                </div>
              </header>
              <div className="agent-sourced-body">
                {drawerMode === "profile" ? (
                  <CandidateSidebarProfile
                    key={source_id}
                    data={{
                      ...profileData,
                      evidence: profileData.evidence ?? assessment.checks.flatMap((check) => check.references),
                    }}
                    recordId={savedCandidate?.id}
                  />
                ) : (
                  <>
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
                            {linkedInCandidateSummary(profile)}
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
                        <CandidateMetrics
                          coverage={assessment.coverage}
                          overallScore={overallScore}
                          className="agent-drawer-metrics"
                          title="Score breakdown"
                        />
                      </section>
                    </div>
                    {!!assessment.roleEvidence?.length && (
                      <section className="agent-core-role-evidence" aria-label="Core role evidence">
                        <h3 className="candidate-detail-label">Core role evidence</h3>
                        <div className="agent-core-role-list">
                          {assessment.roleEvidence.map(({ criterion, verdict, reason, references }) => {
                            const verdictLabel = verdict === "not_found"
                              ? "No evidence"
                              : verdict === "unassessable"
                                ? "Needs verification"
                                : verdict === "partial"
                                  ? "Partial"
                                  : "Supported";
                            return (
                              <details key={criterion} className="agent-core-role-card" open>
                                <summary className="agent-evidence-heading" data-verdict={verdict}>
                                  <span className="agent-evidence-title-group">
                                    <strong>{criterion}</strong>
                                  </span>
                                  <span className="agent-core-role-verdict">{verdictLabel}</span>
                                </summary>
                                <div className="agent-core-role-body">
                                  {reason && <p className="agent-core-role-reason">{reason}</p>}
                                  {references.length > 0 && (
                                    <div className="agent-citations-list">
                                      {references.map(({ text }) => (
                                        <div key={text} className="agent-citation">
                                          <blockquote>“{text}”</blockquote>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </details>
                            );
                          })}
                        </div>
                      </section>
                    )}
                    <LinkedInEvidence checks={assessment.checks} />
                  </>
                )}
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
          const verdictDiff = (verdictOrder[a.verdict] ?? 9) - (verdictOrder[b.verdict] ?? 9);
          if (verdictDiff !== 0) return verdictDiff;
          const prioA = a.priority === "must" ? 0 : 1;
          const prioB = b.priority === "must" ? 0 : 1;
          return prioA - prioB;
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
        const isResumePinned = pinnedIds.includes(candidate.resumeHash);
        return (
          <div className="modal-backdrop" onClick={() => setCandidateId("")}>
            <div className="modal-drawer-floating-actions" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header-actions">
                <button
                  type="button"
                  className={"icon-button" + (drawerMode === "profile" ? " is-active" : "")}
                  aria-pressed={drawerMode === "profile"}
                  aria-label={drawerMode === "profile" ? "Show match review" : "View candidate profile"}
                  title={drawerMode === "profile" ? "Show match review" : "View candidate profile"}
                  onClick={() => setDrawerMode((mode) => (mode === "profile" ? "match" : "profile"))}
                >
                  <User size={18} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={"icon-button" + (isResumePinned ? " is-active" : "")}
                  aria-pressed={isResumePinned}
                  aria-label={isResumePinned ? "Unpin candidate" : "Pin candidate"}
                  title={isResumePinned ? "Unpin candidate" : "Pin candidate"}
                  onClick={() => togglePin(candidate.resumeHash)}
                >
                  <PushPin size={18} weight={isResumePinned ? "fill" : "regular"} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Close"
                  title="Close"
                  onClick={() => setCandidateId("")}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </div>
            <section
              ref={candidateDrawer}
              className={(drawerMode === "profile" ? "modal modal-linkedin-drawer" : "modal job-details-drawer") + " rank-candidate-drawer"}
              role="dialog"
              aria-modal="true"
              aria-labelledby="rank-candidate-drawer-title"
              onClick={(e) => e.stopPropagation()}
            >
              <header>
                {drawerMode === "profile" ? (
                  <div className="modal-header-title-wrap">
                    <span className="li-header-badge" aria-hidden="true"><User size={15} aria-hidden="true" /></span>
                    <div>
                      <h2 id="rank-candidate-drawer-title">{candidate.candidateName}</h2>
                    </div>
                  </div>
                ) : (
                  <div className="list-card-lead">
                    <PersonInitialsAvatar name={candidate.candidateName} />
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
                )}
              </header>
              <div className={drawerMode === "match" ? "agent-match-evidence" : undefined}>
                {drawerMode === "profile" ? (
                  <CandidateResumeProfile
                    name={candidate.candidateName}
                    filename={candidate.fileName}
                    resumeUrl={resumeUrl(candidate)}
                    excerpt={candidateSkills.join(" · ")}
                    record={{
                      id: candidate.resumeHash,
                      kind: "candidate",
                      data: {
                        name: candidate.candidateName,
                        skills: candidateSkills,
                        summary: fitSummaryText || undefined,
                      },
                    }}
                  />
                ) : (
                  <>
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
                          <CandidateMetrics
                            coverage={candidate.coverage}
                            overallScore={candidate.cvScore ?? null}
                            className="agent-drawer-metrics"
                            title="Score breakdown"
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
                  </>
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
  title,
}: {
  coverage: LinkedInMatch["assessment"]["coverage"];
  overallScore: number | null;
  className?: string;
  title?: string;
}) {
  const { required, preferred } = coverage;
  if (!required && !preferred && overallScore == null) return null;

  const metrics = (
    <div className={className && !title ? `agent-row-metrics ${className}` : "agent-row-metrics"}>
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

  if (!title) return metrics;

  return (
    <div className={className ? `agent-drawer-metrics-row ${className}` : "agent-drawer-metrics-row"}>
      <span className="candidate-detail-label">{title}</span>
      {metrics}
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
