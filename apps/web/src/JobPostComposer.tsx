import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import {
  ArrowsOut,
  ArrowRight,
  ArrowUpRight,
  CheckCircle,
  Copy,
  Desktop,
  DeviceMobile,
  MapPin,
  Warning,
  X,
} from "@phosphor-icons/react";
import { api } from "./api";
import {
  AgentAvatar,
  LinkedInIcon,
  MyCareersFutureIcon,
} from "./AgentAvatar";
import "./job-post-composer.css";

type Platform = "MyCareersFuture" | "LinkedIn";
type Job = {
  id?: string;
  kind?: string;
  data?: {
    title?: string;
    company?: string;
    sourceUrl?: string;
    vacancyConfirmed?: boolean;
    removedByRecruiter?: boolean;
    retiredDiscoveryProvider?: boolean;
  };
};
type SourceDraft = {
  title: string;
  location: string;
  employment: string;
  body: string;
  serviceAgreed: boolean;
  applicationUrl: string;
  publicLinkConfigured: boolean;
  preparedByAgent?: boolean;
};

const empty = {
  title: "",
  company: "",
  advertiser: "",
  location: "",
  workplace: "",
  employment: "",
  seniority: "",
  summary: "",
  responsibilities: "",
  required: "",
  preferred: "",
  skills: "",
  salaryMin: "",
  salaryMax: "",
  address: "",
  category: "",
  experience: "",
  closing: "",
  jobFunction: "",
  industry: "",
};
type Draft = typeof empty;
type Field = keyof Draft;
type FieldConfig = [
  Field,
  string,
  ("multiline" | "number" | "date" | string[])?,
];

const jobFields: FieldConfig[] = [
  ["title", "Job title"],
  ["company", "Hiring company"],
  ["advertiser", "Advertising company (if different)"],
  ["location", "Location"],
  ["workplace", "Workplace type", ["On-site", "Hybrid", "Remote"]],
  ["employment", "Employment type"],
  ["seniority", "Seniority"],
];
const descriptionFields: FieldConfig[] = [
  ["summary", "Role summary", "multiline"],
  ["responsibilities", "Responsibilities", "multiline"],
  ["required", "Required qualifications", "multiline"],
  ["preferred", "Preferred qualifications", "multiline"],
  ["skills", "Skills (comma-separated)"],
];
const platformFields: Record<Platform, FieldConfig[]> = {
  MyCareersFuture: [
    ["salaryMin", "Minimum monthly salary (SGD)", "number"],
    ["salaryMax", "Maximum monthly salary (SGD)", "number"],
    ["address", "Workplace address"],
    ["category", "Job category"],
    ["experience", "Minimum experience (years)", "number"],
    ["closing", "Closing date", "date"],
  ],
  LinkedIn: [
    ["jobFunction", "Job function"],
    ["industry", "Industry"],
  ],
};
const platforms: Platform[] = ["MyCareersFuture", "LinkedIn"];
const bodyLimit = 5000;
const currency = new Intl.NumberFormat("en-SG", { maximumFractionDigits: 2 });

function startDraft(source: SourceDraft, job: Job): Draft {
  const parts = (source.body || "").trim().split(/\r?\n\s*\r?\n/);
  const requirements = parts.find((part) =>
    /^what you[’']ll bring\r?\n/i.test(part),
  );
  return {
    ...empty,
    title: source.title || job.data?.title || "",
    company: job.data?.company || "",
    location: source.location || "",
    employment: (source.employment || "")
      .replace(/^full[ _-]time$/i, "Full-time")
      .replace(/^part[ _-]time$/i, "Part-time"),
    summary: parts
      .filter(
        (part) =>
          part !== requirements &&
          !/^employment type\s*•/i.test(part) &&
          !/^Interested\? Apply with your resume\. Our recruitment team will review your application\.$/i.test(
            part,
          ),
      )
      .join("\n\n"),
    required: requirements
      ? requirements
          .split(/\r?\n/)
          .slice(1)
          .map((line) => line.replace(/^\s*•\s*/, ""))
          .join("\n")
      : "",
  };
}

function readDraft(key: string, initial: Draft): Draft {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    if (saved && typeof saved === "object") {
      for (const field of Object.keys(initial) as Field[]) {
        if (typeof saved[field] === "string") initial[field] = saved[field];
      }
    }
  } catch {
    /* The source draft is also usable when browser storage is unavailable. */
  }
  return initial;
}

function lines(value: string) {
  return value
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[•*-]\s+|\d+[.)]\s+)/, "").trim())
    .filter(Boolean);
}

function salary(draft: Draft) {
  const min = Number(draft.salaryMin),
    max = Number(draft.salaryMax);
  return min > 0 && max >= min
    ? `SGD ${currency.format(min)}–${currency.format(max)} per month`
    : "";
}

function closingDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
    ? new Intl.DateTimeFormat("en-SG", {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(new Date(date))
    : "";
}

function postSections(draft: Draft, platform: Platform) {
  const mcf = platform === "MyCareersFuture";
  const location = mcf
    ? [draft.address.trim(), draft.location.trim()].filter(Boolean).join(" · ")
    : draft.location.trim();
  const facts = [
    draft.employment,
    draft.workplace,
    draft.seniority,
    ...(mcf
      ? [
          draft.experience
            ? `${draft.experience} ${draft.experience === "1" ? "year" : "years"} of experience`
            : "",
          draft.category,
        ]
      : [draft.jobFunction, draft.industry]),
  ]
    .map((value) => value.trim())
    .filter(Boolean);
  const lists = (
    [
      [mcf ? "Responsibilities" : "What you’ll do", draft.responsibilities],
      ["Required qualifications", draft.required],
      ["Preferred qualifications", draft.preferred],
    ] as const
  )
    .map(([heading, value]) => ({ heading, items: lines(value) }))
    .filter(({ items }) => items.length);
  const closing = mcf ? closingDate(draft.closing) : "";
  return {
    mcf,
    heading: mcf ? "Roles & responsibilities" : "About the job",
    location,
    facts,
    lists,
    closing,
    salary: mcf ? salary(draft) : "",
    skills: draft.skills
      .split(/[,\n]/)
      .map((skill) => skill.trim())
      .filter(Boolean),
  };
}

function postingText(draft: Draft, platform: Platform) {
  const post = postSections(draft, platform);
  return [
    draft.title.trim(),
    [
      draft.company.trim(),
      draft.advertiser.trim() &&
      draft.advertiser.trim() !== draft.company.trim()
        ? `Advertised by ${draft.advertiser.trim()}`
        : "",
    ]
      .filter(Boolean)
      .join(" · "),
    post.salary,
    [post.location, ...post.facts].filter(Boolean).join(" · "),
    post.closing && `Closes ${post.closing}`,
    draft.summary.trim() && `${post.heading}\n${draft.summary.trim()}`,
    ...post.lists.map(
      ({ heading, items }) =>
        `${heading}\n${items.map((item) => `• ${item}`).join("\n")}`,
    ),
    post.skills.length && `Skills\n${post.skills.join(", ")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function Listing({
  draft,
  platform,
  mobile,
}: {
  draft: Draft;
  platform: Platform;
  mobile: boolean;
}) {
  const post = postSections(draft, platform);
  const company = draft.company.trim();
  const advertiser = draft.advertiser.trim();
  const identity = company || advertiser;
  return (
    <div className={`jp-frame${mobile ? " jp-frame-mobile" : ""}`}>
      <article
        className={`jp-listing${post.mcf ? " jp-listing-mcf" : ""}`}
        aria-label={`${platform} candidate preview`}
      >
        <header className="jp-listing-hero">
          {identity && (
            <div className="jp-identity">
              {!post.mcf && (
                <span aria-hidden="true">
                  {identity.slice(0, 1).toUpperCase()}
                </span>
              )}
              {identity}
            </div>
          )}
          <h3>{draft.title.trim() || "Untitled job"}</h3>
          {advertiser && company && advertiser !== company && (
            <p className="jp-advertiser">Advertised by {advertiser}</p>
          )}
          {post.salary && <p className="jp-salary">{post.salary}</p>}
          {(post.location || post.facts.length > 0) && (
            <ul className="jp-facts">
              {post.location && (
                <li>
                  <MapPin aria-hidden="true" />
                  {post.location}
                </li>
              )}
              {post.facts.map((fact, index) => (
                <li key={index}>{fact}</li>
              ))}
            </ul>
          )}
          {post.closing && (
            <p className="jp-advertiser">Closes {post.closing}</p>
          )}
        </header>
        <div className="jp-listing-content">
          <h4>{post.heading}</h4>
          {draft.summary.trim() && (
            <p className="jp-summary">{draft.summary.trim()}</p>
          )}
          {post.lists.map(({ heading, items }) => (
            <div key={heading}>
              <h5>{heading}</h5>
              <ul>
                {items.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
          {post.skills.length > 0 && (
            <div>
              <h5>Skills</h5>
              <ul className="jp-skills">
                {post.skills.map((skill, index) => (
                  <li key={index}>{skill}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </article>
    </div>
  );
}

function FieldSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="jp-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function safeSource(url?: string) {
  try {
    const source = new URL(url || "");
    return /^(https?):$/.test(source.protocol) ? source.href : "";
  } catch {
    return "";
  }
}

export function JobPostComposer({
  records,
  accountId,
  onSaved,
  onReviews,
}: {
  records: Job[];
  accountId: string;
  onSaved: () => Promise<unknown>;
  onReviews: () => void;
}) {
  const [selection, setSelection] = useState("");
  const jobs = records.filter(
    (row) =>
      row.kind === "job" &&
      row.id &&
      row.data?.vacancyConfirmed === true &&
      !row.data.removedByRecruiter &&
      !row.data.retiredDiscoveryProvider,
  );
  const job = jobs.find(({ id }) => id === selection) || jobs[0];
  if (!job?.id)
    return (
      <section className="panel">
        <p>Confirm a job in the Jobs tab to prepare a recruitment post.</p>
      </section>
    );
  return (
    <Composer
      key={`${accountId}/${job.id}`}
      job={job}
      accountId={accountId}
      onSaved={onSaved}
      onReviews={onReviews}
      picker={
        <label className="jp-field">
          <span>Confirmed job</span>
          <select
            value={job.id}
            onChange={(event) => setSelection(event.target.value)}
          >
            {jobs.map(({ id, data }) => (
              <option key={id} value={id}>
                {[data?.title || "Untitled job", data?.company]
                  .filter(Boolean)
                  .join(" · ")}
              </option>
            ))}
          </select>
        </label>
      }
    />
  );
}

function Composer({
  job,
  accountId,
  onSaved,
  onReviews,
  picker,
}: {
  job: Job;
  accountId: string;
  onSaved: () => Promise<unknown>;
  onReviews: () => void;
  picker: ReactNode;
}) {
  const [source, setSource] = useState<SourceDraft>();
  const [draft, setDraft] = useState<Draft>(empty);
  const [platform, setPlatform] = useState<Platform>("MyCareersFuture");
  const [mobile, setMobile] = useState(false);
  const [pane, setPane] = useState<"Editor" | "Preview">("Editor");
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState<Partial<Record<Platform, Draft>>>(
    {},
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const path = `/jobs/${encodeURIComponent(job.id || "")}`;
  const localKey = `talentor:job-post:v1:${encodeURIComponent(accountId)}:${job.id}`;
  const sourceUrl = safeSource(job.data?.sourceUrl);

  useEffect(() => {
    let active = true;
    api(`${path}/post-preview`)
      .then((result: SourceDraft) => {
        if (!active) return;
        setDraft(readDraft(localKey, startDraft(result, job)));
        setSource(result);
      })
      .catch((failure: Error) => {
        if (active) setError(failure.message);
      });
    return () => {
      active = false;
    };
  }, [path, retry, localKey]);

  const post = postingText(draft, platform);
  const hasContent = [
    draft.summary,
    draft.responsibilities,
    draft.required,
    draft.preferred,
  ].some((value) => value.trim());
  const saved = submitted[platform] === draft;
  const canSave =
    !!source?.serviceAgreed &&
    !!draft.title.trim() &&
    hasContent &&
    post.length <= bodyLimit &&
    !busy &&
    !saved;
  const issues: [Field, string][] = [];
  if (!draft.title.trim()) issues.push(["title", "Add a job title"]);
  if (!draft.company.trim()) issues.push(["company", "Add the hiring company"]);
  if (!draft.location.trim()) issues.push(["location", "Add the job location"]);
  if (!draft.summary.trim()) issues.push(["summary", "Add a role summary"]);
  if (!draft.responsibilities.trim())
    issues.push(["responsibilities", "Add the job responsibilities"]);
  if (platform === "MyCareersFuture") {
    if (!salary(draft))
      issues.push([
        "salaryMin",
        draft.salaryMin && draft.salaryMax
          ? "Check the monthly salary range"
          : "Add the monthly salary range",
      ]);
    if (!draft.address.trim())
      issues.push(["address", "Add the workplace address"]);
  } else if (!draft.workplace)
    issues.push(["workplace", "Select the workplace type"]);

  function edit(field: Field, value: string) {
    const next = { ...draft, [field]: value };
    setDraft(next);
    setStatus("");
    try {
      localStorage.setItem(localKey, JSON.stringify(next));
    } catch {
      /* Keep editing in memory. */
    }
  }

  function goToField(field: Field) {
    setPane("Editor");
    requestAnimationFrame(() =>
      document.getElementById(`jp-${field}`)?.focus(),
    );
  }

  async function copy() {
    setError("");
    setStatus("");
    try {
      await navigator.clipboard.writeText(
        source?.publicLinkConfigured
          ? `${post}\n\nApply: ${source.applicationUrl}`
          : post,
      );
      setStatus(`${platform} draft copied.`);
    } catch {
      setError(
        "Clipboard unavailable. Select the text in the preview to copy it.",
      );
    }
  }

  async function save() {
    if (!canSave) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await api(`${path}/draft`, "POST", {
        kind: "recruitment_post",
        body: post,
      });
      setSubmitted((previous) => ({ ...previous, [platform]: draft }));
      setStatus("Draft saved to Recruitment reviews.");
      void onSaved().catch(() => {});
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function fields(config: FieldConfig[]) {
    return (
      <div className="jp-fields">
        {config.map(([field, label, format]) => {
          const props = {
            id: `jp-${field}`,
            value: draft[field],
            onChange: (
              event: ChangeEvent<
                HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
              >,
            ) => edit(field, event.target.value),
          };
          return (
            <label
              className={`jp-field${format === "multiline" || field === "skills" ? " jp-field-wide" : ""}`}
              key={field}
            >
              <span>{label}</span>
              {format === "multiline" ? (
                <textarea
                  {...props}
                  rows={field === "summary" ? 4 : 3}
                  maxLength={bodyLimit}
                  placeholder={
                    field !== "summary" ? "One item per line" : undefined
                  }
                />
              ) : Array.isArray(format) ? (
                <select {...props}>
                  <option value="">Select workplace type</option>
                  {format.map((option) => (
                    <option key={option}>{option}</option>
                  ))}
                </select>
              ) : (
                <input
                  {...props}
                  type={format || "text"}
                  min={format === "number" ? 0 : undefined}
                  step={format === "number" ? "any" : undefined}
                  maxLength={field === "skills" ? 600 : 250}
                />
              )}
            </label>
          );
        })}
      </div>
    );
  }

  return (
    <section className="panel jp-workspace" aria-label="Job post composer">
      <div className="jp-toolbar">
        <div className="jp-job-select">
          {picker}
          {sourceUrl && (
            <a
              className="secondary jp-control"
              href={sourceUrl}
              target="_blank"
              rel="noreferrer"
            >
              View source job <ArrowUpRight aria-hidden="true" />
            </a>
          )}
        </div>
        {source && (
          <div className="jp-save">
            {source.preparedByAgent && (
              <span className="jp-draft-agent-badge" title="Starting draft prepared by Content Synthesis Engine">
                <AgentAvatar agent="drafting" size={22} />
                <span>Agent-prepared draft</span>
              </span>
            )}
            <span className="jp-draft-state" data-saved={saved}>
              {saved ? "Saved for review" : "Draft"}
            </span>
            <button
              type="button"
              className="primary jp-control"
              disabled={!canSave}
              onClick={() => void save()}
            >
              {busy ? "Saving…" : "Save draft for review"}
            </button>
          </div>
        )}
      </div>
      {!source ? (
        <div className="jp-feedback">
          <p role={error ? "alert" : "status"}>
            {error || "Loading job draft…"}
          </p>
          {error && (
            <button
              className="secondary"
              type="button"
              onClick={() => {
                setError("");
                setRetry((value) => value + 1);
              }}
            >
              Retry
            </button>
          )}
        </div>
      ) : (
        <>
          {(!source.serviceAgreed ||
            error ||
            status ||
            post.length > bodyLimit) && (
            <div className="jp-feedback">
              {!source.serviceAgreed && (
                <p>
                  Record the service agreement on the confirmed job to save or
                  copy this draft.
                </p>
              )}
              {post.length > bodyLimit && (
                <p role="status">
                  Shorten the {platform} draft to {bodyLimit.toLocaleString()}{" "}
                  characters to save it for review.
                </p>
              )}
              {error && <p role="alert">{error}</p>}
              {status && (
                <p role="status">
                  {status}{" "}
                  {saved && (
                    <button
                      className="jp-link"
                      type="button"
                      onClick={onReviews}
                    >
                      Open recruitment reviews
                    </button>
                  )}
                </p>
              )}
            </div>
          )}
          <div
            className="jp-switch jp-pane-switch"
            role="group"
            aria-label="Job post view"
          >
            <button
              type="button"
              aria-pressed={pane === "Editor"}
              onClick={() => setPane("Editor")}
            >
              Edit
            </button>
            <button
              type="button"
              aria-pressed={pane === "Preview"}
              onClick={() => setPane("Preview")}
            >
              Preview
            </button>
          </div>
          <div className="jp-layout" data-pane={pane}>
            <div className="jp-editor">
              <FieldSection title="Job details">
                {fields(jobFields)}
              </FieldSection>
              <FieldSection title="Description">
                {fields(descriptionFields)}
              </FieldSection>
              <FieldSection title="Platform details">
                {platforms.map((name) => (
                  <div className="jp-platform-fields" key={name}>
                    <h3 className="jp-platform-heading">
                      {name === "LinkedIn" ? (
                        <LinkedInIcon size={15} />
                      ) : (
                        <MyCareersFutureIcon size={15} />
                      )}
                      {name === "LinkedIn" ? "LinkedIn Jobs" : name}
                    </h3>
                    {fields(platformFields[name])}
                  </div>
                ))}
              </FieldSection>
            </div>
            <aside className="jp-preview" aria-label="Live candidate preview">
              <header className="jp-preview-top">
                <span>Live preview</span>
                <button
                  type="button"
                  className="secondary jp-control"
                  onClick={() => dialog.current?.showModal()}
                >
                  <ArrowsOut aria-hidden="true" /> Expand preview
                </button>
              </header>
              <div className="jp-preview-controls">
                <div
                  className="jp-switch jp-platform-switch"
                  role="group"
                  aria-label="Preview platform"
                >
                  {platforms.map((name) => (
                    <button
                      type="button"
                      key={name}
                      aria-pressed={platform === name}
                      onClick={() => {
                        setStatus("");
                        setPlatform(name);
                      }}
                    >
                      {name === "LinkedIn" ? (
                        <LinkedInIcon size={14} />
                      ) : (
                        <MyCareersFutureIcon size={14} />
                      )}
                      {name}
                    </button>
                  ))}
                </div>
                <div
                  className="jp-switch jp-device-switch"
                  role="group"
                  aria-label="Preview viewport"
                >
                  <button
                    type="button"
                    aria-pressed={!mobile}
                    onClick={() => setMobile(false)}
                  >
                    <Desktop aria-hidden="true" /> Desktop
                  </button>
                  <button
                    type="button"
                    aria-pressed={mobile}
                    onClick={() => setMobile(true)}
                  >
                    <DeviceMobile aria-hidden="true" /> Mobile
                  </button>
                </div>
              </div>
              <Listing draft={draft} platform={platform} mobile={mobile} />
              <section className="jp-checklist" aria-label="Review checklist">
                <header>
                  <h2>Review checklist</h2>
                  {issues.length > 0 && (
                    <span aria-label={`${issues.length} items to review`}>
                      {issues.length}
                    </span>
                  )}
                </header>
                {issues.length > 0 ? (
                  <ul>
                    {issues.map(([field, label]) => (
                      <li key={field}>
                        <button type="button" onClick={() => goToField(field)}>
                          <Warning aria-hidden="true" />
                          {label}
                          <ArrowRight aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>
                    <CheckCircle aria-hidden="true" /> Draft details complete
                  </p>
                )}
                <footer>
                  <span className="jp-format-tag">
                    {platform === "LinkedIn" ? (
                      <LinkedInIcon size={14} />
                    ) : (
                      <MyCareersFutureIcon size={14} />
                    )}
                    {platform} format
                  </span>
                  <button
                    type="button"
                    className="secondary jp-control"
                    disabled={
                      !source.serviceAgreed ||
                      !draft.title.trim() ||
                      !hasContent
                    }
                    onClick={() => void copy()}
                  >
                    <Copy aria-hidden="true" /> Copy for posting
                  </button>
                </footer>
              </section>
            </aside>
          </div>
          <div className="jp-mobile-save">
            {saved ? (
              <button
                className="primary jp-control"
                type="button"
                onClick={onReviews}
              >
                Open recruitment reviews
              </button>
            ) : (
              <button
                className="primary jp-control"
                type="button"
                disabled={!canSave}
                onClick={() => void save()}
              >
                {busy ? "Saving…" : "Save draft for review"}
              </button>
            )}
          </div>
          <dialog
            className="jp-dialog"
            ref={dialog}
            aria-labelledby="jp-expanded-heading"
          >
            <header>
              <h2 id="jp-expanded-heading">{platform} preview</h2>
              <button
                type="button"
                className="secondary jp-control"
                aria-label="Close preview"
                onClick={() => dialog.current?.close()}
              >
                <X aria-hidden="true" />
              </button>
            </header>
            <Listing draft={draft} platform={platform} mobile={mobile} />
          </dialog>
        </>
      )}
    </section>
  );
}
