import { type ReactNode, useId, useState } from "react";
import { ArrowSquareOut, Check, Globe, SealCheck, Warning } from "@phosphor-icons/react";
import { EmployerAvatar } from "./AgentAvatar";

type JobData = Record<string, unknown>;

function jobText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function formatEmploymentType(raw: string): string {
  if (!raw || /^not published$/i.test(raw)) return "";
  return raw
    .replace(/_/g, "-")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatDateTime(value: unknown): string {
  const raw = jobText(value);
  if (!raw) return "";
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return raw;
  return new Intl.DateTimeFormat("en-SG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(ms));
}

function formatRelativeAge(value: unknown): string {
  const raw = jobText(value);
  if (!raw) return "";
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return "";
  const diffHours = Math.max(0, Math.round((Date.now() - ms) / 3_600_000));
  if (diffHours < 1) return "Just now";
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.round(diffHours / 24);
  if (diffDays === 1) return "1 day ago";
  if (diffDays < 30) return `${diffDays} days ago`;
  return formatDateTime(raw);
}

function AboutJobCopy({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const copyId = useId();
  const limit = 380;
  const canExpand = text.length > limit;
  const snippet = text.slice(0, limit).replace(/\s+\S*$/, "").trimEnd() || text.slice(0, limit);
  return (
    <div className="li-profile-copy">
      <span id={copyId}>{canExpand && !expanded ? `${snippet}…` : text}</span>
      {canExpand && (
        <>
          {" "}
          <button
            className="li-text-action"
            type="button"
            aria-expanded={expanded}
            aria-controls={copyId}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "See less" : "See more"}
          </button>
        </>
      )}
    </div>
  );
}

export function JobSidebarProfile({
  data,
  roleDescription,
}: {
  data: JobData;
  roleDescription: ReactNode;
}) {
  const title = jobText(data.title) || "Untitled job";
  const company = jobText(data.company) || "Company not stated";
  const location = jobText(data.location);
  const salary = jobText(data.salary);
  const category = jobText(data.category);
  const employmentType = formatEmploymentType(jobText(data.employmentType));
  const summary = jobText(data.summary);
  const logoUrl = jobText(data.logoUrl) || jobText(data.companyLogo) || jobText(data.companyLogoUrl);
  const sourceUrl = [data.sourceUrl, data.url].map(jobText).find((u) => /^https?:\/\//i.test(u)) || "";
  const contactProfileRaw = jobText(data.contactProfileUrl);
  const recruiterProfileUrl = /^https?:\/\/(?:[a-z0-9-]+\.)?linkedin\.com\/in\//i.test(contactProfileRaw)
    ? contactProfileRaw
    : "";
  const companyWebsite = jobText(data.companyWebsite);
  const validCompanyWebsite = /^https?:\/\//i.test(companyWebsite) ? companyWebsite : "";
  const vacancyConfirmed = data.vacancyConfirmed === true;
  const serviceAgreed = data.serviceAgreed === true;
  const agencyStatus = jobText(data.agencyRestrictionStatus);
  const agencyEvidence = jobText(data.agencyRestrictionEvidence);
  const confirmationNotes = jobText(data.confirmationNotes);
  const publishedAge = formatRelativeAge(data.publishedAt);
  const retrievedFormatted = formatDateTime(data.retrievedAt);
  const publishedFormatted = formatDateTime(data.publishedAt);

  const requirements = Array.isArray(data.requirements)
    ? data.requirements.map(jobText).filter(Boolean)
    : [];

  const pills: Array<{ label: string; tone?: "good" | "warn" | "neutral"; icon?: ReactNode }> = [
    ...(employmentType ? [{ label: employmentType, tone: "neutral" as const }] : []),
    ...(salary && !/^not published$/i.test(salary) ? [{ label: salary, tone: "neutral" as const }] : []),
    ...(category && !/^general$/i.test(category) ? [{ label: category, tone: "neutral" as const }] : []),
    ...(vacancyConfirmed
      ? [{ label: "Vacancy confirmed", tone: "good" as const, icon: <Check size={13} weight="bold" aria-hidden="true" /> }]
      : []),
    ...(agencyStatus === "requires_manual_review" || agencyStatus === "restricted"
      ? [{ label: "Agency review required", tone: "warn" as const, icon: <Warning size={13} weight="bold" aria-hidden="true" /> }]
      : []),
  ];

  const metaParts = [
    location,
    publishedAge ? `Posted ${publishedAge}` : "",
    retrievedFormatted ? `Retrieved ${retrievedFormatted}` : "",
  ].filter(Boolean);

  const recruitmentRows: Array<[string, string, string?]> = [
    ["Vacancy Confirmed", vacancyConfirmed ? "Yes" : "No"],
    ["Service Agreed", serviceAgreed ? "Yes" : "No"],
    ...(agencyStatus ? [["Agency Restriction Status", agencyStatus.replace(/_/g, " ")] as [string, string]] : []),
    ...(agencyEvidence ? [["Agency Restriction Evidence", agencyEvidence] as [string, string]] : []),
    ...(jobText(data.contactName) ? [["Contact Name", jobText(data.contactName)] as [string, string]] : []),
    ...(jobText(data.contactRole) ? [["Contact Role", jobText(data.contactRole)] as [string, string]] : []),
    ...(jobText(data.contactEmail) ? [["Contact Email", jobText(data.contactEmail)] as [string, string]] : []),
    ...(jobText(data.contactPhone) ? [["Contact Phone", jobText(data.contactPhone)] as [string, string]] : []),
    ...(jobText(data.contactProfileUrl) ? [["Contact Profile", jobText(data.contactProfileUrl), jobText(data.contactProfileUrl)] as [string, string, string]] : []),
    ...(jobText(data.contactEvidenceUrl) ? [["Contact Evidence", jobText(data.contactEvidenceUrl), jobText(data.contactEvidenceUrl)] as [string, string, string]] : []),
    ...(jobText(data.level) ? [["Level", jobText(data.level)] as [string, string]] : []),
    ...(jobText(data.education) ? [["Education", jobText(data.education)] as [string, string]] : []),
    ...(jobText(data.experience) ? [["Experience", jobText(data.experience)] as [string, string]] : []),
    ...(jobText(data.filename) ? [["Filename", jobText(data.filename)] as [string, string]] : []),
    ...(publishedFormatted ? [["Published At", publishedFormatted] as [string, string]] : []),
    ...(retrievedFormatted ? [["Retrieved At", retrievedFormatted] as [string, string]] : []),
    ...(jobText(data.discoveryProposalId) ? [["Discovery Proposal Id", jobText(data.discoveryProposalId)] as [string, string]] : []),
    ...(confirmationNotes ? [["Confirmation Notes", confirmationNotes] as [string, string]] : []),
  ];

  return (
    <div className="li-profile-stack">
      {/* 1. JOB HERO CARD */}
      <section className="li-card li-job-hero-card" aria-label="Job overview">
        <div className="li-job-company-row">
          <EmployerAvatar company={company} logoUrl={logoUrl} size={32} className="li-job-company-logo" />
          <span className="li-job-company-name">{company}</span>
        </div>
        <h2 className="li-hero-name">
          {title}
          {vacancyConfirmed && <SealCheck size={18} aria-label="Vacancy confirmed" />}
        </h2>
        {metaParts.length > 0 && <p className="li-hero-meta">{metaParts.join(" · ")}</p>}
        {pills.length > 0 && (
          <div className="li-job-pills">
            {pills.map(({ label, tone, icon }) => (
              <span key={label} className={`li-job-pill${tone === "good" ? " is-good" : tone === "warn" ? " is-warn" : ""}`}>
                {icon}
                <span>{label}</span>
              </span>
            ))}
          </div>
        )}
        {(sourceUrl || recruiterProfileUrl || validCompanyWebsite) && (
          <div className="li-hero-actions">
            {sourceUrl && (
              <a className="li-btn-primary" href={sourceUrl} target="_blank" rel="noreferrer">
                <span>View job</span>
                <ArrowSquareOut size={16} aria-hidden="true" />
              </a>
            )}
            {recruiterProfileUrl && (
              <a className="li-btn-secondary" href={recruiterProfileUrl} target="_blank" rel="noreferrer">
                <span>View recruiter</span>
                <ArrowSquareOut size={16} aria-hidden="true" />
              </a>
            )}
            {validCompanyWebsite && (
              <a className="li-btn-secondary" href={validCompanyWebsite} target="_blank" rel="noreferrer">
                <Globe size={16} aria-hidden="true" />
                <span>Company website</span>
              </a>
            )}
          </div>
        )}
      </section>

      {/* 2. ABOUT THE JOB CARD */}
      <section className="li-card li-job-about-card" aria-label="About the job">
        <header className="li-card-header">
          <h2>About the job</h2>
        </header>
        <div className="li-job-about-body">
          {summary && (
            <div className="li-job-summary-block">
              <AboutJobCopy text={summary} />
            </div>
          )}
          {requirements.length > 0 && (
            <div className="li-job-req-block">
              <h3>Key requirements</h3>
              <ul className="li-structured-bullets">
                {requirements.map((req, idx) => (
                  <li key={idx}>{req}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="li-job-description-wrap">{roleDescription}</div>
        </div>
      </section>

      {/* 3. RECRUITMENT & VERIFICATION CARD */}
      {recruitmentRows.length > 0 && (
        <section className="li-card li-job-details-card" aria-label="Recruitment details">
          <header className="li-card-header">
            <h2>Recruitment details</h2>
          </header>
          <dl className="li-job-details-grid">
            {recruitmentRows.map(([fieldLabel, fieldValue, href]) => (
              <div key={fieldLabel} className="li-job-detail-item">
                <dt>{fieldLabel}</dt>
                <dd className="break">
                  {href && /^https?:\/\//i.test(href) ? (
                    <a href={href} target="_blank" rel="noreferrer">
                      {fieldValue}
                    </a>
                  ) : (
                    fieldValue
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {/* 4. ABOUT THE COMPANY CARD */}
      <section className="li-card li-job-company-card" aria-label="About the company">
        <header className="li-card-header">
          <h2>About the company</h2>
        </header>
        <div className="li-job-company-card-body">
          <div className="li-job-company-card-lead">
            <EmployerAvatar company={company} logoUrl={logoUrl} size={48} className="li-job-company-logo" />
            <div>
              <strong>{company}</strong>
              <p className="li-hero-meta">
                {[jobText(data.companyType), location].filter(Boolean).join(" · ") || "Employer profile"}
              </p>
            </div>
          </div>
          {validCompanyWebsite && (
            <a className="li-btn-secondary" href={validCompanyWebsite} target="_blank" rel="noreferrer">
              <Globe size={16} aria-hidden="true" />
              <span>Visit website</span>
            </a>
          )}
        </div>
      </section>
    </div>
  );
}
