import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FormattedRoleDescription } from "./FormattedRoleDescription";
import {
  ArrowLeft,
  ArrowSquareOut,
  ArrowUpRight,
  Briefcase,
  CaretDown,
  CircleNotch,
  EnvelopeSimple,
  FileText,
  Globe,
  MagnifyingGlass,
  Sparkle,
  User,
  UserCircle,
  X,
} from "@phosphor-icons/react";

import { api as request, apiUrl } from "./api";
import { mergePlacementRecords } from "./agent-placements";
import { CandidateAiSummary, ResumePreviewCard } from "./CandidateAiSummary";
import "./agent-match.css";

type Row = Record<string, any>;

type ResumeExcerpt = { page: number; text: string };
type Scorecard = { mustHaves: string; niceToHaves: string };
type ShortlistedResume = {
  resumeHash: string;
  candidateName: string;
  fileName: string;
};
type EvidenceStatus = "supported" | "partial" | "missing";
const evidenceLabels = {
  supported: "Supported",
  partial: "Partial evidence",
  missing: "No evidence found",
};

interface VectorMatchCandidate {
  resumeHash: string;
  fileName: string;
  candidateName: string;
  score: number;
  excerpts: ResumeExcerpt[];
  criteria: {
    criterion: string;
    priority: "must" | "nice" | "focus";
    status: EvidenceStatus;
    evidence: ResumeExcerpt | null;
  }[];
}

function draftScorecard(job?: Row): Scorecard {
  const mustHaves: string[] = [];
  const niceToHaves: string[] = [];
  const requirements = job?.data.requirements;
  const description =
    typeof job?.data.description === "string" ? job.data.description : "";
  const sections = description
    .replace(/<\/?(?:li|p|br|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s*[â€¢â–ª]\s*/g, "\n")
    .replace(
      /\b((?:minimum |required |preferred )?(?:qualifications|requirements)|what you bring|what we offer|responsibilities|benefits)\s*:\s*/gi,
      "\n$1\n",
    );
  let target: string[] | undefined;
  const preferred =
    /\b(preferred|ideally|nice.to.have|a plus|desirable|advantage(?:ous)?)\b/i;
  const add = (list: string[], value: string) => {
    const text = value
      .trim()
      .replace(/^[-*â€¢]\s+/, "")
      .replace(/\s+/g, " ")
      .replace(/[.;]$/, "")
      .slice(0, 350);
    if (
      /\p{L}/u.test(text) &&
      !/@|\b(?:apply now|equal opportunity|salary|benefits package|candidates should apply|submit your resume)\b/i.test(
        text,
      ) &&
      ![...mustHaves, ...niceToHaves].some(
        (item) => item.toLowerCase() === text.toLowerCase(),
      ) &&
      mustHaves.length + niceToHaves.length < 12
    )
      list.push(text);
  };
  if (Array.isArray(requirements)) {
    for (const line of requirements) {
      if (typeof line !== "string") continue;
      add(preferred.test(line) ? niceToHaves : mustHaves, line);
    }
  }
  for (const raw of sections.split(/\r?\n|(?<=[.!?])\s+(?=[A-Z])/)) {
    const line = raw.trim();
    if (
      /^(?:minimum |required )?(?:qualifications|requirements|what you bring|skills and experience)\s*:?$/i.test(
        line,
      )
    )
      target = mustHaves;
    else if (
      /^(?:preferred qualifications|preferred skills|nice.to.haves?|desirable)\s*:?$/i.test(
        line,
      )
    )
      target = niceToHaves;
    else if (
      /^(?:responsibilities|what we offer|benefits|about (?:us|the role)|job description)\s*:?$/i.test(
        line,
      )
    )
      target = undefined;
    else if (preferred.test(line)) add(niceToHaves, line);
    else if (target && line) add(target, line);
    else if (
      /^(?:minimum\b|at least\b|proficien(?:t|cy)\b|experience (?:with|in|of)\b|(?:[0-9]+\+? )years?\b|bachelor.s degree\b|master.s degree\b|demonstrated\b|strong (?:knowledge|understanding)\b)/i.test(
        line,
      )
    )
      add(mustHaves, line);
  }
  if (!mustHaves.length && typeof job?.data.title === "string") {
    add(mustHaves, `Experience relevant to ${job.data.title}`);
  }
  return {
    mustHaves: mustHaves.join("\n"),
    niceToHaves: niceToHaves.join("\n"),
  };
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function resumeUrl(candidate: ShortlistedResume, page?: number) {
  const url = apiUrl(
    `/resume-index/resumes/${encodeURIComponent(candidate.resumeHash)}`,
  );
  return page && /\.pdf$/i.test(candidate.fileName)
    ? `${url}#page=${page}`
    : url;
}

function cleanExcerpt(text: string) {
  return text
    .replace(/Ã¢â‚¬â€œ/g, "â€“")
    .replace(/Ã¢â‚¬â€/g, "â€”")
    .replace(/Ã¢â‚¬â„¢/g, "â€™")
    .replace(/Ã¢â‚¬Ëœ/g, "â€˜")
    .replace(/Ã¢â‚¬Å“/g, "â€œ")
    .replace(/Ã¢â‚¬\u009d/g, "â€")
    .replace(/Ã¢â‚¬Â¢/g, "â€¢")
    .replace(/Ã¢â‚¬/g, "â€")
    .replace(/Ã¯Â¼/g, " ")
    .replace(/\u00c2\u00a0|\u00a0/g, " ")
    .replace(/(?:^|\s)Ã‚+(?=\s|$)/g, " ")
    .replace(/^[,;:\sâ€“â€”-]+/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function JobMetaLinks({ job }: { job: Row }) {
  const { data } = job;
  const email =
    typeof data.contactEmail === "string" ? data.contactEmail.trim() : "";

  const linkItems = [
    { label: "Company website", value: data.companyWebsite, Icon: Globe },
    {
      label: "Recruiter profile",
      value: data.contactProfileUrl,
      Icon: UserCircle,
    },
    {
      label: "Job post evidence",
      value: data.contactEvidenceUrl || data.sourceUrl,
      Icon: ArrowSquareOut,
    },
  ].filter(
    ({ value }) =>
      typeof value === "string" && /^https?:\/\//i.test(value.trim()),
  );

  return (
    <span className="match-meta-links">
      {email ? (
        <a
          className="secondary match-meta-icon-btn"
          href={`mailto:${email}`}
          aria-label={`Email ${email}`}
          title={email}
        >
          <EnvelopeSimple size={16} aria-hidden="true" />
        </a>
      ) : (
        <span
          className="secondary match-meta-icon-btn is-disabled"
          aria-disabled="true"
          title="Email not available"
        >
          <EnvelopeSimple size={16} aria-hidden="true" />
        </span>
      )}
      {linkItems.map(({ label, value, Icon }) => (
        <a
          key={label}
          className="secondary match-meta-icon-btn"
          href={value}
          target="_blank"
          rel="noreferrer"
          aria-label={label}
          title={label}
        >
          <Icon size={16} aria-hidden="true" />
        </a>
      ))}
    </span>
  );
}

export function JobDetails({ job, showLinks = true }: { job: Row; showLinks?: boolean }) {
  const { data } = job;
  const description =
    typeof data.description === "string"
      ? data.description
          .replace(/<\/?(?:p|li|br|h[1-6])\b[^>]*>/gi, "\n")
          .replace(/<[^>]*>/g, " ")
          .trim()
      : "";
  const textItems = [
    { label: "Company", value: data.company },
    { label: "Job location", value: data.location },
    { label: "Employment type", value: data.employmentType },
    { label: "Salary", value: data.salary },
    { label: "Company type", value: data.companyType },
    { label: "Contact person", value: data.contactName },
    { label: "Role", value: data.contactRole },
    { label: "Phone", value: data.contactPhone },
  ].filter(({ value }) => typeof value === "string" && value.trim());

  return (
    <>
      <div className="match-job-meta-row">
        {textItems.map(({ label, value }) => (
          <span key={label} className="match-meta-item">
            <small>{label}</small>
            <strong>{value}</strong>
          </span>
        ))}
        {showLinks && <JobMetaLinks job={job} />}
      </div>
      <h4>Job description</h4>
      {description ? (
        <FormattedRoleDescription text={description} />
      ) : (
        <p className="match-description-text">No job description is saved.</p>
      )}
    </>
  );
}

export function JobDetailsDrawer({
  job,
  onClose,
  id,
  children,
}: {
  job: Row;
  onClose: () => void;
  id: string;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const titleId = `${id}-title`;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    dialog
      ?.querySelector<HTMLElement>(
        "button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]",
      )
      ?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const nodes = Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]",
        ) ?? [],
      );
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previous?.focus();
    };
  }, [onClose]);

  const title =
    typeof job.data?.title === "string" && job.data.title.trim()
      ? job.data.title.trim()
      : "Job details";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section
        ref={ref}
        id={id}
        className="modal job-details-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <h2 id={titleId}>{title}</h2>
          <div className="modal-header-actions">
            <JobMetaLinks job={job} />
            <button
              type="button"
              className="icon-button"
              aria-label="Close job details"
              title="Close"
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>
        <JobDetails job={job} showLinks={false} />
        {children}
      </section>
    </div>
  );
}

export function MatchRecords({
  view,
  records,
  initialJobId,
  onOpen,
  onCandidates,
  onMatchSaved,
  accountId,
  api,
  vectorSearchAvailable: vectorSearchAvailableProp,
}: {
  view: "Suggested matches" | "Placements";
  records: Row[];
  initialJobId?: string;
  onOpen: (r: Row) => void;
  onCandidates: () => void;
  onMatchSaved: () => Promise<void>;
  accountId: string;
  api?: (path: string, method?: string, body?: any) => Promise<any>;
  vectorSearchAvailable?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [openJobPanel, setOpenJobPanel] = useState<"details" | "gemini" | null>(
    null,
  );
  const [geminiPrompt, setGeminiPrompt] = useState("");
  const [selectedResume, setSelectedResume] = useState("");
  const [selectedJobId, setSelectedJobId] = useState(initialJobId ?? "");
  const vectorSearchInFlight = useRef(false);
  const [vectorSearching, setVectorSearching] = useState(false);
  const [searchedJobId, setSearchedJobId] = useState("");
  const [vectorMatches, setVectorMatches] = useState<VectorMatchCandidate[]>(
    [],
  );
  const [vectorError, setVectorError] = useState("");
  const [revising, setRevising] = useState(false);
  const [revisionError, setRevisionError] = useState("");
  const [geminiMessages, setGeminiMessages] = useState<Record<string, string>>(
    {},
  );
  const [edits, setEdits] = useState<Record<string, Scorecard>>({});
  const [shortlistEdits, setShortlistEdits] = useState<
    Record<string, ShortlistedResume[]>
  >({});
  const [storageError, setStorageError] = useState("");
  const [searchInstructions, setSearchInstructions] = useState<
    Record<string, string>
  >({});

  const find = (id: string) => records.find((r) => r.id === id)?.data;
  const sourceItems =
    view === "Suggested matches"
      ? records.filter((r) => r.kind === "match")
      : mergePlacementRecords(records);
  const items = sourceItems.filter((r) =>
    [
      r.data,
      find(r.data.jobId),
      find(r.data.candidateId),
      find(r.data.clientId),
    ].some((v) =>
      JSON.stringify(v || {})
        .toLowerCase()
        .includes(query.toLowerCase()),
    ),
  );

  const confirmedJobs = records.filter(
    (record) =>
      record.kind === "job" &&
      record.data.vacancyConfirmed === true &&
      !record.data.retiredDiscoveryProvider &&
      !record.data.removedByRecruiter,
  );
  const currentJob = confirmedJobs.find((job) => job.id === selectedJobId);
  const searchPage = view === "Suggested matches";
  const vectorSearchAvailable =
    searchPage && (vectorSearchAvailableProp ?? !!api);
  const savedCandidates = records.filter(
    (r) =>
      r.kind === "candidate" &&
      (r.data.consent === true || r.data.consent === "true"),
  );
  const matchableJobs = confirmedJobs.filter(
    (r) => r.data.serviceAgreed === true,
  );
  const jobId = currentJob?.id ?? "";
  const storageKey = `talentor.dev.match.${accountId}.${jobId}`;
  const initialScorecard = useMemo(() => {
    const fallback = draftScorecard(
      searchPage && jobId ? currentJob : undefined,
    );
    if (!searchPage || !jobId) return fallback;
    const saved = readLocal<Scorecard | null>(`${storageKey}.criteria`, null);
    if (
      !saved ||
      typeof saved.mustHaves !== "string" ||
      typeof saved.niceToHaves !== "string"
    )
      return fallback;
    const lines = `${saved.mustHaves}\n${saved.niceToHaves}`
      .split(/\r?\n/)
      .map((line) => line.trim());
    return lines.some((line) => line && !/\p{L}/u.test(line))
      ? fallback
      : saved;
  }, [searchPage, jobId, storageKey, currentJob]);
  const scorecard = edits[jobId] ?? initialScorecard;
  const searchInstruction = searchInstructions[jobId] ?? "";
  const shortlist =
    shortlistEdits[jobId] ??
    (searchPage && jobId
      ? readLocal<ShortlistedResume[]>(`${storageKey}.shortlist`, [])
      : []);
  const persist = (suffix: string, value: Scorecard | ShortlistedResume[]) => {
    try {
      localStorage.setItem(`${storageKey}.${suffix}`, JSON.stringify(value));
      setStorageError("");
    } catch {
      setStorageError(
        "Browser storage is unavailable. Changes will last until you leave this page.",
      );
    }
  };
  const toggleShortlist = (candidate: ShortlistedResume) => {
    const next = shortlist.some(
      ({ resumeHash }) => resumeHash === candidate.resumeHash,
    )
      ? shortlist.filter(
          ({ resumeHash }) => resumeHash !== candidate.resumeHash,
        )
      : [
          ...shortlist,
          {
            resumeHash: candidate.resumeHash,
            candidateName: candidate.candidateName,
            fileName: candidate.fileName,
          },
        ];
    setShortlistEdits((previous) => ({ ...previous, [jobId]: next }));
    persist("shortlist", next);
  };
  const displayMatches = searchedJobId === jobId ? vectorMatches : [];
  const selectedMatch =
    displayMatches.find(
      (candidate) => candidate.resumeHash === selectedResume,
    ) ?? displayMatches[0];

  const handleRunVectorMatch = async (override?: {
    criteria?: { mustHaves: string[]; niceToHaves: string[] };
    instruction?: string;
  }) => {
    if (
      !api ||
      !vectorSearchAvailable ||
      !currentJob ||
      vectorSearchInFlight.current
    )
      return;
    const lines = (text: string) =>
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    const criteria = override?.criteria ?? {
      mustHaves: lines(scorecard.mustHaves),
      niceToHaves: lines(scorecard.niceToHaves),
    };
    const all = [...criteria.mustHaves, ...criteria.niceToHaves];
    const instruction = (override?.instruction ?? searchInstruction).trim();
    if (
      (!all.length && !/\p{L}/u.test(instruction)) ||
      all.length > 12 ||
      all.some((line) => line.length > 350 || !/\p{L}/u.test(line)) ||
      new Set(all.map((line) => line.toLowerCase())).size !== all.length
    ) {
      setVectorError(
        "Ask Gemini to add up to 12 distinct job requirements or specify what the search should prioritize.",
      );
      return;
    }
    vectorSearchInFlight.current = true;
    setVectorSearching(true);
    setVectorError("");
    setVectorMatches([]);
    try {
      const result = await api("/matches/vector-search", "POST", {
        jobId: currentJob.id,
        topK: 12,
        criteria,
        instruction: instruction || undefined,
      });
      setSearchedJobId(result.jobId);
      setVectorMatches(result.matches);
      setSelectedResume("");
      if (!result.matches.length) {
        setVectorError(
          "No matching resume evidence found. Try giving Gemini a different search instruction.",
        );
      }
    } catch (error) {
      setVectorError(
        error instanceof Error ? error.message : "Resume search failed.",
      );
    } finally {
      vectorSearchInFlight.current = false;
      setVectorSearching(false);
    }
  };

  const handleReviseWithGemini = async () => {
    if (!api || !currentJob || revising || vectorSearching) return;
    const prompt = geminiPrompt.trim();
    if (!prompt) {
      setRevisionError(
        "Enter an instruction for Gemini to update must-haves, nice-to-haves, or search focus.",
      );
      return;
    }
    const lines = (text: string) =>
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 12);
    setRevising(true);
    setRevisionError("");
    try {
      const result = await api("/matches/revise-criteria", "POST", {
        jobId: currentJob.id,
        prompt,
        criteria: {
          mustHaves: lines(scorecard.mustHaves),
          niceToHaves: lines(scorecard.niceToHaves),
        },
        focus: searchInstruction,
      });
      const nextScorecard: Scorecard = {
        mustHaves: Array.isArray(result.criteria?.mustHaves)
          ? result.criteria.mustHaves.join("\n")
          : scorecard.mustHaves,
        niceToHaves: Array.isArray(result.criteria?.niceToHaves)
          ? result.criteria.niceToHaves.join("\n")
          : scorecard.niceToHaves,
      };
      setEdits((previous) => ({ ...previous, [jobId]: nextScorecard }));
      persist("criteria", nextScorecard);
      const nextFocus = typeof result.focus === "string" ? result.focus : "";
      setSearchInstructions((previous) => ({
        ...previous,
        [jobId]: nextFocus,
      }));
      setGeminiPrompt("");
      if (typeof result.message === "string" && result.message) {
        setGeminiMessages((previous) => ({
          ...previous,
          [jobId]: result.message,
        }));
      }
      if (vectorSearchAvailable) {
        await handleRunVectorMatch({
          criteria: {
            mustHaves: lines(nextScorecard.mustHaves),
            niceToHaves: lines(nextScorecard.niceToHaves),
          },
          instruction: nextFocus,
        });
      }
    } catch (error) {
      setRevisionError(
        error instanceof Error
          ? error.message
          : "Gemini could not update the criteria.",
      );
    } finally {
      setRevising(false);
    }
  };

  useEffect(() => {
    if (
      searchPage &&
      vectorSearchAvailable &&
      currentJob &&
      !vectorSearching &&
      searchedJobId !== currentJob.id &&
      !vectorError
    ) {
      void handleRunVectorMatch();
    }
  }, [
    searchPage,
    vectorSearchAvailable,
    currentJob?.id,
    vectorSearching,
    searchedJobId,
    vectorError,
  ]);

  const searchControl = (
    <div
      className={view === "Placements" ? "search placements-search" : "search"}
    >
      <MagnifyingGlass size={18} aria-hidden="true" />
      <input
        aria-label={"Search " + view.toLowerCase()}
        placeholder={"Search " + view.toLowerCase() + "â€¦"}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
    </div>
  );

  if (searchPage) {
    return (
      <section className="agent-match-page" aria-label="Manual Match">
        {!currentJob ? (
          <section className="panel" aria-labelledby="manual-match-jobs">
            <h2 id="manual-match-jobs">Jobs</h2>
            {confirmedJobs.length ? (
              <ul className="workspace-record-list" aria-label="Jobs">
                {confirmedJobs.map((job) => {
                  const title = job.data.title || "Untitled job";
                  return (
                    <li
                      key={job.id}
                      className="workspace-record-row confirmed-record-row agent-job-card"
                      role="button"
                      tabIndex={0}
                      aria-label={"Open manual match for " + title}
                      onClick={() => {
                        setSelectedJobId(job.id);
                        setOpenJobPanel(null);
                        setGeminiPrompt("");
                        setSearchedJobId("");
                        setVectorMatches([]);
                        setVectorError("");
                        setRevisionError("");
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.target === event.currentTarget &&
                          (event.key === "Enter" || event.key === " ")
                        ) {
                          event.preventDefault();
                          setSelectedJobId(job.id);
                          setOpenJobPanel(null);
                          setGeminiPrompt("");
                          setSearchedJobId("");
                          setVectorMatches([]);
                          setVectorError("");
                          setRevisionError("");
                        }
                      }}
                    >
                      <div className="list-card-lead">
                        <span className="list-card-avatar" aria-hidden="true">
                          <Briefcase size={18} />
                        </span>
                        <div className="workspace-record-copy">
                          <strong>{title}</strong>
                          <small>
                            {[
                              job.data.company,
                              job.data.location,
                              job.data.category !== "General" &&
                                job.data.category,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="empty">
                <p>Confirm a job to start manual matching.</p>
              </div>
            )}
          </section>
        ) : (
          <>
            <div className="panel agent-match-top agent-selected-job">
              <button
                type="button"
                className="secondary agent-jobs-back"
                onClick={() => {
                  setSelectedJobId("");
                  setOpenJobPanel(null);
                  setVectorMatches([]);
                  setVectorError("");
                  setRevisionError("");
                }}
              >
                <ArrowLeft size={16} aria-hidden="true" /> Jobs
              </button>
              <label className="sr-only" htmlFor="resume-match-job">
                Confirmed job
              </label>
              <div className="agent-match-job-controls">
                <select
                  id="resume-match-job"
                  value={currentJob.id}
                  disabled={vectorSearching || revising}
                  onChange={(event) => {
                    setSelectedJobId(event.target.value);
                    setGeminiPrompt("");
                    setOpenJobPanel(null);
                    setSearchedJobId("");
                    setVectorMatches([]);
                    setVectorError("");
                    setRevisionError("");
                  }}
                >
                  {confirmedJobs.map((job) => (
                    <option key={job.id} value={job.id}>
                      {job.data.title}
                      {job.data.company ? " Â· " + job.data.company : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="secondary"
                  aria-expanded={openJobPanel === "gemini"}
                  aria-controls="match-gemini-panel"
                  onClick={() =>
                    setOpenJobPanel((open) =>
                      open === "gemini" ? null : "gemini",
                    )
                  }
                >
                  <Sparkle size={16} aria-hidden="true" /> Ask Gemini
                  <CaretDown size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="secondary"
                  aria-expanded={openJobPanel === "details"}
                  aria-controls="match-job-detail-panel"
                  onClick={() =>
                    setOpenJobPanel((open) =>
                      open === "details" ? null : "details",
                    )
                  }
                >
                  View details
                </button>
              </div>
              {openJobPanel === "details" && (
                <section
                  id="match-job-detail-panel"
                  className="match-job-detail-panel"
                  aria-label="Selected job details"
                >
                  <JobDetails job={currentJob} />
                </section>
              )}
              {openJobPanel === "gemini" && (
                <div className="match-job-detail-panel" id="match-gemini-panel">
                  <div className="match-instruction">
                    <label htmlFor="match-instruction">
                      Instructions for Gemini
                    </label>
                    <textarea
                      id="match-instruction"
                      rows={3}
                      maxLength={600}
                      disabled={vectorSearching || revising}
                      placeholder="For example, prioritize corporate credit underwriting and Basel III experience."
                      value={geminiPrompt}
                      onChange={(event) => {
                        setRevisionError("");
                        setGeminiPrompt(event.target.value);
                      }}
                    />
                    <div className="match-instruction-actions">
                      <button
                        type="button"
                        className="secondary"
                        disabled={
                          revising ||
                          vectorSearching ||
                          !api ||
                          !geminiPrompt.trim()
                        }
                        onClick={() => void handleReviseWithGemini()}
                      >
                        {revising ? "Updating with Geminiâ€¦" : "Send"}
                      </button>
                    </div>
                    {revisionError && (
                      <p className="error" role="alert">
                        {revisionError}
                      </p>
                    )}
                    {geminiMessages[jobId] && !revisionError && (
                      <p className="match-gemini-reply" role="status">
                        <strong>Gemini:</strong> {geminiMessages[jobId]}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {vectorSearchAvailable ? (
              <section
                className="panel agent-results"
                aria-labelledby="manual-results-heading"
              >
                <header className="agent-results-header">
                  <div>
                    <h2 id="manual-results-heading">Candidate matches</h2>
                    <p className="muted">
                      {vectorSearching
                        ? "Searching rÃ©sumÃ©sâ€¦"
                        : `${displayMatches.length} ${displayMatches.length === 1 ? "candidate" : "candidates"}`}
                    </p>
                  </div>
                  <div className="agent-results-status">
                    {vectorSearching ? (
                      <span className="agent-job-status" data-state="running">
                        <CircleNotch size={15} aria-hidden="true" />
                        Searching rÃ©sumÃ©s
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="secondary"
                        disabled={revising}
                        onClick={() => void handleRunVectorMatch()}
                      >
                        Search rÃ©sumÃ©s
                      </button>
                    )}
                  </div>
                </header>
                {storageError && (
                  <p className="error" role="status">
                    {storageError}
                  </p>
                )}
                {vectorError && (
                  <p className="error" role="alert">
                    {vectorError}
                  </p>
                )}
                {displayMatches.length > 0 ? (
                  <ul
                    className="workspace-record-list"
                    aria-label="Candidate matches"
                  >
                    {displayMatches.map((candidate) => {
                      const expanded = selectedResume === candidate.resumeHash;
                      const evidenceId =
                        "manual-match-evidence-" + candidate.resumeHash;
                      const isShortlisted = shortlist.some(
                        ({ resumeHash }) => resumeHash === candidate.resumeHash,
                      );
                      const matchedCriteria = candidate.criteria.filter(
                        ({ status }) =>
                          status === "supported" || status === "partial",
                      );
                      const totalCriteria = candidate.criteria.length;
                      return (
                        <li
                          key={candidate.resumeHash}
                          className="workspace-record-row confirmed-record-row agent-result-row"
                          role="button"
                          tabIndex={0}
                          aria-expanded={expanded}
                          aria-controls={expanded ? evidenceId : undefined}
                          aria-label={
                            (expanded
                              ? "Hide evidence for "
                              : "View evidence for ") + candidate.candidateName
                          }
                          onClick={() =>
                            setSelectedResume(
                              expanded ? "" : candidate.resumeHash,
                            )
                          }
                          onKeyDown={(event) => {
                            if (
                              event.target === event.currentTarget &&
                              (event.key === "Enter" || event.key === " ")
                            ) {
                              event.preventDefault();
                              setSelectedResume(
                                expanded ? "" : candidate.resumeHash,
                              );
                            }
                          }}
                        >
                          <div className="list-card-lead">
                            <span
                              className="list-card-avatar is-person"
                              aria-hidden="true"
                            >
                              <User size={18} />
                            </span>
                            <div className="workspace-record-copy">
                              <strong>{candidate.candidateName}</strong>
                              {isShortlisted && <small>Shortlisted</small>}
                            </div>
                          </div>
                          <div className="workspace-record-actions agent-result-actions">
                            <span
                              className="agent-result-score"
                              aria-label={
                                "Score " +
                                (candidate.score / 10).toFixed(1) +
                                " out of 10"
                              }
                            >
                              <strong>
                                {(candidate.score / 10).toFixed(1)}
                              </strong>
                              <span>/ 10</span>
                            </span>
                            {totalCriteria > 0 && (
                              <span className="agent-result-coverage">
                                <span>
                                  {matchedCriteria.length} / {totalCriteria}{" "}
                                  requirements
                                </span>
                              </span>
                            )}
                            <a
                              className="secondary agent-resume-link"
                              href={resumeUrl(candidate)}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={
                                "Open rÃ©sumÃ© for " + candidate.candidateName
                              }
                              title="Open rÃ©sumÃ©"
                              onClick={(event) => event.stopPropagation()}
                            >
                              <ArrowUpRight size={16} aria-hidden="true" />
                            </a>
                          </div>
                          {expanded && (
                            <div
                              className="agent-match-evidence"
                              id={evidenceId}
                              onClick={(event) => event.stopPropagation()}
                            >
                              <CandidateAiSummary
                                candidateName={candidate.candidateName}
                                scoreOutOf10={candidate.score / 10}
                                matchedCount={matchedCriteria.length}
                                totalCount={totalCriteria}
                                criteria={candidate.criteria.map((c) => ({
                                  criterion: c.criterion,
                                  verdict:
                                    c.status === "missing"
                                      ? "not_found"
                                      : c.status,
                                  score:
                                    c.status === "supported"
                                      ? 10
                                      : c.status === "partial"
                                        ? 6
                                        : 0,
                                }))}
                              />
                              <div className="match-evidence-heading">
                                <h3>resume evidence</h3>
                                <button
                                  className="secondary"
                                  type="button"
                                  onClick={() => toggleShortlist(candidate)}
                                >
                                  {isShortlisted
                                    ? "Remove from shortlist"
                                    : "Shortlist candidate"}
                                </button>
                              </div>
                              {matchedCriteria.length > 0 ? (
                                <ul>
                                  {matchedCriteria.map(
                                    (
                                      { criterion, evidence, status },
                                      index,
                                    ) => (
                                      <li
                                        key={criterion + ":" + index}
                                        className="agent-evidence-card"
                                      >
                                        <details
                                          open={index === 0 && !!evidence}
                                        >
                                          <summary className="agent-evidence-heading">
                                            <h3>{criterion}</h3>
                                            <span
                                              data-verdict={
                                                status === "missing"
                                                  ? "not_found"
                                                  : status
                                              }
                                            >
                                              {evidenceLabels[status]}
                                            </span>
                                          </summary>
                                          {evidence ? (
                                            <div className="agent-citation">
                                              <blockquote>
                                                {cleanExcerpt(evidence.text)}
                                              </blockquote>
                                            </div>
                                          ) : (
                                            <p className="muted">
                                              No strong excerpt found. Verify
                                              this requirement in review.
                                            </p>
                                          )}
                                        </details>
                                      </li>
                                    ),
                                  )}
                                </ul>
                              ) : (
                                <p className="muted">
                                  {totalCriteria > 0
                                    ? "No strong evidence found for the listed requirements."
                                    : "This job has no separate requirements recorded."}
                                </p>
                              )}
                              {candidate.excerpts.length > 0 && (
                                <details className="match-closer-excerpts">
                                  <summary>Other relevant excerpts</summary>
                                  {candidate.excerpts.map((excerpt, index) => (
                                    <div key={index} className="agent-citation">
                                      <blockquote>
                                        {cleanExcerpt(excerpt.text)}
                                      </blockquote>
                                    </div>
                                  ))}
                                </details>
                              )}
                              <ResumePreviewCard
                                candidateName={candidate.candidateName}
                                fileName={candidate.fileName}
                                url={resumeUrl(candidate)}
                              />
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  !vectorSearching &&
                  !vectorError && (
                    <div className="empty agent-result-empty">
                      <p>No candidates matched for this job yet.</p>
                    </div>
                  )
                )}
              </section>
            ) : (
              <div className="panel empty">
                <p>Resume search requires an available rÃ©sumÃ© index.</p>
              </div>
            )}
          </>
        )}
      </section>
    );
  }

  return (
    <section className="panel match-records">
      <div className="section-heading placements-heading">
        {searchControl}
      </div>
      {items.length ? (
        <ul className="workspace-record-list placement-card-list" aria-label="Placements">
          {items.map((r) => {
            const candidate = find(r.data.candidateId);
            const job = find(r.data.jobId);
            const client = find(r.data.clientId);
            const candidateName =
              candidate?.name || r.data.candidateName || "Candidate not available";
            const candidateSub = candidate?.title || r.data.fileName || "";
            const jobTitle = job?.title || r.data.jobTitle || "Job not available";
            const company = client?.name || job?.company || r.data.company || "";
            const location = job?.location || r.data.location || "";
            const statusText = r.data.status || "Not recorded";
            return (
              <li
                key={r.id}
                className="workspace-record-row placement-card-row"
              >
                <div className="placement-card-pair">
                  <div className="placement-entity-card">
                    <span className="list-card-avatar is-person" aria-hidden="true">
                      <User size={18} />
                    </span>
                    <div className="workspace-record-copy">
                      <strong>{candidateName}</strong>
                      {candidateSub && <small>{candidateSub}</small>}
                    </div>
                  </div>
                  <div className="placement-entity-card">
                    <span className="list-card-avatar" aria-hidden="true">
                      <Briefcase size={18} />
                    </span>
                    <div className="workspace-record-copy">
                      <strong>{jobTitle}</strong>
                      {(company || location) && (
                        <small>{[company, location].filter(Boolean).join(" · ")}</small>
                      )}
                    </div>
                  </div>
                </div>
                <div className="workspace-record-actions">
                  {typeof r.data.cvScore === "number" && (
                    <span className="agent-result-score">
                      <strong>{r.data.cvScore.toFixed(1)}</strong>
                      <span>/ 10</span>
                    </span>
                  )}
                  <span
                    className={
                      "placement-status-pill" +
                      (statusText === "Passed" ? " is-passed" : "")
                    }
                  >
                    {statusText}
                  </span>
                  {r.data.startDate && (
                    <small className="muted">Start {r.data.startDate}</small>
                  )}
                  <button
                    className="icon-button"
                    aria-label={"Open " + view.toLowerCase() + " record"}
                    onClick={() => onOpen(r)}
                  >
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="empty">
          <h3>No placements yet</h3>
          <p>Placements will appear here as candidates progress into roles.</p>
        </div>
      )}
    </section>
  );
}

function SavedMatchForm({
  candidates,
  jobs,
  onSaved,
}: {
  candidates: Row[];
  jobs: Row[];
  onSaved: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const form = new FormData(event.currentTarget);
        setBusy(true);
        setMessage("");
        try {
          await request("/matches", "POST", {
            candidateId: form.get("candidate"),
            jobId: form.get("job"),
          });
          setMessage("Suggested match saved.");
          await onSaved().catch(() =>
            setMessage("Suggested match saved. Refresh to see it."),
          );
        } catch (error) {
          setMessage(
            error instanceof Error
              ? error.message
              : "Could not prepare the match.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="match-criteria-fields">
        <label>
          Candidate
          <select name="candidate" defaultValue="" required>
            <option value="" disabled>
              Select a candidate
            </option>
            {candidates.map((r) => (
              <option key={r.id} value={r.id}>
                {r.data.name || "Unnamed candidate"}
              </option>
            ))}
          </select>
        </label>
        <label>
          Confirmed job
          <select name="job" defaultValue="" required>
            <option value="" disabled>
              Select a job
            </option>
            {jobs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.data.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="match-scorecard-actions">
        <button className="secondary" type="submit" disabled={busy}>
          {busy ? "Preparing matchâ€¦" : "Compare documented evidence"}
        </button>
      </div>
      {message && <p role="status">{message}</p>}
    </form>
  );
}

function RecordListSection({
  collapsed,
  children,
}: {
  collapsed: boolean;
  children: React.ReactNode;
}) {
  return collapsed ? (
    <details className="match-saved">
      <summary>Saved matches</summary>
      {children}
    </details>
  ) : (
    <>{children}</>
  );
}

function Evidence({
  excerpt,
  candidate,
}: {
  excerpt: ResumeExcerpt;
  candidate: ShortlistedResume;
}) {
  return (
    <figure className="resume-match-evidence">
      <blockquote>{excerpt.text}</blockquote>
      <figcaption>
        <a
          href={resumeUrl(candidate, excerpt.page)}
          target="_blank"
          rel="noreferrer"
        >
          Resume page {excerpt.page}
        </a>
      </figcaption>
    </figure>
  );
}
