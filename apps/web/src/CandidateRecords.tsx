import { useEffect as useSourceEffect, useState as useSourceState } from "react";
import { devFeatures } from "./dev-features";
import { CandidateHistory } from "./CandidateHistory";
import {
  CaretDown,
  CaretLeft,
  CaretRight,
  MagnifyingGlass,
  FileText,
  EnvelopeSimple,
  Phone,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { AgentAvatar, LinkedInIcon, PersonInitialsAvatar } from "./AgentAvatar";
import { api, apiUrl } from "./api";
import { ResumePreviewCard } from "./CandidateAiSummary";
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
  const fallback = [
    title && `The résumé lists ${title} as the candidate’s role.`,
    skills.length > 0 && `Listed skills include ${skillListFormat.format(skills.slice(0, 4))}.`,
  ].filter(Boolean).join(" ");
  const fromIntakeAgent = Boolean(evidence && record?.data?.intakeProfileVersion);
  const summary = [overview, evidence].filter(Boolean).join(" ") || fallback ||
    "There is too little résumé text to summarize this candidate.";

  return { summary, skills, fromIntakeAgent };
}

function CandidateProfileDetails({
  name,
  role,
  phone,
  email,
  filename,
  resumeUrl,
  excerpt,
  record,
}: {
  name: string;
  role?: string;
  phone?: unknown;
  email?: unknown;
  filename: string;
  resumeUrl?: string;
  excerpt?: string;
  record?: Row;
}) {
  const candidateId = record?.id as string | undefined;
  const hasResume = Boolean(resumeUrl);
  const [details, setDetails] = useState<{ id: string; text: string }>();
  useEffect(() => {
    if (!candidateId || !hasResume || !devFeatures) return;
    let active = true;
    void api(`/records/${encodeURIComponent(candidateId)}`).then((result) => {
      if (active && typeof result.data?.experience === "string") {
        setDetails({ id: candidateId, text: result.data.experience });
      }
    }).catch(() => { /* The saved profile remains available if details cannot load. */ });
    return () => { active = false; };
  }, [candidateId, hasResume]);
  const { summary, skills, fromIntakeAgent } = parseCandidateProfile(excerpt, record, details?.id === candidateId ? details?.text : undefined);
  const phoneText = typeof phone === "string" && phone.trim() ? phone.trim() : "";
  const emailText = typeof email === "string" && email.trim() ? email.trim() : "";

  return (
    <div className="agent-match-evidence candidate-profile-details" onClick={(event) => event.stopPropagation()}>
      <section className="agent-ai-summary-card candidate-profile-meta" aria-label="Candidate details and skills">
        <div className="candidate-profile-contacts">
          <span><small className="muted">Name</small> <strong>{name}</strong></span>
          {emailText && <span><small className="muted">Email</small> <strong>{emailText}</strong></span>}
          {phoneText && <span><small className="muted">Phone</small> <strong>{phoneText}</strong></span>}
          {filename && <span><small className="muted">Résumé</small> <strong>{filename}</strong></span>}
          {role && <span className="agent-ai-req-pill">{role}</span>}
        </div>
        {skills.length > 0 && (
          <div className="candidate-profile-skills" aria-label="Skills and expertise">
            <small className="muted">Skills &amp; expertise</small>
            <div className="candidate-skill-tags">
              {skills.map((skill) => (
                <span key={skill} className="candidate-skill-tag">{skill}</span>
              ))}
            </div>
          </div>
        )}
      </section>
      <section className="agent-ai-summary-card" aria-label="Candidate summary">
        <header className="agent-ai-summary-head">
          <div className="agent-ai-summary-title">
            {fromIntakeAgent ? (
              <AgentAvatar agent="intake" size={28} />
            ) : (
              <FileText size={16} className="agent-ai-sparkle" aria-hidden="true" />
            )}
            <div className="agent-ai-summary-byline">
              <strong>Candidate summary</strong>
              <span className="muted">
                {fromIntakeAgent
                  ? `Candidate Intake · ${name}`
                  : `Résumé-derived fallback · ${name}`}
              </span>
            </div>
          </div>
        </header>
        <p className="agent-ai-summary-copy">{summary}</p>
      </section>
      {devFeatures && candidateId && <CandidateHistory candidateId={candidateId} />}
      {resumeUrl && (
        <ResumePreviewCard candidateName={name} fileName={filename} url={resumeUrl} />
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
  title?: string;
  company?: string;
  profile: {
    name: string;
    headline: string;
    location?: string;
    sourceUrl: string;
    skills?: string[];
  };
};

export function LinkedInCandidatesList({
  candidates,
  loaded,
  hasFilters,
}: {
  candidates: LinkedInCandidate[];
  loaded: boolean;
  hasFilters: boolean;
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
              <PersonInitialsAvatar name={candidate.profile.name} />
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
              <ContactActions phone={undefined} email={undefined} />
              <CaretDown size={16} className={"candidate-row-caret" + (expanded ? " is-open" : "")} aria-hidden="true" />
            </div>
            {expanded && (
              <div className="agent-match-evidence candidate-profile-details" onClick={(event) => event.stopPropagation()}>
                <section className="agent-ai-summary-card candidate-profile-meta" aria-label="Candidate details and skills">
                  <div className="candidate-profile-contacts">
                    <span><small className="muted">Name</small> <strong>{displayName}</strong></span>
                    {candidate.profile.location && <span><small className="muted">Location</small> <strong>{candidate.profile.location}</strong></span>}
                    <span><small className="muted">Source</small> <strong>LinkedIn API</strong></span>
                    {candidate.title && <span className="agent-ai-req-pill">{[candidate.title, candidate.company].filter(Boolean).join(" · ")}</span>}
                  </div>
                  {skills.length > 0 && (
                    <div className="candidate-profile-skills" aria-label="Skills and expertise">
                      <small className="muted">Skills &amp; expertise</small>
                      <div className="candidate-skill-pills">
                        {skills.map((item) => (
                          <span key={item} className="agent-ai-req-pill">{item}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
                {candidate.profile.headline && (
                  <section className="agent-ai-summary-card" aria-label="Candidate summary">
                    <header>
                      <AgentAvatar agent="intake" size={24} />
                      <strong>Candidate summary</strong>
                      <span className="muted">LinkedIn API · {displayName}</span>
                    </header>
                    <p>{candidate.profile.headline}</p>
                  </section>
                )}
              </div>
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
}: {
  records: Row[];
  library: boolean;
  indexStatus?: React.ReactNode;
}) {
  const [sourceTab, setSourceTab] = useState<"drive" | "api">("drive");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState("");
  const [skill, setSkill] = useState("");
  const [roleQuery, setRoleQuery] = useState("");
  const [minimumYears, setMinimumYears] = useState("");
  const [linkedInCandidates, setLinkedInCandidates] = useSourceState<LinkedInCandidate[]>([]);
  const [linkedInLoaded, setLinkedInLoaded] = useSourceState(!devFeatures);

  useSourceEffect(() => {
    if (!devFeatures) return;
    let active = true;
    void api("/talent-sourcing")
      .then((result) => {
        if (!active) return;
        const list = Array.isArray(result?.candidates) ? result.candidates : [];
        setLinkedInCandidates(
          Array.from(new Map(list.map((candidate: any) => [candidate.source_id, candidate])).values()) as LinkedInCandidate[],
        );
        setLinkedInLoaded(true);
      })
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
          skills: devFeatures ? parseCandidateProfile(undefined, record).skills : [],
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
  return (
    <section className="panel candidate-records">
      <div className="candidate-header-bar">
        {devFeatures && (
          <div className="candidate-source-tabs" role="tablist" aria-label="Candidate source">
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === "drive"}
              className={sourceTab === "drive" ? "is-active" : ""}
              onClick={() => setSourceTab("drive")}
            >
              Drive
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === "api"}
              className={sourceTab === "api" ? "is-active" : ""}
              onClick={() => setSourceTab("api")}
            >
              API
            </button>
          </div>
        )}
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
          {devFeatures && (
            <div className="candidate-filters" role="group" aria-label="Candidate filters">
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
            </div>
          )}
        </div>
      </div>
      {indexStatus}
      {devFeatures && sourceTab === "api" ? (
        <LinkedInCandidatesList
          candidates={filteredLinkedIn}
          loaded={linkedInLoaded}
          hasFilters={Boolean(search || skill.trim() || roleQuery.trim())}
        />
      ) : (
        <>
          {(shown.length > 0 || localRows.length > 0) && (
        <ul className="workspace-record-list" aria-label="Candidates">
          {shown.map(({ record, resume, name, role, filename, phone, email, skills, years }) => {
            const expanded = expandedId === record.id;
            const resumeHref = resume ? apiUrl(`/resumes/${encodeURIComponent(resume.id)}?view=inline`) : undefined;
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
                  <PersonInitialsAvatar name={name} sampleFile={filename} />
                  <div className="workspace-record-copy">
                    <strong>{name}</strong>
                    {role && <small>{role}</small>}
                    {devFeatures && <small className="candidate-skills-line">{[...skills.slice(0, 2), skills.length > 2 ? `+${skills.length - 2} more` : "", years === undefined ? "" : years + "+ years"].filter(Boolean).join(" · ")}</small>}
                  </div>
                </div>
                {resumeHref ? (
                  <a className="candidate-resume-link"
                    href={resumeHref}
                    target="_blank" rel="noreferrer"
                    onClick={(event) => event.stopPropagation()}>
                    <FileText size={18} aria-hidden="true" /> Resume Link
                  </a>
                ) : <span className="muted">No résumé</span>}
                <div className="candidate-row-end">
                  <ContactActions phone={phone} email={email} />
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
                    record={record}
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
      {total === 0 && (!library || hasFilters || (indexed && !indexed.error)) && (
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
}: {
  view: "Candidates" | "Resumes";
  records: Row[];
  onOpen: (row: Row) => void;
  library?: boolean;
  indexStatus?: React.ReactNode;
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
  return <CandidateList records={records} library={library} indexStatus={indexStatus} />;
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
