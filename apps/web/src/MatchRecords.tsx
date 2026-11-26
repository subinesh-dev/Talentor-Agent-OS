import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowsClockwise,
  ArrowSquareOut,
  CaretDown,
  EnvelopeSimple,
  FileText,
  Globe,
  MagnifyingGlass,
  Sparkle,
  UserCircle,
} from "@phosphor-icons/react";

import { api as request, apiUrl } from "./api";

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
    .replace(/\s*[•▪]\s*/g, "\n")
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
      .replace(/^[-*•]\s+/, "")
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

export function JobDetails({ job }: { job: Row }) {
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
    { label: "Company type", value: data.companyType },
    { label: "Contact person", value: data.contactName },
    { label: "Role", value: data.contactRole },
    { label: "Phone", value: data.contactPhone },
  ].filter(({ value }) => typeof value === "string" && value.trim());

  const email =
    typeof data.contactEmail === "string" ? data.contactEmail.trim() : "";

  const linkItems = [
    { label: "Company website", value: data.companyWebsite, Icon: Globe },
    { label: "Recruiter profile", value: data.contactProfileUrl, Icon: UserCircle },
    { label: "Job post evidence", value: data.contactEvidenceUrl || data.sourceUrl, Icon: ArrowSquareOut },
  ].filter(({ value }) => typeof value === "string" && /^https?:\/\//i.test(value.trim()));

  return (
    <>
      <div className="match-job-meta-row">
        {textItems.map(({ label, value }) => (
          <span key={label} className="match-meta-item">
            <small>{label}</small>
            <strong>{value}</strong>
          </span>
        ))}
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
      </div>
      <h4>Job description</h4>
      <p className="match-description-text">
        {description || "No job description is saved."}
      </p>
    </>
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
  const [openJobPanel, setOpenJobPanel] = useState<"details" | "gemini" | null>(null);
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
  const [searchInstructions, setSearchInstructions] = useState<Record<string, string>>({});

  const find = (id: string) => records.find((r) => r.id === id)?.data;
  const items = records
    .filter(
      (r) => r.kind === (view === "Suggested matches" ? "match" : "placement"),
    )
    .filter((r) =>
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
  const currentJob =
    confirmedJobs.find((job) => job.id === selectedJobId) ?? confirmedJobs[0];
  const searchPage = view === "Suggested matches";
  const vectorSearchAvailable =
    searchPage && (vectorSearchAvailableProp ?? !!api);
  const savedCandidates = records.filter(
    (r) => r.kind === "candidate" && (r.data.consent === true || r.data.consent === "true"),
  );
  const matchableJobs = confirmedJobs.filter((r) => r.data.serviceAgreed === true);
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
  const selectedMatch = displayMatches.find(
    (candidate) => candidate.resumeHash === selectedResume,
  ) ?? displayMatches[0];

  const handleRunVectorMatch = async (override?: {
    criteria?: { mustHaves: string[]; niceToHaves: string[] };
    instruction?: string;
  }) => {
    if (!api || !vectorSearchAvailable || !currentJob || vectorSearchInFlight.current) return;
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
      setSearchInstructions((previous) => ({ ...previous, [jobId]: nextFocus }));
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

  const searchControl = (
    <div className={view === "Placements" ? "search placements-search" : "search"}>
      <MagnifyingGlass size={18} aria-hidden="true" />
      <input
        aria-label={"Search " + view.toLowerCase()}
        placeholder={"Search " + view.toLowerCase() + "…"}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
    </div>
  );

  return (
    <section className="panel match-records">
      {!searchPage && (
        <div className="section-heading placements-heading">
          <div>
            <h2>{view}</h2>
            <p className="muted">Track candidate placements and their progress.</p>
          </div>
          {searchControl}
        </div>
      )}

      {searchPage && (
        <section className="resume-match-search" aria-label="Resume search">
          {currentJob ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void handleRunVectorMatch();
              }}
            >
              <label htmlFor="resume-match-job">Confirmed job</label>
              <div className="resume-match-controls">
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
                      {job.data.company ? " · " + job.data.company : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="match-job-actions" role="group" aria-label="Selected job actions">
                <button
                  type="button"
                  className="secondary"
                  aria-expanded={openJobPanel === "details"}
                  aria-controls="match-job-detail-panel"
                  onClick={() => setOpenJobPanel((open) => open === "details" ? null : "details")}
                >
                  View details
                </button>
                <button
                  type="button"
                  className="secondary"
                  aria-expanded={openJobPanel === "gemini"}
                  aria-controls="match-gemini-panel"
                  onClick={() => setOpenJobPanel((open) => open === "gemini" ? null : "gemini")}
                >
                  <Sparkle size={16} aria-hidden="true" /> Ask Gemini
                  <CaretDown size={14} aria-hidden="true" />
                </button>
                {vectorSearchAvailable && (
                  <button
                    type="submit"
                    className="primary"
                    title="Search résumés"
                    aria-label="Search résumés"
                    disabled={vectorSearching || revising}
                  >
                    <ArrowsClockwise size={18} aria-hidden="true" /> Search résumés
                  </button>
                )}
              </div>
              {vectorSearching && (
                <p className="muted" role="status">
                  Finding candidates for {currentJob.data.title}…
                </p>
              )}
              {!vectorSearchAvailable && (
                <p className="muted">Resume search requires an available résumé index.</p>
              )}
              <section
                id="match-job-detail-panel"
                className="match-job-detail-panel"
                aria-label="Selected job details"
                hidden={openJobPanel !== "details"}
              >
                {openJobPanel === "details" && <JobDetails job={currentJob} />}
              </section>
              <div className="match-gemini-panel" id="match-gemini-panel" hidden={openJobPanel !== "gemini"}>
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
                      {revising ? "Updating with Gemini…" : "Send"}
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
            </form>
          ) : (
            <p>Confirm a job to review its details and hiring criteria.</p>
          )}
          {storageError && (
            <p className="error" role="status">
              {storageError}
            </p>
          )}
          {vectorSearchAvailable && shortlist.length > 0 && (
            <details className="match-shortlist">
              <summary>Shortlist ({shortlist.length})</summary>
              <ul>
                {shortlist.map((candidate) => (
                  <li key={candidate.resumeHash}>
                    <a
                      href={resumeUrl(candidate)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {candidate.candidateName}
                    </a>
                    <button
                      type="button"
                      className="secondary"
                      aria-label={`Remove ${candidate.candidateName} from shortlist`}
                      onClick={() => toggleShortlist(candidate)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {vectorError && (
            <p className="error" role="alert">
              {vectorError}
            </p>
          )}
          {selectedMatch && (
            <div className="match-review">
              <section aria-labelledby="match-list-heading">
                <h3 id="match-list-heading">
                  {displayMatches.length} ranked resumes
                </h3>
                <ul className="match-candidate-list">
                  {displayMatches.map((candidate) => (
                    <li key={candidate.resumeHash}>
                      <button
                        type="button"
                        aria-pressed={
                          selectedMatch.resumeHash === candidate.resumeHash
                        }
                        aria-controls="match-evidence-panel"
                        onClick={() => setSelectedResume(candidate.resumeHash)}
                      >
                        <span>{candidate.candidateName}</span>
                        <small>
                          {candidate.score}/100 evidence{" "}
                          {shortlist.some(
                            ({ resumeHash }) =>
                              resumeHash === candidate.resumeHash,
                          ) && "· Shortlisted"}
                        </small>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
              <section
                className="match-evidence-panel"
                id="match-evidence-panel"
                aria-labelledby="match-candidate-heading"
              >
                <div className="match-evidence-heading">
                  <h3 id="match-candidate-heading">
                    {selectedMatch.candidateName}
                  </h3>
                </div>
                <a
                  href={resumeUrl(selectedMatch)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {selectedMatch.fileName}
                </a>
                {selectedMatch.criteria.length > 0 ? (
                  <>
                    {selectedMatch.criteria.map(
                      ({ criterion, evidence, priority, status }, index) => (
                        <div className="resume-match-criterion" key={index}>
                          <div className="match-criterion-label">
                            <strong>{criterion}</strong>
                            <small>
                              {priority === "must"
                                ? "Must-have"
                                : priority === "focus"
                                  ? "Search instruction"
                                  : "Nice-to-have"}{" "}
                              · {evidenceLabels[status]}
                            </small>
                          </div>
                          {evidence ? (
                            <Evidence
                              excerpt={evidence}
                              candidate={selectedMatch}
                            />
                          ) : (
                            <p className="muted">
                              No strong excerpt found. Verify this requirement
                              in review.
                            </p>
                          )}
                        </div>
                      ),
                    )}
                  </>
                ) : (
                  <p className="muted">
                    This job has no separate requirements recorded.
                  </p>
                )}
                {selectedMatch.excerpts.length > 0 && (
                  <details className="match-closer-excerpts">
                    <summary>Other relevant excerpts</summary>
                    {selectedMatch.excerpts.map((excerpt, index) => (
                      <Evidence
                        key={index}
                        excerpt={excerpt}
                        candidate={selectedMatch}
                      />
                    ))}
                  </details>
                )}
                <div className="match-scorecard-actions">
                  <button
                    className="secondary"
                    type="button"
                    onClick={() => toggleShortlist(selectedMatch)}
                  >
                    {shortlist.some(
                      ({ resumeHash }) =>
                        resumeHash === selectedMatch.resumeHash,
                    )
                      ? "Remove from shortlist"
                      : "Shortlist candidate"}
                  </button>
                </div>
              </section>
            </div>
          )}
        </section>
      )}

      {(!vectorSearchAvailable || records.some((record) => record.kind === "match")) && (
        <RecordListSection collapsed={searchPage && (vectorSearchAvailable || !savedCandidates.length || !matchableJobs.length)}>
          {searchPage && !vectorSearchAvailable && savedCandidates.length > 0 && matchableJobs.length > 0 && (
            <SavedMatchForm candidates={savedCandidates} jobs={matchableJobs} onSaved={onMatchSaved} />
          )}
          {view === "Suggested matches" && <div className="toolbar">{searchControl}</div>}

          {items.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {(view === "Suggested matches"
                      ? [
                          "Candidate",
                          "Job",
                          "Match Score",
                          "Evidence",
                          "Review",
                          "",
                        ]
                      : [
                          "Candidate",
                          "Job / client",
                          "Status",
                          "Start date",
                          "",
                        ]
                    ).map((h, i) => (
                      <th key={i}>
                        {h || <span className="sr-only">Actions</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => {
                    const candidate = find(r.data.candidateId);
                    const job = find(r.data.jobId);
                    const client = find(r.data.clientId);
                    const criteria = Array.isArray(r.data.criteria)
                      ? r.data.criteria
                      : [];
                    const documented = criteria.filter(
                      (c: Row) => c.status === "Documented",
                    ).length;
                    return (
                      <tr key={r.id}>
                        <td>
                          <button
                            className="text-button"
                            onClick={() => onOpen(r)}
                          >
                            {candidate?.name || "Candidate not available"}
                          </button>
                          {candidate?.title && <small>{candidate.title}</small>}
                        </td>
                        <td>
                          {job?.title || "Job not available"}
                          <small>{client?.name || job?.company || ""}</small>
                        </td>
                        {view === "Suggested matches" ? (
                          <>
                            <td>
                              {r.data.score ? (
                                <span
                                  className="score-badge"
                                  style={{
                                    background:
                                      r.data.score >= 80
                                        ? "rgba(34, 197, 94, 0.15)"
                                        : "rgba(59, 130, 246, 0.15)",
                                    color:
                                      r.data.score >= 80
                                        ? "#22c55e"
                                        : "#3b82f6",
                                    padding: "3px 8px",
                                    borderRadius: "12px",
                                    fontWeight: 600,
                                    fontSize: "12px",
                                  }}
                                >
                                  {r.data.score}% Match
                                </span>
                              ) : (
                                <span className="muted">Keyword match</span>
                              )}
                            </td>
                            <td>
                              {criteria.length
                                ? documented +
                                  " documented · " +
                                  (criteria.length - documented) +
                                  " missing"
                                : "No criteria recorded"}
                            </td>
                            <td>
                              {r.data.decision || "Human review required"}
                            </td>
                          </>
                        ) : (
                          <>
                            <td>{r.data.status || "Not recorded"}</td>
                            <td>{r.data.startDate || "Not recorded"}</td>
                          </>
                        )}
                        <td>
                          <button
                            className="icon-button"
                            aria-label={
                              "Open " + view.toLowerCase() + " record"
                            }
                            onClick={() => onOpen(r)}
                          >
                            ↗
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              {view === "Suggested matches" && <FileText size={30} />}
              <h3>
                {view === "Suggested matches"
                  ? "No suggested matches yet"
                  : "No placements yet"}
              </h3>
              <p>
                {view === "Suggested matches"
                  ? !savedCandidates.length
                    ? "A candidate needs to submit an application and consent before you can prepare a match."
                    : !matchableJobs.length
                      ? "Confirm a vacancy and record its service agreement to prepare a match."
                      : "Select a candidate and job above to compare the evidence."
                  : "Placements will appear here as candidates progress into roles."}
              </p>
              <div className="button-row" style={{ marginTop: 12 }}>
                {view === "Suggested matches" && (
                  <button className="secondary" onClick={onCandidates}>
                    View candidates
                  </button>
                )}
              </div>
            </div>
          )}
        </RecordListSection>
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
    <form onSubmit={async (event) => {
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
        await onSaved().catch(() => setMessage("Suggested match saved. Refresh to see it."));
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Could not prepare the match.");
      } finally {
        setBusy(false);
      }
    }}>
      <div className="match-criteria-fields">
        <label>
          Candidate
          <select name="candidate" defaultValue="" required>
            <option value="" disabled>Select a candidate</option>
            {candidates.map((r) => <option key={r.id} value={r.id}>{r.data.name || "Unnamed candidate"}</option>)}
          </select>
        </label>
        <label>
          Confirmed job
          <select name="job" defaultValue="" required>
            <option value="" disabled>Select a job</option>
            {jobs.map((r) => <option key={r.id} value={r.id}>{r.data.title}</option>)}
          </select>
        </label>
      </div>
      <div className="match-scorecard-actions">
        <button className="secondary" type="submit" disabled={busy}>
          {busy ? "Preparing match…" : "Compare documented evidence"}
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
