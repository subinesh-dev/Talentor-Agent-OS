import { DiscoveryLogsModal } from "./DiscoveryLogsModal";
import "./discovery.css";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CaretDown,
  CaretUp,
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
  ChatCircleDots,
  PaperPlaneRight,
  Robot,
} from "@phosphor-icons/react";

type Props = {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  saved: () => Promise<void>;
  onRecord?: (record: any) => void;
  view?: "monitor" | "review" | "verification";
};

export function DiscoveryMonitor({ api, saved, onRecord, view = "monitor" }: Props) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<any>(null),
    [draft, setDraft] = useState<any>(null),
    [showLogs, setShowLogs] = useState(false),
    [showFilters, setShowFilters] = useState(false),
    [filters, setFilters] = useState({ company: "", provider: "", contact: "all", search: "", page: 1 }),
    [jobList, setJobList] = useState<any>({ jobs: [], total: 0, companies: [], providers: [] }),
    [descExpanded, setDescExpanded] = useState(false),
    [scanLimit, setScanLimit] = useState(10),
    [scanResult, setScanResult] = useState("");
  const jobsUrl = "/discovery/jobs?" + new URLSearchParams({ ...filters, page: String(filters.page), stage: view === "verification" ? "verification" : "discovered" }).toString();
  const loadJobs = async () => { if (view !== "monitor") setJobList(await api(jobsUrl)); };
  useEffect(() => { if (view === "monitor") return; let active = true; const refresh = () => api(jobsUrl).then(x => { if (active) setJobList(x) }).catch(e => { if (active) setError(e.message) }); void refresh(); const t = setInterval(() => { if (!document.hidden) void refresh() }, 30000); return () => { active = false; clearInterval(t) } }, [api, jobsUrl, view]);
  const openJob = (p: any) => { if (p.kind === "record") { onRecord?.(p); return; } setSelected(p); setDraft({ ...p.data, requirements: Array.isArray(p.data.requirements) ? p.data.requirements : [] }); setDescExpanded(false); };
  const setFilter = (name: string, value: string) => setFilters(f => ({ ...f, [name]: value, page: 1 }));
  const sourcesSectionRef = useRef<HTMLElement>(null);
  const [formSearchMode, setFormSearchMode] = useState<"company_jobs" | "broad_jobs" | "exact_verification">("company_jobs");
  const [formProvider, setFormProvider] = useState("mantiks");
  const [formCompanyName, setFormCompanyName] = useState("");
  const [formCompanyDomain, setFormCompanyDomain] = useState("");
  const [formKeyword, setFormKeyword] = useState("");
  const [formBoard, setFormBoard] = useState("");
  const [formWindowDays, setFormWindowDays] = useState(30);
  const [formTargetUrl, setFormTargetUrl] = useState("");
  const [contactActions, setContactActions] = useState<any[]>([]);
  const [contactError, setContactError] = useState('');
  useEffect(() => { let active = true; setContactActions([]); setContactError(''); if (selected?.id && selected.data?.provider !== "mindcase") void api('/discovery/proposals/' + encodeURIComponent(selected.id) + '/mantiks-contact').then(x => { if (!active) return; const actions = x.actions || []; setContactActions(actions); const person = actions.find((a: any) => a.action === 'find' && a.status === 'completed')?.result; const email = actions.find((a: any) => a.action === 'email' && a.status === 'completed')?.result?.email; const phone = actions.find((a: any) => a.action === 'phone' && a.status === 'completed')?.result?.phones?.[0]; setDraft((d: any) => d ? { ...d, contactName: d.contactName || person?.name || '', contactRole: d.contactRole || person?.role || '', contactProfileUrl: d.contactProfileUrl || person?.profile || '', contactEmail: d.contactEmail || email || '', contactPhone: d.contactPhone || phone || '' } : d) }).catch(() => { if (active) setContactError('Contact lookup status unavailable.') }); return () => { active = false } }, [selected?.id, api]);
  const descTextareaRef = useRef<HTMLTextAreaElement>(null);

  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [chats, setChats] = useState<
    Record<string, Array<{ sender: "agent" | "user"; text: string; time: string }>>
  >({});
  const [chatInputs, setChatInputs] = useState<Record<string, string>>({});

  const toggleJobChat = (p: any) => {
    if (expandedJobId === p.id) {
      setExpandedJobId(null);
      return;
    }
    setExpandedJobId(p.id);
    if (!chats[p.id]) {
      const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const initialAgentMsg = {
        sender: "agent" as const,
        text: `Local verification helper for ${p.data.title} at ${p.data.company}. Use the saved evidence and contact the employer to confirm the vacancy. Drafts are templates for human review; no message is sent.`,
        time: now,
      };
      setChats((prev) => ({ ...prev, [p.id]: [initialAgentMsg] }));
    }
  };

  const generateAgentAnswer = (job: any, query: string): string => {
    const j = job.data || {};
    if (/outreach|draft|email|message/i.test(query)) return `Draft for human review:\nDear ${j.contactName || "Hiring team"},\nWe saw your posting for ${j.title} at ${j.company}. Is the vacancy still open, and would you consider recruitment support from Talentor?`;
    return `Saved listing: ${j.title} at ${j.company}.\nLocation: ${j.location || "Not published"}.\nSalary: ${j.salary || "Not published"}.\n${(j.requirements || []).join("\n")}\nThis is a local summary of saved data, not an independent verification. Record the employer’s confirmation in the job details.`;
  };

  const handleSendChat = (p: any, textToSend?: string) => {
    const msgText = (textToSend || chatInputs[p.id] || "").trim();
    if (!msgText) return;
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const userMsg = { sender: "user" as const, text: msgText, time: now };

    setChats((prev) => ({
      ...prev,
      [p.id]: [...(prev[p.id] || []), userMsg],
    }));
    setChatInputs((prev) => ({ ...prev, [p.id]: "" }));

    setTimeout(() => {
      const agentReplyText = generateAgentAnswer(p, msgText);
      const replyTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setChats((prev) => ({
        ...prev,
        [p.id]: [...(prev[p.id] || []), { sender: "agent" as const, text: agentReplyText, time: replyTime }],
      }));
    }, 350);
  };

  const handleQuickApprove = (p: any) => {
    if (p.kind === "record") { onRecord?.(p); return; }
    void act(async () => {
      await api("/discovery/proposals/" + p.id + "/review", "POST", {
        decision: "approved",
        job: p.data,
      });
      await saved();
    });
  };

  const handleQuickReject = (p: any) => {
    if (p.kind === "record") { onRecord?.(p); return; }
    void act(async () => {
      await api("/discovery/proposals/" + p.id + "/review", "POST", {
        decision: "rejected",
      });
      await saved();
    });
  };

  useEffect(() => {
    if (descTextareaRef.current) {
      if (descExpanded) {
        descTextareaRef.current.style.height = "auto";
        descTextareaRef.current.style.height = `${descTextareaRef.current.scrollHeight + 4}px`;
      } else {
        descTextareaRef.current.style.height = "84px";
      }
    }
  }, [descExpanded, draft?.description, selected]);
  useEffect(() => {
    const scrollToSources = () => {
      sourcesSectionRef.current?.scrollIntoView({ behavior: "smooth" });
    };
    window.addEventListener("open-discovery-sources", scrollToSources);
    return () => window.removeEventListener("open-discovery-sources", scrollToSources);
  }, []);

  useEffect(() => {
    const handleOpenLogs = () => setShowLogs(true);
    window.addEventListener("open-discovery-logs", handleOpenLogs);
    return () => window.removeEventListener("open-discovery-logs", handleOpenLogs);
  }, []);

  const load = async () => {
    const d = await api("/discovery");
    if (d.monitor) setData(d);
    await loadJobs();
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
        {/* Sources and Coverage Main Section (Inline on Page) */}
        <section
          ref={sourcesSectionRef}
          className="panel discovery-panel discovery-sources-page-section"
          aria-labelledby="sources-page-title"
        >
          <div className="source-dialog-heading">
            <div>
              <h2 id="sources-page-title">Sources and coverage</h2>
              <p className="muted">
                {data?.sources?.length || 0} configured sources · Search enabled sources and review jobs before adding them
              </p>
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
                    onClick={() => setShowLogs(true)}
                  >
                    <ClockCounterClockwise size={14} weight="bold" />
                    <span>Search logs</span>
                  </button>
                  <div className="discovery-count-select-wrap" title="Maximum jobs per scan">
                    <select
                      aria-label="Maximum jobs per scan"
                      value={scanLimit}
                      disabled={busy}
                      className="discovery-btn btn-count-select-header"
                      onChange={(e) => setScanLimit(Number(e.target.value))}
                    >
                      {[1, 5, 10, 20, 50].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                    <CaretDown size={13} weight="bold" className="count-select-caret" />
                  </div>
                  <button
                    type="button"
                    aria-label="Scan now"
                    title="Queue immediate scan for configured sources"
                    disabled={busy}
                    className="discovery-btn btn-scan-now-header"
                    onClick={() => {
                      void act(async () => {
                        setScanResult("");
                        const useMantiks = !data.sources?.some((s: any) => s.enabled && s.provider === 'mindcase') && data.sources?.some((s: any) => s.enabled && s.provider === 'mantiks');
                        if (useMantiks && !window.confirm(`This scan can use up to ${scanLimit * 10} Mantiks credits for ${scanLimit} jobs and available contacts (job, contact, email and phone). Continue?`)) return;
                        const result = await api("/discovery/scan", "POST", { maxJobs: scanLimit, autoContact: !!useMantiks, maxCredits: useMantiks ? scanLimit * 10 : 0 });
                        if (!result.scanned) throw new Error("No enabled source is available. Resume a source in Sources and controls.");
                        setScanResult(result.summary?.pending ? result.summary.message : `${result.summary?.staged ?? 0} new jobs added for review · ${result.summary?.duplicates ?? 0} duplicates skipped.${result.summary?.contactFailures ? ` ${result.summary.contactFailures} contact lookups failed or have uncertain outcomes; check each job.` : ''}`);
                      });
                    }}
                  >
                    <ArrowsClockwise size={14} weight="bold" className={busy ? "spin" : ""} />
                    <span>Scan now</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="discovery-box-content">
            {data ? (
              <div className="discovery-status-banner" style={{ marginBottom: "20px" }}>
                <p className="notice" style={{ margin: 0 }}>
                  Manual discovery · {pendingCount} jobs awaiting review. Scan now checks one enabled source.
                </p>
                {scanResult && <p role="status" style={{ marginTop: "10px", fontWeight: 600 }}>{scanResult}</p>}
              </div>
            ) : (
              <p className="muted">Loading discovery monitor…</p>
            )}

            {/* Mode Tabs */}
            <div className="search-mode-tabs" role="tablist">
              <button
                type="button"
                className={`search-mode-tab ${formSearchMode === "company_jobs" ? "active" : ""}`}
                onClick={() => { setFormSearchMode("company_jobs"); setFormProvider("mantiks"); }}
              >
                🏢 Company Discovery
              </button>
              <button
                type="button"
                className={`search-mode-tab ${formSearchMode === "broad_jobs" ? "active" : ""}`}
                onClick={() => { setFormSearchMode("broad_jobs"); setFormProvider("mantiks"); }}
              >
                🌐 Broad Job Discovery
              </button>
              <button
                type="button"
                className={`search-mode-tab ${formSearchMode === "exact_verification" ? "active" : ""}`}
                onClick={() => { setFormSearchMode("exact_verification"); setFormProvider("mantiks"); }}
              >
                🎯 Exact Job Verification
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(async () => {
                  const boardVal =
                    formSearchMode === "company_jobs"
                      ? formCompanyDomain.trim().toLowerCase()
                      : formSearchMode === "exact_verification"
                        ? formCompanyDomain.trim().toLowerCase() || "linkedin-verification"
                        : formProvider === "mindcase" ? formBoard.trim().toLowerCase().replace(/[^a-z0-9_.-]+/g, "-").slice(0, 100) : formBoard.trim();

                  await api("/discovery/sources", "POST", {
                    provider: formProvider,
                    board: boardVal,
                    companyName: formCompanyName.trim() || undefined,
                    searchMode: formSearchMode,
                    companyDomain: formCompanyDomain.trim().toLowerCase() || undefined,
                    searchKeyword: (formProvider === "mindcase" ? formBoard.trim() : formKeyword.trim()) || undefined,
                    publicationWindowDays: Number(formWindowDays),
                    targetJobUrl: formTargetUrl.trim() || undefined,
                  });
                  setFormCompanyName("");
                  setFormCompanyDomain("");
                  setFormKeyword("");
                  setFormBoard("");
                  setFormTargetUrl("");
                });
              }}
              style={{ marginBottom: "20px" }}
            >
              <div
                className="record-form-grid"
                style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}
              >
                <label>
                  Discovery provider
                  <select
                    value={formProvider}
                    onChange={(e) => { setFormProvider(e.target.value); if (e.target.value === "mindcase") setFormWindowDays(30); }}
                    aria-label="Discovery platform"
                  >
                    {formSearchMode === "company_jobs" && (
                      <>
                        <option value="mantiks">Mantiks (Company Jobs API · verified)</option>
                        <option value="greenhouse">Greenhouse (Public Career Board)</option>
                        <option value="lever">Lever (Public Career Board)</option>
                        <option value="ashby">Ashby (Public Career Board)</option>
                      </>
                    )}
                    {formSearchMode === "broad_jobs" && (
                      <>
                        <option value="mantiks">Mantiks (v2 Preview)</option>
                        <option value="mindcase">Mindcase · LinkedIn Jobs</option>
                        <option value="jsearch">Multi-Platform Aggregator (JSearch)</option>
                        <option value="serpapi">Google Jobs via SerpAPI</option>
                        <option value="jooble">Jooble (Singapore Vacancies)</option>
                      </>
                    )}
                    {formSearchMode === "exact_verification" && (
                      <option value="mantiks">Mantiks (Exact Licensed API Verification)</option>
                    )}
                  </select>
                </label>

                {formSearchMode === "company_jobs" && (
                  <>
                    <label>
                      Company name
                      <input
                        value={formCompanyName}
                        onChange={(e) => setFormCompanyName(e.target.value)}
                        placeholder="e.g. Acheron Trading"
                        required
                        aria-label="Company name"
                      />
                    </label>
                    <label>
                      Company website / domain
                      <input
                        value={formCompanyDomain}
                        onChange={(e) => setFormCompanyDomain(e.target.value)}
                        placeholder="e.g. acherontrading.com"
                        required
                        pattern="[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}"
                        aria-label="Company website domain"
                      />
                    </label>
                    <label>
                      Role keyword (optional)
                      <input
                        value={formKeyword}
                        onChange={(e) => setFormKeyword(e.target.value)}
                        placeholder="e.g. Senior Software Engineer"
                        aria-label="Role keyword"
                      />
                    </label>
                  </>
                )}

                {formSearchMode === "broad_jobs" && (
                  <>
                    <label>
                      Job title / Keyword
                      <input
                        value={formBoard}
                        onChange={(e) => setFormBoard(e.target.value)}
                        placeholder="e.g. accounting, software-engineer, sales"
                        required
                        aria-label="Search identifier"
                      />
                    </label>
                  </>
                )}

                {formSearchMode === "exact_verification" && (
                  <>
                    <label>
                      Target LinkedIn Job URL
                      <input
                        value={formTargetUrl}
                        onChange={(e) => setFormTargetUrl(e.target.value)}
                        placeholder="https://www.linkedin.com/jobs/view/4482943207/"
                        required
                        type="url"
                        aria-label="Target job URL"
                      />
                    </label>
                    <label>
                      Employer domain
                      <input
                        value={formCompanyDomain}
                        onChange={(e) => setFormCompanyDomain(e.target.value)}
                        placeholder="e.g. acherontrading.com"
                        required
                        pattern="[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}"
                        aria-label="Company domain"
                      />
                    </label>
                  </>
                )}

                <label>
                  Publication window
                  <select
                    value={formWindowDays}
                    onChange={(e) => setFormWindowDays(Number(e.target.value))}
                    aria-label="Publication window"
                  >
                    <option value={7}>Last 7 days</option>
                    <option value={30}>Last 30 days</option>
                    {formProvider !== "mindcase" && <><option value={60}>Last 60 days</option>
                      <option value={90}>Last 90 days (standard)</option></>}
                  </select>
                </label>
              </div>
              <button
                type="submit"
                className="discovery-submit-btn"
                disabled={busy}
                style={{ marginTop: "12px" }}
              >
                <Plus size={16} weight="bold" />
                <span>Configure {formSearchMode === "company_jobs" ? "Company Source" : formSearchMode === "exact_verification" ? "Verification Target" : "Broad Search"}</span>
              </button>
            </form>

            {data && !data.sources.length && (
              <p className="muted">
                No discovery sources are configured. Add a board above to get started.
              </p>
            )}
            <p className="muted">Mantiks company discovery searches licensed employer vacancies. Reposted roles are preserved and deduplicated.</p>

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
                          {s.provider} · {s.search_mode === "company_jobs" ? "Company: " + (s.company_domain || s.board) : s.board}
                        </span>
                        {s.search_keyword && (
                          <span className="discovery-provider-badge" style={{ background: "rgba(59, 130, 246, 0.15)", color: "#60a5fa" }}>
                            Keyword: {s.search_keyword}
                          </span>
                        )}
                      </div>
                      <div className="discovery-row-sub">
                        {s.last_summary && (
                          <span>
                            {s.last_summary.rawReturned ?? s.last_summary.examined ?? 0} examined · {s.last_summary.staged ?? 0} new proposals ·{" "}
                            {s.last_summary.duplicates ?? 0} duplicates
                            {s.last_summary.creditsUsed ? ` · ${s.last_summary.creditsUsed} credits` : ""}
                          </span>
                        )}
                        {s.last_summary?.pending && <span>{s.last_summary.message}</span>}
                        {s.provider === "mindcase" && <span>Mindcase: {data.providers?.mindcase?.configured ? "Key configured" : "Backend key required"} · {data.providers?.mindcase?.enabled ? "Scans enabled" : "Scans disabled"}. Recruiter details appear when supplied; email and phone are not guaranteed.</span>}
                        {s.last_summary?.endpoint && (
                          <small className="muted" style={{ display: "block", fontSize: "11px" }}>
                            Endpoint: {s.last_summary.endpoint} ({s.last_summary.httpStatus || 200})
                          </small>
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
                    </div>

                    <div className="discovery-row-actions">

                      <button
                        type="button"
                        disabled={busy}
                        className="discovery-btn btn-scan-now-header"
                        title="Scan this source immediately"
                        onClick={() => {
                          void act(async () => {
                            setScanResult("");
                            const res = await api("/discovery/sources/" + s.id + "/scan", "POST", { maxJobs: scanLimit });
                            setScanResult(res.summary?.pending ? res.summary.message : `Scan complete for ${s.company_name}: ${res.summary?.staged ?? 0} staged, ${res.summary?.duplicates ?? 0} duplicates.`);
                          });
                        }}
                      >
                        <ArrowsClockwise size={13} weight="bold" />
                        <span>Scan source</span>
                      </button>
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
                        <span>{s.enabled ? "Pause" : "Resume"}</span>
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
        </section>
      </>}
      {(view === "review" || view === "verification") && <>
        <section aria-label={view === "review" ? "Discovered jobs" : "In verification"}>
          <div className="section-heading"><h2>{view === "review" ? "Discovered jobs" : "In verification"}</h2><span className="discovery-count-badge pending">{jobList.total} jobs</span><button type="button" className="secondary" aria-expanded={showFilters} aria-controls="job-filters" onClick={() => setShowFilters(x => !x)}>Filters</button></div>
          <div className="discovery-box-content">
            <p className="muted">{view === "review" ? "All fetched jobs are saved here. Review a job before moving it to client verification." : "Jobs your team has moved here for vacancy confirmation and service agreement."}</p>
            {showFilters && <div id="job-filters" className="job-filter-controls">
              <label>Search jobs<input value={filters.search} placeholder="Title, company or location" onChange={e => setFilter("search", e.target.value)} /></label>
              <label>Recruiter details<select aria-label="Recruiter details" value={filters.contact} onChange={e => setFilter("contact", e.target.value)}><option value="all">All jobs</option><option value="any">With contact details</option><option value="email">With email</option><option value="phone">With phone</option><option value="missing">Without contact details</option></select></label>
              <label>Company<select aria-label="Company" value={filters.company} onChange={e => setFilter("company", e.target.value)}><option value="">All companies</option>{jobList.companies.map((x: string) => <option key={x}>{x}</option>)}</select></label>
              <label>Source<select aria-label="Source" value={filters.provider} onChange={e => setFilter("provider", e.target.value)}><option value="">All sources</option>{jobList.providers.map((x: string) => <option key={x}>{x}</option>)}</select></label>
              <button type="button" className="secondary" onClick={() => setFilters({ company: "", provider: "", contact: "all", search: "", page: 1 })}>Clear filters</button>
              <p className="muted">Contact details may be unverified. Check the evidence before outreach.</p>
            </div>}
            {!jobList.jobs.length && <p>No jobs in this view. {view === "review" ? "Run a search in Job Discovery or adjust your filters." : "Review a discovered job to move it into verification."}</p>}
            {data && (
              <div className="discovery-horizontal-list">
                {jobList.jobs.map((p: any) => (
                  <div
                    key={p.id}
                    className={`discovery-job-card ${expandedJobId === p.id ? "expanded" : ""}`}
                  >
                    <article className="discovery-horizontal-row">
                      <div className="discovery-row-main">
                        <div className="discovery-row-title-line">
                          <strong className="discovery-row-title">
                            {p.data.title}
                          </strong>
                          {p.agency_restriction_status === "agency_restricted" && (
                            <span className="discovery-restriction-badge restricted" title={p.agency_restriction_evidence || "Explicit restriction on recruitment agencies"}>
                              🚫 Direct Hire Only
                            </span>
                          )}
                          {p.agency_restriction_status === "requires_manual_review" && (
                            <span className="discovery-restriction-badge review" title={p.agency_restriction_evidence || "Manual agency review required"}>
                              ⚠️ Agency Review Required
                            </span>
                          )}
                          {p.is_reposted && (
                            <span className="discovery-repost-badge" title="Historical reposted vacancy preserved">
                              🔄 Reposted
                            </span>
                          )}
                          {p.data.contactEmail && (
                            <span className="discovery-contact-badge" title="Published application email in description">
                              ✉️ {p.data.contactEmail}
                            </span>
                          )}
                          <span className="discovery-tag-pending">
                            {view === "review" ? "Discovered" : "In verification"}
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
                        {view === "review" && p.kind === "record" && <button type="button" className="secondary" disabled={busy} onClick={() => void act(async () => { await api("/discovery/jobs/" + p.id + "/verification", "POST"); await saved(); })}>Move to verification</button>}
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

                        {view === "review" ? <button type="button" className="discovery-btn btn-scan-now-header" onClick={() => openJob(p)}><CheckSquare size={16} weight="bold" /><span>Review job</span></button> : <button
                          type="button"
                          className={`discovery-btn btn-chat-toggle ${expandedJobId === p.id ? "active" : ""}`}
                          onClick={() => toggleJobChat(p)}
                          title="Verify job details with AI Copilot"
                        >
                          <ChatCircleDots size={16} weight="bold" />
                          <span>{expandedJobId === p.id ? "Close chat" : "Verify & Chat"}</span>
                          {expandedJobId === p.id ? <CaretUp size={13} weight="bold" /> : <CaretDown size={13} weight="bold" />}
                        </button>}
                      </div>
                    </article>

                    {/* Dropdown Chat Interface */}
                    {view === "verification" && expandedJobId === p.id && (
                      <div className="verification-chat-dropdown">
                        <div className="verification-chat-header">
                          <div className="verification-agent-info">
                            <div className="verification-agent-avatar">
                              <Robot size={20} weight="fill" />
                              <span className="agent-online-dot" />
                            </div>
                            <div>
                              <div className="verification-agent-title">
                                <strong style={{ fontSize: 13, color: "var(--ink)" }}>Verification Agent</strong>
                                <span className="verification-status-pill">AI Copilot</span>
                              </div>
                              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                                Autonomous Singapore job analysis & qualification engine
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="source-dialog-close"
                            style={{ padding: "4px 8px", fontSize: 12, borderRadius: 6 }}
                            onClick={() => setExpandedJobId(null)}
                          >
                            <X size={14} weight="bold" />
                          </button>
                        </div>

                        {/* Message Stream */}
                        <div className="verification-chat-body">
                          {(chats[p.id] || []).map((msg, idx) => (
                            <div key={idx} className={`verification-msg-row ${msg.sender}`}>
                              {msg.sender === "agent" && (
                                <div className="msg-avatar">
                                  <Robot size={15} weight="fill" />
                                </div>
                              )}
                              <div className={`verification-msg-bubble ${msg.sender}`}>
                                {msg.text}
                                <span className="msg-time">{msg.time}</span>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Quick Prompt Chips */}
                        <div className="verification-quick-chips">
                          <button
                            type="button"
                            onClick={() => handleSendChat(p, "What are the key technical requirements?")}
                          >
                            📋 Requirements
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSendChat(p, "Verify company legitimacy and source authentications")}
                          >
                            🏢 Verify Company
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSendChat(p, "What is the market salary benchmark for this position?")}
                          >
                            💰 Salary benchmark
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSendChat(p, "Draft a recruiter outreach message to the employer")}
                          >
                            ✍️ Draft outreach
                          </button>
                        </div>

                        {/* Interactive Input Form */}
                        <form
                          className="verification-chat-input-bar"
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleSendChat(p);
                          }}
                        >
                          <input
                            type="text"
                            placeholder="Ask verification agent about this role, requirements, or employer..."
                            value={chatInputs[p.id] || ""}
                            onChange={(e) =>
                              setChatInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                            }
                          />
                          <button
                            type="submit"
                            className="chat-send-btn"
                            disabled={!chatInputs[p.id]?.trim() || busy}
                          >
                            <span>Ask</span>
                            <PaperPlaneRight size={13} weight="bold" />
                          </button>
                        </form>

                        {/* Bottom Decision / Verification Actions */}
                        <div className="verification-dropdown-footer">
                          <span className="footer-left-info">
                            Provider: <strong>{p.provider}</strong> · ID: {p.id.slice(0, 8)}
                          </span>
                          <div className="footer-action-buttons">
                            <button
                              type="button"
                              disabled={busy}
                              className="discovery-btn btn-reject"
                              style={{
                                background: "rgba(239, 68, 68, 0.12)",
                                color: "#f87171",
                                border: "1px solid rgba(239, 68, 68, 0.3)",
                                borderRadius: 8,
                                padding: "6px 12px",
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: "pointer",
                              }}
                              onClick={() => handleQuickReject(p)}
                            >
                              <X size={13} weight="bold" />
                              <span>Reject</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              className="discovery-btn"
                              style={{
                                background: "rgba(255, 255, 255, 0.08)",
                                color: "var(--ink)",
                                border: "1px solid var(--line)",
                                borderRadius: 8,
                                padding: "6px 12px",
                                fontSize: 12,
                                fontWeight: 600,
                                cursor: "pointer",
                              }}
                              onClick={() => {
                                if (p.kind === "record") { onRecord?.(p); return; }
                                setSelected(p);
                                setDraft({
                                  ...p.data,
                                  requirements: Array.isArray(p.data?.requirements)
                                    ? p.data.requirements
                                    : [],
                                });
                                setDescExpanded(false);
                              }}
                            >
                              <span>Edit details</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              className="discovery-btn"
                              style={{
                                background: "#10b981",
                                color: "#022c22",
                                border: "none",
                                borderRadius: 8,
                                padding: "6px 14px",
                                fontSize: 12,
                                fontWeight: 700,
                                cursor: "pointer",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 6,
                              }}
                              onClick={() => handleQuickApprove(p)}
                            >
                              <Check size={14} weight="bold" />
                              <span>Open confirmation details</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <nav className="job-list-pagination" aria-label="Job list pagination">
              <button type="button" className="secondary" disabled={filters.page === 1} onClick={() => setFilters(f => ({ ...f, page: f.page - 1 }))}>Previous</button>
              <span>Page {filters.page} · {jobList.total} results</span>
              <button type="button" className="secondary" disabled={filters.page * 25 >= jobList.total} onClick={() => setFilters(f => ({ ...f, page: f.page + 1 }))}>Next</button>
            </nav>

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
                      <div className="discovery-desc-wrapper">
                        <label>
                          Published job description
                          <textarea
                            ref={descTextareaRef}
                            value={draft.description ?? ""}
                            maxLength={30000}
                            onChange={(e) =>
                              setDraft({ ...draft, description: e.target.value })
                            }
                            style={{
                              overflow: "hidden",
                              resize: "none",
                              height: descExpanded ? "auto" : "84px",
                            }}
                          />
                        </label>
                        {((draft.description ?? "").length > 160 || (draft.description ?? "").includes("\n")) && (
                          <button
                            type="button"
                            className="read-more-desc-btn"
                            onClick={() => setDescExpanded(!descExpanded)}
                          >
                            <span>{descExpanded ? "Show less" : "Read more"}</span>
                            {descExpanded ? (
                              <CaretUp size={13} weight="bold" />
                            ) : (
                              <CaretDown size={13} weight="bold" />
                            )}
                          </button>
                        )}
                      </div>
                      {error && <p className="error" role="alert">{error}</p>}

                      {/* Recruitment Restrictions Banner */}
                      <div className={`agency-restriction-box ${selected.agency_restriction_status === "agency_restricted" ? "" : selected.agency_restriction_status === "requires_manual_review" ? "review" : "clear"}`}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                          <strong>
                            {selected.agency_restriction_status === "agency_restricted"
                              ? "🚫 Recruitment Agency Restriction Detected"
                              : selected.agency_restriction_status === "requires_manual_review"
                                ? "⚠️ Manual Agency Review Required"
                                : "✅ No Recruitment Restrictions Detected"}
                          </strong>
                          <span className={`discovery-badge ${selected.agency_restriction_status === "agency_restricted" ? "paused" : "active"}`}>
                            {selected.agency_restriction_status === "agency_restricted" ? "Restricted" : selected.agency_restriction_status === "requires_manual_review" ? "Review" : "Clean"}
                          </span>
                        </div>
                        {selected.agency_restriction_evidence && (
                          <p style={{ margin: "6px 0 0", fontStyle: "italic", fontSize: "12px" }}>
                            &ldquo;{selected.agency_restriction_evidence}&rdquo;
                          </p>
                        )}
                        {selected.agency_restriction_status === "agency_restricted" && (
                          <p style={{ margin: "6px 0 0", fontSize: "11px", opacity: 0.9 }}>
                            Direct applicants only. Automated headhunter and agency outreach is restricted for this position.
                          </p>
                        )}
                      </div>

                      {/* Contact Intelligence Section */}
                      <h3 style={{ marginTop: "24px" }}>Contact Intelligence</h3>
                      <div className="contact-intel-grid">
                        {/* Category A: Published Application Contact */}
                        <div className="contact-intel-card">
                          <h4>
                            <span>✉️ Published Application Contact</span>
                            <span className="discovery-badge active">In Description</span>
                          </h4>
                          {draft.contactEmail ? (
                            <>
                              <p style={{ margin: "4px 0" }}><strong>Email:</strong> {draft.contactEmail}</p>
                              <p style={{ margin: "4px 0" }}><strong>Status:</strong> Published in vacancy announcement</p>
                              {selected.contact_evidence?.find((c: any) => c.email === draft.contactEmail)?.evidenceSnippet && (
                                <div className="contact-intel-snippet">
                                  &ldquo;{selected.contact_evidence.find((c: any) => c.email === draft.contactEmail).evidenceSnippet}&rdquo;
                                </div>
                              )}
                            </>
                          ) : (
                            <p className="muted">No public application email was found inside the job description.</p>
                          )}
                        </div>

                        {/* Category B: Verified Job Poster */}
                        <div className="contact-intel-card">
                          <h4>
                            <span>👤 {selected.data?.provider === "mindcase" ? "Provider-reported recruiter" : "Verified Job Poster"}</span>
                            <span className="discovery-badge paused">Unverified</span>
                          </h4>
                          <p className="muted" style={{ margin: "4px 0" }}>
                            {selected.data?.provider === "mindcase" ? "Mindcase recruiter details are shown below when supplied. Verify the person and their connection to this vacancy before outreach." : "No independently verified poster was proven from direct platform signatures. Published description contacts above are recorded as applicant inquiries, not verified posters."}
                          </p>
                        </div>

                        {/* Category C: Recommended Hiring Contacts */}
                        <div className="contact-intel-card">
                          <h4>
                            <span>🤝 Recommended Hiring Contacts</span>
                            <span className="discovery-provider-badge">{selected.data?.provider === "mindcase" ? "Mindcase API" : "Mantiks API"}</span>
                          </h4>
                          {contactError && <p className="error" role="alert">{contactError}</p>}
                          {selected.data?.provider === "mindcase" ? (
                            <>
                              {draft.contactName && <p>{draft.contactName} · Provider reported</p>}
                              {draft.contactProfileUrl && <p><a href={draft.contactProfileUrl} target="_blank" rel="noreferrer">Open recruiter profile</a></p>}
                              {!draft.contactName && !draft.contactProfileUrl && <p className="muted">Mindcase did not return a recruiter for this vacancy.</p>}
                            </>
                          ) : contactActions.length > 0 ? (
                            contactActions.map((item) => (
                              <div key={item.action} style={{ marginBottom: "6px" }}>
                                <strong>{item.action}: {item.status}</strong>
                                {item.result?.found === false && <p className="muted">No suggested contact found.</p>}
                                {item.result?.name && <p>{item.result.name} · {item.result.role}</p>}
                                {item.result?.profile && <p><a href={item.result.profile} target="_blank" rel="noreferrer">Open profile</a></p>}
                                {item.result?.email && <p>Email: {item.result.email} ({item.result.status})</p>}
                                {item.result?.phones?.length > 0 && <p>Phone: {item.result.phones.join(", ")}</p>}
                              </div>
                            ))
                          ) : (
                            <p className="muted">Automatic contact enrichment is available when authorized.</p>
                          )}
                        </div>
                      </div>

                      <h4 style={{ margin: "16px 0 8px" }}>Auditable Contact Fields</h4>
                      <div className="record-form-grid">
                        {([["contactName", "Contact person"], ["contactRole", "Role"], ["contactEmail", "Email"], ["contactPhone", "Phone"], ["contactProfileUrl", "Profile link"], ["contactEvidenceUrl", "Contact evidence URL"]] as const).map(([key, label]) => (
                          <label key={key}>{label}<input type={key === "contactEmail" ? "email" : key.endsWith("Url") ? "url" : "text"} value={draft[key] || ""} onChange={e => setDraft({ ...draft, [key]: e.target.value })} placeholder={key === "contactEvidenceUrl" ? "https://… (required for contact details)" : "Not published"} /></label>
                        ))}
                      </div>
                      <p className="muted">Use the original job post or another evidence link for details you observed. Missing details remain blank.</p>
                      <div className="discovery-item-actions review-form-actions">
                        <button
                          type="submit"
                          className="discovery-submit-btn"
                          disabled={busy}
                        >
                          <Check size={16} weight="bold" />
                          <span>Approve and move to verification</span>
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
