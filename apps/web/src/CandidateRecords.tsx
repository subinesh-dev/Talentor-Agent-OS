import { useEffect as useSourceEffect, useState as useSourceState } from "react";
import {
  CaretDown,
  CaretLeft,
  CaretRight,
  CheckSquare,
  MagnifyingGlass,
  FileText,
  EnvelopeSimple,
  PencilSimple,
  Phone,
  X,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AgentAvatar, LinkedInIcon, PersonInitialsAvatar } from "./AgentAvatar";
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
  const candidateId = record?.id as string | undefined;
  const hasResume = Boolean(resumeUrl);
  const linkedInUrl = profileUrl ?? extractLinkedInUrl(record?.data);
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
  const matchedJobs = deriveMatchedJobs(candidateId, name, skills, records ?? [], Boolean(isPitched));

  return (
    <div className="agent-match-evidence candidate-profile-details candidate-details-structured has-resume" onClick={(event) => event.stopPropagation()}>
      <div className="candidate-details-main">
        {skills.length > 0 && (
          <section className="candidate-detail-section" aria-label="Skills and expertise">
            <span className="candidate-detail-label">Skills &amp; expertise</span>
            <SkillTagsList skills={skills} />
          </section>
        )}
        <section className="candidate-detail-section" aria-label="Candidate summary">
          <span className="candidate-detail-label">Candidate summary</span>
          <p className="agent-ai-summary-copy">{summary}</p>
        </section>
        <section className="candidate-detail-section candidate-matched-jobs-section" aria-label="Matched jobs">
          <div className="candidate-matched-jobs-head">
            <span className="candidate-detail-label">Matched jobs</span>
            {onOpenMatch && (
              <button type="button" className="secondary candidate-view-more-btn" onClick={onOpenMatch}>
                View more
              </button>
            )}
          </div>
          {matchedJobs.length > 0 ? (
            <ul className="candidate-matched-jobs-list">
              {matchedJobs.map((job) => (
                <li key={job.id}>
                  <div className="candidate-matched-job-copy">
                    <strong>{job.title}</strong>
                    {job.company && <span>{job.company}</span>}
                  </div>
                  <span className={"candidate-match-badge is-" + job.status.toLowerCase()}>{job.status}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No matched confirmed jobs yet.</p>
          )}
        </section>
      </div>
      <div className="candidate-details-resume">
        {resumeUrl ? (
          <ResumePreviewCard candidateName={name} fileName={filename} url={resumeUrl} />
        ) : (
          <div className="candidate-profile-preview-box">
            <span className="candidate-detail-label">Profile preview</span>
            <div className="candidate-profile-preview-placeholder">
              <LinkedInIcon size={24} />
              <span>LinkedIn profile preview</span>
            </div>
            {linkedInUrl && (
              <a
                className="primary candidate-profile-preview-link"
                href={linkedInUrl}
                target="_blank"
                rel="noreferrer"
              >
                <LinkedInIcon size={15} /> Open LinkedIn profile
              </a>
            )}
          </div>
        )}
      </div>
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

const TALENT_PITCH_KEY = "talentor.talent.pitchCandidates.v2";
const TALENT_PITCH_DRAFTS_KEY = "talentor.talent.pitchDrafts";

function readPitchCandidates(): PitchCandidate[] {
  try {
    localStorage.removeItem("talentor.talent.pitchCandidates");
    const raw = JSON.parse(localStorage.getItem(TALENT_PITCH_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function CandidateOutreach({
  candidate,
  medium,
  onDone,
}: {
  candidate: PitchCandidate;
  medium: "email" | "profile";
  onDone: () => void;
}) {
  const storageKey = `${candidate.id}:${medium}`;
  const defaultSubject = `Opportunity matching your background${candidate.role ? ` (${candidate.role})` : ""}`;
  const firstName = candidate.name.split(/\s+/)[0] || candidate.name;
  const defaultText =
    `Hi ${firstName},\n\n` +
    `I came across your profile${candidate.role ? ` as ${candidate.role}` : ""}${candidate.skillsLine ? ` (${candidate.skillsLine})` : ""} and wanted to reach out regarding a relevant role we are currently hiring for.\n\n` +
    `Would you be open to a quick 15-minute chat this week to share more details?\n\nBest regards,\nTalentor Recruiting`;

  const [subject, setSubject] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(TALENT_PITCH_DRAFTS_KEY) || "{}");
      return saved[storageKey]?.subject ?? defaultSubject;
    } catch {
      return defaultSubject;
    }
  });
  const [text, setText] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(TALENT_PITCH_DRAFTS_KEY) || "{}");
      return saved[storageKey]?.text ?? defaultText;
    } catch {
      return defaultText;
    }
  });
  const [instruction, setInstruction] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(TALENT_PITCH_DRAFTS_KEY) || "{}");
      saved[storageKey] = { subject, text };
      localStorage.setItem(TALENT_PITCH_DRAFTS_KEY, JSON.stringify(saved));
    } catch {}
  }, [storageKey, subject, text]);

  function revise(event: React.FormEvent) {
    event.preventDefault();
    const q = instruction.trim();
    if (!q) return;
    const lower = q.toLowerCase();
    let next = text.trim();
    if (lower.includes("short")) {
      next = `Hi ${firstName},\n\nYour background${candidate.role ? ` in ${candidate.role}` : ""} looks like a strong fit for a role we're hiring for. Open to a brief 15-min chat this week?\n\nBest,\nTalentor`;
    } else if (lower.includes("formal")) {
      next = `Dear ${candidate.name},\n\nWe reviewed your profile${candidate.role ? ` (${candidate.role})` : ""} and would like to introduce a relevant opportunity with our client.\n\nPlease let us know your availability for an introductory call.\n\nSincerely,\nTalentor Recruiting`;
    } else {
      next = `${next}\n\n(${q})`;
    }
    setText(next);
    setInstruction("");
    setNotice("Draft updated.");
  }

  async function openApp() {
    setError("");
    try {
      await navigator.clipboard.writeText(medium === "email" ? `Subject: ${subject}\n\n${text}` : text);
      let url = "";
      if (medium === "email" && candidate.email) {
        url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(candidate.email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
      } else if (candidate.profileUrl) {
        url = candidate.profileUrl;
      }
      if (url) {
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.click();
      }
      setNotice("Draft copied. Review it in the opened app before sending.");
    } catch {
      setError("Could not copy or open the app. Copy the draft manually.");
    }
  }

  return (
    <section className="recruiter-outreach" aria-label={medium === "email" ? "Candidate email draft" : "Candidate profile message draft"} onClick={(e) => e.stopPropagation()}>
      <h3>{medium === "email" ? "Email draft" : "Profile message draft"}</h3>
      {medium === "email" && candidate.email && (
        <p><strong>To:</strong> {candidate.email}<br /><strong>Subject:</strong> {subject}</p>
      )}
      {medium === "profile" && candidate.profileUrl && (
        <p><strong>Profile:</strong> {candidate.profileUrl}</p>
      )}
      <textarea aria-label="Draft" rows={7} value={text} onChange={(e) => setText(e.target.value)} />
      <form onSubmit={revise} className="outreach-revision">
        <label className="sr-only" htmlFor={`talent-outreach-${candidate.id}`}>Changes for the drafting agent</label>
        <input
          id={`talent-outreach-${candidate.id}`}
          maxLength={800}
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder="Ask the drafting agent to shorten it, change the tone, or add a question…"
        />
        <button type="submit" className="secondary" disabled={!text.trim() || !instruction.trim()}>Revise draft</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="outreach-actions">
        <button type="button" className="secondary" disabled={!text.trim()} onClick={() => void openApp()}>
          {medium === "email" ? "Copy & open Gmail" : "Copy & open profile"}
        </button>
        <button type="button" className="primary" onClick={onDone}>Done</button>
      </div>
    </section>
  );
}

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
  const [selectedCandidate, setSelectedCandidate] = useState<LinkedInCandidate | null>(null);
  const closeDetails = useCallback(() => setSelectedCandidate(null), []);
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
    <>
      <ul className="workspace-record-list" aria-label="LinkedIn candidates">
        {candidates.map((candidate) => {
          const detailsOpen = selectedCandidate?.source_id === candidate.source_id;
          const displayName = candidate.profile.name.toUpperCase();
          const availability = candidate.profile.openToWork === true ? "Open to work" : candidate.profile.openToWork === false ? "Not marked open to work" : "Availability unknown";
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
              className="workspace-record-row candidate-record-row agent-result-row candidate-lead-row"
              key={candidate.source_id}
            >
              <div className="list-card-lead">
                <PersonInitialsAvatar name={candidate.profile.name} photoUrl={candidate.profile.photoUrl} />
                <div className="workspace-record-copy">
                  <strong>{displayName}</strong>
                  {skillsLine && <small className="candidate-skills-line">{skillsLine}</small>}
                  <small className="candidate-skills-line">{availability}</small>
                </div>
              </div>
              <a
                className="candidate-resume-link"
                href={candidate.profile.sourceUrl}
                target="_blank"
                rel="noreferrer"
              >
                <LinkedInIcon size={16} /> LinkedIn profile
              </a>
              <div className="candidate-row-end">
                <ContactActions phone={candidate.profile.phone} email={candidate.profile.email} />
                {onPitch && (
                  <button
                    type="button"
                    className={pitchedIds?.has(candidate.source_id) ? "secondary" : "primary"}
                    onClick={() =>
                      onPitch({
                        id: candidate.source_id,
                        name: displayName,
                        role: [candidate.title, candidate.company].filter(Boolean).join(" · "),
                        skillsLine,
                        email: candidate.profile.email,
                        phone: candidate.profile.phone,
                        profileUrl: candidate.profile.sourceUrl,
                        source: "api",
                      })
                    }
                  >
                    <CheckSquare size={15} aria-hidden="true" />{" "}
                    {pitchedIds?.has(candidate.source_id) ? "Pitched" : "Pitch"}
                  </button>
                )}
                <button
                  type="button"
                  className="secondary candidate-view-details-btn"
                  aria-haspopup="dialog"
                  aria-expanded={detailsOpen}
                  aria-label={"View details for " + candidate.profile.name}
                  onClick={() => setSelectedCandidate(candidate)}
                >
                  View details <CaretRight size={16} aria-hidden="true" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {selectedCandidate && (
        <CandidateLeadDetailsDrawer
          candidate={selectedCandidate}
          records={records}
          isPitched={Boolean(pitchedIds?.has(selectedCandidate.source_id))}
          onClose={closeDetails}
          onOpenMatch={onOpenMatch}
        />
      )}
    </>
  );
}

function CandidateLeadDetailsDrawer({
  candidate,
  records,
  isPitched,
  onClose,
  onOpenMatch,
}: {
  candidate: LinkedInCandidate;
  records: Row[];
  isPitched: boolean;
  onClose: () => void;
  onOpenMatch?: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const titleId = "candidate-lead-details-title";
  const skills = Array.isArray(candidate.profile.skills)
    ? candidate.profile.skills.filter((skill) => typeof skill === "string" && skill.trim())
    : [];
  const matchedJobs = deriveMatchedJobs(
    undefined,
    candidate.profile.name,
    skills,
    records,
    isPitched,
  );
  const candidateRole = [candidate.title, candidate.company].filter(Boolean).join(" · ");

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = ref.current;
    dialog?.querySelector<HTMLElement>("button:not(:disabled),a[href]")?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const nodes = Array.from(
        dialog?.querySelectorAll<HTMLElement>("button:not(:disabled),a[href]") ?? [],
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

  const viewMatches = () => {
    onClose();
    onOpenMatch?.();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section
        ref={ref}
        className="modal candidate-lead-details-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <div className="candidate-lead-drawer-title">
            <PersonInitialsAvatar name={candidate.profile.name} photoUrl={candidate.profile.photoUrl} />
            <div>
              <h2 id={titleId}>{candidate.profile.name}</h2>
              {candidateRole && <p>{candidateRole}</p>}
            </div>
          </div>
          <div className="modal-header-actions">
            <button
              type="button"
              className="icon-button"
              aria-label="Close candidate details"
              title="Close"
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="candidate-lead-drawer-body">
          <div className="candidate-profile-details candidate-details-structured has-resume candidate-lead-drawer-content">
            <div className="candidate-details-main">
              {(candidate.profile.email || candidate.profile.phone) && (
                <section className="candidate-detail-section" aria-label="Contact details">
                  <span className="candidate-detail-label">Contact details</span>
                  <div className="candidate-contact-details">
                    {candidate.profile.email && (
                      <a href={`mailto:${encodeURIComponent(candidate.profile.email).replace("%40", "@")}`}>
                        {candidate.profile.email}
                      </a>
                    )}
                    {candidate.profile.phone && (
                      <a href={`tel:${candidate.profile.phone}`}>
                        {candidate.profile.phone}
                        {candidate.profile.phoneType ? ` · ${candidate.profile.phoneType}` : ""}
                      </a>
                    )}
                  </div>
                </section>
              )}
              {skills.length > 0 && (
                <section className="candidate-detail-section" aria-label="Skills and expertise">
                  <span className="candidate-detail-label">Skills &amp; expertise</span>
                  <SkillTagsList skills={skills} />
                </section>
              )}
              <section className="candidate-detail-section" aria-label="Candidate summary">
                <span className="candidate-detail-label">Candidate summary</span>
                <p className="agent-ai-summary-copy">
                  {candidate.profile.headline || "No summary available."}
                </p>
              </section>
              <section className="candidate-detail-section candidate-matched-jobs-section" aria-label="Matched jobs">
                <div className="candidate-matched-jobs-head">
                  <span className="candidate-detail-label">Matched jobs</span>
                  {onOpenMatch && (
                    <button type="button" className="secondary candidate-view-more-btn" onClick={viewMatches}>
                      View more
                    </button>
                  )}
                </div>
                {matchedJobs.length > 0 ? (
                  <ul className="candidate-matched-jobs-list">
                    {matchedJobs.map((job) => (
                      <li key={job.id}>
                        <div className="candidate-matched-job-copy">
                          <strong>{job.title}</strong>
                          {job.company && <span>{job.company}</span>}
                        </div>
                        <span className={"candidate-match-badge is-" + job.status.toLowerCase()}>{job.status}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">No matched confirmed jobs yet.</p>
                )}
              </section>
            </div>
            <div className="candidate-details-resume">
              <div className="candidate-profile-preview-box">
                <span className="candidate-detail-label">Profile preview</span>
                <div className="candidate-profile-preview-placeholder">
                  <LinkedInIcon size={24} />
                  <span>LinkedIn profile preview</span>
                </div>
                {candidate.profile.sourceUrl && (
                  <a
                    className="primary candidate-profile-preview-link"
                    href={candidate.profile.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <LinkedInIcon size={15} /> Open LinkedIn profile
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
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
  const [pitchCandidates, setPitchCandidates] = useState<PitchCandidate[]>(readPitchCandidates);
  const pitchedIds = useMemo(() => new Set(pitchCandidates.map((c) => c.id)), [pitchCandidates]);
  const pitchedNames = useMemo(
    () => new Set(pitchCandidates.map((c) => c.name.trim().toLowerCase()).filter(Boolean)),
    [pitchCandidates],
  );
  const isPitchedRecord = (r: { id?: string; data?: Record<string, any> }) =>
    (typeof r.id === "string" && pitchedIds.has(r.id)) ||
    (typeof r.data?.id === "string" && pitchedIds.has(r.data.id)) ||
    (typeof r.data?.sourceId === "string" && pitchedIds.has(r.data.sourceId)) ||
    (typeof r.data?.name === "string" && pitchedNames.has(r.data.name.trim().toLowerCase()));
  const isSavedRecord = (sourceId: string, name?: string) => {
    const norm = (name ?? "").trim().toLowerCase();
    return records.some((r) =>
      r.kind === "candidate" && (
        r.id === sourceId ||
        r.data?.id === sourceId ||
        r.data?.sourceId === sourceId ||
        (norm && typeof r.data?.name === "string" && r.data.name.trim().toLowerCase() === norm)
      ),
    );
  };
  const pitchRecords = useMemo(() => {
    return pitchCandidates.map((c) => ({
      id: c.id,
      kind: "candidate",
      data: {
        name: c.name,
        title: c.role,
        email: c.email,
        profileUrl: c.profileUrl,
        sourceUrl: c.profileUrl,
      } as Record<string, any>,
    }));
  }, [pitchCandidates]);

  function togglePitch(candidate: PitchCandidate) {
    setPitchCandidates((prev) => {
      const exists = prev.some((c) => c.id === candidate.id);
      const next = exists ? prev.filter((c) => c.id !== candidate.id) : [candidate, ...prev];
      try { localStorage.setItem(TALENT_PITCH_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState("");
  const [skill, setSkill] = useState("");
  const [roleQuery, setRoleQuery] = useState("");
  const [minimumYears, setMinimumYears] = useState("");
  const [linkedInCandidates, setLinkedInCandidates] = useSourceState<LinkedInCandidate[]>([]);
  const [linkedInLoaded, setLinkedInLoaded] = useSourceState(false);

  useSourceEffect(() => {
    let active = true;
    async function loadLeads() {
      const leads = new Map<string, LinkedInCandidate>();
      let page: number | null = 1;
      while (active && page !== null) {
        const result: { candidates?: LinkedInCandidate[]; nextLeadsPage?: number | null } = await api(`/talent-sourcing?leadsPage=${page}`);
        for (const candidate of result.candidates ?? []) {
          const previous = leads.get(candidate.source_id);
          if (!previous || (candidate.stage === "confirmed" && previous.stage !== "confirmed")) {
            leads.set(candidate.source_id, candidate);
          }
        }
        page = typeof result.nextLeadsPage === "number" && result.nextLeadsPage > page ? result.nextLeadsPage : null;
      }
      if (active) {
        setLinkedInCandidates([...leads.values()]);
        setLinkedInLoaded(true);
      }
    }
    void loadLeads()
      .catch(() => {
        if (active) setLinkedInLoaded(true);
      });
    return () => { active = false; };
  }, []);

  const hasFilters = Boolean(skill.trim() || roleQuery.trim() || minimumYears);
  const search = query.trim();
  const filteredLinkedIn = useMemo(() => {
    const phrase = search.toLowerCase();
    const skillNeedle = skill.trim().toLowerCase();
    const roleNeedle = roleQuery.trim().toLowerCase();
    return linkedInCandidates.filter(({ profile }) => {
      const text = `${profile.name ?? ""} ${profile.headline ?? ""}`.toLowerCase();
      return (
        (!phrase || text.includes(phrase)) &&
        (!skillNeedle || text.includes(skillNeedle)) &&
        (!roleNeedle || (profile.headline ?? "").toLowerCase().includes(roleNeedle))
      );
    });
  }, [linkedInCandidates, search, skill, roleQuery]);
  const talentLinkedIn = filteredLinkedIn.filter(
    ({ source_id, profile }) =>
      !pitchedIds.has(source_id) &&
      !pitchedNames.has((profile?.name ?? "").trim().toLowerCase()) &&
      !isSavedRecord(source_id, profile?.name),
  );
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
      .filter(({ name, role, filename, email, skills, years }) =>
        [name, role, filename, email, ...skills].join(" ").toLowerCase().includes(phrase) &&
        (!skill.trim() || skills.some((value) => value.toLowerCase().includes(skill.trim().toLowerCase()))) &&
        role.toLowerCase().includes(roleQuery.trim().toLowerCase()) &&
        (!minimumYears || (years !== undefined && years >= Number(minimumYears))),
      )
      .sort((a, b) => Number(Boolean(a.role)) - Number(Boolean(b.role)) || a.name.localeCompare(b.name) || a.filename.localeCompare(b.filename));
  }, [records, search, skill, roleQuery, minimumYears]);
  const start = (page - 1) * PAGE_SIZE;
  const shown = saved.slice(start, start + PAGE_SIZE);
  const { result: indexed, retry } = useLibraryPage<IndexedCandidate>(
    library && !hasFilters,
    "candidates",
    search,
    start,
    saved.length,
    shown.length,
  );

  const localRows = shown.length < PAGE_SIZE ? (indexed?.items ?? []) : [];
  const total = saved.length + (indexed?.total ?? 0);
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
        <PitchContacts
          records={pitchRecords}
          kind="candidate"
          headerLeft={candidateStageTabs}
          onDetails={(record) => {
            const match = records.find((r) => r.id === record.id);
            if (match) {
              onOpen?.(match);
              return;
            }
            const pitched = pitchCandidates.find((c) => c.id === record.id);
            onOpen?.({
              id: record.id,
              kind: "candidate",
              data: {
                id: record.id,
                name: pitched?.name ?? record.data.name,
                title: pitched?.role ?? record.data.title,
                email: pitched?.email ?? record.data.email,
                phone: pitched?.phone,
                profileUrl: pitched?.profileUrl ?? record.data.profileUrl,
                skills: pitched?.skillsLine,
              },
            });
          }}
          onMove={async (record) => {
            const pitched = pitchCandidates.find((c) => c.id === record.id);
            const alreadySaved = records.some((r) => r.id === record.id && r.kind === "candidate");
            if (!alreadySaved && pitched) {
              await api("/records", "POST", {
                kind: "candidate",
                data: {
                  id: pitched.id,
                  name: pitched.name,
                  email: pitched.email ?? "",
                  phone: pitched.phone ?? "",
                  skills: pitched.skillsLine ? pitched.skillsLine.replace(/\s*·\s*/g, " | ") : "",
                  experience: pitched.role ?? "",
                  source: "linkedin_api",
                  profileUrl: pitched.profileUrl ?? "",
                  consent: false,
                  notes: pitched.profileUrl ? `LinkedIn: ${pitched.profileUrl}` : "",
                },
              });
            }
            if (pitched) {
              setPitchCandidates((prev) => {
                const next = prev.filter((c) => c.id !== record.id);
                try { localStorage.setItem(TALENT_PITCH_KEY, JSON.stringify(next)); } catch {}
                return next;
              });
            }
            await onRefresh?.();
          }}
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
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
            />
          </div>
          {showStageTabs && <div className="candidate-filters" role="group" aria-label="Candidate filters">
              <label className="candidate-filter-field">
                <span className="sr-only">Skill</span>
                <input
                  value={skill}
                  placeholder="Skill"
                  onChange={(event) => {
                    setSkill(event.target.value);
                    setPage(1);
                  }}
                />
              </label>
              <label className="candidate-filter-field">
                <span className="sr-only">Role</span>
                <input
                  value={roleQuery}
                  placeholder="Role"
                  onChange={(event) => {
                    setRoleQuery(event.target.value);
                    setPage(1);
                  }}
                />
              </label>
              <label className="candidate-filter-field">
                <span className="sr-only">Experience</span>
                <select
                  value={minimumYears}
                  onChange={(event) => {
                    setMinimumYears(event.target.value);
                    setPage(1);
                  }}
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
                    setPage(1);
                  }}
                >
                  Clear
                </button>
              )}
            </div>}
        </div>
      </div>
      {indexStatus}
      {sourceTab === "leads" ? (
        <>
          {linkedInLoaded && talentLinkedIn.length > 0 && (
            <p className="muted" role="note">
              {talentLinkedIn.length} leads remain here. Candidate records require recorded consent before import; a public LinkedIn profile is not consent.
            </p>
          )}
          <LinkedInCandidatesList
            candidates={talentLinkedIn}
            loaded={linkedInLoaded}
            hasFilters={Boolean(search || skill.trim() || roleQuery.trim())}
            pitchedIds={pitchedIds}
            onPitch={togglePitch}
            records={records}
            onOpenMatch={onOpenMatch}
          />
        </>
      ) : (
        <>
          {talentLinkedIn.length > 0 && (
            <>
              {showStageTabs && linkedInLoaded && (
                <p className="muted" role="status">
                  {total + talentLinkedIn.length} profiles: {total} saved Talent candidates and {talentLinkedIn.length} LinkedIn leads. Leads are not imported as candidate records; consent is required.
                </p>
              )}
              <LinkedInCandidatesList
                candidates={talentLinkedIn}
                loaded={linkedInLoaded}
                hasFilters={hasFilters || Boolean(search)}
                pitchedIds={showStageTabs ? pitchedIds : undefined}
                onPitch={showStageTabs ? togglePitch : undefined}
                records={records}
                onOpenMatch={onOpenMatch}
              />
            </>
          )}
          {(shown.filter(({ record }) => !showStageTabs || !isPitchedRecord(record)).length > 0 || localRows.length > 0) && (
        <ul className="workspace-record-list" aria-label="Candidates">
          {shown.filter(({ record }) => !showStageTabs || !isPitchedRecord(record)).map(({ record, resume, name, role, filename, phone, email, profileUrl, skills, years }) => {
            const expanded = expandedId === record.id;
            const resumeHref = resume ? apiUrl(`/resumes/${encodeURIComponent(resume.id)}?view=inline`) : undefined;
            const skillsSummary = [...skills.slice(0, 2), skills.length > 2 ? `+${skills.length - 2} more` : "", years === undefined ? "" : years + "+ years"].filter(Boolean).join(" · ");
            return (
              <li
                key={record.id}
                className="workspace-record-row candidate-record-row agent-result-row"
                role="button"
                tabIndex={0}
                aria-expanded={expanded}
                aria-label={(expanded ? "Hide details for " : "View details for ") + name}
                onClick={() => setExpandedId((prev) => (prev === record.id ? "" : record.id))}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault();
                    setExpandedId((prev) => (prev === record.id ? "" : record.id));
                  }
                }}
              >
                <div className="list-card-lead">
                  <PersonInitialsAvatar name={name} sampleFile={filename} photoUrl={typeof record.data.photoUrl === "string" ? record.data.photoUrl : undefined} />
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
                  <ContactActions phone={phone} email={email} />
                  {showStageTabs && (
                    <button
                      type="button"
                      className={pitchedIds.has(record.id) ? "secondary" : "primary"}
                      onClick={(event) => {
                        event.stopPropagation();
                        togglePitch({
                          id: record.id,
                          name,
                          role,
                          skillsLine: skills.join(" · "),
                          email,
                          phone,
                          profileUrl,
                          sampleFile: filename,
                          source: "drive",
                        });
                      }}
                    >
                      <CheckSquare size={15} aria-hidden="true" />{" "}
                      {pitchedIds.has(record.id) ? "Pitched" : "Pitch"}
                    </button>
                  )}
                  <CaretDown size={16} className={"candidate-row-caret" + (expanded ? " is-open" : "")} aria-hidden="true" />
                </div>
                {expanded && (
                  <CandidateProfileDetails
                    name={name}
                    role={role}
                    phone={phone}
                    email={email}
                    filename={filename}
                    resumeUrl={resumeHref}
                    profileUrl={profileUrl}
                    record={record}
                    records={records}
                    isPitched={pitchedIds.has(record.id)}
                    onOpenMatch={onOpenMatch}
                  />
                )}
              </li>
            );
          })}
          {localRows.map((candidate) => {
            const expanded = expandedId === candidate.id;
            const displayName = candidate.name || "Name unavailable";
            const resumeHref = apiUrl(`/resume-index/resumes/${candidate.id}`);
            return (
              <li
                key={candidate.id}
                className="workspace-record-row candidate-record-row agent-result-row"
                role="button"
                tabIndex={0}
                aria-expanded={expanded}
                aria-label={(expanded ? "Hide details for " : "View details for ") + displayName}
                onClick={() => setExpandedId((prev) => (prev === candidate.id ? "" : candidate.id))}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault();
                    setExpandedId((prev) => (prev === candidate.id ? "" : candidate.id));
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
                  <CaretDown size={16} className={"candidate-row-caret" + (expanded ? " is-open" : "")} aria-hidden="true" />
                </div>
                {expanded && (
                  <CandidateProfileDetails
                    name={displayName}
                    phone={candidate.phone}
                    email={candidate.email}
                    filename={candidate.filename}
                    resumeUrl={resumeHref}
                    excerpt={candidate.excerpt}
                  />
                )}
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
      {total === 0 && talentLinkedIn.length === 0 && (!library || hasFilters || (indexed && !indexed.error)) && (
        <div className="empty" role="status">
          <p>{search ? "No matching candidates" : "Candidates appear here after they submit a job application."}</p>
        </div>
      )}
      {(total > PAGE_SIZE || page > 1) && (
        <nav className="job-list-pagination" aria-label="Candidate pages">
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
        </>
      )}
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
