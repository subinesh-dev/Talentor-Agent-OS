import { DiscoveryActivity } from "./DiscoveryActivity";
import { DiscoveryLogsModal } from "./DiscoveryLogsModal";
import "./discovery.css";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CaretDown,
  Briefcase,
  CheckSquare,
  MagnifyingGlass,
  Plus,
  Play,
  Pause,
  ArrowsClockwise,
  ArrowSquareOut,
  Check,
  X,
  ClockCounterClockwise,
  Trash,
} from "@phosphor-icons/react";

type Props = {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  saved: () => Promise<void>;
  view?: "monitor" | "review";
};

export function DiscoveryMonitor({ api, saved, view = "monitor" }: Props) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<any>(null),
    [draft, setDraft] = useState<any>(null),
    [showLogs, setShowLogs] = useState(false),
    [showSources, setShowSources] = useState(false),
    [contactOnly, setContactOnly] = useState(false);
  const sourceDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const open = () => setShowSources(true);
    window.addEventListener("open-discovery-sources", open);
    return () => window.removeEventListener("open-discovery-sources", open);
  }, []);
  useEffect(() => {
    const dialog = sourceDialog.current;
    if (showSources && dialog && !dialog.open) dialog.showModal();
  }, [showSources]);

  useEffect(() => {
    const handleOpenLogs = () => setShowLogs(true);
    window.addEventListener("open-discovery-logs", handleOpenLogs);
    return () => window.removeEventListener("open-discovery-logs", handleOpenLogs);
  }, []);

  const load = async () => {
    const d = await api("/discovery");
    if (d.monitor) setData(d);
  };

  useEffect(() => {
    let active = true;
    let refreshing = false,
      ticks = 0;
    const refresh = async (statusOnly = false) => {
      if (refreshing) return;
      refreshing = true;
      try {
        const d = await api(
          statusOnly ? "/discovery?statusOnly=true" : "/discovery",
        );
        if (active && d.monitor) setData((old: any) => ({ ...old, ...d }));
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        refreshing = false;
      }
    };
    void refresh();
    const t = setInterval(() => {
      if (!document.hidden) void refresh(++ticks % 6 !== 0);
    }, 5000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [api]);

  const act = async (fn: () => Promise<any>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pendingCount =
    data?.counts?.find((c: any) => c.status === "pending")?.count || 0;

  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {view === "monitor" && <>
      {/* BOX 1: Singapore Job Discovery (Schedule & Live Telemetry) */}
      <section
        className="panel discovery-panel discovery-box"
        aria-label="Singapore job discovery schedule and live activity"
      >
        <div className="discovery-box-summary">
          <div className="discovery-box-title-group">
            <MagnifyingGlass size={24} className="discovery-box-icon" />
            <div>
              <h2>Singapore job discovery</h2>
              <p className="muted">
                Discovery & Client Research · scheduled public-source scans · human approval before Recruitment
              </p>
            </div>
          </div>
          <div className="discovery-box-header-actions">
            {data && (
              <>
                <button
                  type="button"
                  aria-label="Search logs"
                  title="View discovery search logs"
                  disabled={busy}
                  className="discovery-btn btn-search-logs-header"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowLogs(true);
                  }}
                >
                  <ClockCounterClockwise size={14} weight="bold" />
                  <span>Search logs</span>
                </button>
                <select
                  className="discovery-interval-header"
                  aria-label="Discovery scan interval"
                  title="Scan each source at this interval"
                  value={data.monitor.interval_minutes}
                  disabled={busy}
                  onChange={(e) => void act(() => api("/discovery", "PUT", {
                    enabled: data.monitor.enabled,
                    intervalMinutes: Number(e.target.value),
                  }))}
                >
                  {[15, 30, 60, 180, 360, 720, 1440].map((n) => (
                    <option key={n} value={n}>{n < 60 ? n + " minutes" : n / 60 + " hours"}</option>
                  ))}
                </select>
                <button
                  type="button"
                  aria-label="Scan now"
                  title="Queue immediate scan for configured sources"
                  disabled={busy}
                  className="discovery-btn btn-scan-now-header"
                  onClick={(e) => {
                    e.stopPropagation();
                    void act(async () => {
                      if (!data.monitor.enabled) {
                        await api("/discovery", "PUT", {
                          enabled: true,
                          intervalMinutes: data.monitor.interval_minutes,
                        });
                      }
                      try {
                        await api("/discovery/scan", "POST");
                      } catch {
                        const sourcesToQueue = data.sources?.length
                          ? (data.sources.some((s: any) => s.enabled)
                              ? data.sources.filter((s: any) => s.enabled)
                              : data.sources)
                          : [];
                        if (sourcesToQueue.length > 0) {
                          await Promise.allSettled(
                            sourcesToQueue.map((s: any) =>
                              api("/discovery/sources/" + s.id, "PATCH", {
                                enabled: true,
                                scanNow: true,
                              }),
                            ),
                          );
                        }
                      }
                    });
                  }}
                >
                  <ArrowsClockwise size={14} weight="bold" className={busy ? "spin" : ""} />
                  <span>Scan now</span>
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-label="Automatic job discovery"
                  aria-checked={!!data.monitor.enabled}
                  disabled={busy}
                  className="discovery-switch"
                  onClick={(e) => {
                    e.stopPropagation();
                    void act(() =>
                      api("/discovery", "PUT", {
                        enabled: !data.monitor.enabled,
                        intervalMinutes: data.monitor.interval_minutes,
                      }),
                    );
                  }}
                >
                  <span className="switch-track" aria-hidden="true">
                    <span className="switch-thumb" />
                  </span>
                  <span>{data.monitor.enabled ? "On" : "Off"}</span>
                </button>
              </>
            )}
            
          </div>
        </div>
        <div className="discovery-box-content">
          {data ? (
            <>
              <DiscoveryActivity data={data} />
              <p className="notice">
                {data.monitor.enabled ? "Schedule enabled" : "Schedule paused"} ·{" "}
                {data.workerOnline
                  ? "Background worker connected"
                  : "Background worker offline — scheduled scans need a running worker"}
                . {pendingCount} jobs awaiting review.
              </p>
              <p className="muted">
                Scheduled collection uses backend worker execution and consumes zero Gemini calls. The worker continues when the browser closes.
              </p>
            </>
          ) : (
            <p className="muted">Loading discovery monitor…</p>
          )}
        </div>
      </section>

      {showSources && createPortal(
        <dialog ref={sourceDialog} className="source-dialog" aria-labelledby="source-dialog-title" onClose={() => setShowSources(false)} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
          <div className="source-dialog-heading"><div><h2 id="source-dialog-title">Sources and coverage</h2><p className="muted">{data?.sources?.length || 0} configured sources</p></div><button type="button" className="icon-button" aria-label="Close sources" onClick={() => sourceDialog.current?.close()}><X size={20} /></button></div>
        <div className="discovery-box-content">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const form = e.currentTarget;
              void act(async () => {
                await api("/discovery/sources", "POST", {
                  provider: f.get("provider"),
                  board: f.get("board"),
                  companyName: f.get("companyName"),
                });
                form.reset();
              });
            }}
            style={{ marginBottom: "20px" }}
          >
            <div
              className="record-form-grid"
              style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}
            >
              <label>
                Discovery platform
                <select name="provider" aria-label="Discovery platform">
                  <option value="jsearch">
                    Multi-Platform Aggregator (LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice)
                  </option>
                  <option value="serpapi">
                    Google Jobs via SerpAPI (All major platforms)
                  </option>
                  <option value="jooble">
                    Jooble (Singapore & Global vacancies)
                  </option>
                  <option value="greenhouse">Greenhouse public board</option>
                  <option value="lever">Lever public board</option>
                  <option value="ashby">Ashby public board</option>
                  <option disabled>
                    LinkedIn — direct scraping disabled (use JSearch or SerpAPI)
                  </option>
                  <option disabled>
                    Indeed — direct scraping disabled (use JSearch or SerpAPI)
                  </option>
                  <option disabled>
                    JobStreet — approved API/feed required
                  </option>
                  <option disabled>
                    MyCareersFuture — approved API/feed required
                  </option>
                </select>
              </label>
              <label>
                Board or Search Identifier
                <input
                  name="board"
                  aria-label="Monitor board identifier"
                  required
                  pattern="[a-zA-Z0-9_-]{1,80}"
                  maxLength={80}
                  placeholder="e.g. jobs, all, software-engineer, stripe, or airwallex"
                />
                <small className="muted">
                  Board slug (e.g. "stripe") or keyword (e.g. "jobs", "software-engineer").
                </small>
              </label>
            </div>
            <button
              type="submit"
              className="discovery-submit-btn"
              disabled={busy}
              style={{ marginTop: "12px" }}
            >
              <Plus size={16} weight="bold" />
              <span>Add monitored board</span>
            </button>
          </form>

          {data && !data.sources.length && (
            <p className="muted">
              No discovery sources are configured. Add a board above to get started.
            </p>
          )}

          {data && (
            <div className="discovery-horizontal-list">
              {data.sources.map((s: any) => (
                <article key={s.id} className="discovery-horizontal-row">
                  <div className="discovery-row-main">
                    <div className="discovery-row-title-line">
                      <strong className="discovery-row-title">
                        {s.company_name}
                      </strong>
                      <span
                        className={`discovery-badge ${s.enabled ? "active" : "paused"}`}
                      >
                        <span
                          className={`pulse-indicator ${s.enabled ? "active" : ""}`}
                        />
                        {s.enabled ? "Enabled" : "Paused"}
                      </span>
                      <span className="discovery-provider-badge">
                        {s.provider} · {s.board}
                      </span>
                    </div>
                    <div className="discovery-row-sub">
                      {s.last_summary && (
                        <span>
                          {s.last_summary.staged} new proposals ·{" "}
                          {s.last_summary.duplicates} duplicates ·{" "}
                          {s.last_summary.examined} examined
                        </span>
                      )}
                      {s.last_error && (
                        <span className="error-inline">
                          ⚠️ {s.last_error} ({s.failures} consecutive failures)
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="discovery-row-meta">
                    <span>
                      Last scan:{" "}
                      <strong>
                        {s.last_run_at
                          ? new Date(s.last_run_at).toLocaleString()
                          : "Not scanned"}
                      </strong>
                    </span>
                    <span>
                      Next due:{" "}
                      <strong>
                        {new Date(s.next_run_at).toLocaleString()}
                      </strong>
                    </span>
                  </div>

                  <div className="discovery-row-actions">
                    <button
                      type="button"
                      disabled={busy}
                      className={`discovery-btn ${s.enabled ? "btn-pause" : "btn-resume"}`}
                      onClick={() =>
                        void act(() =>
                          api("/discovery/sources/" + s.id, "PATCH", {
                            enabled: !s.enabled,
                          }),
                        )
                      }
                    >
                      {s.enabled ? (
                        <Pause size={14} weight="bold" />
                      ) : (
                        <Play size={14} weight="bold" />
                      )}
                      <span>{s.enabled ? "Pause board" : "Resume board"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy || !data.monitor.enabled || !s.enabled}
                      className="discovery-btn btn-scan-now"
                      onClick={() =>
                        void act(() =>
                          api("/discovery/sources/" + s.id, "PATCH", {
                            scanNow: true,
                          }),
                        )
                      }
                    >
                      <ArrowsClockwise size={14} weight="bold" />
                      <span>Queue scan now</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className="discovery-btn btn-reject"
                      title="Remove board"
                      onClick={() => {
                        if (window.confirm(`Remove ${s.company_name} from monitored sources?`)) {
                          void act(() => api("/discovery/sources/" + s.id, "DELETE"));
                        }
                      }}
                    >
                      <Trash size={14} weight="bold" />
                      <span>Remove</span>
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          <p className="muted">
            LinkedIn, Indeed, JobStreet and MyCareersFuture: multi-platform searches use authorized JSearch aggregator API. No login bypass or direct browser scraping is used.
          </p>
        </div>
        </dialog>, document.body
      )}
      </>}
      {view === "review" && <>
      <section aria-label="Jobs awaiting review"><div className="section-heading"><h2>Awaiting review</h2><span className="discovery-count-badge pending">{pendingCount} awaiting review</span></div>
        <div className="discovery-box-content">
          <p className="muted">
            Review the published evidence and edit the job details. Approval
            adds a prospect job and company to Recruitment; vacancy
            confirmation, contact verification and service agreement remain
            separate steps.
          </p>
          {data && !data.proposals.length && (
            <p>
              No jobs awaiting review.
              {data.sources.length === 0
                ? " No sources are configured, so discovery has nowhere to search."
                : !data.workerOnline
                  ? " The worker is offline; connect it to start searching."
                  : !data.monitor.enabled
                    ? " Switch discovery on to start checking configured boards."
                    : " Boards are checked on schedule. Results appear after a successful scan; jobs already reviewed are not listed again."}
            </p>
          )}

          {data && <label className="contact-filter"><input type="checkbox" checked={contactOnly} onChange={e => setContactOnly(e.target.checked)} /> Show loaded jobs with contact evidence</label>}
          {data && contactOnly && !data.proposals.some((p: any) => p.data.contactName || p.data.contactEmail || p.data.contactPhone || p.data.contactProfileUrl) && <p className="muted">No loaded jobs have contact details yet. Review a job to add evidence you found.</p>}
          {data && (
            <div className="discovery-horizontal-list">
              {data.proposals.filter((p: any) => !contactOnly || p.data.contactName || p.data.contactEmail || p.data.contactPhone || p.data.contactProfileUrl).map((p: any) => (
                <article key={p.id} className="discovery-horizontal-row">
                  <div className="discovery-row-main">
                    <div className="discovery-row-title-line">
                      <strong className="discovery-row-title">
                        {p.data.title}
                      </strong>
                      {(p.data.contactName || p.data.contactEmail || p.data.contactPhone || p.data.contactProfileUrl) && <span className="discovery-provider-badge">Contact evidence · unverified</span>}
                      <span className="discovery-tag-pending">
                        Pending review
                      </span>
                      {p.data.salary && p.data.salary !== "Not published" && (
                        <span className="discovery-salary-badge">
                          💰 {p.data.salary}
                        </span>
                      )}
                    </div>
                    <div className="discovery-row-sub">
                      <strong>{p.data.company}</strong>
                      <span>·</span>
                      <span>{p.data.location}</span>
                      {p.data.category && p.data.category !== "General" && (
                        <>
                          <span>·</span>
                          <span className="discovery-category-tag">
                            {p.data.category}
                          </span>
                        </>
                      )}
                      {p.data.employmentType &&
                        p.data.employmentType !== "Not published" && (
                          <>
                            <span>·</span>
                            <span>{p.data.employmentType}</span>
                          </>
                        )}
                    </div>
                  </div>

                  <div className="discovery-row-meta">
                    <span>Retrieved</span>
                    <strong>
                      {new Date(p.retrieved_at).toLocaleString()}
                    </strong>
                  </div>

                  <div className="discovery-row-actions">
                    <a
                      href={p.data.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="discovery-btn btn-source-link"
                      title="Open original job posting"
                    >
                      <span>Original job announcement</span>
                      <ArrowSquareOut size={14} weight="bold" />
                    </a>
                    <button
                      type="button"
                      disabled={busy}
                      className="discovery-btn btn-review-job"
                      onClick={() => {
                        setSelected(p);
                        setDraft({
                          ...p.data,
                          requirements: Array.isArray(p.data?.requirements)
                            ? p.data.requirements
                            : [],
                        });
                      }}
                    >
                      <CheckSquare size={14} weight="bold" />
                      <span>Review job</span>
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          {selected && draft && typeof document !== "undefined" &&
            createPortal(
              <div
                className="modal-backdrop"
                onClick={() => setSelected(null)}
                style={{
                  position: "fixed",
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  width: "100vw",
                  height: "100vh",
                  zIndex: 99999,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(10, 25, 20, 0.75)",
                  backdropFilter: "blur(6px)",
                  WebkitBackdropFilter: "blur(6px)",
                  padding: "20px",
                  boxSizing: "border-box",
                }}
              >
                <section
                  className="modal"
                  role="dialog"
                  aria-modal="true"
                  aria-label={"Review: " + selected.data.title}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    maxWidth: "760px",
                    width: "100%",
                    maxHeight: "90vh",
                    overflowY: "auto",
                    boxShadow: "0 25px 70px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.1)",
                    borderRadius: "16px",
                  }}
                >
                  <header style={{ marginBottom: "20px" }}>
                    <h2 style={{ fontSize: "18px", margin: 0, fontWeight: 700 }}>
                      Review: {selected.data.title}
                    </h2>
                    <button
                      className="icon-button"
                      aria-label="Close dialog"
                      type="button"
                      onClick={() => setSelected(null)}
                    >
                      <X size={22} />
                    </button>
                  </header>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act(async () => {
                        await api(
                          "/discovery/proposals/" + selected.id + "/review",
                          "POST",
                          { decision: "approved", job: draft },
                        );
                        setSelected(null);
                        await saved();
                      });
                    }}
                  >
                    <div className="record-form-grid">
                      {[
                        "title",
                        "company",
                        "category",
                        "location",
                        "salary",
                        "employmentType",
                      ].map((k) => (
                        <label key={k}>
                          {
                            (
                              {
                                title: "Job title",
                                company: "Posting company",
                                category: "Category",
                                location: "Location",
                                salary: "Salary",
                                employmentType: "Employment type",
                              } as any
                            )[k]
                          }
                          <input
                            required
                            value={draft[k] ?? ""}
                            onChange={(e) =>
                              setDraft({ ...draft, [k]: e.target.value })
                            }
                          />
                        </label>
                      ))}
                    </div>
                    <label>
                      Published description
                      <textarea
                        rows={6}
                        value={draft.description ?? ""}
                        maxLength={30000}
                        onChange={(e) =>
                          setDraft({ ...draft, description: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      Requirements (one per line)
                      <textarea
                        rows={4}
                        value={
                          Array.isArray(draft.requirements)
                            ? draft.requirements.join("\n")
                            : ""
                        }
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            requirements: e.target.value.split("\n"),
                          })
                        }
                      />
                    </label>
                    {error && <p className="error" role="alert">{error}</p>}
                    <h3>Contact evidence</h3>
                    <p className="muted">Add only details shown in the source. An email found in the description may belong to an application inbox; check it before outreach. Contact details are recorded as evidence and are not automatically verified.</p>
                    <div className="record-form-grid">
                      {([["contactName","Contact person"],["contactRole","Role"],["contactEmail","Email"],["contactPhone","Phone"],["contactProfileUrl","Profile link"],["contactEvidenceUrl","Contact evidence URL"]] as const).map(([key,label]) => (
                        <label key={key}>{label}<input type={key === "contactEmail" ? "email" : key.endsWith("Url") ? "url" : "text"} value={draft[key] || ""} onChange={e => setDraft({...draft,[key]:e.target.value})} placeholder={key === "contactEvidenceUrl" ? "https://… (required for contact details)" : "Not published"} /></label>
                      ))}
                    </div>
                    <p className="muted">Use the original job post or another evidence link for details you observed. A posting company may be a recruitment agency. Missing details remain blank.</p>
                    <div className="discovery-item-actions review-form-actions">
                      <button
                        type="submit"
                        className="discovery-submit-btn"
                        disabled={busy}
                      >
                        <Check size={16} weight="bold" />
                        <span>Approve and add to Recruitment</span>
                      </button>
                      <button
                        type="button"
                        className="discovery-btn btn-reject"
                        disabled={busy}
                        onClick={() =>
                          void act(async () => {
                            await api(
                              "/discovery/proposals/" + selected.id + "/review",
                              "POST",
                              { decision: "rejected" },
                            );
                            setSelected(null);
                            await saved();
                          })
                        }
                      >
                        <X size={15} weight="bold" />
                        <span>Reject job</span>
                      </button>
                      <button
                        type="button"
                        className="discovery-btn btn-cancel"
                        onClick={() => setSelected(null)}
                      >
                        <span>Close review</span>
                      </button>
                    </div>
                  </form>
                </section>
              </div>,
              document.body,
            )}


        </div>
      </section>
      </>}
      {showLogs && data && (
        <DiscoveryLogsModal
          activity={data.activity || []}
          onClose={() => setShowLogs(false)}
        />
      )}
    </>
  );
}
