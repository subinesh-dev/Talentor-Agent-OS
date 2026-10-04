import { apiUrl } from "./api";
import React, { useEffect, useRef, useState } from "react";
import {
  Plus,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  UsersThree,
  Briefcase,
  FileText,
  X,
} from "@phosphor-icons/react";
import { ThemeControl } from "./theme";
import { ExecutiveDiscoveryBox } from "./ExecutiveDiscoveryBox";
import "./search.css";
type Row = Record<string, any>;
type Api = (p: string, m?: string, b?: unknown) => Promise<any>;
const nice = (v: string) =>
  v.replaceAll("_", " ").replace(/^./, (s) => s.toUpperCase());
const stages = [
  "prospect",
  "longlist",
  "screening",
  "shortlist",
  "interview",
  "offer",
  "placed",
  "withdrawn",
  "not_progressing",
];
function Pill({ value }: { value: string }) {
  return <span className={"badge " + value}>{nice(value)}</span>;
}
function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="empty">
      <FileText size={28} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const old = document.activeElement as HTMLElement;
    ref.current
      ?.querySelector<HTMLElement>("input,button,textarea,select")
      ?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        const nodes = Array.from(
            ref.current?.querySelectorAll<HTMLElement>(
              "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]",
            ) || [],
          ),
          first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
      old?.focus();
    };
  }, []);
  return (
    <div className="modal-backdrop" onClick={close}>
      <section
        ref={ref}
        className="modal search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2>{title}</h2>
          <button
            className="icon-button"
            aria-label="Close dialog"
            onClick={close}
          >
            <X size={22} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
function ActionForm({
  children,
  submit,
  label = "Save",
  close,
}: {
  children: React.ReactNode;
  submit: (f: FormData) => Promise<void>;
  label?: string;
  close?: () => void;
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await submit(new FormData(e.currentTarget));
          close?.();
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <button className="primary" disabled={busy}>
        {busy ? "Saving…" : label}
        <ArrowRight size={17} />
      </button>
    </form>
  );
}
const val = (f: FormData, k: string) => String(f.get(k) || "");
function Input({
  name,
  title,
  value = "",
  required = false,
  area = false,
  type = "text",
  min = 0,
  readOnly = false,
}: {
  name: string;
  title: string;
  value?: any;
  required?: boolean;
  area?: boolean;
  type?: string;
  min?: number;
  readOnly?: boolean;
}) {
  return (
    <label>
      {title}
      {area ? (
        <textarea
          name={name}
          defaultValue={value}
          rows={3}
          minLength={min}
          maxLength={6000}
          required={required}
        />
      ) : (
        <input
          name={name}
          defaultValue={value}
          type={type}
          minLength={min}
          maxLength={4000}
          required={required}
          readOnly={readOnly}
        />
      )}
    </label>
  );
}
function BriefForm({
  api,
  options,
  user,
  mandate,
  saved,
  close,
}: {
  api: Api;
  options: Row;
  user: Row;
  mandate?: Row;
  saved: (id?: string) => Promise<void>;
  close: () => void;
}) {
  const m = mandate || {};
  return (
    <ActionForm
      close={close}
      label={mandate ? "Save brief" : "Create mandate"}
      submit={async (f) => {
        const competencies = val(f, "competencies")
          .split("\n")
          .filter((l) => l.trim())
          .map((l, index) => {
            const [title, description = "", weight = "1"] = l
              .split("|")
              .map((v) => v.trim());
            return {
              id: m.competencies?.[index]?.id || "criterion-" + (index + 1),
              title,
              description,
              weight: Number(weight),
            };
          });
        const body = {
          title: val(f, "title"),
          client_id: val(f, "client_id"),
          search_type: val(f, "search_type"),
          business_objectives: val(f, "business_objectives"),
          success_criteria: val(f, "success_criteria"),
          compensation: val(f, "compensation"),
          confidentiality: val(f, "confidentiality"),
          owner_id: val(f, "owner_id"),
          status: val(f, "status"),
          competencies,
          ...(mandate ? { version: m.version } : {}),
        };
        const r = await api(
          "/search/mandates" + (mandate ? "/" + m.id : ""),
          mandate ? "PATCH" : "POST",
          body,
        );
        await saved(r.id || m.id);
      }}
    >
      <div className="search-form-grid">
        <Input
          name="title"
          title="Mandate title"
          value={m.title}
          required
          min={3}
        />
        <label>
          Client
          <select
            name="client_id"
            defaultValue={m.client_id || ""}
            required
            disabled={!!mandate}
          >
            {!mandate && <option value="">Choose a client</option>}
            {options.clients.map((c: Row) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {mandate && (
            <input type="hidden" name="client_id" value={m.client_id} />
          )}
        </label>
        <label>
          Search type
          <select
            name="search_type"
            defaultValue={m.search_type || "professional"}
          >
            <option value="executive">Executive search</option>
            <option value="professional">Professional search</option>
            <option value="standard">Standard recruitment</option>
          </select>
        </label>
        <label>
          Confidentiality
          <select
            name="confidentiality"
            defaultValue={m.confidentiality || "confidential"}
          >
            <option value="confidential">
              Confidential — assigned team only
            </option>
            <option value="standard">Standard — assigned team only</option>
          </select>
        </label>
        <label>
          Mandate owner
          <select name="owner_id" defaultValue={m.owner_id || user.id} required>
            {options.users
              .filter((u: Row) => u.role !== "client")
              .map((u: Row) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Status
          <select name="status" defaultValue={m.status || "briefing"}>
            {["briefing", "active", "on_hold", "completed", "cancelled"].map(
              (v) => (
                <option key={v} value={v}>
                  {nice(v)}
                </option>
              ),
            )}
          </select>
        </label>
      </div>
      <Input
        name="business_objectives"
        title="Business objectives"
        value={m.business_objectives}
        area
        required
        min={10}
      />
      <Input
        name="success_criteria"
        title="Success criteria"
        value={m.success_criteria}
        area
        required
        min={10}
      />
      <Input
        name="compensation"
        title="Compensation and package"
        value={m.compensation}
      />
      <Input
        name="competencies"
        title="Assessment criteria — one per line: title | description | weight (1–5)"
        area
        required
        value={
          m.competencies
            ?.map(
              (c: Row) => c.title + " | " + c.description + " | " + c.weight,
            )
            .join("\n") || ""
        }
      />
      <p className="muted">
        No public vacancy URL is required for a private search. The assessment
        rubric locks after the first scorecard to keep comparisons consistent.
      </p>
    </ActionForm>
  );
}
export function SearchWorkspace({
  api,
  user,
  navigate,
}: {
  api: Api;
  user: Row;
  navigate: (p: string) => void;
}) {
  const [list, setList] = useState<Row[]>([]),
    [options, setOptions] = useState<Row | null>(null),
    [detail, setDetail] = useState<Row | null>(null),
    [selected, setSelected] = useState(""),
    [tab, setTab] = useState("Brief"),
    [dialog, setDialog] = useState(""),
    [item, setItem] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const load = async (id = selected) => {
    const [l, o] = await Promise.all([
      api("/search/mandates"),
      api("/search/options"),
    ]);
    setList(l);
    setOptions(o);
    if (id) {
      setSelected(id);
      setDetail(await api("/search/mandates/" + id));
    }
  };
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (!selected) return;
    const timer = setInterval(() => {
      api("/search/mandates/" + selected)
        .then(setDetail)
        .catch((e) => setError(e.message));
    }, 5000);
    return () => clearInterval(timer);
  }, [selected]);
  const change = async (path: string, method: string, body: unknown) => {
    await api(path, method, body);
    await load();
    setNotice("Saved. The activity history has been updated.");
  };
  const close = () => {
    setDialog("");
    setItem(null);
  };
  const open = (kind: string, r?: Row) => {
    setItem(r || null);
    setDialog(kind);
    setNotice("");
  };
  if (!options)
    return (
      <div className="panel">
        <p>{error || "Loading search workspace…"}</p>
      </div>
    );
  const m = detail?.mandate,
    applications = detail?.applications || [],
    assessments = detail?.assessments || [];
  return (
    <div className="search-workspace">
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="success">
          {notice}
        </div>
      )}
      {!selected ? (
        <>
          <div className="section-heading">
            <div>
              <h2>Search delivery</h2>
              <p className="muted">
                Private briefs, research, candidate decisions and client
                deliverables.
              </p>
            </div>
            <div className="search-actions">
              {user.role === "admin" && (
                <button className="secondary" onClick={() => open("account")}>
                  Team accounts
                </button>
              )}
              <button
                className="primary"
                disabled={!options.clients.length}
                onClick={() => open("brief")}
              >
                <Plus size={18} /> New mandate
              </button>
            </div>
          </div>
          <ExecutiveDiscoveryBox
            api={api}
            user={user}
            navigate={navigate}
            onCreateMandateFromJob={(job) => {
              open("brief", {
                title: job.title,
                compensation: job.salary || "",
                business_objectives: `Discovered executive role from ${job.company} in ${job.location}.\n\nSource: ${job.sourceUrl || ""}`,
                success_criteria: job.description || "",
                competencies: (job.requirements || []).map((r: string, i: number) => ({
                  id: "criterion-" + (i + 1),
                  title: r.slice(0, 100),
                  description: r,
                  weight: 1,
                })),
              });
            }}
          />
          {!options.clients.length && (
            <section className="panel">
              <Empty
                title="Start with a client"
                text="Add a real client record in Recruitment before creating a search mandate."
              />
              <button
                className="secondary"
                onClick={() => navigate("Recruitment")}
              >
                Open recruitment records
              </button>
            </section>
          )}
          {list.length ? (
            <section className="panel table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Mandate</th>
                    <th>Client / owner</th>
                    <th>Type</th>
                    <th>Pipeline</th>
                    <th>Status</th>
                    <th>Access</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <button
                          className="text-button"
                          onClick={() =>
                            load(r.id).catch((e) => setError(e.message))
                          }
                        >
                          {r.title}
                          <ArrowRight size={16} />
                        </button>
                      </td>
                      <td>
                        {r.client_name}
                        <small>{r.owner_name}</small>
                      </td>
                      <td>{nice(r.search_type)}</td>
                      <td>{r.application_count} people</td>
                      <td>
                        <Pill value={r.status} />
                      </td>
                      <td>
                        <Pill value={r.confidentiality} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : (
            options.clients.length > 0 && (
              <section className="panel">
                <Empty
                  title="No mandates yet"
                  text="Create a client brief to begin an executive, professional or standard search. No sample mandates have been added."
                />
              </section>
            )
          )}
        </>
      ) : !detail ? (
        <p>Opening mandate…</p>
      ) : (
        <>
          <button
            className="text-button"
            onClick={() => {
              setSelected("");
              setDetail(null);
              setTab("Brief");
            }}
          >
            <ArrowLeft size={17} /> All mandates
          </button>
          <section className="panel search-mandate-header">
            <div>
              <div className="eyebrow">{nice(m.search_type)} search</div>
              <h2>{m.title}</h2>
              <p className="muted">
                {options.clients.find((c: Row) => c.id === m.client_id)?.name} ·{" "}
                {options.users.find((u: Row) => u.id === m.owner_id)?.name}
              </p>
            </div>
            <div className="search-actions">
              <Pill value={m.confidentiality} />
              <Pill value={m.status} />
              <button className="secondary" onClick={() => open("task")}>
                Queue review task
              </button>
            </div>
          </section>
          <nav className="tabs search-tabs" aria-label="Mandate sections">
            {[
              "Brief",
              "Sourcing",
              "Pipeline",
              "Assessments",
              "Client review",
              "Activity",
            ].map((t) => (
              <button
                key={t}
                className={tab === t ? "selected" : ""}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </nav>
          {tab === "Brief" && (
            <div className="search-two-col">
              <section className="panel">
                <div className="section-heading">
                  <h2>Client brief</h2>
                  <button
                    className="secondary"
                    onClick={() => open("brief", m)}
                  >
                    Edit brief
                  </button>
                </div>
                <dl className="search-brief">
                  <div>
                    <dt>Business objectives</dt>
                    <dd>{m.business_objectives}</dd>
                  </div>
                  <div>
                    <dt>Success criteria</dt>
                    <dd>{m.success_criteria}</dd>
                  </div>
                  <div>
                    <dt>Compensation</dt>
                    <dd>{m.compensation || "Not yet recorded"}</dd>
                  </div>
                </dl>
                <h3>Assessment rubric</h3>
                {m.competencies.map((c: Row) => (
                  <div className="search-criterion" key={c.id}>
                    <strong>{c.title}</strong>
                    <p>{c.description || "Description not recorded"}</p>
                    <small>
                      Weight {c.weight} · {c.id}
                    </small>
                  </div>
                ))}
              </section>
              <div>
                <section className="panel">
                  <div className="section-heading">
                    <h2>Milestones</h2>
                    <button
                      className="secondary"
                      onClick={() => open("milestone")}
                    >
                      Add milestone
                    </button>
                  </div>
                  {detail.milestones.length ? (
                    detail.milestones.map((r: Row) => (
                      <div className="search-row" key={r.id}>
                        <div>
                          <strong>{r.title}</strong>
                          <small>
                            {r.due_date
                              ? String(r.due_date).slice(0, 10)
                              : "No due date"}
                          </small>
                        </div>
                        <button
                          className="secondary"
                          onClick={() => open("milestoneStatus", r)}
                        >
                          {nice(r.status)}
                        </button>
                      </div>
                    ))
                  ) : (
                    <p className="muted">
                      Set briefing, longlist, shortlist and offer milestones for
                      this search.
                    </p>
                  )}
                </section>
                <section className="panel">
                  <div className="section-heading">
                    <h2>Assigned team</h2>
                    {(user.role === "admin" || user.id === m.owner_id) && (
                      <button
                        className="secondary"
                        onClick={() => open("member")}
                      >
                        Manage access
                      </button>
                    )}
                  </div>
                  {detail.members.map((r: Row) => (
                    <div className="search-row" key={r.id}>
                      <div>
                        <strong>{r.name}</strong>
                        <small>{r.email}</small>
                      </div>
                      <Pill value={r.role} />
                    </div>
                  ))}
                  <p className="muted">
                    <ShieldCheck size={16} /> Only assigned recruiters and
                    administrators can open internal mandate records. Client
                    members see published material in their portal.
                  </p>
                </section>
              </div>
            </div>
          )}
          {tab === "Sourcing" && (
            <section className="panel">
              <div className="section-heading">
                <div>
                  <h2>Target-market research</h2>
                  <p className="muted">
                    {
                      detail.companies.filter(
                        (c: Row) =>
                          c.disposition === "target" &&
                          c.research_status === "reviewed",
                      ).length
                    }{" "}
                    of{" "}
                    {
                      detail.companies.filter(
                        (c: Row) => c.disposition === "target",
                      ).length
                    }{" "}
                    recorded targets reviewed. This does not claim complete
                    market coverage.
                  </p>
                </div>
                <button className="primary" onClick={() => open("company")}>
                  Add company
                </button>
              </div>
              {detail.companies.length ? (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Company</th>
                        <th>Scope</th>
                        <th>Research</th>
                        <th>Evidence / exclusion</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.companies.map((c: Row) => (
                        <tr key={c.id}>
                          <td>{c.name}</td>
                          <td>
                            <Pill value={c.disposition} />
                          </td>
                          <td>
                            <Pill value={c.research_status} />
                          </td>
                          <td>
                            {c.disposition === "excluded"
                              ? c.reason
                              : c.evidence_notes || "Evidence not recorded"}
                            {c.source_url && (
                              <a
                                className="search-source"
                                href={c.source_url}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Source evidence ↗
                              </a>
                            )}
                          </td>
                          <td>
                            <button
                              className="text-button"
                              onClick={() => open("company", c)}
                            >
                              Edit research
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty
                  title="Map the search market"
                  text="Record target companies and exclusions. Add source evidence before marking a company reviewed."
                />
              )}
              <p className="muted">
                Excluded companies block candidate enrolment and progression. No
                scraping or external outreach runs from this screen.
              </p>
            </section>
          )}
          {tab === "Pipeline" && (
            <>
              <div className="section-heading">
                <div>
                  <h2>Candidate pipeline</h2>
                  <p className="muted">
                    One person, separate evidence and decisions for every
                    mandate.
                  </p>
                </div>
                <div className="search-actions">
                  <button className="secondary" onClick={() => open("person")}>
                    Create person
                  </button>
                  <button
                    className="secondary"
                    disabled={!options.intake?.length}
                    onClick={() => open("intake")}
                  >
                    Link native applicant
                  </button>
                  <button
                    className="primary"
                    disabled={!options.people.length}
                    onClick={() => open("application")}
                  >
                    Link person
                  </button>
                </div>
              </div>
              <div className="search-stage-summary">
                {stages.map((s) => (
                  <div key={s}>
                    <strong>
                      {applications.filter((a: Row) => a.stage === s).length}
                    </strong>
                    <small>{nice(s)}</small>
                  </div>
                ))}
              </div>
              <section className="panel">
                {applications.length ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Person</th>
                          <th>Stage</th>
                          <th>Contact permission</th>
                          <th>Evidence / gaps</th>
                          <th>Review</th>
                        </tr>
                      </thead>
                      <tbody>
                        {applications.map((a: Row) => (
                          <tr key={a.id}>
                            <td>
                              <button
                                className="text-button"
                                onClick={async () => {
                                  try {
                                    open(
                                      "person",
                                      await api(
                                        "/search/people/" + a.person_id,
                                      ),
                                    );
                                  } catch (e) {
                                    setError((e as Error).message);
                                  }
                                }}
                              >
                                {a.name}
                              </button>
                              <small>{a.headline || a.current_company}</small>
                            </td>
                            <td>
                              <Pill value={a.stage} />
                            </td>
                            <td>
                              <Pill value={a.contact_permission} />
                            </td>
                            <td>
                              {a.evidence_summary || "Evidence not recorded"}
                              <small>
                                Missing:{" "}
                                {a.missing_information || "Not assessed"}
                              </small>
                            </td>
                            <td>
                              <button
                                className="secondary"
                                onClick={() => open("stage", a)}
                              >
                                Review application
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <Empty
                    title="Build your longlist"
                    text="Create a sourced person profile, record provenance and permissions, then link the person to this mandate."
                  />
                )}
              </section>
            </>
          )}
          {tab === "Assessments" && (
            <>
              <section className="panel">
                <div className="section-heading">
                  <div>
                    <h2>Evidence-based scorecards</h2>
                    <p className="muted">
                      Human ratings: 1 limited evidence, 2 developing, 3 meets
                      criteria, 4 strong, 5 exceptional. Leave a criterion
                      unrated when evidence is missing.
                    </p>
                  </div>
                  <button
                    className="primary"
                    disabled={!applications.length}
                    onClick={() => open("assessment")}
                  >
                    Record assessment
                  </button>
                </div>
                {assessments.length ? (
                  <div className="search-assessment-list">
                    {assessments.map((a: Row) => (
                      <article className="search-criterion" key={a.id}>
                        <div className="section-heading">
                          <strong>
                            {
                              applications.find(
                                (p: Row) => p.id === a.application_id,
                              )?.name
                            }
                          </strong>
                          <Pill value={a.kind} />
                        </div>
                        <p>{a.feedback}</p>
                        <small>
                          {a.assessor_name} ·{" "}
                          {new Date(a.created_at).toLocaleString()}
                        </small>
                        <div className="table-wrap">
                          <table>
                            <thead>
                              <tr>
                                <th>Criterion</th>
                                <th>Rating</th>
                                <th>Evidence</th>
                                <th>Missing information</th>
                              </tr>
                            </thead>
                            <tbody>
                              {a.criterion_results.map((c: Row) => (
                                <tr key={c.criterion_id}>
                                  <td>
                                    {
                                      m.competencies.find(
                                        (k: Row) => k.id === c.criterion_id,
                                      )?.title
                                    }
                                  </td>
                                  <td>{c.rating ?? "Unrated"}</td>
                                  <td>{c.evidence || "Not documented"}</td>
                                  <td>
                                    {c.missing_information || "None recorded"}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <Empty
                    title="No assessments recorded"
                    text="Complete the mandate rubric for each candidate. A rating needs supporting evidence; reference checks need recorded consent."
                  />
                )}
              </section>
              <section className="panel">
                <div className="section-heading">
                  <h2>Candidate comparison</h2>
                  <div className="search-actions">
                    <Pill value="human_review_required" />
                    <a
                      className="secondary"
                      href={apiUrl(
                        "/search/mandates/" +
                          selected +
                          "/comparison?format=csv",
                      )}
                    >
                      Download comparison CSV
                    </a>
                  </div>
                </div>
                {applications.length ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Candidate</th>
                          {m.competencies.map((c: Row) => (
                            <th key={c.id}>{c.title}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {applications.map((a: Row) => {
                          const latest = assessments.find(
                            (s: Row) =>
                              s.application_id === a.id &&
                              s.kind === "interview",
                          );
                          return (
                            <tr key={a.id}>
                              <td>{a.name}</td>
                              {m.competencies.map((c: Row) => {
                                const result = latest?.criterion_results.find(
                                  (r: Row) => r.criterion_id === c.id,
                                );
                                return (
                                  <td key={c.id}>
                                    {result?.rating ?? "Unrated"}
                                    <small>
                                      {result?.missing_information ||
                                        result?.evidence ||
                                        "Assessment missing"}
                                    </small>
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="muted">
                    Linked candidates and their most recent interview scorecards
                    appear here. No automated ranking or rejection is applied.
                  </p>
                )}
              </section>
              <section className="panel">
                <div className="section-heading">
                  <h2>Psychometric assessment</h2>
                  <Pill value="connection_required" />
                </div>
                <p>
                  {options.psychometrics.message} Use an authorised provider and
                  qualified interpretation when this method fits the mandate.
                </p>
              </section>
            </>
          )}
          {tab === "Client review" && (
            <>
              <section className="panel">
                <div className="section-heading">
                  <div>
                    <h2>Publish reviewed material</h2>
                    <p className="muted">
                      Clients see saved snapshots only. Internal notes, contact
                      details and scorecards are excluded.
                    </p>
                  </div>
                  <button
                    className="primary"
                    onClick={() => open("publication")}
                  >
                    Prepare publication
                  </button>
                </div>
                {!detail.members.some((u: Row) => u.role === "client") && (
                  <p className="notice">
                    Assign a client reviewer in Brief → Manage access before
                    publishing.
                  </p>
                )}
                {detail.publications.length ? (
                  detail.publications.map((p: Row) => (
                    <article className="search-criterion" key={p.id}>
                      <div className="section-heading">
                        <strong>
                          {p.snapshot.candidate?.name || "Progress report"}
                        </strong>
                        <Pill value={p.kind} />
                      </div>
                      <p className="search-prose">{p.snapshot.summary}</p>
                      <small>
                        Published {new Date(p.created_at).toLocaleString()}
                      </small>
                      {detail.feedback
                        .filter((f: Row) => f.publication_id === p.id)
                        .map((f: Row) => (
                          <div className="search-feedback" key={f.id}>
                            <strong>
                              {f.author_name} · {nice(f.recommendation)}
                            </strong>
                            <p>{f.notes}</p>
                          </div>
                        ))}
                    </article>
                  ))
                ) : (
                  <Empty
                    title="No client material published"
                    text="Create a client-approved summary or progress report. Shortlist publication requires candidate sharing permission."
                  />
                )}
              </section>
              <section className="panel">
                <h2>Internal task deliverables</h2>
                {detail.tasks
                  .filter((t: Row) => !t.result?.context || t.result?.draft)
                  .map((t: Row) => (
                    <div className="search-criterion" key={t.id}>
                      <div className="section-heading">
                        <strong>{t.title}</strong>
                        <Pill value={t.status} />
                      </div>
                      <p>{t.result?.summary || "In progress"}</p>
                      {t.result?.draft && (
                        <pre className="draft-preview">{t.result.draft}</pre>
                      )}
                    </div>
                  ))}
                {!detail.tasks.length && (
                  <p className="muted">
                    Queue a review task to produce a progress draft. Approval
                    saves an internal deliverable; client publication remains a
                    separate recruiter action.
                  </p>
                )}
              </section>
            </>
          )}
          {tab === "Activity" && (
            <section className="panel">
              <h2>Mandate history</h2>
              {detail.events.map((e: Row) => (
                <div className="search-row" key={e.id}>
                  <div>
                    <strong>{nice(e.action.replaceAll(".", " "))}</strong>
                    <p>{e.detail}</p>
                    <small>
                      {e.actor_name} · {new Date(e.created_at).toLocaleString()}
                    </small>
                  </div>
                </div>
              ))}
              <h3>Linked tasks</h3>
              {detail.tasks.map((t: Row) => (
                <div className="search-row" key={t.id}>
                  <strong>{t.title}</strong>
                  <Pill value={t.status} />
                </div>
              ))}
            </section>
          )}
        </>
      )}
      {selected && ["Pipeline", "Sourcing", "Assessments"].includes(tab) && (
        <small className="search-table-hint">
          Scroll tables horizontally to see all columns.
        </small>
      )}
      {dialog === "brief" && (
        <Dialog
          title={item ? "Edit mandate brief" : "New search mandate"}
          close={close}
        >
          <BriefForm
            api={api}
            options={options}
            user={user}
            mandate={item || undefined}
            saved={load}
            close={close}
          />
        </Dialog>
      )}
      {dialog === "account" && (
        <Dialog title="Create team account" close={close}>
          <ActionForm
            close={close}
            submit={async (f) => {
              await api("/users", "POST", {
                name: val(f, "name"),
                email: val(f, "email"),
                password: val(f, "password"),
                role: val(f, "role"),
                clientId: val(f, "clientId") || undefined,
              });
              await load();
            }}
          >
            <Input name="name" title="Name" required min={2} />
            <Input name="email" title="Email" type="email" required />
            <Input
              name="password"
              title="Initial password"
              type="password"
              required
              min={14}
            />
            <label>
              Role
              <select name="role">
                <option value="recruiter">Recruiter</option>
                <option value="client">Client reviewer</option>
                <option value="admin">Administrator</option>
              </select>
            </label>
            <label>
              Client organisation — required for client reviewers
              <select name="clientId">
                <option value="">Internal team account</option>
                {options.clients.map((c: Row) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted">
              No invitation email is sent. Share initial access through your
              approved secure channel, then assign the account to the relevant
              mandate.
            </p>
          </ActionForm>
        </Dialog>
      )}
      {dialog === "member" && (
        <Dialog title="Manage mandate access" close={close}>
          <ActionForm
            close={close}
            submit={(f) =>
              change("/search/mandates/" + selected + "/members", "POST", {
                user_id: val(f, "user_id"),
                action: val(f, "action"),
              })
            }
          >
            <label>
              Account
              <select name="user_id" required>
                {options.users.map((u: Row) => (
                  <option key={u.id} value={u.id}>
                    {u.name} · {u.role}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Access action
              <select name="action">
                <option value="grant">Assign to mandate</option>
                <option value="revoke">Revoke access</option>
              </select>
            </label>
            <p className="muted">
              Client accounts must belong to this mandate’s client organisation.
              Revoking access removes portal access immediately.
            </p>
          </ActionForm>
        </Dialog>
      )}
      {dialog === "milestone" && (
        <Dialog title="Add milestone" close={close}>
          <ActionForm
            close={close}
            submit={(f) =>
              change("/search/mandates/" + selected + "/milestones", "POST", {
                title: val(f, "title"),
                due_date: val(f, "due_date"),
              })
            }
          >
            <Input name="title" title="Milestone title" required min={3} />
            <Input name="due_date" title="Due date" type="date" />
          </ActionForm>
        </Dialog>
      )}
      {dialog === "milestoneStatus" && item && (
        <Dialog title="Update milestone" close={close}>
          <ActionForm
            close={close}
            submit={(f) =>
              change("/search/milestones/" + item.id, "PATCH", {
                version: item.version,
                status: val(f, "status"),
              })
            }
          >
            <p>{item.title}</p>
            <label>
              Status
              <select name="status" defaultValue={item.status}>
                {["planned", "in_progress", "completed"].map((v) => (
                  <option value={v} key={v}>
                    {nice(v)}
                  </option>
                ))}
              </select>
            </label>
          </ActionForm>
        </Dialog>
      )}
      {dialog === "company" && (
        <Dialog
          title={item ? "Edit company research" : "Add target or exclusion"}
          close={close}
        >
          <ActionForm
            close={close}
            submit={(f) =>
              change(
                item
                  ? "/search/companies/" + item.id
                  : "/search/mandates/" + selected + "/companies",
                item ? "PATCH" : "POST",
                {
                  ...(item
                    ? {
                        version: item.version,
                        research_status: val(f, "research_status"),
                      }
                    : { name: val(f, "name") }),
                  disposition: val(f, "disposition"),
                  reason: val(f, "reason"),
                  source_url: val(f, "source_url"),
                  evidence_notes: val(f, "evidence_notes"),
                },
              )
            }
          >
            <Input
              name="name"
              title="Company name"
              value={item?.name}
              required
              readOnly={!!item}
            />
            <label>
              Search scope
              <select
                name="disposition"
                defaultValue={item?.disposition || "target"}
              >
                <option value="target">Target company</option>
                <option value="excluded">Excluded / off-limits</option>
              </select>
            </label>
            <Input
              name="reason"
              title="Exclusion reason"
              value={item?.reason}
              area
            />
            {item && (
              <label>
                Research status
                <select
                  name="research_status"
                  defaultValue={item.research_status}
                >
                  {["not_started", "in_progress", "reviewed"].map((v) => (
                    <option value={v} key={v}>
                      {nice(v)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Input
              name="source_url"
              title="Public research source URL"
              value={item?.source_url}
              type="url"
            />
            <Input
              name="evidence_notes"
              title="Research evidence notes"
              value={item?.evidence_notes}
              area
            />
          </ActionForm>
        </Dialog>
      )}
      {dialog === "person" && (
        <Dialog
          title={
            item ? "Person profile and permissions" : "Create sourced person"
          }
          close={close}
        >
          <ActionForm
            close={close}
            submit={(f) =>
              change(
                "/search/people" + (item ? "/" + item.id : ""),
                item ? "PATCH" : "POST",
                {
                  ...(item ? { version: item.version } : {}),
                  ...Object.fromEntries(f),
                },
              )
            }
          >
            <div className="search-form-grid">
              <Input
                name="name"
                title="Full name"
                value={item?.name}
                required
                min={2}
              />
              <Input
                name="headline"
                title="Professional headline"
                value={item?.headline}
              />
              <Input
                name="current_company"
                title="Current company"
                value={item?.current_company}
              />
              <Input
                name="email"
                title="Published or consented email"
                value={item?.email}
                type="email"
              />
              <Input
                name="phone"
                title="Published or consented phone"
                value={item?.phone}
              />
              <Input
                name="profile_url"
                title="Public profile URL"
                value={item?.profile_url}
                type="url"
              />
            </div>
            <Input
              name="source_url"
              title="Original candidate/contact source URL"
              value={item?.source_url}
              type="url"
            />
            <Input
              name="source_notes"
              title="Source provenance and retrieval notes"
              value={item?.source_notes}
              area
              required
              min={10}
            />
            <label>
              Contact permission
              <select
                name="contact_permission"
                defaultValue={item?.contact_permission || "unknown"}
              >
                <option value="unknown">Unknown — do not contact yet</option>
                <option value="permitted">
                  Permitted — basis recorded below
                </option>
                <option value="do_not_contact">Do not contact</option>
              </select>
            </label>
            <Input
              name="permission_notes"
              title="Permission evidence and scope"
              value={item?.permission_notes}
              area
            />
            <p className="muted">
              Profiles are reusable. Permission to contact does not imply
              permission to share with every client. Profile edits require its
              owner or an administrator.
            </p>
          </ActionForm>
        </Dialog>
      )}
      {dialog === "intake" && (
        <Dialog title="Link native applicant profile" close={close}>
          <ActionForm
            close={close}
            submit={(f) =>
              change("/search/people/from-intake", "POST", {
                candidate_id: val(f, "candidate_id"),
              })
            }
          >
            <label>
              Native application
              <select name="candidate_id" required>
                {options.intake.map((c: Row) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted">
              Creates one reusable person profile without copying resume
              contents. Contact and sharing permissions for new mandates remain
              unknown until you verify them. Next, link the person to this
              mandate.
            </p>
          </ActionForm>
        </Dialog>
      )}
      {dialog === "application" && (
        <Dialog title="Link person to mandate" close={close}>
          <ActionForm
            close={close}
            submit={(f) =>
              change("/search/mandates/" + selected + "/applications", "POST", {
                person_id: val(f, "person_id"),
                evidence_summary: val(f, "evidence_summary"),
                missing_information: val(f, "missing_information"),
                share_consent: val(f, "share_consent") === "true",
                share_consent_notes: val(f, "share_consent_notes"),
              })
            }
          >
            <label>
              Person
              <select name="person_id" required>
                <option value="">Choose a sourced profile</option>
                {options.people.map((p: Row) => (
                  <option value={p.id} key={p.id}>
                    {p.name} · {p.current_company || p.headline}
                  </option>
                ))}
              </select>
            </label>
            <Input
              name="evidence_summary"
              title="Documented experience relevant to this mandate"
              area
            />
            <Input
              name="missing_information"
              title="Missing information and uncertainty"
              area
            />
            <SharingFields />
          </ActionForm>
        </Dialog>
      )}
      {dialog === "stage" && item && (
        <Dialog title={"Review " + item.name} close={close}>
          <ActionForm
            close={close}
            submit={(f) =>
              change("/search/applications/" + item.id, "PATCH", {
                version: item.version,
                stage: val(f, "stage"),
                evidence_summary: val(f, "evidence_summary"),
                missing_information: val(f, "missing_information"),
                decision_notes: val(f, "decision_notes"),
                share_consent: val(f, "share_consent") === "true",
                share_consent_notes: val(f, "share_consent_notes"),
              })
            }
          >
            <label>
              Pipeline stage
              <select name="stage" defaultValue={item.stage}>
                {stages.map((v) => (
                  <option value={v} key={v}>
                    {nice(v)}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted">
              Progress through longlist → screening → shortlist → interview →
              offer → placed. Screening requires contact permission;
              shortlisting requires an interview scorecard. Recruiters record
              final decisions.
            </p>
            <Input
              name="evidence_summary"
              title="Supporting evidence"
              value={item.evidence_summary}
              area
            />
            <Input
              name="missing_information"
              title="Missing information"
              value={item.missing_information}
              area
            />
            <Input
              name="decision_notes"
              title="Recruiter decision notes"
              value={item.decision_notes}
              area
              required
              min={10}
            />
            <SharingFields item={item} />
          </ActionForm>
        </Dialog>
      )}
      {dialog === "assessment" && (
        <Dialog title="Record human assessment" close={close}>
          <ActionForm
            close={close}
            label="Save immutable scorecard"
            submit={(f) =>
              change(
                "/search/applications/" +
                  val(f, "application_id") +
                  "/assessments",
                "POST",
                {
                  kind: val(f, "kind"),
                  feedback: val(f, "feedback"),
                  reference_consent_notes: val(f, "reference_consent_notes"),
                  criterion_results: m.competencies.map((c: Row) => ({
                    criterion_id: c.id,
                    rating: val(f, "rating-" + c.id)
                      ? Number(val(f, "rating-" + c.id))
                      : null,
                    evidence: val(f, "evidence-" + c.id),
                    missing_information: val(f, "missing-" + c.id),
                  })),
                },
              )
            }
          >
            <label>
              Candidate application
              <select name="application_id" required>
                {applications.map((a: Row) => (
                  <option value={a.id} key={a.id}>
                    {a.name} · {nice(a.stage)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Assessment method
              <select name="kind">
                <option value="interview">Structured interview</option>
                <option value="reference">
                  Reference interview — candidate consent required
                </option>
              </select>
            </label>
            {m.competencies.map((c: Row) => (
              <fieldset className="search-score-field" key={c.id}>
                <legend>{c.title}</legend>
                <p className="muted">{c.description}</p>
                <label>
                  Rating — {c.title}
                  <select name={"rating-" + c.id}>
                    <option value="">Unrated — missing evidence</option>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option value={n} key={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <Input
                  name={"evidence-" + c.id}
                  title={"Evidence — " + c.title}
                  area
                />
                <Input
                  name={"missing-" + c.id}
                  title={"Missing information — " + c.title}
                  area
                />
              </fieldset>
            ))}
            <Input
              name="feedback"
              title="Assessor feedback"
              area
              required
              min={10}
            />
            <Input
              name="reference_consent_notes"
              title="Reference-check consent notes"
              area
            />
            <p className="muted">
              Your signed-in identity is saved as assessor. To correct an
              assessment, add a new scorecard; history cannot be overwritten.
            </p>
          </ActionForm>
        </Dialog>
      )}
      {dialog === "publication" && (
        <Dialog title="Review and publish to client" close={close}>
          <ActionForm
            close={close}
            label="Publish reviewed snapshot"
            submit={(f) =>
              change("/search/mandates/" + selected + "/publications", "POST", {
                kind: val(f, "kind"),
                application_id: val(f, "application_id"),
                summary: val(f, "summary"),
              })
            }
          >
            <label>
              Publication type
              <select name="kind">
                <option value="progress">Progress report</option>
                <option value="shortlist">
                  Candidate shortlist presentation
                </option>
              </select>
            </label>
            <label>
              Candidate — leave blank for progress reports
              <select name="application_id">
                <option value="">Progress report only</option>
                {applications
                  .filter((a: Row) =>
                    ["shortlist", "interview", "offer", "placed"].includes(
                      a.stage,
                    ),
                  )
                  .map((a: Row) => (
                    <option value={a.id} key={a.id}>
                      {a.name}
                    </option>
                  ))}
              </select>
            </label>
            <Input
              name="summary"
              title="Client-visible summary — review before publishing"
              area
              required
              min={20}
            />
            <div className="notice">
              This text is the material the client will see, alongside candidate
              name/headline or progress milestones. Private scorecards, source
              notes and contacts are excluded. Candidate sharing consent is
              checked by the backend.
            </div>
          </ActionForm>
        </Dialog>
      )}
      {dialog === "task" && (
        <Dialog title="Queue mandate review" close={close}>
          <ActionForm
            close={close}
            label="Queue review"
            submit={(f) =>
              change("/search/mandates/" + selected + "/tasks", "POST", {
                title: val(f, "title"),
              })
            }
          >
            <Input name="title" title="Review task" required min={5} />
            <p className="muted">
              The coordinator assigns local target-coverage and pipeline checks,
              then prepares an internal progress draft. Review under Approvals.
              This recipe does not discover new prospects or publish to clients
              automatically.
            </p>
          </ActionForm>
        </Dialog>
      )}
    </div>
  );
}
function SharingFields({ item }: { item?: Row }) {
  return (
    <>
      <label>
        Permission to share with this client
        <select
          name="share_consent"
          defaultValue={item?.share_consent ? "true" : "false"}
        >
          <option value="false">Not yet recorded</option>
          <option value="true">Explicit permission recorded</option>
        </select>
      </label>
      <Input
        name="share_consent_notes"
        title="Client-specific sharing consent evidence"
        value={item?.share_consent_notes}
        area
      />
    </>
  );
}
export function ClientPortal({
  api,
  user,
  onLogout,
}: {
  api: Api;
  user: Row;
  onLogout: () => void;
}) {
  const [list, setList] = useState<Row[]>([]),
    [detail, setDetail] = useState<Row | null>(null),
    [error, setError] = useState(""),
    [publication, setPublication] = useState<Row | null>(null);
  const load = async (id?: string) => {
    setList(await api("/search/mandates"));
    if (id) setDetail(await api("/search/portal/" + id));
  };
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  return (
    <div className="client-portal">
      <header className="client-header">
        <a className="brand" href="/">
          <span className="brand-mark">T</span>
          <strong>Talentor</strong>
          <span className="brand-sub">CLIENT PORTAL</span>
        </a>
        <div className="search-actions">
          <ThemeControl />
          <span>{user.name}</span>
          <button className="secondary" onClick={onLogout}>
            Sign out
          </button>
        </div>
      </header>
      <main>
        <div className="eyebrow">YOUR SEARCH, IN VIEW</div>
        <h1>{detail?.mandate.title || "Your search mandates"}</h1>
        <p className="muted">
          Review material published by your recruiter and record feedback. Final
          candidate selection and pipeline decisions remain with the recruitment
          team.
        </p>
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        {detail ? (
          <>
            <button className="text-button" onClick={() => setDetail(null)}>
              <ArrowLeft size={16} /> All assigned mandates
            </button>
            <section className="panel">
              {detail.publications.length ? (
                detail.publications.map((p: Row) => (
                  <article className="search-criterion" key={p.id}>
                    <div className="section-heading">
                      <h2>{p.snapshot.candidate?.name || "Search progress"}</h2>
                      <Pill value={p.kind} />
                    </div>
                    {p.snapshot.candidate?.headline && (
                      <p>{p.snapshot.candidate.headline}</p>
                    )}
                    <p className="search-prose">{p.snapshot.summary}</p>
                    {p.snapshot.milestones?.map(
                      (milestone: Row, index: number) => (
                        <div className="search-row" key={index}>
                          <strong>{milestone.title}</strong>
                          <Pill value={milestone.status} />
                        </div>
                      ),
                    )}
                    <small>{new Date(p.created_at).toLocaleString()}</small>
                    <div className="search-actions">
                      <button
                        className="secondary"
                        onClick={() => setPublication(p)}
                      >
                        Give feedback
                      </button>
                    </div>
                    {detail.feedback
                      .filter((f: Row) => f.publication_id === p.id)
                      .map((f: Row) => (
                        <div className="search-feedback" key={f.id}>
                          <strong>
                            {f.author_name} · {nice(f.recommendation)}
                          </strong>
                          <p>{f.notes}</p>
                        </div>
                      ))}
                  </article>
                ))
              ) : (
                <Empty
                  title="Your recruiter is preparing an update"
                  text="Shortlists and progress reports appear once the recruitment team has reviewed and published them."
                />
              )}
            </section>
          </>
        ) : (
          <section className="panel">
            {list.length ? (
              list.map((m) => (
                <button
                  key={m.id}
                  className="search-portal-link"
                  onClick={() => load(m.id).catch((e) => setError(e.message))}
                >
                  <div>
                    <strong>{m.title}</strong>
                    <small>
                      {nice(m.search_type)} search · {nice(m.status)}
                    </small>
                  </div>
                  <ArrowRight size={20} />
                </button>
              ))
            ) : (
              <Empty
                title="No mandates assigned yet"
                text="Your recruiter will assign you to the relevant search. Internal recruitment records remain private."
              />
            )}
          </section>
        )}
      </main>
      {publication && (
        <Dialog
          title="Record client feedback"
          close={() => setPublication(null)}
        >
          <ActionForm
            close={() => setPublication(null)}
            label="Submit feedback"
            submit={async (f) => {
              await api(
                "/search/publications/" + publication.id + "/feedback",
                "POST",
                {
                  recommendation: val(f, "recommendation"),
                  notes: val(f, "notes"),
                },
              );
              await load(detail!.mandate.id);
            }}
          >
            <label>
              Recommendation
              <select name="recommendation">
                {[
                  "interested",
                  "interview_requested",
                  "needs_information",
                  "not_progressing",
                  "acknowledged",
                ].map((v) => (
                  <option key={v} value={v}>
                    {nice(v)}
                  </option>
                ))}
              </select>
            </label>
            <Input
              name="notes"
              title="Feedback and next steps"
              required
              area
              min={10}
            />
            <p className="muted">
              This records your recommendation. It does not automatically
              advance or reject a candidate.
            </p>
          </ActionForm>
        </Dialog>
      )}
    </div>
  );
}
