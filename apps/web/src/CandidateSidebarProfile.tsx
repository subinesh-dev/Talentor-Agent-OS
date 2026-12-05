import { type ReactNode, useEffect, useId, useState } from "react";
import { ArrowRight, ArrowSquareOut, Briefcase, Certificate, GraduationCap, PaperPlaneTilt, Phone, SealCheck } from "@phosphor-icons/react";
import { PersonInitialsAvatar, safeImageUrl } from "./AgentAvatar";
import { api } from "./api";

type ProfileData = Record<string, unknown>;
type ProfileRow = {
  title: string;
  subtitle?: string;
  dates?: string;
  location?: string;
  description?: string;
  details?: string[];
  bullets?: string[];
  logoUrl?: string;
  url?: string;
  current?: boolean;
  copy?: boolean;
};
type FormattedSection = "experience" | "projects" | "education";

function profileText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function candidateProfileLocation(data: ProfileData) {
  return [data.city, data.state, data.country].map(profileText).filter(Boolean).join(", ") ||
    profileText(data.location);
}

export function candidateProfileUrl(data: ProfileData) {
  return [data.sourceUrl, data.profileUrl].map(profileText).find((url) => /^https?:\/\//i.test(url)) || "";
}

function profileRows(value: unknown): ProfileRow[] {
  if (typeof value === "string") return value.trim() ? [{ title: value.trim(), copy: true }] : [];
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return profileRows(item);
    const title = profileText(item?.title) || profileText(item?.name);
    if (!title) return [];
    return [{
      title,
      subtitle: profileText(item?.subtitle) || profileText(item?.proficiency) || profileText(item?.issuer),
      dates: profileText(item?.dates),
      location: profileText(item?.location),
      description: profileText(item?.description),
      details: Array.isArray(item?.details) ? item.details.map(profileText).filter(Boolean) : [],
      bullets: Array.isArray(item?.bullets) ? item.bullets.map(profileText).filter(Boolean) : [],
      logoUrl: safeImageUrl(profileText(item?.logoUrl)),
      url: safeImageUrl(profileText(item?.url)),
      current: item?.current === true,
    }];
  });
}

function ProfileImage({ url, fallback, className }: { url?: string; fallback?: ReactNode; className?: string }) {
  const [failed, setFailed] = useState(false);
  return url && !failed
    ? <img className={className} src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    : fallback;
}

function ProfileCard({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section className="li-card li-list-card" aria-labelledby={headingId}>
      <header className="li-card-header"><h2 id={headingId}>{title}</h2></header>
      {children}
    </section>
  );
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function parseMonthYear(token: string, now = new Date()): number | null {
  const clean = token.trim().toLowerCase();
  if (!clean) return null;
  if (clean === "present" || clean === "current" || clean === "now") {
    return now.getFullYear() * 12 + now.getMonth();
  }
  const m = clean.match(/^(?:([a-z]{3})[a-z]*\s+)?(\d{4})$/);
  if (!m) return null;
  const year = Number(m[2]);
  const month = m[1] && m[1] in MONTH_INDEX ? MONTH_INDEX[m[1]] : 0;
  return year * 12 + month;
}

function groupTenureLabel(items: ProfileRow[]): string {
  let minStart: number | null = null;
  let maxEnd: number | null = null;
  const now = new Date();
  for (const item of items) {
    const raw = (item.dates ?? "").split("·")[0]?.trim() ?? "";
    const parts = raw.split(/\s*[–—-]\s*/);
    if (parts.length < 2) continue;
    const start = parseMonthYear(parts[0], now);
    const end = parseMonthYear(parts[1], now);
    if (start !== null && (minStart === null || start < minStart)) minStart = start;
    if (end !== null && (maxEnd === null || end > maxEnd)) maxEnd = end;
  }
  if (minStart === null || maxEnd === null || maxEnd < minStart) return "";
  const totalMonths = maxEnd - minStart + 1;
  const yrs = Math.floor(totalMonths / 12);
  const mos = totalMonths % 12;
  return [
    yrs > 0 ? `${yrs} ${yrs === 1 ? "yr" : "yrs"}` : "",
    mos > 0 ? `${mos} ${mos === 1 ? "mo" : "mos"}` : "",
  ].filter(Boolean).join(" ");
}

function ProfileRowBody({ row, label }: { row: ProfileRow; label: string }) {
  return (
    <div className="li-structured-content">
      {row.copy
        ? <div className="li-profile-copy">{row.title}</div>
        : <h3 className="li-structured-title">{row.title}</h3>}
      {row.subtitle && <div className="li-structured-subtitle">{row.subtitle}</div>}
      {row.dates && <div className="li-structured-meta">{row.dates}</div>}
      {row.location && <div className="li-structured-meta">{row.location}</div>}
      {row.details?.map((detail, index) => <div className="li-structured-meta" key={index}>{detail}</div>)}
      {row.description && <AboutCopy text={row.description} />}
      {!!row.bullets?.length && (
        <ul className="li-structured-bullets">
          {row.bullets.map((bullet, index) => <li key={index}>{bullet}</li>)}
        </ul>
      )}
      {row.url && (
        <a className="li-row-link" href={row.url} target="_blank" rel="noreferrer">
          {label === "licenses and certifications" ? "Show credential" : "View details"}{" "}
          <ArrowSquareOut size={13} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

function ProfileRows({
  rows,
  limit,
  label,
  icon,
  groupByCompany = false,
}: {
  rows: ProfileRow[];
  limit: number;
  label: string;
  icon?: ReactNode;
  groupByCompany?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const visibleRows = expanded ? rows : rows.slice(0, limit);

  const renderItems = () => {
    if (!groupByCompany) {
      return visibleRows.map((row, index) => (
        <li className="li-structured-row" key={index}>
          {(icon || row.logoUrl) && (
            <span className="li-structured-badge" aria-hidden="true">
              <ProfileImage key={row.logoUrl} url={row.logoUrl} fallback={icon || <Briefcase size={18} />} />
            </span>
          )}
          <ProfileRowBody row={row} label={label} />
        </li>
      ));
    }

    const groups: Array<{ company: string; logoUrl?: string; employment?: string; items: ProfileRow[] }> = [];
    for (const row of visibleRows) {
      const parts = (row.subtitle ?? "").split("·").map((s) => s.trim()).filter(Boolean);
      const company = parts[0] || "";
      const employment = parts[1] || "";
      const prev = groups[groups.length - 1];
      if (company && prev && prev.company.toLowerCase() === company.toLowerCase()) {
        prev.items.push(row);
        if (!prev.logoUrl && row.logoUrl) prev.logoUrl = row.logoUrl;
      } else {
        groups.push({ company, logoUrl: row.logoUrl, employment, items: [row] });
      }
    }

    return groups.map((group, groupIndex) => {
      if (group.items.length < 2 || !group.company) {
        const row = group.items[0];
        return (
          <li className="li-structured-row" key={groupIndex}>
            {(icon || row.logoUrl) && (
              <span className="li-structured-badge" aria-hidden="true">
                <ProfileImage key={row.logoUrl} url={row.logoUrl} fallback={icon || <Briefcase size={18} />} />
              </span>
            )}
            <ProfileRowBody row={row} label={label} />
          </li>
        );
      }

      const tenure = groupTenureLabel(group.items);
      const groupMeta = [group.employment, tenure].filter(Boolean).join(" · ");
      return (
        <li className="li-structured-row li-exp-group" key={groupIndex}>
          <span className="li-structured-badge" aria-hidden="true">
            <ProfileImage key={group.logoUrl} url={group.logoUrl} fallback={icon || <Briefcase size={18} />} />
          </span>
          <div className="li-structured-content">
            <h3 className="li-structured-title">{group.company}</h3>
            {groupMeta && <div className="li-structured-meta">{groupMeta}</div>}
            <ul className="li-exp-timeline">
              {group.items.map((row, itemIndex) => {
                const subWithoutCompany = (row.subtitle ?? "")
                  .split("·")
                  .map((s) => s.trim())
                  .filter((s, idx) => idx > 0 && s !== group.employment)
                  .join(" · ");
                return (
                  <li className="li-exp-timeline-item" key={itemIndex}>
                    <div className="li-exp-timeline-head">
                      <ProfileRowBody row={{ ...row, subtitle: subWithoutCompany || undefined }} label={label} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </li>
      );
    });
  };

  return (
    <>
      <ul className="li-structured-list" id={listId}>
        {renderItems()}
      </ul>
      {rows.length > limit && (
        <footer className="li-card-footer">
          <button type="button" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show less" : <>Show all {rows.length} {label} <ArrowRight size={15} aria-hidden="true" /></>}
          </button>
        </footer>
      )}
    </>
  );
}

function AboutCopy({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const copyId = useId();
  const snippet = text.slice(0, 360);
  const preview = snippet.replace(/\s+\S*$/, "").trimEnd() || snippet;
  const canExpand = text.length > 360;

  return (
    <div className="li-profile-copy">
      <span id={copyId}>{canExpand && !expanded ? preview + "…" : text}</span>
      {canExpand && (
        <>
          {" "}
          <button className="li-text-action" type="button" aria-expanded={expanded} aria-controls={copyId} onClick={() => setExpanded(!expanded)}>
            {expanded ? "See less" : "See more"}
          </button>
        </>
      )}
    </div>
  );
}

function FormattedProfileRows({
  recordId,
  section,
  raw,
  saved,
  limit,
  label,
  icon,
}: {
  recordId?: string;
  section: FormattedSection;
  raw: ProfileRow[];
  saved: ProfileRow[];
  limit: number;
  label: string;
  icon?: ReactNode;
}) {
  const [formatted, setFormatted] = useState<ProfileRow[]>([]);
  const shouldFormat = !!recordId && !saved.length && raw.length > 0;
  useEffect(() => {
    if (!recordId || !shouldFormat) return;
    let active = true;
    void api(`/candidate-records/${encodeURIComponent(recordId)}/format-section`, "POST", { section })
      .then((result) => {
        if (active) setFormatted(profileRows(result?.items));
      })
      .catch(() => {}); // Keep the saved source text visible when formatting is unavailable.
    return () => { active = false; };
  }, [recordId, section, shouldFormat]);

  return <ProfileRows rows={saved.length ? saved : formatted.length ? formatted : raw} limit={limit} label={label} icon={icon} groupByCompany={section === "experience"} />;
}

export function CandidateSidebarProfile({
  data: savedData,
  recordId,
  resume,
}: {
  data: ProfileData;
  recordId?: string;
  resume?: ReactNode;
}) {
  const [retained, setRetained] = useState<{ recordId: string; details: ProfileData }>();
  const [contactOpen, setContactOpen] = useState(false);
  const needsRetainedDetails = !savedData.profileSections &&
    (savedData.source === "linkedin" || /^(?:https?:\/\/)(?:[a-z0-9-]+\.)*linkedin\.com\//i.test(candidateProfileUrl(savedData)));
  useEffect(() => {
    if (!recordId || !needsRetainedDetails) return;
    let active = true;
    void api(`/candidate-records/${encodeURIComponent(recordId)}/profile-details`)
      .then(({ details }) => {
        if (active && details) setRetained({ recordId, details });
      })
      .catch(() => {}); // Keep the saved profile visible if the original provider run has expired.
    return () => { active = false; };
  }, [recordId, needsRetainedDetails]);
  const data = retained?.recordId === recordId ? { ...retained?.details, ...savedData } : savedData;
  const skillsId = useId();
  const contactId = useId();
  const name = profileText(data.name) || profileText(data.title) || "Candidate";
  const headline = profileText(data.headline) || profileText(data.role) ||
    (profileText(data.title) !== name ? profileText(data.title) : "");
  const location = candidateProfileLocation(data);
  const sourceUrl = candidateProfileUrl(data);
  const coverUrl = safeImageUrl(profileText(data.coverPhotoUrl)) || safeImageUrl(profileText(data.coverPhoto));
  const email = profileText(data.email);
  const phone = profileText(data.phone).replace(/[\s().-]/g, "");
  const emailHref = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? `mailto:${encodeURIComponent(email).replace("%40", "@")}` : "";
  const phoneHref = /^\+?\d{7,15}$/.test(phone) ? `tel:${phone}` : "";
  const skills = [...new Set((Array.isArray(data.skills) ? data.skills : profileText(data.skills).split(/[,|•·;\n]+/))
    .map(profileText).filter(Boolean))];
  const profileSections = data.profileSections as Record<string, unknown> | undefined;
  const skillDetails = profileRows(profileSections?.skills);
  const skillRows = skillDetails.length ? skillDetails : skills.map((title) => ({ title }));
  const evidence = Array.isArray(data.evidence) ? data.evidence : [];
  const sectionRows = (...names: string[]) => profileRows(
    evidence.filter((item) => names.includes(profileText(item?.section).toLowerCase())).map((item) => item.text),
  );
  const sectionOrField = (section: string, field: unknown) => {
    const rows = sectionRows(section);
    return rows.length ? rows : profileRows(field);
  };

  const rawAbout = sectionOrField("about", data.about);
  const about = profileText(data.about) || rawAbout.map((row) => row.title).join("\n\n") || profileText(data.summary);
  const formattedAbout = profileRows(data.formattedAbout);
  const formattedExperience = profileRows(data.formattedExperience);
  const experience = profileRows(profileSections?.experience);
  const educationRows = profileRows(profileSections?.education ?? data.formattedEducation);
  const currentRoles = experience.filter((role) => role.current);
  const currentRole = currentRoles[0] ?? experience[0];
  const company = profileText(data.company) || profileText(data.currentCompany) || currentRole?.subtitle?.split("·")[0]?.trim() ||
    formattedExperience[0]?.subtitle?.split("·")[0]?.trim() || "";
  const extraCurrentCount = Math.max(0, currentRoles.length - 1);
  const school = educationRows[0]?.title || "";
  const affiliation = [
    company ? (extraCurrentCount > 0 ? `${company} · + ${extraCurrentCount} more` : company) : "",
    school,
  ].filter(Boolean).join(" · ");
  const audience = [
    Number.isFinite(data.followers) && typeof data.followers === "number" ? `${data.followers.toLocaleString()} followers` : "",
    Number.isFinite(data.connections) && typeof data.connections === "number" ? `${data.connections.toLocaleString()} connections` : "",
  ].filter(Boolean).join(" · ");
  const workSections = [
    { section: "experience", title: "Experience", label: "roles", limit: 5, raw: sectionOrField("experience", data.experience), saved: formattedExperience, icon: <Briefcase size={22} /> },
    { section: "projects", title: "Projects", label: "projects", limit: 3, raw: sectionOrField("projects", data.projects), saved: profileRows(data.formattedProjects) },
    { section: "education", title: "Education", label: "educations", limit: 2, raw: sectionOrField("education", data.education), saved: profileRows(data.formattedEducation), icon: <GraduationCap size={22} /> },
  ] as const;
  const certifications = sectionRows("licenses & certifications", "licenses and certifications", "certifications");
  const extraSections = [
    { title: "Licenses & certifications", label: "licenses and certifications", limit: 2, rows: profileRows(profileSections?.certifications ?? data.certifications), icon: <Certificate size={22} /> },
    { title: "Courses", label: "courses", limit: 5, rows: sectionOrField("courses", profileSections?.courses ?? data.courses) },
    { title: "Languages", label: "languages", limit: 5, rows: sectionOrField("languages", data.languages) },
    { title: "Volunteering", label: "roles", limit: 3, rows: profileRows(profileSections?.volunteering) },
    { title: "Recommendations", label: "recommendations", limit: 3, rows: profileRows(profileSections?.receivedRecommendations) },
    { title: "Publications", label: "publications", limit: 3, rows: profileRows(profileSections?.publications) },
    { title: "Patents", label: "patents", limit: 3, rows: profileRows(profileSections?.patents) },
    { title: "Honors & awards", label: "honors and awards", limit: 3, rows: profileRows(profileSections?.honorsAndAwards) },
    { title: "Causes", label: "causes", limit: 5, rows: profileRows(profileSections?.causes) },
  ];
  if (!extraSections[0].rows.length) extraSections[0].rows = certifications;

  return (
    <div className="li-profile-stack">
      <section className="li-card li-hero-card" aria-label="Profile overview">
        <ProfileImage key={coverUrl} url={coverUrl} className="li-cover-banner" fallback={<div className="li-cover-banner is-default" aria-hidden="true" />} />
        <div className="li-hero-body">
          <div className="li-avatar-ring">
            <PersonInitialsAvatar
              key={profileText(data.photoUrl)}
              name={name}
              photoUrl={profileText(data.photoUrl)}
              openToWork={data.openToWork === true || data.openToWork === "true"}
              className="li-hero-avatar"
            />
          </div>
          <div className="li-hero-grid">
            <div className="li-hero-info">
              <h2 className="li-hero-name">{name} {data.verified === true && <SealCheck size={18} aria-label="Verified LinkedIn profile" />}</h2>
              {headline && <p className="li-hero-headline">{headline}</p>}
              {affiliation && <p className="li-hero-meta">{affiliation}</p>}
              {(location || emailHref || phoneHref) && (
                <p className="li-hero-meta">
                  {location}{location && (emailHref || phoneHref) && " · "}
                  {(emailHref || phoneHref) && (
                    <button type="button" className="li-text-action li-contact-toggle" aria-expanded={contactOpen} aria-controls={contactId} onClick={() => setContactOpen(!contactOpen)}>
                      Contact info
                    </button>
                  )}
                </p>
              )}
              {audience && <p className="li-hero-meta">{audience}</p>}
            </div>
          </div>
          {(emailHref || phoneHref || sourceUrl) && (
            <div className="li-hero-actions">
              {emailHref && <a className="li-btn-primary" href={emailHref}><PaperPlaneTilt size={16} aria-hidden="true" /> Message</a>}
              {phoneHref && <a className="li-btn-secondary" href={phoneHref}><Phone size={16} aria-hidden="true" /> Call</a>}
              {sourceUrl && (
                <a className={emailHref ? "li-btn-tertiary" : "li-btn-primary"} href={sourceUrl} target="_blank" rel="noreferrer">
                  {/^https?:\/\/(?:[a-z0-9-]+\.)*linkedin\.com\//i.test(sourceUrl) ? "LinkedIn profile" : "Source profile"}
                  <ArrowSquareOut size={16} aria-hidden="true" />
                </a>
              )}
            </div>
          )}
          {(emailHref || phoneHref) && (
            <dl className="li-contact-details" id={contactId} hidden={!contactOpen}>
              {emailHref && <div><dt>Email</dt><dd><a href={emailHref}>{email}</a></dd></div>}
              {phoneHref && <div><dt>Phone</dt><dd><a href={phoneHref}>{profileText(data.phone)}</a></dd></div>}
            </dl>
          )}
        </div>
      </section>

      {(about || formattedAbout.length > 0) && (
        <ProfileCard title="About">
          {about
            ? <div className="li-about-copy"><AboutCopy text={about} /></div>
            : <ProfileRows rows={formattedAbout} limit={1} label="sections" />}
        </ProfileCard>
      )}
      {workSections.map((section) => {
        const rows = profileRows(profileSections?.[section.section]);
        return { ...section, saved: rows.length ? rows : section.saved };
      }).filter(({ raw, saved }) => raw.length || saved.length).map(({ title, ...section }) => (
        <ProfileCard key={section.section} title={title}>
          <FormattedProfileRows recordId={recordId} {...section} />
        </ProfileCard>
      ))}
      {skillRows.length > 0 && (
        <div id={skillsId} className="li-section-anchor">
          <ProfileCard title={`Skills (${skillRows.length})`}>
            <ProfileRows rows={skillRows} limit={2} label="skills" />
          </ProfileCard>
        </div>
      )}
      {extraSections.filter(({ rows }) => rows.length).map(({ title, ...section }) => (
        <ProfileCard key={title} title={title === "Languages" ? `Languages (${section.rows.length})` : title}><ProfileRows {...section} /></ProfileCard>
      ))}
      {resume && <ProfileCard title="Résumé"><div className="li-resume-content">{resume}</div></ProfileCard>}
    </div>
  );
}
