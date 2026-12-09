import {
  ArrowsDownUp,
  CaretDown,
  CaretLeft,
  CaretRight,
  CaretUp,
  CheckSquare,
  MagnifyingGlass,
  FileText,
  EnvelopeSimple,
  List,
  Phone,
  SlidersHorizontal,
  Sparkle,
  SquaresFour,
  Stack,
  UserPlus,
  X,
} from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LinkedInIcon, PersonInitialsAvatar } from "./AgentAvatar";
import { api, apiUrl } from "./api";
import { ResumePreviewCard } from "./CandidateAiSummary";
import type { TalentStage } from "./workspace-routes";
import { CandidateSidebarProfile, candidateProfileLocation } from "./CandidateSidebarProfile";
import { PitchContacts } from "./PitchContacts";
import { FrostedFolderLookbook, type FolderSheet } from "./components/ui/frosted-folder-lookbook";
import "./agent-match.css";
type Row = Record<string, any>;
const PAGE_SIZE = 25;

const SHEET_PALETTES: Array<[string, string, string]> = [
  ["#e0f2fe", "#bae6fd", "#0369a1"],
  ["#ede9fe", "#ddd6fe", "#5b21b6"],
  ["#dcfce7", "#bbf7d0", "#15803d"],
  ["#fef3c7", "#fde68a", "#b45309"],
  ["#fce7f3", "#fbcfe8", "#be185d"],
];

function makeCandidateSheetImage(title: string, subtitle: string, paletteIndex: number): string {
  const [c1, c2, ink] = SHEET_PALETTES[paletteIndex % SHEET_PALETTES.length];
  const initials =
    title
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "C";
  const safeSub = subtitle.slice(0, 22).replace(/[<>&"]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="300" height="400" fill="url(#g)"/><circle cx="150" cy="155" r="56" fill="rgba(255,255,255,0.65)"/><text x="150" y="171" text-anchor="middle" font-family="system-ui,sans-serif" font-size="42" font-weight="700" fill="${ink}">${initials}</text><text x="150" y="258" text-anchor="middle" font-family="system-ui,sans-serif" font-size="16" font-weight="600" fill="${ink}" opacity="0.82">${safeSub}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function candidateCountryName(data: Record<string, any> | undefined, rawLocation: string): string {
  if (typeof data?.country === "string" && data.country.trim()) return data.country.trim();
  if (!rawLocation) return "";
  const parts = rawLocation.split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : rawLocation;
}

function candidateWorkingPosition(data: Record<string, any> | undefined, fallbackRole: string): string {
  if (fallbackRole.trim()) return fallbackRole.trim();
  for (const key of ["headline", "currentPosition", "currentRole", "position", "occupation", "role"]) {
    const val = data?.[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  const exp = Array.isArray(data?.experience) ? data.experience[0] : undefined;
  if (exp && typeof exp === "object") {
    for (const key of ["title", "position", "role"]) {
      const val = (exp as Record<string, unknown>)[key];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
  }
  return "";
}

function useLibraryPage<T>(
  enabled: boolean,
  endpoint: "files" | "candidates",
  search: string,
  start: number,
  savedCount: number,
  shownCount: number,
) {
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    items: T[];
    total: number;
    error?: string;
  }>();
  const params = new URLSearchParams({
    q: search,
    offset: String(Math.max(0, start - savedCount)),
    limit: String(PAGE_SIZE - shownCount || 1),
  });
  const key = params.toString();

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    let timer: number;
    function load() {
      api(`/resume-index/${endpoint}?${key}`).then(
        (data) => {
          if (!current) return;
          setResult({ key, items: data.items, total: data.total });
          if (endpoint === "candidates" && start === 0)
            timer = window.setTimeout(load, 15000);
        },
        (error: Error) => {
          if (!current) return;
          if (endpoint === "candidates" && error.message.startsWith("The resume index is starting")) {
            timer = window.setTimeout(load, 4000);
            return;
          }
          setResult({ key, items: [], total: 0, error: error.message });
        },
      );
    }
    timer = window.setTimeout(load, 150);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [enabled, endpoint, key, retry, start]);

  return {
    result: enabled && result?.key === key ? result : undefined,
    retry: () => {
      setResult(undefined);
      setRetry((value) => value + 1);
    },
  };
}

type IndexedCandidate = {
  id: string;
  name: string | null;
  filename: string;
  phone: string;
  email: string | null;
  excerpt?: string;
};

function cleanCandidateText(text: string): string {
  return text
    .replace(/â€“/g, "–")
    .replace(/â€”/g, "—")
    .replace(/â€™/g, "’")
    .replace(/â€˜/g, "‘")
    .replace(/â€œ/g, "“")
    .replace(/â€\u009d/g, "”")
    .replace(/â€¢/g, "•")
    .replace(/â€/g, "”")
    .replace(/\u00c2\u00a0|\u00a0/g, " ")
    .replace(/(?:^|\s)Â+(?=\s|$)/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const professionalSection = /(?:^|\n)\s*(?:professional summary|career summary|summary|professional profile|profile)\s*(?::[ \t]*|\n)([\s\S]+?)(?=\n\s*(?:work experience|professional experience|experience|education|technical skills|skills|projects|certifications|key achievements|employment history|contact)\s*:?\s*(?:\n|$)|$)/i;
const contactDetails = /[^\s@]+@[^\s@]+\.[a-z]{2,}|https?:\/\/\S+|(?:\+?\d[ ().-]*){8,}/gi;
const skillListFormat = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

function profileText(value: string, sentenceCount: number) {
  const cleaned = cleanCandidateText(value.replace(contactDetails, ""))
    .replace(/^[•·.\-\s]+/, "");
  if (!cleaned) return "";
  const sentences = cleaned.split(/(?<=[.!?])\s+(?=[A-Z])/);
  return sentences.slice(0, sentenceCount).filter((sentence) => sentence.length > 0 && sentence.length <= 440)
    .map((sentence) => sentence.replace(/^[•·.\-\s]+/, ""))
    .filter(Boolean)
    .map((sentence) => /[.!?]$/.test(sentence) ? sentence : sentence + ".").join(" ");
}

function parseCandidateProfile(excerpt?: string, record?: Row, details?: string) {
  const storedText = typeof record?.data?.experience === "string" ? record.data.experience : "";
  const source = storedText || details || excerpt || "";
  const raw = cleanCandidateText(source);
  const sourceSkills: unknown = record?.data?.skills;
  const recordSkills = Array.isArray(sourceSkills)
    ? sourceSkills.filter((s): s is string => typeof s === "string" && !!s.trim())
    : typeof sourceSkills === "string" ? sourceSkills.split(/[,|•·;\n]+/).map((s) => s.trim()).filter(Boolean) : [];

  let skills: string[] = [...recordSkills];
  if (!skills.length && raw) {
    const skillsMatch = raw.match(/\b(?:SKILLS|TECHNICAL SKILLS|CORE COMPETENCIES|EXPERTISE)\b[:\s]+([\s\S]{10,450}?)(?=\b(?:EXPERIENCE|WORK EXPERIENCE|EDUCATION|PROJECTS|CERTIFICATIONS|SUMMARY|HIGHLIGHTS)\b|$)/i);
    if (skillsMatch) {
      skills = skillsMatch[1]
        .split(/[,|•·;\n]+/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2 && s.length <= 40 && /\p{L}/u.test(s));
    }
  }
  if (!skills.length && raw) {
    const known = [
      "Python", "TypeScript", "JavaScript", "React", "Next.js", "Node.js", "FastAPI",
      "SQL", "PostgreSQL", "Docker", "Kubernetes", "AWS", "GCP", "Azure",
      "PyTorch", "TensorFlow", "LangChain", "LangGraph", "LLM", "RAG",
      "Computer Vision", "OpenCV", "Robotics", "ROS", "Project Management",
      "Logistics", "Supply Chain", "Financial Modeling", "Excel", "Accounting",
      "Salesforce", "CRM", "Marketing", "SEO", "Data Analysis", "Java", "C++", "Git",
    ];
    skills = known.filter((k) => new RegExp(`\\b${k.replace(/[.+]/g, "\\$&")}\\b`, "i").test(raw));
  }
  skills = [...new Set(skills)].slice(0, 10);

  const overview = profileText(source.match(professionalSection)?.[1] ?? "", 2);
  const agentSummary = typeof record?.data?.summary === "string" ? record.data.summary.trim() : "";
  const evidence = profileText(agentSummary, overview ? 1 : 2);
  const title = typeof record?.data?.title === "string" ? record.data.title.trim() : "";
  const cleanSkills = skills.filter((s) => !/^\+\d+\s+more$/i.test(s.trim()));
  const fallback = [
    title && `The résumé lists ${title} as the candidate’s role.`,
    cleanSkills.length > 0 && `Listed skills include ${skillListFormat.format(cleanSkills.slice(0, 4))}.`,
  ].filter(Boolean).join(" ");
  const fromIntakeAgent = Boolean(evidence && record?.data?.intakeProfileVersion);
  const summary = [overview, evidence].filter(Boolean).join(" ") || fallback ||
    "There is too little résumé text to summarize this candidate.";

  return { summary, skills: cleanSkills, fromIntakeAgent };
}

type MatchedJobSummary = {
  id: string;
  title: string;
  company: string;
  status: "Matched" | "Shortlisted" | "Pitched";
};

export function deriveMatchedJobs(
  candidateId: string | undefined,
  name: string,
  skills: string[],
  records: Row[],
  isPitched: boolean,
): MatchedJobSummary[] {
  const jobsById = new Map<string, Row>();
  const confirmedJobs: Row[] = [];
  for (const r of records) {
    if (r.kind === "job") {
      jobsById.set(r.id, r);
      if (r.data?.vacancyConfirmed === true && !r.data?.removedByRecruiter) {
        confirmedJobs.push(r);
      }
    }
  }
  const results: MatchedJobSummary[] = [];
  const seen = new Set<string>();
  const nameLower = name.trim().toLowerCase();

  for (const r of records) {
    if (r.kind !== "match") continue;
    const cid = r.data?.candidateId;
    const cname = typeof r.data?.candidateName === "string" ? r.data.candidateName.trim().toLowerCase() : "";
    if ((candidateId && cid === candidateId) || (nameLower && cname === nameLower)) {
      const job = jobsById.get(r.data?.jobId);
      if (job && !seen.has(job.id)) {
        seen.add(job.id);
        const st = r.data?.shortlisted ? "Shortlisted" : isPitched ? "Pitched" : "Matched";
        results.push({
          id: job.id,
          title: job.data?.title || "Untitled job",
          company: job.data?.company || "",
          status: st,
        });
      }
    }
  }

  if (results.length < 3 && skills.length > 0) {
    const skillNeedles = skills.map((s) => s.toLowerCase());
    for (const job of confirmedJobs) {
      if (seen.has(job.id)) continue;
      const hay = `${job.data?.title || ""} ${job.data?.description || ""}`.toLowerCase();
      if (skillNeedles.some((s) => hay.includes(s))) {
        seen.add(job.id);
        results.push({
          id: job.id,
          title: job.data?.title || "Untitled job",
          company: job.data?.company || "",
          status: isPitched ? "Pitched" : "Matched",
        });
      }
      if (results.length >= 3) break;
    }
  }

  return results.slice(0, 3);
}

export function SkillTagsList({ skills, singleRow = false }: { skills: string[]; singleRow?: boolean }) {
  const [showAll, setShowAll] = useState(false);
  const defaultLimit = 4;
  const [visibleCount, setVisibleCount] = useState(() => Math.min(skills.length, defaultLimit));
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setShowAll(false);
    setVisibleCount(Math.min(skills.length, defaultLimit));
  }, [skills, singleRow]);

  useLayoutEffect(() => {
    if (!singleRow || showAll || visibleCount <= 1) return;
    const el = containerRef.current;
    if (!el || el.children.length === 0) return;
    const firstTop = (el.children[0] as HTMLElement).offsetTop;
    const wrapped = Array.from(el.children).some(
      (child) => (child as HTMLElement).offsetTop > firstTop + 2 || el.scrollWidth > el.clientWidth + 1,
    );
    if (wrapped) {
      setVisibleCount((count) => Math.max(1, count - 1));
    }
  }, [singleRow, showAll, visibleCount, skills]);

  const limit = singleRow ? visibleCount : defaultLimit;
  const visible = showAll ? skills : skills.slice(0, limit);
  const remaining = skills.length - visible.length;
  return (
    <div
      ref={containerRef}
      className={"candidate-skill-tags" + (singleRow && !showAll ? " is-single-row" : "")}
    >
      {visible.map((skill) => (
        <span key={skill} className="candidate-skill-tag" title={skill}>{skill}</span>
      ))}
      {remaining > 0 && (
        <button
          type="button"
          className="candidate-skill-tag is-more-btn"
          onClick={() => setShowAll(true)}
        >
          +{remaining} more
        </button>
      )}
      {showAll && skills.length > limit && (
        <button
          type="button"
          className="candidate-skill-tag is-more-btn"
          onClick={() => setShowAll(false)}
        >
          Show less
        </button>
      )}
    </div>
  );
}

function extractLinkedInUrl(data: Row | undefined): string | undefined {
  if (!data) return undefined;
  for (const raw of [data.profileUrl, data.linkedinUrl, data.sourceUrl, data.notes]) {
    if (typeof raw !== "string") continue;
    const match = raw.match(/https?:\/\/(?:[a-z]+\.)?linkedin\.com\/in\/[^\s,;)]+/i);
    if (match) return match[0].replace(/^http:/i, "https:");
  }
  return undefined;
}

export function CandidateResumeProfile({
  name,
  filename,
  resumeUrl,
  excerpt,
  record,
}: {
  name: string;
  filename: string;
  resumeUrl: string;
  excerpt?: string;
  record: Row;
}) {
  const candidateId = record.data?.localOnly ? undefined : record.id as string | undefined;
  const [details, setDetails] = useState<{ id: string; data: Row }>();
  useEffect(() => {
    if (!candidateId) return;
    let active = true;
    void api(`/records/${encodeURIComponent(candidateId)}`).then((result) => {
      if (active && result.kind === "candidate") setDetails({ id: candidateId, data: result.data });
    }).catch(() => { /* The résumé and saved candidate data remain available. */ });
    return () => { active = false; };
  }, [candidateId]);
  const data = { ...record.data, ...(details?.id === candidateId ? details?.data : undefined) };
  const { summary, skills } = parseCandidateProfile(excerpt, { ...record, data });

  return (
    <CandidateSidebarProfile
      data={{ ...data, name, skills: data.skills || skills, summary: data.summary || summary }}
      recordId={data.source === "linkedin" ? candidateId : undefined}
      resume={<ResumePreviewCard candidateName={name} fileName={filename} url={resumeUrl} />}
    />
  );
}

function ContactActions({ phone, email, profileUrl }: { phone: unknown; email: unknown; profileUrl?: string }) {
  const number =
    typeof phone === "string" ? phone.trim().replace(/[\s().-]/g, "") : "";
  const address = typeof email === "string" ? email.trim() : "";
  const actions = [
    {
      label: "Call",
      Icon: Phone,
      href: /^\+?\d{7,15}$/.test(number) ? `tel:${number}` : "",
    },
    {
      label: "Email",
      Icon: EnvelopeSimple,
      href: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
        ? `mailto:${encodeURIComponent(address).replace("%40", "@")}`
        : "",
    },
  ];
  return (
    <div className="candidate-contact">
      {profileUrl && (
        <a
          className="candidate-contact-action candidate-contact-action--linkedin"
          href={profileUrl}
          target="_blank"
          rel="noreferrer"
          aria-label="Open LinkedIn profile"
          title="Open LinkedIn profile"
          onClick={(event) => event.stopPropagation()}
        >
          <LinkedInIcon size={18} aria-hidden="true" />
        </a>
      )}
          {actions.map(({ label, Icon, href }) =>
        href ? (
          <a
            key={label}
            className="candidate-contact-action"
            href={href}
            aria-label={label}
            title={label}
            onClick={(event) => event.stopPropagation()}
          >
            <Icon size={18} aria-hidden="true" />
          </a>
        ) : (
          <button
            key={label}
            type="button"
            className="candidate-contact-action"
            disabled
            aria-label={`${label} unavailable`}
            onClick={(event) => event.stopPropagation()}
          >
            <Icon size={18} aria-hidden="true" />
          </button>
        ),
      )}
    </div>
  );
}

function documentedYears(data: Row): number | undefined {
  if (typeof data.yearsExperience === "number" && Number.isFinite(data.yearsExperience) && data.yearsExperience >= 0) return data.yearsExperience;
  const overview = typeof data.experience === "string" ? data.experience.match(professionalSection)?.[1] : "";
  const profile = [overview, typeof data.summary === "string" ? data.summary : ""].filter(Boolean).join(" ");
  const match = profile.match(/\b(\d{1,2})\s*\+?\s*years? of (?:professional |work |relevant )?experience\b/i);
  return match ? Number(match[1]) : undefined;
}

type LinkedInCandidate = {
  source_id: string;
  stage?: "results" | "review" | "confirmed";
  title?: string;
  company?: string;
  profile: {
    name: string;
    headline: string;
    location?: string;
    sourceUrl: string;
    email?: string;
    phone?: string;
    phoneType?: string;
    skills?: string[];
    photoUrl?: string;
    openToWork?: boolean | null;
  };
  assessment?: {
    overallScore?: number | null;
    intakeFit?: {
      fitLabel?: string;
      reason?: string;
    };
    coverage?: {
      required: number;
      supportedRequired: number;
      preferred: number;
      supportedPreferred: number;
    };
  };
};

type PitchCandidate = {
  id: string;
  name: string;
  role?: string;
  skillsLine?: string;
  email?: string;
  phone?: string;
  profileUrl?: string;
  sampleFile?: string;
  source: "drive" | "api";
};


export function LinkedInCandidatesList({
  candidates,
  loaded,
  hasFilters,
  pitchedIds,
  hideContacts,
  hideScores,
  onPitch,
  onOpen,
}: {
  candidates: LinkedInCandidate[];
  loaded: boolean;
  hasFilters: boolean;
  pitchedIds?: Set<string>;
  hideContacts?: boolean;
  hideScores?: boolean;
  onPitch?: (candidate: PitchCandidate) => void;
  onOpen: (record: { id: string; kind: string; data: Record<string, unknown> }) => void;
}) {
  if (!loaded) {
    return (
      <div className="empty" role="status">
        <p>Loading LinkedIn API candidates…</p>
      </div>
    );
  }
  if (!candidates.length) {
    return (
      <div className="empty" role="status">
        <p>{hasFilters ? "No matching LinkedIn API candidates." : "No LinkedIn API candidates found yet."}</p>
      </div>
    );
  }
  return (
    <ul className="workspace-record-list" aria-label="LinkedIn candidates">
      {candidates.map((candidate) => {
        const displayName = candidate.profile.name.toUpperCase();
        const skills = Array.isArray(candidate.profile.skills)
          ? candidate.profile.skills.filter((s) => typeof s === "string" && s.trim())
          : [];
        const skillsLine = skills.length > 0
          ? [
              ...skills.slice(0, 2),
              skills.length > 2 ? `+${skills.length - 2} more` : "",
            ]
              .filter(Boolean)
              .join(" · ")
          : candidate.profile.headline;

        const openProfile = () => onOpen({
          id: candidate.source_id,
          kind: "candidate",
          data: { ...candidate.profile, source: "linkedin" },
        });
        return (
          <li
            className="workspace-record-row candidate-record-row agent-result-row"
            key={candidate.source_id}
            style={hideContacts ? { gridTemplateColumns: "minmax(0, 1fr) auto" } : undefined}
            role="button"
            tabIndex={0}
            aria-label={"View details for " + candidate.profile.name}
            onClick={openProfile}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                openProfile();
              }
            }}
          >
            <div className="list-card-lead" style={hideContacts ? { minWidth: 0, flex: 1 } : undefined}>
              <PersonInitialsAvatar
                name={candidate.profile.name}
                photoUrl={candidate.profile.photoUrl}
                openToWork={candidate.profile.openToWork}
              />
              <div className="workspace-record-copy" style={{ minWidth: 0, flex: 1, overflow: "hidden" }}>
                <strong
                  title={displayName}
                  style={{
                    display: "block",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {displayName}
                </strong>
                {!hideContacts && skillsLine && <small className="candidate-skills-line">{skillsLine}</small>}
              </div>
            </div>
            <div className="candidate-row-end" style={hideContacts ? { flexShrink: 0 } : undefined}>
              {hideScores && candidate.assessment?.intakeFit?.fitLabel && (() => {
                const label = candidate.assessment.intakeFit.fitLabel;
                const tone =
                  label === "Must Have"
                    ? { bg: "rgba(16, 185, 129, 0.14)", color: "#047857", border: "rgba(16, 185, 129, 0.35)" }
                    : label === "Good to Have"
                      ? { bg: "rgba(37, 99, 235, 0.12)", color: "#1d4ed8", border: "rgba(37, 99, 235, 0.3)" }
                      : label === "Nice to Have"
                        ? { bg: "rgba(245, 158, 11, 0.14)", color: "#b45309", border: "rgba(245, 158, 11, 0.35)" }
                        : { bg: "rgba(239, 68, 68, 0.1)", color: "#b91c1c", border: "rgba(239, 68, 68, 0.28)" };
                return (
                  <span
                    title={candidate.assessment.intakeFit.reason || label}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      padding: "3px 9px",
                      borderRadius: "999px",
                      fontSize: "12px",
                      fontWeight: 600,
                      whiteSpace: "nowrap",
                      background: tone.bg,
                      color: tone.color,
                      border: `1px solid ${tone.border}`,
                    }}
                  >
                    {label}
                  </span>
                );
              })()}
              {!hideScores && candidate.assessment?.coverage && (candidate.assessment.coverage.required > 0 || candidate.assessment.coverage.preferred > 0) && (
                <span
                  style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)", whiteSpace: "nowrap", marginRight: hideContacts ? 0 : 4 }}
                  title="Match score and satisfied requirements and preferences"
                >
                  {typeof candidate.assessment.overallScore === "number" && (
                    <strong style={{ fontSize: 15, fontWeight: 700, color: "var(--ink)" }}>
                      {candidate.assessment.overallScore.toFixed(1)}/10
                    </strong>
                  )}
                  {(candidate.assessment.coverage.required > 0 || candidate.assessment.coverage.preferred > 0) && (
                    <span>
                      {typeof candidate.assessment.overallScore === "number" ? " · " : ""}
                      {[
                        candidate.assessment.coverage.required > 0
                          ? `${candidate.assessment.coverage.supportedRequired}/${candidate.assessment.coverage.required} req`
                          : "",
                        candidate.assessment.coverage.preferred > 0
                          ? `${candidate.assessment.coverage.supportedPreferred}/${candidate.assessment.coverage.preferred} pref`
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
                </span>
              )}
              {!hideContacts && (
                <ContactActions phone={candidate.profile.phone} email={candidate.profile.email} profileUrl={candidate.profile.sourceUrl} />
              )}
              {onPitch && (
                <button
                  type="button"
                  className={pitchedIds?.has(candidate.source_id) ? "secondary" : "primary"}
                  onClick={(event) => {
                    event.stopPropagation();
                    onPitch({
                      id: candidate.source_id,
                      name: displayName,
                      role: [candidate.title, candidate.company].filter(Boolean).join(" · "),
                      skillsLine,
                      email: candidate.profile.email,
                      phone: candidate.profile.phone,
                      profileUrl: candidate.profile.sourceUrl,
                      source: "api",
                    });
                  }}
                >
                  <CheckSquare size={15} aria-hidden="true" />{" "}
                  {pitchedIds?.has(candidate.source_id) ? "Pitched" : "Pitch"}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function CandidateList({
  records,
  library,
  indexStatus,
  onOpen,
  onRefresh,
  showStageTabs = true,
  sourceTab = "talent",
  onSourceTabChange,
  pitchOnly = false,
  pitchHeaderLeft,
  pitchOnBack,
}: {
  records: Row[];
  library: boolean;
  indexStatus?: React.ReactNode;
  onOpen?: (record: Row) => void;
  onOpenMatch?: () => void;
  onRefresh?: () => Promise<void>;
  showStageTabs?: boolean;
  sourceTab?: TalentStage;
  onSourceTabChange?: (stage: TalentStage) => void;
  pitchOnly?: boolean;
  pitchHeaderLeft?: React.ReactNode;
  pitchOnBack?: () => void;
}) {
  const pitchRecords = useMemo(() => records.filter(r => r.kind === "candidate" && (r.data?.workflowStage === "pitch" || r.data?.inPitch === true))
    .map(r => ({ id: String(r.id), kind: "candidate" as const, data: r.data as Record<string, any> })), [records]);
  const [stageError, setStageError] = useState("");
  const [stageNotice, setStageNotice] = useState("");
  const [movingId, setMovingId] = useState("");
  const [copyingLeads, setCopyingLeads] = useState(false);
  const [copyingPitch, setCopyingPitch] = useState(false);
  async function copyContactLeadsToPitch() {
    if (copyingPitch) return;
    setCopyingPitch(true);
    setStageError("");
    setStageNotice("");
    try {
      let count = 0;
      try {
        const result: { updatedCount?: number } = await api("/candidate-records/copy-contact-leads-to-pitch", "POST", {});
        count = result.updatedCount ?? 0;
      } catch {
        const eligible = records.filter((r) => {
          if (r.kind !== "candidate" || r.data?.workflowStage === "pitch") return false;
          const hasEmail = typeof r.data?.email === "string" && r.data.email.trim().length > 0;
          const hasPhone = [r.data?.phone, r.data?.mobile, r.data?.mobileNumber]
            .some((v) => typeof v === "string" && v.trim().length > 0);
          return hasEmail || hasPhone;
        });
        for (const r of eligible) {
          if (r.data?.source === "private_drive" || r.data?.workflowStage === "talent" || r.data?.movedToTalent === true) continue;
          await api(`/candidate-records/${encodeURIComponent(r.id)}/stage`, "PUT", { stage: "pitch" });
          count += 1;
        }
      }
      await onRefresh?.();
      setStageNotice(count > 0 ? `Copied ${count} ${count === 1 ? "lead" : "leads"} with contact info to Pitch.` : "No remaining leads with contact info to copy.");
    } catch (error) {
      setStageError(error instanceof Error ? error.message : "Could not copy leads to Pitch.");
    } finally {
      setCopyingPitch(false);
    }
  }
  async function copyMissingLeadsToTalent() {
    if (copyingLeads) return;
    setCopyingLeads(true);
    setStageError("");
    setStageNotice("");
    try {
      let count = 0;
      try {
        const result: { updatedCount?: number } = await api("/candidate-records/copy-leads-to-talent", "POST", {});
        count = result.updatedCount ?? 0;
      } catch {
        const missing = records.filter(
          (r) =>
            r.kind === "candidate" &&
            r.data?.workflowStage !== "pitch" &&
            r.data?.workflowStage !== "talent" &&
            r.data?.movedToTalent !== true,
        );
        for (const r of missing) {
          await api(`/candidate-records/${encodeURIComponent(r.id)}/stage`, "PUT", { stage: "pitch" });
          await api(`/candidate-records/${encodeURIComponent(r.id)}/stage`, "PUT", { stage: "talent" });
          count += 1;
        }
      }
      await onRefresh?.();
      setStageNotice(count > 0 ? `Copied ${count} ${count === 1 ? "profile" : "profiles"} to Talent.` : "All leads are already in Talent.");
    } catch (error) {
      setStageError(error instanceof Error ? error.message : "Could not copy leads to Talent.");
    } finally {
      setCopyingLeads(false);
    }
  }
  async function moveCandidate(id: string, stage: "pitch" | "talent") {
    setMovingId(id);
    setStageError("");
    try {
      await api(`/candidate-records/${encodeURIComponent(id)}/stage`, "PUT", { stage });
      await onRefresh?.();
    } catch (error) {
      setStageError(error instanceof Error ? error.message : "Could not move candidate.");
      throw error;
    } finally {
      setMovingId("");
    }
  }
  const [query, setQuery] = useState("");
  const [selectedBatchKey, setSelectedBatchKey] = useState("");
  const [sortBy, setSortBy] = useState<"recent" | "name_asc" | "name_desc" | "experience_desc">("recent");
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [showFilterDrawer, setShowFilterDrawer] = useState(false);
  const [locationFilter, setLocationFilter] = useState("");
  const [skillFilter, setSkillFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [minimumYears, setMinimumYears] = useState("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "linkedin" | "resume">("all");
  const [openToWorkOnly, setOpenToWorkOnly] = useState(false);
  const [showAiDrawer, setShowAiDrawer] = useState(false);
  const [aiInput, setAiInput] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiExpanded, setAiExpanded] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiMatchedIds, setAiMatchedIds] = useState<string[] | null>(null);
  const [aiMatchReasons, setAiMatchReasons] = useState<Record<string, string>>({});
  const [aiMessages, setAiMessages] = useState<Array<{ id: string; role: "user" | "assistant"; text: string }>>([]);
  const [sourcingBatches, setSourcingBatches] = useState<{
    runs: Array<{ id: string; search_key: string; created_at: string }>;
    candidates: Array<{ source_id: string; search_key?: string }>;
  }>({ runs: [], candidates: [] });

  useEffect(() => {
    if (!showStageTabs) return;
    let active = true;
    api("/talent-sourcing")
      .then((res: {
        runs?: Array<{ id: string; search_key: string; created_at: string }>;
        candidates?: Array<{ source_id: string; search_key?: string }>;
      }) => {
        if (!active) return;
        setSourcingBatches({
          runs: Array.isArray(res?.runs) ? res.runs : [],
          candidates: Array.isArray(res?.candidates) ? res.candidates : [],
        });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [showStageTabs, records.length]);

  const batchSourceIdsByKey = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const item of sourcingBatches.candidates) {
      if (!item.search_key) continue;
      let set = map.get(item.search_key);
      if (!set) {
        set = new Set();
        map.set(item.search_key, set);
      }
      set.add(item.source_id);
    }
    return map;
  }, [sourcingBatches.candidates]);

  const batchRuns = useMemo(() => {
    const seen = new Set<string>();
    return sourcingBatches.runs.filter((run) => {
      if (!run.search_key || seen.has(run.search_key)) return false;
      seen.add(run.search_key);
      return true;
    });
  }, [sourcingBatches.runs]);

  const activeDrawerFilterCount = [
    locationFilter.trim(),
    skillFilter.trim(),
    roleFilter.trim(),
    minimumYears,
    sourceFilter !== "all" ? sourceFilter : "",
    openToWorkOnly ? "open" : "",
  ].filter(Boolean).length;
  const hasFilters = Boolean(selectedBatchKey || activeDrawerFilterCount > 0 || aiMatchedIds !== null);
  const clearDrawerFilters = () => {
    setLocationFilter("");
    setSkillFilter("");
    setRoleFilter("");
    setMinimumYears("");
    setSourceFilter("all");
    setOpenToWorkOnly(false);
  };

  useEffect(() => {
    if (!showFilterDrawer && !showAiDrawer && !sortMenuOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setShowFilterDrawer(false);
        setShowAiDrawer(false);
        setSortMenuOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showFilterDrawer, showAiDrawer, sortMenuOpen]);

  const availableLocations = useMemo(() => {
    const locs = new Set<string>();
    for (const record of records) {
      if (record.kind !== "candidate") continue;
      const loc = typeof record.data?.location === "string" ? record.data.location.trim() : "";
      if (loc) locs.add(loc);
    }
    return [...locs].sort((a, b) => a.localeCompare(b));
  }, [records]);

  async function handleCandidateAiSend(promptText: string) {
    const trimmed = promptText.trim();
    if (aiBusy || !trimmed) return;
    setAiBusy(true);
    setAiError("");
    if (/^(?:reset|clear(?:\s+all|\s+filters|\s+ai)?|show\s+all)$/i.test(trimmed)) {
      setAiMatchedIds(null);
      setAiMatchReasons({});
      clearDrawerFilters();
      setSortBy("recent");
      setAiMessages(prev => [
        ...prev,
        { id: `${Date.now()}-u`, role: "user", text: trimmed },
        { id: `${Date.now()}-a`, role: "assistant", text: "Cleared AI results and restored the full candidate list." },
      ]);
      setAiInput("");
      setAiBusy(false);
      return;
    }
    try {
      const result = await api("/candidate-records/ai-search", "POST", {
        prompt: trimmed,
        stage: showStageTabs ? sourceTab : "all",
        history: aiMessages.slice(-8).map(({ role, text }) => ({ role, text })),
      }) as { reply?: string; matches?: Array<{ id: string; reason: string }> };
      const matches = Array.isArray(result.matches) ? result.matches : [];
      setAiMatchedIds(matches.map(m => m.id));
      const reasons: Record<string, string> = {};
      for (const m of matches) reasons[m.id] = m.reason;
      setAiMatchReasons(reasons);
      setAiMessages(prev => [
        ...prev,
        { id: `${Date.now()}-u`, role: "user", text: trimmed },
        {
          id: `${Date.now()}-a`,
          role: "assistant",
          text: result.reply?.trim() || `Found ${matches.length} matching ${matches.length === 1 ? "candidate" : "candidates"}.`,
        },
      ]);
      setAiInput("");
    } catch (error) {
      setAiError(error instanceof Error ? error.message : "Could not search candidates with Gemini.");
    } finally {
      setAiBusy(false);
    }
  }
  const search = query.trim();
  const saved = useMemo(() => {
    const resumes = records.filter((record) => record.kind === "resume");
    const byId = new Map(resumes.map((record) => [record.id, record]));
    const byCandidate = new Map(
      resumes
        .filter((record) => record.data.candidateId)
        .map((record) => [record.data.candidateId, record]),
    );
    const phrase = search.toLowerCase();
    return records
      .filter((record) => record.kind === "candidate")
      .map((record) => {
        const resume =
          byId.get(record.data.resumeId) ?? byCandidate.get(record.id);
        const rawName = typeof record.data.name === "string" ? record.data.name.trim() : "";
        const fromDrive = record.data.source === "private_drive";
        const driveRoleHeading = fromDrive &&
          /^(?:(?:ASSISTANT|ART|SENIOR|JUNIOR|LEAD|PRIMARY|SECONDARY|SOFTWARE|DATA|PROJECT|PRODUCT|SALES|FINANCE|MARKETING|HR|CUSTOMER|SERVICE|SUPPORT|OPERATIONS|GENERAL|ADMINISTRATIVE) )*(?:TEACHER|ASSISTANT|MANAGER|ENGINEER|ANALYST|NURSE|ACCOUNTANT|DEVELOPER|DIRECTOR|SPECIALIST|CONSULTANT|COORDINATOR|REPRESENTATIVE|SUPERVISOR|TECHNICIAN|OFFICER|INTERN|ADMINISTRATOR|ASSOCIATE|RECRUITER|CHEF|DRIVER|CLERK|DESIGNER|SCIENTIST)$/.test(rawName);
        const role = driveRoleHeading ? rawName : (typeof record.data.title === "string" ? record.data.title : "");
        const name = driveRoleHeading || !rawName || (fromDrive && /^\d+$/.test(rawName)) ? "Name unavailable" : rawName;
        const filename =
          resume?.data.filename ||
          resume?.data.name ||
          (resume
            ? `resume.${resume.data.type === "pdf" ? "pdf" : "txt"}`
            : "");
        const phone =
          record.data.phone || record.data.mobile || record.data.mobileNumber;
        return {
          record,
          resume,
          name,
          role,
          filename,
          phone,
          email: record.data.email,
          profileUrl: extractLinkedInUrl(record.data),
          skills: parseCandidateProfile(undefined, record).skills,
          years: documentedYears(record.data),
        };
      })
      .filter(({ record, resume, name, role, filename, email, profileUrl, skills, years }) => {
        if (showStageTabs && sourceTab !== "leads") {
          const isApi =
            record.data?.source === "linkedin" ||
            record.data?.source === "linkedin_api" ||
            (!resume && Boolean(profileUrl));
          const movedToTalent =
            record.data?.workflowStage === "talent" || record.data?.movedToTalent === true;
          if (record.data?.workflowStage === "pitch" && !movedToTalent) return false;
          if (sourceTab === "talent" && isApi && !movedToTalent) return false;
          if (selectedBatchKey) {
            const batchIds = batchSourceIdsByKey.get(selectedBatchKey);
            const sourceId = typeof record.data?.sourceId === "string" ? record.data.sourceId : "";
            if (!batchIds || (!batchIds.has(String(record.id)) && (!sourceId || !batchIds.has(sourceId)))) {
              return false;
            }
          }
        }
        if (showStageTabs && sourceTab === "leads" && selectedBatchKey) {
          const batchIds = batchSourceIdsByKey.get(selectedBatchKey);
          const sourceId = typeof record.data?.sourceId === "string" ? record.data.sourceId : "";
          if (!batchIds || (!batchIds.has(String(record.id)) && (!sourceId || !batchIds.has(sourceId)))) {
            return false;
          }
        }
        const location = typeof record.data?.location === "string" ? record.data.location : "";
        const isLinkedIn = record.data?.source === "linkedin" || record.data?.source === "linkedin_api" || (!resume && Boolean(profileUrl));
        if (sourceFilter === "linkedin" && !isLinkedIn) return false;
        if (sourceFilter === "resume" && isLinkedIn) return false;
        if (openToWorkOnly && record.data?.openToWork !== true) return false;
        if (locationFilter.trim() && !location.toLowerCase().includes(locationFilter.trim().toLowerCase())) return false;
        if (skillFilter.trim() && !skills.some((value) => value.toLowerCase().includes(skillFilter.trim().toLowerCase()))) return false;
        if (roleFilter.trim() && !role.toLowerCase().includes(roleFilter.trim().toLowerCase())) return false;
        if (minimumYears && (years === undefined || years < Number(minimumYears))) return false;
        if (aiMatchedIds !== null && !aiMatchedIds.includes(String(record.id))) return false;
        return (
          [name, role, location, filename, email, profileUrl, ...skills].join(" ").toLowerCase().includes(phrase)
        );
      })
      .sort((a, b) => {
        if (aiMatchedIds !== null && sortBy === "recent") {
          const aiIndexA = aiMatchedIds.indexOf(String(a.record.id));
          const aiIndexB = aiMatchedIds.indexOf(String(b.record.id));
          if (aiIndexA !== aiIndexB) return aiIndexA - aiIndexB;
        }
        if (sortBy === "name_asc") return a.name.localeCompare(b.name) || a.filename.localeCompare(b.filename);
        if (sortBy === "name_desc") return b.name.localeCompare(a.name) || b.filename.localeCompare(a.filename);
        if (sortBy === "experience_desc") {
          const ay = a.years ?? -1;
          const by = b.years ?? -1;
          if (by !== ay) return by - ay;
        }
        const timeOf = (r: Row) =>
          Date.parse(String(r.data?.updatedAt || r.data?.createdAt || r.created_at || r.data?.retrievedAt || r.data?.capturedAt || "")) || 0;
        return (
          timeOf(b.record) - timeOf(a.record) ||
          a.name.localeCompare(b.name) ||
          a.filename.localeCompare(b.filename)
        );
      });
  }, [records, search, selectedBatchKey, batchSourceIdsByKey, showStageTabs, sourceTab, sortBy, locationFilter, skillFilter, roleFilter, minimumYears, sourceFilter, openToWorkOnly, aiMatchedIds]);
  const shown = saved;
  const { result: indexed, retry } = useLibraryPage<IndexedCandidate>(
    library && !hasFilters && (!showStageTabs || sourceTab === "talent" || sourceTab === "leads"),
    "candidates",
    search,
    0,
    saved.length,
    0,
  );

  const localRows = indexed?.items ?? [];
  const candidateStageTabs = (
    <div className="candidate-source-tabs" role="tablist" aria-label="Candidate stages">
      <button
        type="button"
        role="tab"
        aria-selected={sourceTab === "leads"}
        className={sourceTab === "leads" ? "is-active" : ""}
        onClick={() => onSourceTabChange?.("leads")}
      >
        Leads
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={sourceTab === "talent"}
        className={sourceTab === "talent" ? "is-active" : ""}
        onClick={() => onSourceTabChange?.("talent")}
      >
        Talent
      </button>
    </div>
  );
  if (pitchOnly || (showStageTabs && sourceTab === "pitch")) {
    return (
      <section className="panel candidate-records">
        {stageError && <p role="alert" className="error">{stageError}</p>}
      {stageNotice && <p role="status" className="muted">{stageNotice}</p>}
      {showFilterDrawer && (
        <div className="modal-backdrop" onClick={() => setShowFilterDrawer(false)}>
          <section
            id="candidate-filter-drawer"
            className="modal job-details-drawer rank-filter-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="candidate-filter-drawer-title"
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <div>
                <h2 id="candidate-filter-drawer-title">Filters</h2>
                <p className="modal-subtitle">
                  Showing {shown.length} {shown.length === 1 ? "candidate" : "candidates"}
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
                  list="candidate-filter-locations"
                  value={locationFilter}
                  placeholder="e.g. Singapore, London"
                  onChange={(event) => setLocationFilter(event.target.value)}
                />
                {availableLocations.length > 0 && (
                  <datalist id="candidate-filter-locations">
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
                  <button type="button" className="secondary" onClick={clearDrawerFilters}>
                    Clear filters
                  </button>
                )}
                <button type="button" className="primary" onClick={() => setShowFilterDrawer(false)}>
                  Done
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
      {showAiDrawer && (
        <div className="modal-backdrop" onClick={() => setShowAiDrawer(false)}>
          <section
            id="candidate-ai-drawer"
            className={"modal job-details-drawer rank-preferences-drawer" + (aiExpanded ? " has-expanded-chat" : "")}
            role="dialog"
            aria-modal="true"
            aria-labelledby="candidate-ai-drawer-title"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="intake-preferences-header">
              <div>
                <h2 id="candidate-ai-drawer-title">AI List Assistant</h2>
                <p>Showing {shown.length} {shown.length === 1 ? "candidate" : "candidates"}</p>
              </div>
              <div className="modal-header-actions">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Close AI assistant"
                  onClick={() => setShowAiDrawer(false)}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </header>
            <div className="intake-preferences-body">
              <div className="agent-search-summary">
                <span className="agent-search-section-label">Active view</span>
                <p>
                  {aiMatchedIds !== null
                    ? `AI matched ${shown.length} ${shown.length === 1 ? "candidate" : "candidates"}`
                    : `Showing all ${shown.length} ${shown.length === 1 ? "candidate" : "candidates"}`}
                </p>
                {aiMatchedIds !== null && (
                  <button
                    type="button"
                    className="secondary"
                    style={{ marginTop: 8 }}
                    onClick={() => {
                      setAiMatchedIds(null);
                      setAiMatchReasons({});
                    }}
                  >
                    Clear AI results
                  </button>
                )}
              </div>
              {aiMatchedIds !== null && shown.length > 0 && (
                <section className="intake-preferences-section" aria-label="Matched candidates">
                  <h3>Matching candidates ({shown.length})</h3>
                  <ul className="candidate-ai-results-list">
                    {shown.map(({ record, name, role }) => (
                      <li key={record.id}>
                        <button
                          type="button"
                          className="candidate-ai-result-card"
                          onClick={() => {
                            setShowAiDrawer(false);
                            onOpen?.(record);
                          }}
                        >
                          <strong>{name}</strong>
                          {role && <span>{role}</span>}
                          {aiMatchReasons[String(record.id)] && (
                            <small>{aiMatchReasons[String(record.id)]}</small>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {!aiExpanded && aiError && <p className="error" role="alert">{aiError}</p>}
              {!aiExpanded && aiMessages.length > 0 && (
                <section className="intake-preferences-chat-log" aria-label="AI updates">
                  {aiMessages.slice(-4).map((entry) => (
                    <div key={entry.id} className={`intake-preferences-chat-msg is-${entry.role}`}>
                      <strong>{entry.role === "user" ? "You" : "AI"}</strong>
                      <span>{entry.text}</span>
                    </div>
                  ))}
                </section>
              )}
            </div>
            {aiExpanded && (
              <section className="intake-preferences-chat-expanded" aria-label="AI chat">
                <div className="intake-preferences-chat-expanded-head">
                  <span>
                    <Sparkle size={14} weight="fill" aria-hidden="true" /> AI Assistant
                  </span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Collapse AI chat"
                    onClick={() => setAiExpanded(false)}
                  >
                    <CaretDown size={16} aria-hidden="true" />
                  </button>
                </div>
                <div className="intake-preferences-chat-expanded-body" role="log" aria-label="AI conversation">
                  {aiMessages.length === 0 ? (
                    <p className="muted">Ask Gemini to search your full candidate list (for example, "Find airport operations managers in Singapore" or "Candidates with Python and SQL").</p>
                  ) : (
                    aiMessages.map((entry) => (
                      <div key={entry.id} className={`intake-preferences-chat-msg is-${entry.role}`}>
                        <strong>{entry.role === "user" ? "You" : "AI"}</strong>
                        <span>{entry.text}</span>
                      </div>
                    ))
                  )}
                  {aiError && <p className="error" role="alert">{aiError}</p>}
                </div>
              </section>
            )}
            <footer className="intake-preferences-footer">
              <button
                type="button"
                className="icon-button intake-preferences-chat-toggle"
                aria-expanded={aiExpanded}
                aria-label={aiExpanded ? "Collapse AI chat" : "Expand AI chat"}
                title={aiExpanded ? "Collapse AI chat" : "Expand AI chat"}
                onClick={() => setAiExpanded((open) => !open)}
              >
                {aiExpanded ? <CaretDown size={16} aria-hidden="true" /> : <CaretUp size={16} aria-hidden="true" />}
              </button>
              <form
                className="intake-preferences-chat-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleCandidateAiSend(aiInput);
                }}
              >
                <input
                  type="text"
                  aria-label="Chat with AI to sort or filter candidates"
                  placeholder="Ask AI to sort or filter (e.g. only Singapore candidates)…"
                  maxLength={16000}
                  value={aiInput}
                  disabled={aiBusy}
                  onChange={(event) => setAiInput(event.target.value)}
                />
                <button
                  type="submit"
                  className="primary intake-preferences-chat-send"
                  disabled={aiBusy || !aiInput.trim()}
                >
                  <Sparkle size={15} weight="fill" aria-hidden="true" />
                  <span>{aiBusy ? "Updating…" : "Ask AI"}</span>
                </button>
              </form>
              <button type="button" className="secondary" onClick={() => setShowAiDrawer(false)}>Done</button>
            </footer>
          </section>
        </div>
      )}
        <PitchContacts
          records={pitchRecords}
          kind="candidate"
          headerLeft={pitchHeaderLeft ?? candidateStageTabs}
          onBack={pitchOnBack}
          onDetails={(record) => onOpen?.(record)}
          onMove={(record) => moveCandidate(record.id, "talent")}
        />
      </section>
    );
  }
  return (
    <section className="panel candidate-records">
      <div className="candidate-header-bar">
        {showStageTabs && candidateStageTabs}
        <div className="candidate-filter-bar">
          <div className="search">
            <MagnifyingGlass size={18} aria-hidden="true" />
            <input
              aria-label="Search candidates"
              placeholder="Search candidates…"
              maxLength={200}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="rank-view-toggle" role="group" aria-label="View mode">
            <button
              type="button"
              className={"icon-button candidate-toolbar-icon-btn" + (viewMode === "list" ? " is-active" : "")}
              aria-label="List view"
              title="List view"
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
            >
              <List size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={"icon-button candidate-toolbar-icon-btn" + (viewMode === "grid" ? " is-active" : "")}
              aria-label="Grid view"
              title="Grid view"
              aria-pressed={viewMode === "grid"}
              onClick={() => setViewMode("grid")}
            >
              <SquaresFour size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="candidate-sort-wrap">
            <button
              type="button"
              className={"icon-button candidate-toolbar-icon-btn" + (sortBy !== "recent" ? " is-active" : "")}
              aria-label="Sort candidates"
              title="Sort candidates"
              aria-expanded={sortMenuOpen}
              aria-haspopup="menu"
              onClick={() => setSortMenuOpen((open) => !open)}
            >
              <ArrowsDownUp size={18} aria-hidden="true" />
            </button>
            {sortMenuOpen && (
              <div className="candidate-sort-menu" role="menu" aria-label="Sort candidates">
                {([
                  ["recent", "Most recent"],
                  ["name_asc", "Name (A–Z)"],
                  ["name_desc", "Name (Z–A)"],
                  ["experience_desc", "Experience (High–Low)"],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={sortBy === value}
                    className={sortBy === value ? "is-selected" : ""}
                    onClick={() => {
                      setSortBy(value);
                      setSortMenuOpen(false);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className={"icon-button candidate-toolbar-icon-btn" + (activeDrawerFilterCount > 0 ? " is-active" : "")}
            aria-label="Filter candidates"
            title="Filter candidates"
            aria-expanded={showFilterDrawer}
            aria-controls="candidate-filter-drawer"
            onClick={() => setShowFilterDrawer(true)}
          >
            <SlidersHorizontal size={18} aria-hidden="true" />
            {activeDrawerFilterCount > 0 && (
              <span className="candidate-icon-badge">{activeDrawerFilterCount}</span>
            )}
          </button>
          <button
            type="button"
            className={"icon-button candidate-toolbar-icon-btn" + (aiMatchedIds !== null ? " is-active" : "")}
            aria-label="AI candidate search"
            title="AI candidate search"
            aria-expanded={showAiDrawer}
            aria-controls="candidate-ai-drawer"
            onClick={() => setShowAiDrawer(true)}
          >
            <Sparkle size={18} weight="fill" aria-hidden="true" />
            {aiMatchedIds !== null && (
              <span className="candidate-icon-badge">{shown.length}</span>
            )}
          </button>
          {showStageTabs && (sourceTab === "leads" || sourceTab === "talent") && (
            <span
              className={"icon-button candidate-toolbar-icon-btn candidate-batch-icon-wrap" + (selectedBatchKey ? " is-active" : "")}
              title={selectedBatchKey ? "Filtered by batch" : "Filter by batch"}
            >
              <Stack size={18} aria-hidden="true" />
              <select
                className="candidate-batch-icon-select"
                aria-label="Filter by batch"
                value={selectedBatchKey}
                onChange={(event) => setSelectedBatchKey(event.target.value)}
              >
                <option value="">All batches</option>
                {batchRuns.map((run, index) => {
                  const batchNumber = batchRuns.length - index;
                  const batchCount = batchSourceIdsByKey.get(run.search_key)?.size ?? 0;
                  return (
                    <option key={run.id} value={run.search_key}>
                      Batch {batchNumber} · {new Date(run.created_at).toLocaleDateString()} ({batchCount})
                    </option>
                  );
                })}
              </select>
            </span>
          )}
          {showStageTabs && sourceTab === "leads" && (
            <>
              <button
                type="button"
                className="icon-button candidate-toolbar-icon-btn"
                aria-label="Copy leads with contact info to Pitch"
                title="Copy leads with contact info to Pitch"
                disabled={copyingPitch}
                onClick={() => void copyContactLeadsToPitch()}
              >
                <EnvelopeSimple size={18} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-button candidate-toolbar-icon-btn"
                aria-label="Copy missing to Talent"
                title="Copy missing to Talent"
                disabled={copyingLeads}
                onClick={() => void copyMissingLeadsToTalent()}
              >
                <UserPlus size={18} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </div>
      {indexStatus}
      {stageError && <p role="alert" className="error">{stageError}</p>}
      {stageNotice && <p role="status" className="muted">{stageNotice}</p>}
      {showFilterDrawer && (
        <div className="modal-backdrop" onClick={() => setShowFilterDrawer(false)}>
          <section
            id="candidate-filter-drawer"
            className="modal job-details-drawer rank-filter-drawer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="candidate-filter-drawer-title"
            onClick={(e) => e.stopPropagation()}
          >
            <header>
              <div>
                <h2 id="candidate-filter-drawer-title">Filters</h2>
                <p className="modal-subtitle">
                  Showing {shown.length} {shown.length === 1 ? "candidate" : "candidates"}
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
                  list="candidate-filter-locations"
                  value={locationFilter}
                  placeholder="e.g. Singapore, London"
                  onChange={(event) => setLocationFilter(event.target.value)}
                />
                {availableLocations.length > 0 && (
                  <datalist id="candidate-filter-locations">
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
                  <button type="button" className="secondary" onClick={clearDrawerFilters}>
                    Clear filters
                  </button>
                )}
                <button type="button" className="primary" onClick={() => setShowFilterDrawer(false)}>
                  Done
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
      {showAiDrawer && (
        <div className="modal-backdrop" onClick={() => setShowAiDrawer(false)}>
          <section
            id="candidate-ai-drawer"
            className={"modal job-details-drawer rank-preferences-drawer" + (aiExpanded ? " has-expanded-chat" : "")}
            role="dialog"
            aria-modal="true"
            aria-labelledby="candidate-ai-drawer-title"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="intake-preferences-header">
              <div>
                <h2 id="candidate-ai-drawer-title">AI List Assistant</h2>
                <p>Showing {shown.length} {shown.length === 1 ? "candidate" : "candidates"}</p>
              </div>
              <div className="modal-header-actions">
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Close AI assistant"
                  onClick={() => setShowAiDrawer(false)}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
            </header>
            <div className="intake-preferences-body">
              <div className="agent-search-summary">
                <span className="agent-search-section-label">Active view</span>
                <p>
                  {aiMatchedIds !== null
                    ? `AI matched ${shown.length} ${shown.length === 1 ? "candidate" : "candidates"}`
                    : `Showing all ${shown.length} ${shown.length === 1 ? "candidate" : "candidates"}`}
                </p>
                {aiMatchedIds !== null && (
                  <button
                    type="button"
                    className="secondary"
                    style={{ marginTop: 8 }}
                    onClick={() => {
                      setAiMatchedIds(null);
                      setAiMatchReasons({});
                    }}
                  >
                    Clear AI results
                  </button>
                )}
              </div>
              {aiMatchedIds !== null && shown.length > 0 && (
                <section className="intake-preferences-section" aria-label="Matched candidates">
                  <h3>Matching candidates ({shown.length})</h3>
                  <ul className="candidate-ai-results-list">
                    {shown.map(({ record, name, role }) => (
                      <li key={record.id}>
                        <button
                          type="button"
                          className="candidate-ai-result-card"
                          onClick={() => {
                            setShowAiDrawer(false);
                            onOpen?.(record);
                          }}
                        >
                          <strong>{name}</strong>
                          {role && <span>{role}</span>}
                          {aiMatchReasons[String(record.id)] && (
                            <small>{aiMatchReasons[String(record.id)]}</small>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {!aiExpanded && aiError && <p className="error" role="alert">{aiError}</p>}
              {!aiExpanded && aiMessages.length > 0 && (
                <section className="intake-preferences-chat-log" aria-label="AI updates">
                  {aiMessages.slice(-4).map((entry) => (
                    <div key={entry.id} className={`intake-preferences-chat-msg is-${entry.role}`}>
                      <strong>{entry.role === "user" ? "You" : "AI"}</strong>
                      <span>{entry.text}</span>
                    </div>
                  ))}
                </section>
              )}
            </div>
            {aiExpanded && (
              <section className="intake-preferences-chat-expanded" aria-label="AI chat">
                <div className="intake-preferences-chat-expanded-head">
                  <span>
                    <Sparkle size={14} weight="fill" aria-hidden="true" /> AI Assistant
                  </span>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Collapse AI chat"
                    onClick={() => setAiExpanded(false)}
                  >
                    <CaretDown size={16} aria-hidden="true" />
                  </button>
                </div>
                <div className="intake-preferences-chat-expanded-body" role="log" aria-label="AI conversation">
                  {aiMessages.length === 0 ? (
                    <p className="muted">Ask Gemini to search your full candidate list (for example, "Find airport operations managers in Singapore" or "Candidates with Python and SQL").</p>
                  ) : (
                    aiMessages.map((entry) => (
                      <div key={entry.id} className={`intake-preferences-chat-msg is-${entry.role}`}>
                        <strong>{entry.role === "user" ? "You" : "AI"}</strong>
                        <span>{entry.text}</span>
                      </div>
                    ))
                  )}
                  {aiError && <p className="error" role="alert">{aiError}</p>}
                </div>
              </section>
            )}
            <footer className="intake-preferences-footer">
              <button
                type="button"
                className="icon-button intake-preferences-chat-toggle"
                aria-expanded={aiExpanded}
                aria-label={aiExpanded ? "Collapse AI chat" : "Expand AI chat"}
                title={aiExpanded ? "Collapse AI chat" : "Expand AI chat"}
                onClick={() => setAiExpanded((open) => !open)}
              >
                {aiExpanded ? <CaretDown size={16} aria-hidden="true" /> : <CaretUp size={16} aria-hidden="true" />}
              </button>
              <form
                className="intake-preferences-chat-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleCandidateAiSend(aiInput);
                }}
              >
                <input
                  type="text"
                  aria-label="Chat with AI to sort or filter candidates"
                  placeholder="Ask AI to sort or filter (e.g. only Singapore candidates)…"
                  maxLength={16000}
                  value={aiInput}
                  disabled={aiBusy}
                  onChange={(event) => setAiInput(event.target.value)}
                />
                <button
                  type="submit"
                  className="primary intake-preferences-chat-send"
                  disabled={aiBusy || !aiInput.trim()}
                >
                  <Sparkle size={15} weight="fill" aria-hidden="true" />
                  <span>{aiBusy ? "Updating…" : "Ask AI"}</span>
                </button>
              </form>
              <button type="button" className="secondary" onClick={() => setShowAiDrawer(false)}>Done</button>
            </footer>
          </section>
        </div>
      )}
      {(() => {
        const visibleRecords = shown;
        const showIndexed = localRows;
        return (
          <>
          {(visibleRecords.length > 0 || showIndexed.length > 0) && (
        viewMode === "grid" ? (
          <div className="rank-jobs-folder-grid" aria-label="Candidates grid">
            {visibleRecords.map(({ record, resume, name, role, phone, email, profileUrl, skills, years }, index) => {
              const photoUrl = typeof record.data?.photoUrl === "string" && record.data.photoUrl.trim() ? record.data.photoUrl : undefined;
              const coverPhoto = photoUrl || makeCandidateSheetImage(name, "", index);
              const positionText = candidateWorkingPosition(record.data, role);
              const countryText = candidateCountryName(record.data, candidateProfileLocation(record.data));
              const summaryText = typeof record.data?.summary === "string" ? record.data.summary.trim() : "";
              const insideNote = (
                <>
                  <h4>{name.toUpperCase()}</h4>
                  {positionText && <p><strong>{positionText}</strong></p>}
                  {(countryText || years !== undefined) && (
                    <span>
                      {[countryText, years !== undefined ? `${years}+ yrs` : ""].filter(Boolean).join(" · ")}
                    </span>
                  )}
                  {skills.length > 0 && (
                    <p>Skills: {skills.slice(0, 6).join(", ")}</p>
                  )}
                  {summaryText ? (
                    <p>{summaryText}</p>
                  ) : resume ? (
                    <p>Résumé on file · Click folder to view full profile.</p>
                  ) : null}
                </>
              );
              return (
                <div
                  key={record.id}
                  className="rank-jobs-folder-cell"
                  style={{ flexDirection: "column", alignItems: "center", gap: 0 }}
                >
                  <FrostedFolderLookbook
                    title={name.toUpperCase()}
                    subtitle=""
                    line=""
                    footer=""
                    wordmark=""
                    coverImage={coverPhoto}
                    coverAlt={name}
                    hideHint={true}
                    openOnHover={true}
                    onFolderClick={() => onOpen?.(record)}
                    insideContent={insideNote}
                    sheets={[]}
                    background="transparent"
                    tint="#62c8d4"
                    paper="#ffffff"
                    height="375px"
                  />
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 6,
                      textAlign: "center",
                      marginTop: -38,
                      position: "relative",
                      zIndex: 2,
                    }}
                  >
                    {positionText && (
                      <small
                        title={positionText}
                        style={{
                          fontSize: 12.5,
                          color: "var(--ink)",
                          maxWidth: 240,
                          lineHeight: 1.3,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          display: "block",
                        }}
                      >
                        {positionText}
                      </small>
                    )}
                    {countryText && (
                      <small className="muted" style={{ fontSize: 12, maxWidth: 240, lineHeight: 1.3 }}>
                        {countryText}
                      </small>
                    )}
                    <ContactActions phone={phone} email={email} profileUrl={profileUrl} />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
        <ul className="workspace-record-list" aria-label="Candidates">
          {visibleRecords.map(({ record, resume, name, role, phone, email, profileUrl, skills, years }) => {
            const resumeHref = resume ? apiUrl(`/resumes/${encodeURIComponent(resume.id)}?view=inline`) : undefined;
            const skillsSummary = [...skills.slice(0, 2), skills.length > 2 ? `+${skills.length - 2} more` : "", years === undefined ? "" : years + "+ years"].filter(Boolean).join(" · ");
            const rawRetrieved = record.data?.retrievedAt || record.data?.updatedAt || record.created_at || record.data?.createdAt;
            const parsedRetrieved = rawRetrieved ? Date.parse(String(rawRetrieved)) : NaN;
            const retrievedLabel = Number.isFinite(parsedRetrieved) ? new Date(parsedRetrieved).toLocaleString() : "";
            return (
              <li
                key={record.id}
                className="workspace-record-row candidate-record-row agent-result-row"
                role="button"
                tabIndex={0}
                aria-label={"View details for " + name}
                onClick={() => onOpen?.(record)}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault();
                    onOpen?.(record);
                  }
                }}
              >
                <div className="list-card-lead">
                  <PersonInitialsAvatar
                    name={name}
                    photoUrl={typeof record.data.photoUrl === "string" ? record.data.photoUrl : undefined}
                    openToWork={record.data.openToWork === true || record.data.openToWork === "true"}
                  />
                  <div className="workspace-record-copy">
                    <strong>{name.toUpperCase()}</strong>
                    {role && <small>{role}</small>}
                    {skillsSummary && <small className="candidate-skills-line">{skillsSummary}</small>}
                  </div>
                </div>
                {resumeHref ? (
                  <a className="candidate-resume-link"
                    href={resumeHref}
                    target="_blank" rel="noreferrer"
                    onClick={(event) => event.stopPropagation()}>
                    <FileText size={18} aria-hidden="true" /> Resume Link
                  </a>
                ) : !profileUrl ? (
                  <span className="muted">No résumé</span>
                ) : null}
                <div className="candidate-row-end">
                  {retrievedLabel && (
                    <div className="discovery-row-meta">
                      <span>Retrieved</span>
                      <strong>{retrievedLabel}</strong>
                    </div>
                  )}
                  <ContactActions phone={phone} email={email} profileUrl={profileUrl} />
                  {showStageTabs && sourceTab === "leads" && (() => {
                    const isInPitch = record.data?.workflowStage === "pitch";
                    const isInTalent =
                      record.data?.source === "private_drive" ||
                      record.data?.workflowStage === "talent" ||
                      record.data?.movedToTalent === true;
                    return (
                      <button
                        type="button"
                        className="primary candidate-stage-btn"
                        disabled={movingId === record.id || isInPitch || isInTalent}
                        onClick={(event) => {
                          event.stopPropagation();
                          void moveCandidate(record.id, "pitch").catch(() => {});
                        }}
                      >
                        <CheckSquare size={15} aria-hidden="true" />{" "}
                        {movingId === record.id
                          ? "Moving…"
                          : isInPitch
                            ? "In Pitch"
                            : isInTalent
                              ? "In Talent"
                              : "Pitch"}
                      </button>
                    );
                  })()}
                </div>
              </li>
            );
          })}
          {showIndexed.map((candidate) => {
            const displayName = candidate.name || "Name unavailable";
            const resumeHref = apiUrl(`/resume-index/resumes/${candidate.id}`);
            const openIndexed = () =>
              onOpen?.({
                id: candidate.id,
                kind: "candidate",
                data: {
                  id: candidate.id,
                  name: displayName,
                  filename: candidate.filename,
                  phone: candidate.phone,
                  email: candidate.email,
                  summary: candidate.excerpt,
                  resumeUrl: resumeHref,
                  localOnly: true,
                },
              });
            return (
              <li
                key={candidate.id}
                className="workspace-record-row candidate-record-row agent-result-row"
                role="button"
                tabIndex={0}
                aria-label={"View details for " + displayName}
                onClick={openIndexed}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault();
                    openIndexed();
                  }
                }}
              >
                <div className="list-card-lead">
                  <PersonInitialsAvatar name={displayName} />
                  <div className="workspace-record-copy"><strong>{displayName}</strong></div>
                </div>
                <a className="candidate-resume-link" href={resumeHref}
                  target="_blank" rel="noreferrer"
                  onClick={(event) => event.stopPropagation()}>
                  <FileText size={18} aria-hidden="true" /> Resume Link
                </a>
                <div className="candidate-row-end">
                  <ContactActions phone={candidate.phone} email={candidate.email} />
                  {showStageTabs && sourceTab === "leads" && (
                    <button type="button" className="primary candidate-stage-btn" disabled>
                      <CheckSquare size={15} aria-hidden="true" /> In Talent
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        )
      )}
      {library && !hasFilters && !indexed && (
        <div className="empty" role="status">
          <p>Loading candidates…</p>
        </div>
      )}
      {indexed?.error && (
        <div className="empty" role="status">
          <p>
            {indexed.error}{" "}
            <button type="button" className="secondary" onClick={retry}>
              Retry
            </button>
          </p>
        </div>
      )}
      {visibleRecords.length === 0 && showIndexed.length === 0 && (!library || hasFilters || (indexed && !indexed.error)) && (
        <div className="empty" role="status">
          <p>{search ? "No matching candidates" : "Candidates appear here after they submit a job application."}</p>
        </div>
      )}
        </>
        );
      })()}
    </section>
  );
}

export function CandidateRecords({
  view,
  records,
  onOpen,
  library = false,
  indexStatus,
  onOpenMatch,
  onRefresh,
  showStageTabs = true,
  sourceTab,
  onSourceTabChange,
  pitchOnly = false,
  pitchHeaderLeft,
  pitchOnBack,
}: {
  view: "Candidates" | "Resumes";
  records: Row[];
  onOpen: (row: Row) => void;
  library?: boolean;
  indexStatus?: React.ReactNode;
  onOpenMatch?: () => void;
  onRefresh?: () => Promise<void>;
  showStageTabs?: boolean;
  sourceTab?: TalentStage;
  onSourceTabChange?: (stage: TalentStage) => void;
  pitchOnly?: boolean;
  pitchHeaderLeft?: React.ReactNode;
  pitchOnBack?: () => void;
}) {
  if (view === "Resumes") {
    return (
      <ResumeRecords
        records={records}
        onOpen={onOpen}
        library={library}
        indexStatus={indexStatus}
      />
    );
  }
  return <CandidateList records={records} library={library} indexStatus={indexStatus} onOpen={onOpen} onOpenMatch={onOpenMatch} onRefresh={onRefresh} showStageTabs={showStageTabs} sourceTab={sourceTab} onSourceTabChange={onSourceTabChange} pitchOnly={pitchOnly} pitchHeaderLeft={pitchHeaderLeft} pitchOnBack={pitchOnBack} />;
}

function ResumeRecords({
  records,
  onOpen,
  library,
  indexStatus,
}: {
  records: Row[];
  onOpen: (row: Row) => void;
  library: boolean;
  indexStatus?: React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const search = query.trim();
  const saved = records.filter(
    (record) =>
      record.kind === "resume" &&
      JSON.stringify(record.data).toLowerCase().includes(search.toLowerCase()),
  );
  const start = (page - 1) * PAGE_SIZE;
  const items = saved.slice(start, start + PAGE_SIZE);
  const { result, retry } = useLibraryPage<{
    id: string;
    filename: string;
    type: string;
  }>(library, "files", search, start, saved.length, items.length);
  const localFiles = items.length < PAGE_SIZE ? (result?.items ?? []) : [];
  const total = saved.length + (result?.total ?? 0);
  return (
    <section className="panel candidate-records">
      {indexStatus}
      <div className="toolbar">
        <div className="search">
          <MagnifyingGlass size={18} aria-hidden="true" />
          <input
            aria-label="Search resumes"
            placeholder="Search resumes…"
            maxLength={200}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>
      {(items.length > 0 || localFiles.length > 0) && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Resume</th>
                <th>Candidate</th>
                <th>Received</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((record) => {
                const candidate = records.find(
                  (item) =>
                    item.kind === "candidate" &&
                    (item.data.resumeId === record.id ||
                      item.id === record.data.candidateId),
                );
                return (
                  <tr key={record.id}>
                    <td>
                      <button
                        className="text-button"
                        onClick={() => onOpen(record)}
                      >
                        {record.data.filename || record.data.name || "Resume"}
                      </button>
                      <small>{record.data.type || "File"}</small>
                    </td>
                    <td>{candidate?.data.name || "Not linked"}</td>
                    <td>
                      {record.created_at
                        ? new Date(record.created_at).toLocaleDateString()
                        : "Not recorded"}
                    </td>
                    <td>
                      <a href={apiUrl("/resumes/" + record.id)}>Download</a>
                    </td>
                  </tr>
                );
              })}
              {localFiles.map((file) => (
                <tr key={file.id}>
                  <td>
                    {file.filename}
                    <small>{file.type} · Dev library</small>
                  </td>
                  <td>—</td>
                  <td>—</td>
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {library && !result && (
        <p className="muted" role="status">
          Loading resume files…
        </p>
      )}
      {result?.error && (
        <p role="status">
          {result.error}{" "}
          <button type="button" className="secondary" onClick={retry}>
            Retry
          </button>
        </p>
      )}
      {total === 0 && (!library || (result && !result.error)) && (
        <div className="empty">
          <FileText size={30} aria-hidden="true" />
          <h3>{search ? "No matching resumes" : "No resumes yet"}</h3>
        </div>
      )}
      {(total > PAGE_SIZE || page > 1) && (
        <nav
          className="job-list-pagination"
          aria-label="Resume list pagination"
        >
          <button
            className="secondary"
            type="button"
            aria-label="Previous page"
            title="Previous page"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            <CaretLeft size={16} weight="bold" aria-hidden="true" />
          </button>
          <span aria-live="polite">
            Page {page}
            {(!library || result) && ` · ${total} resumes`}
          </span>
          <button
            className="secondary"
            type="button"
            aria-label="Next page"
            title="Next page"
            disabled={start + PAGE_SIZE >= total}
            onClick={() => setPage(page + 1)}
          >
            <CaretRight size={16} weight="bold" aria-hidden="true" />
          </button>
        </nav>
      )}
    </section>
  );
}
