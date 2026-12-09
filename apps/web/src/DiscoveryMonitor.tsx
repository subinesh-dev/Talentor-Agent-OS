import { EmployerAvatar, LinkedInIcon } from "./AgentAvatar";
import {RecruiterOutreach} from "./RecruiterOutreach";
import { DiscoveryLogsModal } from "./DiscoveryLogsModal";
import GlassFolder, { type ArtPreset, type FolderFile } from "./components/ui/glass-folder-cards";
import { pageLabel } from "./job-page-labels";
import "./agent-match.css";
import "./discovery.css";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Envelope,
  EnvelopeSimple,
  CaretDown,
  CaretLeft,
  CaretRight,
  CaretUp,
  CheckSquare,
  List,
  MagnifyingGlass,
  Phone,
  Plus,
  Play,
  Pause,
  ArrowsClockwise,
  ArrowsDownUp,
  ArrowSquareOut,
  Check,
  SlidersHorizontal,
  Sparkle,
  SquaresFour,
  Stack,
  X,
  ClockCounterClockwise,
  CircleNotch,
  Trash,
  User,
  PencilSimple,
} from "@phosphor-icons/react";

type Props = {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  saved: () => Promise<void>;
  onRecord?: (record: any) => void;
  refreshTrigger?: unknown;
  view?: "monitor" | "review" | "verification";
  headerLeft?: ReactNode;
  onJobCount?: (count: number | null) => void;
};

function cleanJobText(value: unknown) {
  if (typeof value !== "string") return "";
  return value
    .replace(/<\/?(?:p|li|br|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function jobFieldText(value: unknown) {
  const text = cleanJobText(value);
  return text && !/^(?:not published|unknown|not stated)$/i.test(text)
    ? text
    : "Not published";
}

export function jobBasicDetails(data: Record<string, unknown>) {
  return [
    ["Location", jobFieldText(data.location)],
    ["Employment type", jobFieldText(data.employmentType)],
    ["Salary", jobFieldText(data.salary)],
    ["Contact person", jobFieldText(data.contactName)],
  ] as const;
}

export function candidateNeedSummary(data: Record<string, unknown>) {
  const aiSummary = cleanJobText(data.summary || data.candidateSummary).replace(/\n+/g, " ").trim();
  if (aiSummary) return aiSummary;
  const reqs = Array.isArray(data.requirements)
    ? data.requirements.map((item) => cleanJobText(item)).filter(Boolean)
    : [];
  if (reqs.length > 0) {
    const shown = reqs.slice(0, 4).join(", ");
    const extra = reqs.length > 4 ? ` (+${reqs.length - 4} more)` : "";
    return `Looking for candidates with ${shown}${extra}.`;
  }
  const rawDesc = cleanJobText(data.description)
    .replace(/(?<=[a-z0-9])(?=(?:Our client|The role|We are|You will|About the role|Responsibilities|Requirements)\b)/g, " ")
    .replace(/\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!rawDesc) return "No candidate summary or requirements published yet.";
  const roleStart = rawDesc.search(/\b(?:About the role|Job Overview|The Role|Role Summary|Key Responsibilities|Responsibilities|What you(?:'|’)ll do|We are looking for|Our client is)\b/i);
  const desc = (roleStart > 0 && roleStart < 700 ? rawDesc.slice(roleStart) : rawDesc)
    .replace(/^(?:About the role|Job Overview|The Role|Role Summary)\s*:?\s*/i, "")
    .trim();
  if (desc.length <= 320) return desc;
  const sliced = desc.slice(0, 320);
  const sentenceBreak = sliced.lastIndexOf(". ");
  if (sentenceBreak > 120) return sliced.slice(0, sentenceBreak + 1).trim();
  const wordBreak = sliced.lastIndexOf(" ");
  return (wordBreak > 180 ? sliced.slice(0, wordBreak) : sliced).trim() + "…";
}
export function JobSourceButton({ source }: { source: unknown }) {
  const url = typeof source === "string" ? URL.parse(source) : null;
  const available = url && ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
  const icon = <ArrowSquareOut size={20} aria-hidden="true" />;
  if (!available) return (
    <button type="button" className="secondary job-row-action job-source-icon" disabled
      aria-label="Original job posting unavailable" title="Original job posting unavailable">
      {icon}
    </button>
  );
  return (
    <a href={url.href} target="_blank" rel="noreferrer" className="secondary job-row-action job-source-icon"
      aria-label="Open original job posting" title="Open original job posting">
      {icon}
    </a>
  );
}

type RecruiterContactMedium = "email" | "chat";

export function JobFolderContactActions({
  profileUrl,
  email,
  phone,
}: {
  profileUrl?: unknown;
  email?: unknown;
  phone?: unknown;
}) {
  const parsedProfile = typeof profileUrl === "string" ? URL.parse(profileUrl.trim()) : null;
  const safeProfile =
    parsedProfile && parsedProfile.protocol === "https:" && !parsedProfile.username && !parsedProfile.password
      ? parsedProfile.href
      : "";
  const address = typeof email === "string" ? email.trim() : "";
  const safeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
    ? `mailto:${encodeURIComponent(address).replace("%40", "@")}`
    : "";
  const number = typeof phone === "string" ? phone.trim().replace(/[\s().-]/g, "") : "";
  const safePhone = /^\+?\d{7,15}$/.test(number) ? `tel:${number}` : "";

  return (
    <div className="candidate-contact">
      {safeProfile ? (
        <a
          className="candidate-contact-action candidate-contact-action--linkedin"
          href={safeProfile}
          target="_blank"
          rel="noreferrer"
          aria-label="Open LinkedIn profile"
          title="Open LinkedIn profile"
          onClick={(e) => e.stopPropagation()}
        >
          <LinkedInIcon size={18} aria-hidden="true" />
        </a>
      ) : (
        <button
          type="button"
          className="candidate-contact-action"
          disabled
          aria-label="LinkedIn link unavailable"
          title="LinkedIn link unavailable"
        >
          <LinkedInIcon size={18} aria-hidden="true" />
        </button>
      )}
      {safeEmail ? (
        <a
          className="candidate-contact-action"
          href={safeEmail}
          aria-label="Mail"
          title="Mail"
          onClick={(e) => e.stopPropagation()}
        >
          <EnvelopeSimple size={18} aria-hidden="true" />
        </a>
      ) : (
        <button
          type="button"
          className="candidate-contact-action"
          disabled
          aria-label="Mail unavailable"
          title="Mail unavailable"
        >
          <EnvelopeSimple size={18} aria-hidden="true" />
        </button>
      )}
      {safePhone ? (
        <a
          className="candidate-contact-action"
          href={safePhone}
          aria-label="Call"
          title="Call"
          onClick={(e) => e.stopPropagation()}
        >
          <Phone size={18} aria-hidden="true" />
        </a>
      ) : (
        <button
          type="button"
          className="candidate-contact-action"
          disabled
          aria-label="Call unavailable"
          title="Call unavailable"
        >
          <Phone size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function RecruiterContactButtons({ email, phone, profile, openDraft, expandedMedium, onOpen, singleAvailableOnly = false, hideProfile = false }: {
  email: unknown;
  phone?: unknown;
  profile: unknown;
  openDraft: boolean;
  expandedMedium?: RecruiterContactMedium;
  onOpen: (medium: RecruiterContactMedium) => void;
  singleAvailableOnly?: boolean;
  hideProfile?: boolean;
}) {
  const emailAvailable = typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const phoneAvailable = typeof phone === "string" && phone.trim().length >= 6;
  const profileUrl = typeof profile === "string" ? URL.parse(profile) : null;
  const profileAvailable = profileUrl?.protocol === "https:" && !profileUrl.username && !profileUrl.password;
  const actions: Array<{
    key: string;
    medium: RecruiterContactMedium;
    Icon: typeof Envelope;
    available: boolean;
    label: string;
    missing: string;
  }> = [
    { key: "email", medium: "email", Icon: Envelope, available: emailAvailable,
      label: openDraft ? "Open recruiter email draft" : "View recruiter email", missing: "Recruiter email unavailable" },
    { key: "phone", medium: "email", Icon: Phone, available: phoneAvailable,
      label: "View recruiter phone", missing: "Recruiter phone unavailable" },
    ...(hideProfile
      ? []
      : [{ key: "chat", medium: "chat" as const, Icon: User, available: profileAvailable,
          label: openDraft ? "Open recruiter message draft" : "View recruiter profile", missing: "Recruiter profile unavailable" }]),
  ];

  const availableActions = actions.filter((a) => a.available);
  const visibleActions = singleAvailableOnly
    ? availableActions.slice(0, 1)
    : availableActions;

  if (!visibleActions.length) {
    return <span className="job-contact-spacer" aria-hidden="true" />;
  }

  return visibleActions.map(({ key, medium, Icon, label }) => (
    <button
      key={key}
      type="button"
      className="secondary job-row-action job-contact-icon"
      aria-label={label}
      title={label}
      aria-expanded={openDraft ? expandedMedium === medium : undefined}
      onClick={() => onOpen(medium)}
    >
      <Icon size={20} aria-hidden="true" />
    </button>
  ));
}

export function DiscoveryMonitor({ api, saved, onRecord, refreshTrigger, view = "monitor", headerLeft, onJobCount }: Props) {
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
    [scanResult, setScanResult] = useState(""),
    [viewMode, setViewMode] = useState<"list" | "grid">("list"),
    [sortBy, setSortBy] = useState<"recent" | "title_asc" | "title_desc" | "company_asc">("recent"),
    [sortMenuOpen, setSortMenuOpen] = useState(false),
    [showAiDrawer, setShowAiDrawer] = useState(false),
    [aiInput, setAiInput] = useState(""),
    [aiQuery, setAiQuery] = useState(""),
    [batchRuns, setBatchRuns] = useState<Array<{ id: string; created_at: string; sourceIds: string[] }>>([]),
    [selectedBatchId, setSelectedBatchId] = useState("");
  useEffect(() => {
    if (view !== "review") return;
    let cancelled = false;
    api("/discovery/chat")
      .then((res: any) => {
        if (cancelled) return;
        const runs = Array.isArray(res?.runs) ? res.runs : [];
        const mapped = runs
          .map((run: any) => ({
            id: String(run.id),
            created_at: String(run.created_at ?? ""),
            sourceIds: Array.isArray(run.requests)
              ? run.requests
                  .map((req: any) => req?.source_id)
                  .filter((id: unknown): id is string => typeof id === "string" && Boolean(id))
              : [],
          }))
          .filter((run: { sourceIds: string[] }) => run.sourceIds.length > 0);
        setBatchRuns(mapped);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api, view, refreshTrigger]);

  const activeFilterCount =
    (filters.contact !== "all" ? 1 : 0) +
    (filters.company ? 1 : 0) +
    (filters.provider ? 1 : 0);

  const selectedBatchSourceIds = selectedBatchId
    ? new Set(batchRuns.find((run) => run.id === selectedBatchId)?.sourceIds ?? [])
    : null;

  const aiTokens = aiQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  const shownJobs = [...(Array.isArray(jobList.jobs) ? jobList.jobs : [])]
    .filter((p: any) => {
      if (selectedBatchSourceIds && !selectedBatchSourceIds.has(p.source_id)) return false;
      if (aiTokens.length) {
        const haystack = [
          p.data?.title,
          p.data?.company,
          p.data?.location,
          p.data?.category,
          p.data?.description,
          p.data?.contactName,
          p.data?.contactEmail,
          p.data?.contactPhone,
          p.data?.provider,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!aiTokens.every((token) => haystack.includes(token))) return false;
      }
      return true;
    })
    .sort((a: any, b: any) => {
      if (sortBy === "title_asc") {
        return String(a.data?.title ?? "").localeCompare(String(b.data?.title ?? ""));
      }
      if (sortBy === "title_desc") {
        return String(b.data?.title ?? "").localeCompare(String(a.data?.title ?? ""));
      }
      if (sortBy === "company_asc") {
        return String(a.data?.company ?? "").localeCompare(String(b.data?.company ?? ""));
      }
      return 0;
    });

  const [outreachMedium,setOutreachMedium]=useState<"email"|"chat">("email");
  const jobsUrl = "/discovery/jobs?" + new URLSearchParams({ ...filters, page: String(filters.page), stage: view === "verification" ? "verification" : "all" }).toString();
  const [jobListStatus, setJobListStatus] = useState<{ url: string; error?: string }>();
  const jobRequest = useRef({ url: "", sequence: 0, pendingUrl: "" });
  const lastRefreshTrigger = useRef(refreshTrigger);
  const jobListError = jobListStatus?.url === jobsUrl ? jobListStatus.error : undefined;
  const jobListLoading = jobListStatus?.url !== jobsUrl;
  const loadJobs = useCallback(async (force = false) => {
    if (jobRequest.current.url !== jobsUrl) return;
    if (!force && jobRequest.current.pendingUrl === jobsUrl) return;
    const sequence = ++jobRequest.current.sequence;
    jobRequest.current.pendingUrl = jobsUrl;
    try {
      const result = await api(jobsUrl);
      if (sequence !== jobRequest.current.sequence) return;
      setJobList(result);
      setJobListStatus({ url: jobsUrl });
      onJobCount?.(typeof result?.total === "number" ? result.total : null);
    } catch (cause) {
      if (sequence !== jobRequest.current.sequence) return;
      const error = cause instanceof Error ? cause.message : "Could not load jobs.";
      setJobListStatus({ url: jobsUrl, error });
      onJobCount?.(null);
    } finally {
      if (sequence === jobRequest.current.sequence) jobRequest.current.pendingUrl = "";
    }
  }, [api, filters, jobsUrl, onJobCount, view]);
  useEffect(() => {
    if (view === "monitor") return;
    const queryChanged = jobRequest.current.url !== jobsUrl;
    jobRequest.current.url = jobsUrl;
    if (queryChanged) void loadJobs();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadJobs();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [jobsUrl, loadJobs, view]);
  useEffect(() => {
    const changed = lastRefreshTrigger.current !== refreshTrigger;
    lastRefreshTrigger.current = refreshTrigger;
    if (view !== "monitor" && changed) void loadJobs(true);
  }, [refreshTrigger, loadJobs, view]);
  const openReviewModal = (p: any) => { setSelected(p); setDraft({ ...p.data, requirements: Array.isArray(p.data.requirements) ? p.data.requirements : [] }); setDescExpanded(false); };
  const openJob = (p: any) => { if (p.kind === "record") { onRecord?.(p); return; } openReviewModal(p); };
  const setFilter = (name: string, value: string) => setFilters(f => ({ ...f, [name]: value, page: 1 }));
  const sourcesSectionRef = useRef<HTMLElement>(null);
  const [formSearchMode, setFormSearchMode] = useState<"company_jobs" | "broad_jobs" | "exact_verification">("company_jobs");
  const [formProvider, setFormProvider] = useState("mindcase");
  const [formCompanyName, setFormCompanyName] = useState("");
  const [formCompanyDomain, setFormCompanyDomain] = useState("");
  const [formKeyword, setFormKeyword] = useState("");
  const [formBoard, setFormBoard] = useState("");
  const [formWindowDays, setFormWindowDays] = useState(30);
  const [formTargetUrl, setFormTargetUrl] = useState("");
  const descTextareaRef = useRef<HTMLTextAreaElement>(null);

  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [openDetailsJobId, setOpenDetailsJobId] = useState<string | null>(null);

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
    if (view === "monitor") {
      const d = await api("/discovery");
      if (d.monitor) setData(d);
    }
    await loadJobs(true);
  };

  useEffect(() => {
    if (view !== "monitor") return;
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
  }, [api, view]);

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
        <section aria-label={pageLabel(view === "review" ? "Discovered jobs" : "In verification")}>
          {view === "review" && (
            <div className="section-heading discovery-monitor-heading">
              <div className="discovery-monitor-heading-left">{headerLeft}</div>
              <div className="discovery-monitor-heading-right">
                <div className="search">
                  <MagnifyingGlass size={18} aria-hidden="true" />
                  <input
                    aria-label="Search jobs"
                    placeholder="Search jobs…"
                    value={filters.search}
                    onChange={(e) => setFilter("search", e.target.value)}
                  />
                </div>
                <div className="rank-view-toggle" role="group" aria-label="View mode">
                  <button
                    type="button"
                    className={"secondary" + (viewMode === "list" ? " is-active" : "")}
                    aria-label="List view"
                    title="List view"
                    aria-pressed={viewMode === "list"}
                    onClick={() => setViewMode("list")}
                  >
                    <List size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={"secondary" + (viewMode === "grid" ? " is-active" : "")}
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
                    aria-label="Sort jobs"
                    title="Sort jobs"
                    aria-expanded={sortMenuOpen}
                    aria-haspopup="menu"
                    onClick={() => setSortMenuOpen((open) => !open)}
                  >
                    <ArrowsDownUp size={18} aria-hidden="true" />
                  </button>
                  {sortMenuOpen && (
                    <div className="candidate-sort-menu" role="menu" aria-label="Sort jobs">
                      {([
                        ["recent", "Most recent"],
                        ["title_asc", "Role (A–Z)"],
                        ["title_desc", "Role (Z–A)"],
                        ["company_asc", "Company (A–Z)"],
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
                  className={"icon-button candidate-toolbar-icon-btn" + (showFilters || activeFilterCount > 0 ? " is-active" : "")}
                  aria-label="Filter jobs"
                  title="Filter jobs"
                  aria-expanded={showFilters}
                  aria-controls="job-filters"
                  onClick={() => setShowFilters((x) => !x)}
                >
                  <SlidersHorizontal size={18} aria-hidden="true" />
                  {activeFilterCount > 0 && (
                    <span className="candidate-icon-badge">{activeFilterCount}</span>
                  )}
                </button>
                <button
                  type="button"
                  className={"icon-button candidate-toolbar-icon-btn" + (aiQuery.trim() ? " is-active" : "")}
                  aria-label="AI job search"
                  title="AI job search"
                  aria-expanded={showAiDrawer}
                  aria-controls="job-ai-drawer"
                  onClick={() => setShowAiDrawer(true)}
                >
                  <Sparkle size={18} weight="fill" aria-hidden="true" />
                  {aiQuery.trim() && (
                    <span className="candidate-icon-badge">{shownJobs.length}</span>
                  )}
                </button>
                <span
                  className={"icon-button candidate-toolbar-icon-btn candidate-batch-icon-wrap" + (selectedBatchId ? " is-active" : "")}
                  title={selectedBatchId ? "Filtered by batch" : "Filter by batch"}
                >
                  <Stack size={18} aria-hidden="true" />
                  <select
                    className="candidate-batch-icon-select"
                    aria-label="Filter by batch"
                    value={selectedBatchId}
                    onChange={(event) => setSelectedBatchId(event.target.value)}
                  >
                    <option value="">All batches</option>
                    {batchRuns.map((run, index) => {
                      const batchNumber = batchRuns.length - index;
                      return (
                        <option key={run.id} value={run.id}>
                          Batch {batchNumber} · {new Date(run.created_at).toLocaleDateString()}
                        </option>
                      );
                    })}
                  </select>
                </span>
              </div>
            </div>
          )}
          <div className="discovery-box-content">
            {showFilters && <div id="job-filters" className="job-filter-controls">
              <label>Recruiter details<select aria-label="Recruiter details" value={filters.contact} onChange={e => setFilter("contact", e.target.value)}><option value="all">All jobs</option><option value="any">With contact details</option><option value="email">With email</option><option value="phone">With phone</option><option value="missing">Without contact details</option></select></label>
              <label>Company<select aria-label="Company" value={filters.company} onChange={e => setFilter("company", e.target.value)}><option value="">All companies</option>{jobList.companies.map((x: string) => <option key={x}>{x}</option>)}</select></label>
              <label>Source<select aria-label="Source" value={filters.provider} onChange={e => setFilter("provider", e.target.value)}><option value="">All sources</option>{jobList.providers.map((x: string) => <option key={x}>{x}</option>)}</select></label>
              <button type="button" className="secondary clear-job-filters" onClick={() => setFilters({ company: "", provider: "", contact: "all", search: "", page: 1 })}>Clear filters</button>
              <p className="muted">Contact details may be unverified. Check the evidence before outreach.</p>
            </div>}
            {jobListLoading && (
              <div className="job-list-loading muted" role="status">
                <CircleNotch size={28} weight="bold" aria-hidden="true" />
                <span className="sr-only">Loading jobs</span>
              </div>
            )}
            {jobListError && <p className="error" role="alert">{jobListError}</p>}
            {!jobListLoading && !jobListError && !shownJobs.length && (
              <div className="empty">
                <p>No jobs in this view. {view === "review" ? "Run a search in Fetch or adjust your filters." : "Review a lead to move it into Pitch."}</p>
              </div>
            )}
            {!jobListLoading && !jobListError && shownJobs.length > 0 && (
              view === "review" && viewMode === "grid" ? (
                <div className="rank-jobs-folder-grid" aria-label="Jobs grid">
                  {shownJobs.map((p: any, index: number) => {
                    const artPresets: ArtPreset[] = ["aurora", "glacier", "dusk", "verdant", "ember"];
                    const isDarkTheme =
                      typeof document !== "undefined" &&
                      (document.documentElement.dataset.theme === "dark" ||
                        ["sketch-black", "carbon", "graphite", "tahoe-obsidian", "clay-charcoal", "clay-navy", "clay-espresso", "aurora", "cobalt", "midnight", "indigo", "plum", "formal-dark"].includes(
                          document.documentElement.dataset.talentTheme ?? "",
                        ));
                    const stageLabel =
                      p.stage === "confirmed" || p.data?.vacancyConfirmed
                        ? "Confirmed"
                        : p.stage === "verification"
                          ? "In Pitch"
                          : "Review";
                    const canPitch =
                      !busy &&
                      p.stage !== "confirmed" &&
                      p.stage !== "verification" &&
                      !p.data?.vacancyConfirmed;
                    const folderFiles: FolderFile[] = [
                      {
                        name: p.data?.location?.trim() || "Location unspecified",
                        meta: "Location",
                      },
                      {
                        name: p.data?.company?.trim() || "Company not stated",
                        meta: "Company",
                      },
                      {
                        name: p.data?.title || "Untitled job",
                        meta: "Role",
                      },
                    ];
                    return (
                      <div
                        key={p.id}
                        className="rank-jobs-folder-cell"
                        style={{ flexDirection: "column", alignItems: "center", gap: 12 }}
                      >
                        <GlassFolder
                          label={p.data?.title || "Untitled job"}
                          meta={
                            [
                              p.data?.company,
                              p.data?.employmentType && p.data.employmentType !== "Not published"
                                ? p.data.employmentType
                                : undefined,
                            ]
                              .filter(Boolean)
                              .join(" · ") || undefined
                          }
                          tone={isDarkTheme ? "dark" : "light"}
                          art={artPresets[index % artPresets.length]}
                          seed={index + 3}
                          width={300}
                          appearDelay={Math.min(index * 70, 350)}
                          action="none"
                          logo={<EmployerAvatar company={p.data?.company} logoUrl={p.data?.logoUrl ?? p.data?.companyLogo} size={40} />}
                          files={folderFiles}
                          menu={[
                            { label: "Open job", onSelect: () => openJob(p) },
                            ...(canPitch || p.stage === "verification"
                              ? [
                                  {
                                    label: "Move to Jobs",
                                    onSelect: () =>
                                      void act(async () => {
                                        const targetId = p.kind === "proposal"
                                          ? (await api("/discovery/proposals/" + p.id + "/review", "POST", {
                                              decision: "approved",
                                              job: p.data,
                                            }))?.recordId
                                          : p.id;
                                        if (targetId) {
                                          await api("/discovery/jobs/" + encodeURIComponent(targetId) + "/confirm", "POST", {});
                                        }
                                        await saved();
                                        await loadJobs(true);
                                      }),
                                  },
                                ]
                              : []),
                            ...(p.data?.sourceUrl
                              ? [
                                  {
                                    label: "Open source",
                                    onSelect: () =>
                                      window.open(p.data.sourceUrl, "_blank", "noopener,noreferrer"),
                                  },
                                ]
                              : []),
                          ]}
                          open={false}
                          onOpenChange={() => openJob(p)}
                          onFileSelect={() => openJob(p)}
                        />
                        <JobFolderContactActions
                          profileUrl={p.data?.contactProfileUrl ?? p.data?.sourceUrl}
                          email={p.data?.contactEmail}
                          phone={p.data?.contactPhone ?? p.data?.phone}
                        />
                      </div>
                    );
                  })}
                </div>
              ) : (
              <div className="discovery-horizontal-list">
                {shownJobs.map((p: any) => (
                  <div
                    key={p.id}
                    className={`discovery-job-card ${expandedJobId === p.id ? "expanded" : ""}`}
                  >
                    <article
                      className="discovery-horizontal-row is-clickable"
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest(".discovery-row-actions")) return;
                        if (view === "review") {
                          openJob(p);
                        } else {
                          setOpenDetailsJobId((prev) => (prev === p.id ? null : p.id));
                        }
                      }}
                    >
                      <div className="discovery-row-lead">
                        <EmployerAvatar company={p.data.company} logoUrl={p.data.logoUrl ?? p.data.companyLogo} size={68} />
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
                        </div>
                      </div>
                      </div>

                      <div className="discovery-row-actions">
                        {view === "verification" ? (
                          <>
                            <button
                              type="button"
                              className="secondary job-row-action"
                              aria-label="Edit job"
                              title="Edit job"
                              disabled={busy}
                              onClick={() => openJob(p)}
                            >
                              <PencilSimple size={20} aria-hidden="true" />
                            </button>
                            <RecruiterContactButtons
                              email={p.data.contactEmail}
                              phone={p.data.contactPhone}
                              profile={p.data.contactProfileUrl}
                              openDraft={true}
                              hideProfile
                              expandedMedium={expandedJobId === p.id ? outreachMedium : undefined}
                              onOpen={(medium) => {
                                setExpandedJobId(expandedJobId === p.id && outreachMedium === medium ? null : p.id);
                                setOutreachMedium(medium);
                              }}
                            />
                            <JobSourceButton source={p.data.sourceUrl} />
                            <button type="button" className="discovery-btn job-row-action" disabled={busy} onClick={() => openReviewModal(p)}><CheckSquare size={16} weight="bold" /><span>Review job</span></button>
                          </>
                        ) : (
                          <>
                            <JobSourceButton source={p.data.sourceUrl} />
                            <RecruiterContactButtons
                              email={p.data.contactEmail}
                              phone={p.data.contactPhone}
                              profile={p.data.contactProfileUrl}
                              openDraft={false}
                              singleAvailableOnly
                              hideProfile
                              expandedMedium={expandedJobId === p.id ? outreachMedium : undefined}
                              onOpen={() => openJob(p)}
                            />
                            {view === "review" && (
                              <button
                                type="button"
                                className="discovery-btn job-row-action"
                                disabled={busy || p.stage === "confirmed" || Boolean(p.data?.vacancyConfirmed)}
                                onClick={() =>
                                  void act(async () => {
                                    const targetId = p.kind === "proposal"
                                      ? (await api("/discovery/proposals/" + p.id + "/review", "POST", {
                                          decision: "approved",
                                          job: p.data,
                                        }))?.recordId
                                      : p.id;
                                    if (targetId) {
                                      await api("/discovery/jobs/" + encodeURIComponent(targetId) + "/confirm", "POST", {});
                                    }
                                    await saved();
                                    await loadJobs(true);
                                  })
                                }
                              >
                                <CheckSquare size={16} weight="bold" />
                                <span>{p.stage === "confirmed" || p.data?.vacancyConfirmed ? "Confirmed" : "Move to Jobs"}</span>
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </article>
                    {view !== "review" && openDetailsJobId === p.id && (
                      <div className="job-quality">
                        <ul className="job-quality-checks">
                          {jobBasicDetails(p.data).map(([label, value]) => (
                            <li key={label}>
                              <span>{label}</span>
                              <strong data-present={value !== "Not published"}>{value}</strong>
                            </li>
                          ))}
                        </ul>
                        <div className="job-candidate-summary">
                          <span>Candidates needed</span>
                          <p>{candidateNeedSummary(p.data)}</p>
                        </div>
                        {Array.isArray(p.possible_duplicates) && p.possible_duplicates.length > 0 && (
                          <div>
                            <strong>Possible duplicates</strong>
                            <ul>{p.possible_duplicates.map((other: { id: string; title: string; source?: string }) => (
                              <li key={other.id}>{other.title} <JobSourceButton source={other.source} /></li>
                            ))}</ul>
                          </div>
                        )}
                      </div>
                    )}

                    {view === "verification" && expandedJobId === p.id && <RecruiterOutreach key={p.id+outreachMedium} job={p} medium={outreachMedium} api={api} onConfirm={async()=>{await api("/discovery/jobs/"+p.id+"/confirm","POST",{});setExpandedJobId(null);await saved();await loadJobs(true);}} />}

                  </div>
                ))}
              </div>
              )
            )}

            <nav className="job-list-pagination" aria-label="Job list pagination">
              <button
                type="button"
                className="secondary"
                aria-label="Previous page"
                title="Previous page"
                disabled={jobListLoading || !!jobListError || filters.page === 1}
                onClick={() => setFilters(f => ({ ...f, page: f.page - 1 }))}
              >
                <CaretLeft size={16} weight="bold" aria-hidden="true" />
              </button>
              <span>Page {filters.page}</span>
              <button
                type="button"
                className="secondary"
                aria-label="Next page"
                title="Next page"
                disabled={jobListLoading || !!jobListError || filters.page * (jobList.pageSize ?? 25) >= jobList.total}
                onClick={() => setFilters(f => ({ ...f, page: f.page + 1 }))}
              >
                <CaretRight size={16} weight="bold" aria-hidden="true" />
              </button>
            </nav>

            {selected && draft && typeof document !== "undefined" &&
              createPortal(
                <div
                  className="modal-backdrop"
                  onClick={() => setSelected(null)}
                  style={{ zIndex: 99999 }}
                >
                  <section
                    className="modal"
                    role="dialog"
                    aria-modal="true"
                    aria-label={"Review: " + selected.data.title}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <header>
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
                          if (selected.kind === "record") {
                            await api("/discovery/jobs/" + selected.id + "/confirm", "POST", {});
                          } else {
                            await api(
                              "/discovery/proposals/" + selected.id + "/review",
                              "POST",
                              { decision: "approved", job: draft },
                            );
                          }
                          setSelected(null);
                          await saved();
                          await loadJobs(true);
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

                      {selected.agency_restriction_status !== "clear" && selected.agency_restriction_evidence && <p className="error">{selected.agency_restriction_evidence}</p>}
                      <h4 style={{ margin: "16px 0 8px" }}>Auditable Contact Fields</h4>
                      <div className="record-form-grid">
                        {([["contactName", "Contact person"], ["contactRole", "Role"], ["contactEmail", "Email"], ["contactPhone", "Phone"], ["contactProfileUrl", "Profile link"], ["contactEvidenceUrl", "Contact evidence URL"]] as const).map(([key, label]) => (
                          <label key={key}>{label}<input type={key === "contactEmail" ? "email" : key.endsWith("Url") ? "url" : "text"} value={draft[key] || ""} onChange={e => setDraft({ ...draft, [key]: e.target.value })} placeholder={key === "contactEvidenceUrl" ? "https://… (required for contact details)" : "Not published"} /></label>
                        ))}
                      </div>
                      
                      <div className="discovery-item-actions review-form-actions">
                        <button
                          type="submit"
                          className="discovery-submit-btn"
                          disabled={busy}
                        >
                          <Check size={16} weight="bold" />
                          <span>{selected.kind === "record" ? "Approve and move to Jobs" : "Approve and move to Pitch"}</span>
                        </button>
                        {selected.kind !== "record" && (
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
                        )}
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
      {showAiDrawer &&
        createPortal(
          <div
            className="intake-preferences-drawer-backdrop"
            role="presentation"
            onClick={() => setShowAiDrawer(false)}
          >
            <section
              id="job-ai-drawer"
              className="intake-preferences-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="AI job search"
              onClick={(e) => e.stopPropagation()}
            >
              <header className="intake-preferences-drawer-head">
                <div>
                  <h2>AI job search</h2>
                  <p className="muted">Filter leads by role, company, location, or keyword.</p>
                </div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Close AI job search"
                  onClick={() => setShowAiDrawer(false)}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </header>
              <div className="intake-preferences-drawer-body">
                {aiQuery.trim() ? (
                  <p className="muted">
                    Showing <strong>{shownJobs.length}</strong> lead(s) matching <strong>{aiQuery}</strong>.
                  </p>
                ) : (
                  <p className="muted">
                    Enter keywords like <code>operations manager</code>, <code>director</code>, or a company name.
                  </p>
                )}
              </div>
              <footer className="intake-preferences-footer">
                <form
                  className="intake-preferences-chat-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setAiQuery(aiInput.trim());
                  }}
                >
                  <input
                    type="text"
                    aria-label="Filter leads by keyword"
                    placeholder="e.g. operations manager singapore…"
                    value={aiInput}
                    onChange={(e) => setAiInput(e.target.value)}
                  />
                  {aiQuery.trim() && (
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setAiInput("");
                        setAiQuery("");
                      }}
                    >
                      Clear
                    </button>
                  )}
                  <button type="submit" className="primary intake-preferences-chat-send">
                    <Sparkle size={15} weight="fill" aria-hidden="true" />
                    <span>Filter</span>
                  </button>
                </form>
              </footer>
            </section>
          </div>,
          document.body,
        )}
    </>
  );
}




