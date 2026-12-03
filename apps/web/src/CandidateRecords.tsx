import {
  CaretDown,
  CaretLeft,
  CaretRight,
  CheckSquare,
  MagnifyingGlass,
  FileText,
  EnvelopeSimple,
  Phone,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LinkedInIcon, PersonInitialsAvatar } from "./AgentAvatar";
import { api, apiUrl } from "./api";
import { ResumePreviewCard } from "./CandidateAiSummary";
import type { TalentStage } from "./workspace-routes";
import { PitchContacts } from "./PitchContacts";
import "./agent-match.css";
type Row = Record<string, any>;
const PAGE_SIZE = 25;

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

export function SkillTagsList({ skills }: { skills: string[] }) {
  const [showAll, setShowAll] = useState(false);
  const limit = 4;
  const visible = showAll ? skills : skills.slice(0, limit);
  const remaining = skills.length - visible.length;
  return (
    <div className="candidate-skill-tags">
      {visible.map((skill) => (
        <span key={skill} className="candidate-skill-tag">{skill}</span>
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

function CandidateProfileDetails({
  name,
  role,
  phone,
  email,
  filename,
  resumeUrl,
  profileUrl,
  excerpt,
  record,
  records,
  isPitched,
  onOpenMatch,
}: {
  name: string;
  role?: string;
  phone?: unknown;
  email?: unknown;
  filename: string;
  resumeUrl?: string;
  profileUrl?: string;
  excerpt?: string;
  record?: Row;
  records?: Row[];
  isPitched?: boolean;
  onOpenMatch?: () => void;
}) {
  void role;
  void phone;
  void email;
  void profileUrl;
  void records;
  void isPitched;
  void onOpenMatch;
  const candidateId = record?.id as string | undefined;
  const hasResume = Boolean(resumeUrl);
  const [details, setDetails] = useState<{ id: string; text: string }>();
  useEffect(() => {
    if (!candidateId || !hasResume) return;
    let active = true;
    void api(`/records/${encodeURIComponent(candidateId)}`).then((result) => {
      if (active && typeof result.data?.experience === "string") {
        setDetails({ id: candidateId, text: result.data.experience });
      }
    }).catch(() => { /* The saved profile remains available if details cannot load. */ });
    return () => { active = false; };
  }, [candidateId, hasResume]);
  const { summary, skills } = parseCandidateProfile(excerpt, record, details?.id === candidateId ? details?.text : undefined);
  const data = record?.data ?? {};
  const headline =
    (typeof data.headline === "string" && data.headline.trim()) ||
    (typeof data.role === "string" && data.role.trim()) ||
    summary;
  const locationText =
    [data.city, data.state, data.country]
      .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
      .join(", ") ||
    (typeof data.location === "string" ? data.location.trim() : "");
  const evidence = Array.isArray(data.evidence)
    ? (data.evidence as Array<{ section?: string; text?: string }>)
    : [];
  const sectionTexts = (section: string) =>
    evidence
      .filter(
        (item) =>
          item?.section?.toLowerCase() === section.toLowerCase() &&
          typeof item.text === "string" &&
          Boolean(item.text.trim()),
      )
      .map((item) => item.text!.trim());
  const aboutItems =
    typeof data.about === "string" && data.about.trim()
      ? [data.about.trim()]
      : sectionTexts("About");
  const experienceItems = sectionTexts("experience").length
    ? sectionTexts("experience")
    : typeof data.experience === "string" && data.experience.trim()
      ? [data.experience.trim()]
      : [];
  const educationItems = sectionTexts("education");
  const projectItems = sectionTexts("projects");

  return (
    <div className={"agent-match-evidence candidate-profile-details candidate-details-structured" + (resumeUrl ? " has-resume" : "")} onClick={(event) => event.stopPropagation()}>
      <div className="candidate-details-main">
        {skills.length > 0 && (
          <section className="candidate-detail-section" aria-label="Skills and expertise">
            <span className="candidate-detail-label">Skills &amp; expertise</span>
            <SkillTagsList skills={skills} />
          </section>
        )}
        {headline && (
          <section className="candidate-detail-section" aria-label="Headline">
            <span className="candidate-detail-label">Headline</span>
            <p className="agent-ai-summary-copy">{headline}</p>
          </section>
        )}
        {locationText && (
          <section className="candidate-detail-section" aria-label="Location">
            <span className="candidate-detail-label">Location</span>
            <p className="agent-ai-summary-copy">{locationText}</p>
          </section>
        )}
        {aboutItems.length > 0 && (
          <section className="candidate-detail-section" aria-label="About">
            <span className="candidate-detail-label">About</span>
            {aboutItems.map((text, index) => (
              <p key={index} className="agent-ai-summary-copy">{text}</p>
            ))}
          </section>
        )}
        {experienceItems.length > 0 && (
          <section className="candidate-detail-section" aria-label="Experience">
            <span className="candidate-detail-label">Experience</span>
            <ul className="candidate-evidence-list">
              {experienceItems.map((text, index) => (
                <li key={index}>{text}</li>
              ))}
            </ul>
          </section>
        )}
        {educationItems.length > 0 && (
          <section className="candidate-detail-section" aria-label="Education">
            <span className="candidate-detail-label">Education</span>
            <ul className="candidate-evidence-list">
              {educationItems.map((text, index) => (
                <li key={index}>{text}</li>
              ))}
            </ul>
          </section>
        )}
        {projectItems.length > 0 && (
          <section className="candidate-detail-section" aria-label="Projects">
            <span className="candidate-detail-label">Projects</span>
            <ul className="candidate-evidence-list">
              {projectItems.map((text, index) => (
                <li key={index}>{text}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {resumeUrl && (
        <div className="candidate-details-resume">
          <ResumePreviewCard candidateName={name} fileName={filename} url={resumeUrl} />
        </div>
      )}
    </div>
  );
}

function ContactActions({ phone, email }: { phone: unknown; email: unknown }) {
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
  onPitch,
  records = [],
  onOpenMatch,
}: {
  candidates: LinkedInCandidate[];
  loaded: boolean;
  hasFilters: boolean;
  pitchedIds?: Set<string>;
  onPitch?: (candidate: PitchCandidate) => void;
  records?: Row[];
  onOpenMatch?: () => void;
}) {
  const [expandedId, setExpandedId] = useState("");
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
        const expanded = expandedId === candidate.source_id;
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

        return (
          <li
            className="workspace-record-row candidate-record-row agent-result-row"
            key={candidate.source_id}
            role="button"
            tabIndex={0}
            aria-expanded={expanded}
            aria-label={(expanded ? "Hide details for " : "View details for ") + candidate.profile.name}
            onClick={() => setExpandedId((prev) => (prev === candidate.source_id ? "" : candidate.source_id))}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                setExpandedId((prev) => (prev === candidate.source_id ? "" : candidate.source_id));
              }
            }}
          >
            <div className="list-card-lead">
              <PersonInitialsAvatar
                name={candidate.profile.name}
                photoUrl={candidate.profile.photoUrl}
                openToWork={candidate.profile.openToWork}
              />
              <div className="workspace-record-copy">
                <strong>{displayName}</strong>
                {skillsLine && <small className="candidate-skills-line">{skillsLine}</small>}
              </div>
            </div>
            <a
              className="candidate-resume-link"
              href={candidate.profile.sourceUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => event.stopPropagation()}
            >
              <LinkedInIcon size={16} /> LinkedIn profile
            </a>
            <div className="candidate-row-end">
              <ContactActions phone={candidate.profile.phone} email={candidate.profile.email} />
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
              <CaretDown size={16} className={"candidate-row-caret" + (expanded ? " is-open" : "")} aria-hidden="true" />
            </div>
            {expanded && (
              <CandidateProfileDetails
                name={displayName}
                role={[candidate.title, candidate.company].filter(Boolean).join(" · ") || candidate.profile.headline}
                phone={candidate.profile.phone}
                email={candidate.profile.email}
                filename=""
                profileUrl={candidate.profile.sourceUrl}
                record={{
                  id: candidate.source_id,
                  kind: "candidate",
                  data: {
                    name: candidate.profile.name,
                    skills,
                    summary: candidate.profile.headline || undefined,
                    location: candidate.profile.location || undefined,
                  },
                }}
                records={records}
                isPitched={Boolean(pitchedIds?.has(candidate.source_id))}
                onOpenMatch={onOpenMatch}
              />
            )}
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
  onOpenMatch,
  onRefresh,
  showStageTabs = true,
  sourceTab = "talent",
  onSourceTabChange,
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
}) {
  const pitchRecords = useMemo(() => records.filter(r => r.kind === "candidate" && r.data?.workflowStage === "pitch")
    .map(r => ({ id: String(r.id), kind: "candidate" as const, data: r.data as Record<string, any> })), [records]);
  const pitchedIds = useMemo(() => new Set(pitchRecords.map(r => r.id)), [pitchRecords]);
  const [stageError, setStageError] = useState("");
  const [movingId, setMovingId] = useState("");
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
  const [skill, setSkill] = useState("");
  const [roleQuery, setRoleQuery] = useState("");
  const [minimumYears, setMinimumYears] = useState("");

  const hasFilters = Boolean(skill.trim() || roleQuery.trim() || minimumYears);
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
          if (record.data?.workflowStage === "pitch") return false;
          const isApi =
            record.data?.source === "linkedin" ||
            record.data?.source === "linkedin_api" ||
            (!resume && Boolean(profileUrl));
          const movedToTalent =
            record.data?.workflowStage === "talent" || record.data?.movedToTalent === true;
          if (sourceTab === "talent" && isApi && !movedToTalent) return false;
        }
        return (
          [name, role, filename, email, ...skills].join(" ").toLowerCase().includes(phrase) &&
          (!skill.trim() || skills.some((value) => value.toLowerCase().includes(skill.trim().toLowerCase()))) &&
          role.toLowerCase().includes(roleQuery.trim().toLowerCase()) &&
          (!minimumYears || (years !== undefined && years >= Number(minimumYears)))
        );
      })
      .sort((a, b) => {
        if (sourceTab === "leads") {
          const aContact = Number(Boolean(a.record.data?.email || a.record.data?.phone));
          const bContact = Number(Boolean(b.record.data?.email || b.record.data?.phone));
          if (bContact !== aContact) return bContact - aContact;
        }
        const timeOf = (r: Row) =>
          Date.parse(String(r.data?.updatedAt || r.created_at || r.data?.createdAt || "")) || 0;
        return (
          timeOf(b.record) - timeOf(a.record) ||
          a.name.localeCompare(b.name) ||
          a.filename.localeCompare(b.filename)
        );
      });
  }, [records, search, skill, roleQuery, minimumYears, showStageTabs, sourceTab]);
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
        aria-selected={sourceTab === "pitch"}
        className={sourceTab === "pitch" ? "is-active" : ""}
        onClick={() => onSourceTabChange?.("pitch")}
      >
        Pitch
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
  if (showStageTabs && sourceTab === "pitch") {
    return (
      <section className="panel candidate-records">
        {stageError && <p role="alert" className="error">{stageError}</p>}
        <PitchContacts
          records={pitchRecords}
          kind="candidate"
          headerLeft={candidateStageTabs}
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
          {showStageTabs && <div className="candidate-filters" role="group" aria-label="Candidate filters">
              <label className="candidate-filter-field">
                <span className="sr-only">Skill</span>
                <input
                  value={skill}
                  placeholder="Skill"
                  onChange={(event) => setSkill(event.target.value)}
                />
              </label>
              <label className="candidate-filter-field">
                <span className="sr-only">Role</span>
                <input
                  value={roleQuery}
                  placeholder="Role"
                  onChange={(event) => setRoleQuery(event.target.value)}
                />
              </label>
              <label className="candidate-filter-field">
                <span className="sr-only">Experience</span>
                <select
                  value={minimumYears}
                  onChange={(event) => setMinimumYears(event.target.value)}
                >
                  <option value="">Experience: Any</option>
                  <option value="1">Experience: 1+ yrs</option>
                  <option value="3">Experience: 3+ yrs</option>
                  <option value="5">Experience: 5+ yrs</option>
                  <option value="10">Experience: 10+ yrs</option>
                </select>
              </label>
              {hasFilters && (
                <button
                  className="secondary candidate-clear-filters"
                  type="button"
                  onClick={() => {
                    setSkill("");
                    setRoleQuery("");
                    setMinimumYears("");
                  }}
                >
                  Clear
                </button>
              )}
            </div>}
        </div>
      </div>
      {indexStatus}
      {stageError && <p role="alert" className="error">{stageError}</p>}
      {(() => {
        const visibleRecords = shown;
        const showIndexed = localRows;
        return (
          <>
          {(visibleRecords.length > 0 || showIndexed.length > 0) && (
        <ul className="workspace-record-list" aria-label="Candidates">
          {visibleRecords.map(({ record, resume, name, role, filename, phone, email, profileUrl, skills, years }) => {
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
                    sampleFile={filename}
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
                ) : profileUrl ? (
                  <a className="candidate-resume-link"
                    href={profileUrl}
                    target="_blank" rel="noreferrer"
                    onClick={(event) => event.stopPropagation()}>
                    <LinkedInIcon size={16} /> LinkedIn profile
                  </a>
                ) : <span className="muted">No résumé</span>}
                <div className="candidate-row-end">
                  {retrievedLabel && (
                    <div className="discovery-row-meta">
                      <span>Retrieved</span>
                      <strong>{retrievedLabel}</strong>
                    </div>
                  )}
                  <ContactActions phone={phone} email={email} />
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
                  <PersonInitialsAvatar name={displayName} sampleFile={candidate.filename} />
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
  return <CandidateList records={records} library={library} indexStatus={indexStatus} onOpen={onOpen} onOpenMatch={onOpenMatch} onRefresh={onRefresh} showStageTabs={showStageTabs} sourceTab={sourceTab} onSourceTabChange={onSourceTabChange} />;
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
  const [expandedId, setExpandedId] = useState("");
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
