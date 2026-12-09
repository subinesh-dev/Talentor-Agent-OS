
import { TalentSourcing } from "./TalentSourcing";
import { WhatsAppLinkModal, useWhatsAppStatus } from "./WhatsAppLinkModal";
import { EmployerAvatar } from "./AgentAvatar";
import {
  JobSourceButton,
  JobFolderContactActions,
  RecruiterContactButtons,
  jobBasicDetails,
  candidateNeedSummary,
} from "./DiscoveryMonitor";
import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  SquaresFour,
  Briefcase,
  UsersThree,
  CheckSquare,
  ArrowRight,
  Plus,
  MagnifyingGlass,
  List,
  X,
  SidebarSimple,
  ArrowClockwise,
  ArrowSquareOut,
  Globe,
  CheckCircle,
  SignOut,
  Robot,
  ShieldCheck,
  FileText,
  ArrowUpRight,
  PencilSimple,
  CaretDown,
  Database,
  GearSix,
  QrCode,
  Palette,
  PushPin,
  SlidersHorizontal,
  Sparkle,
  User,
} from "@phosphor-icons/react";
import { MasterControlPage } from "./MasterControlPage";
import "./style.css";
import "./theme.css";
import { ThemeControl } from "./theme";
import { SearchWorkspace, ClientPortal } from "./SearchWorkspace";
import { RecordEditor } from "./OperationalControls";
import { ApiError, api, apiUrl } from "./api";
import { WorkspaceSignIn } from "./WorkspaceSignIn";
import { PublicJobSources } from "./PublicJobSources";
import { CandidateResumeProfile, CandidateRecords } from "./CandidateRecords";
import { CandidateSidebarProfile, candidateProfileLocation, candidateProfileUrl } from "./CandidateSidebarProfile";
import { JobSidebarProfile } from "./JobSidebarProfile";
import { MatchRecords } from "./MatchRecords";
import { AgentMatch } from "./AgentMatch";
import { DiscoveryMonitor } from "./DiscoveryMonitor";
import { PitchContacts } from "./PitchContacts";
import GlassFolder, { type ArtPreset, type FolderFile } from "./components/ui/glass-folder-cards";
import "./agent-match.css";
import { pageLabel } from "./job-page-labels";
import { DiscoveryDashboard, isMetrics, type Metrics } from "./DiscoveryDashboard";
import { LoadingLanding } from "./LoadingLanding";
import { WorkspaceDashboard } from "./WorkspaceDashboard";
import { FormattedRoleDescription } from "./FormattedRoleDescription";
import { AgentOffice, type Agent, type Task, type Activity } from "./AgentOffice";
import { matchJobPath, readWorkspaceRoute, searchPath, talentStagePath, workspacePath, type Workflow } from "./workspace-routes";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "./index.css";
import "./redesign.css";
import "./workflow-refinements.css";
import "./themes.css";
import "./linkedin-sidebar.css";
type Row = Record<string, any>;
const workflowInfo = {
  jobs: { label: "Vacancies", summary: "Track discovered jobs, client confirmations, and sourcing activity." },
  match: { label: "Rank", summary: "Review confirmed vacancies, candidates, saved matches, and placements." },
  candidates: { label: "Candidate", summary: "Monitor candidate intake, résumés, and recruitment posts." },
  pitch: { label: "Pitch", summary: "Manage vacancy and candidate pitches in one place." },
} as const;
type Workspace = {
  records: (Row & { id: string; kind: string; data: Row })[];
  tasks: (Row & Task)[];
  agents: (Row & Agent)[];
  approvals: Row[];
  activity: (Row & Activity)[];
  usage: Row[];
  connections: Row;
  limits: Row;
};

const label = (s: string) =>
  s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
function Badge({ status }: { status: string }) {
  return (
    <span className={"badge " + status.toLowerCase().replaceAll(" ", "_")}>
      {label(status)}
    </span>
  );
}
function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="empty">
      <FileText size={30} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
function Modal({
  title,
  subtitle,
  actions,
  headerRight,
  headerLead,
  leftDrawer,
  className = "",
  close,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  headerRight?: React.ReactNode;
  headerLead?: React.ReactNode;
  leftDrawer?: React.ReactNode;
  className?: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current
      ?.querySelector<HTMLElement>("button,input,textarea,select,a[href]")
      ?.focus();
    return () => previous?.focus();
  }, []);
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Tab") {
        const nodes = Array.from(
          ref.current?.querySelectorAll<HTMLElement>(
            "button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]",
          ) || [],
        );
        const first = nodes[0],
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
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, [close]);
  const isLinkedInDrawer = className.split(/\s+/).includes("modal-linkedin-drawer");
  const headerActions = (
    <div className="modal-header-actions">
      {actions}
      <button
        className="icon-button"
        aria-label="Close dialog"
        onClick={close}
      >
        <X size={22} />
      </button>
    </div>
  );
  return (
    <div className="modal-backdrop" onClick={close}>
      {leftDrawer}
      {isLinkedInDrawer && (
        <div
          className="modal-drawer-floating-actions"
          onClick={(e) => e.stopPropagation()}
        >
          {headerActions}
        </div>
      )}
      <section
        ref={ref}
        className={className ? `modal ${className}` : "modal"}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <div className={headerLead ? "modal-header-title-wrap" : undefined}>
            {headerLead}
            <div>
              <h2>{title}</h2>
              {subtitle && <p className="modal-subtitle">{subtitle}</p>}
            </div>
          </div>
          {isLinkedInDrawer ? headerRight : headerActions}
        </header>
        {children}
      </section>
    </div>
  );
}
function Application() {
  const id = new URLSearchParams(location.search).get("job") || "";
  const [job, setJob] = useState<Row>();
  const [message, setMessage] = useState("");
  useEffect(() => {
    api("/public/jobs/" + encodeURIComponent(id))
      .then(setJob)
      .catch((e) => setMessage(e.message));
  }, [id]);
  return (
    <div className="application">
      <div className="application-appearance">
        <ThemeControl />
      </div>
      <a className="brand" href="/">
        <span className="brand-mark">T</span>
        <strong>Talentor</strong>
      </a>
      <section className="panel">
        <div className="eyebrow">CANDIDATE APPLICATION</div>
        <h1>{job?.title || "Apply for an opportunity"}</h1>
        {job && (
          <>
            <p>
              {job.company} · {job.location}
            </p>
            {job.synthetic && (
              <div className="notice">
                Synthetic demonstration vacancy. Use a sample resume only.
              </div>
            )}
            <ul>
              {job.requirements?.map((s: string) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const form = new FormData(e.currentTarget);
                  const result = await api(
                    "/public/jobs/" + encodeURIComponent(id) + "/apply",
                    "POST",
                    form,
                  );
                  setMessage(
                    result.message + " — reference " + result.reference,
                  );
                  e.currentTarget?.reset();
                } catch (err) {
                  setMessage((err as Error).message);
                }
              }}
            >
              <label>
                Full name
                <input name="name" required maxLength={160} />
              </label>
              <label>
                Email address
                <input name="email" type="email" required />
              </label>
              <label>
                Mobile number (optional)
                <input name="phone" type="tel" autoComplete="tel" maxLength={40} />
              </label>
              <label>
                Resume (PDF or text, up to 3 MB)
                <input name="resume" type="file" accept=".pdf,.txt" required />
              </label>
              <label className="check-label">
                <input type="checkbox" name="consent" value="true" required /> I
                agree to Talentor reviewing this application for this vacancy.
              </label>
              <p className="muted">
                Your resume is private. Applications are reviewed by a human
                recruiter and are excluded from unpaid AI processing.
              </p>
              <button className="primary">
                Submit application <ArrowRight />
              </button>
            </form>
          </>
        )}
        {message && (
          <p role="status" className="notice">
            {message}
          </p>
        )}
      </section>
    </div>
  );
}
function App() {
  const [user, setUser] = useState<Row | null>(null),
    [loading, setLoading] = useState(true),
    [signInRequired, setSignInRequired] = useState(false),
    [initialMetrics, setInitialMetrics] = useState<Metrics | null>(null),
    [data, setData] = useState<Workspace | null>(null),
    [pathname, setPathname] = useState(() => window.location.pathname),
    [initialOfficeAgent, setInitialOfficeAgent] = useState<string | null>(null),
    [collapsed, setCollapsed] = useState(false),
    [jobsPageCount, setJobsPageCount] = useState<number | null>(null),
    [matchDataOpen, setMatchDataOpen] = useState(false),
    [drawer, setDrawer] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [modal, setModal] = useState(""),
    [selected, setSelected] = useState<Row | null>(null),
    [filter, setFilter] = useState(""),
    [jobsViewMode, setJobsViewMode] = useState<"list" | "grid">("list"),
    [taskFilter, setTaskFilter] = useState("all"),
    [busy, setBusy] = useState(false),
    [settingsOpen, setSettingsOpen] = useState(false);
  const [whatsappModalOpen, setWhatsappModalOpen] = useState(false);
  const [recordEditOpen, setRecordEditOpen] = useState(false);
  const [recordSummaryOpen, setRecordSummaryOpen] = useState(false);
  const [recordSummaryBusy, setRecordSummaryBusy] = useState(false);
  const [recordSummaryText, setRecordSummaryText] = useState("");
  const [recordSummaryError, setRecordSummaryError] = useState("");
  const [recordSummaryId, setRecordSummaryId] = useState("");
  const { waStatus, setWaStatus } = useWhatsAppStatus(Boolean(user));
  const { workflow, page, tab, queueView, office: officeOpen, masterControl: masterControlOpen, mode, talentStage, matchJobId: matchEntryJobId } = readWorkspaceRoute(pathname);
  useEffect(() => {
    const restoreRoute = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", restoreRoute);
    return () => window.removeEventListener("popstate", restoreRoute);
  }, []);
  useEffect(() => {
    setDrawer(false);
    setFilter("");
    setSelected(null);
    setModal("");
    setSettingsOpen(false);
  }, [pathname]);
  React.useLayoutEffect(() => {
    if (workflow === "candidates") {
      window.scrollTo({ top: 0, behavior: "instant" });
      document.querySelector(".shell > .main")?.scrollTo({ top: 0, behavior: "instant" });
    }
  }, [workflow, page, tab]);
  const uiThemeGroups = [
    {
      id: "sketch",
      label: "Mindcase Sketch",
      colors: [
        { id: "sketch-black", label: "Pure Black", swatch: "#000000" },
        { id: "sketch-ink", label: "Sketch Ink", swatch: "#111111" },
        { id: "sketch-cobalt", label: "Sketch Cobalt", swatch: "#2563eb" },
        { id: "sketch-emerald", label: "Sketch Emerald", swatch: "#059669" },
        { id: "sketch-teal", label: "Sketch Teal", swatch: "#0d9488" },
      ],
    },
    {
      id: "tahoe",
      label: "macOS Tahoe",
      colors: [
        { id: "tahoe-glass", label: "Liquid Glass", swatch: "#0ea5e9" },
        { id: "tahoe-alpine", label: "Alpine Mist", swatch: "#14b8a6" },
        { id: "tahoe-obsidian", label: "Obsidian Glass", swatch: "#18181b" },
        { id: "tahoe-cobalt", label: "Tahoe Cobalt", swatch: "#2563eb" },
        { id: "tahoe-pine", label: "Pine Canopy", swatch: "#10b981" },
      ],
    },
    {
      id: "hirepath",
      label: "HirePath ATS",
      colors: [
        { id: "hirepath-olive", label: "Olive Sage", swatch: "#798c51" },
        { id: "hirepath-pine", label: "Deep Pine", swatch: "#15803d" },
        { id: "hirepath-slate", label: "Slate Blue", swatch: "#2563eb" },
        { id: "hirepath-charcoal", label: "Charcoal Ink", swatch: "#18181b" },
        { id: "hirepath-obsidian", label: "Obsidian Olive", swatch: "#272926" },
      ],
    },
    {
      id: "formal",
      label: "Corporate Suite",
      colors: [
        { id: "formal-navy", label: "Corporate Navy", swatch: "#1b3a8f" },
        { id: "formal-royal", label: "Corporate Royal", swatch: "#1d4ed8" },
        { id: "formal-teal", label: "Corporate Teal", swatch: "#0f766e" },
        { id: "formal-dark", label: "Corporate Dark", swatch: "#0f172a" },
      ],
    },
  ] as const;
  const talentThemeIds = uiThemeGroups.flatMap((g) => g.colors.map((c) => c.id)) as readonly string[];
  const [talentTheme, setTalentTheme] = useState(() => {
    try {
      const saved = localStorage.getItem("talentor.talent.theme");
      return talentThemeIds.includes(saved ?? "") ? saved! : "tahoe-glass";
    } catch {
      return "tahoe-glass";
    }
  });
  const activeUiStyle = uiThemeGroups.find((g) => g.colors.some((c) => c.id === talentTheme))?.id ?? "tahoe";
  const [expandedThemeGroup, setExpandedThemeGroup] = useState<string>(activeUiStyle);
  const [talentThemeOpen, setTalentThemeOpen] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const talentThemeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.documentElement.dataset.talentTheme = talentTheme;
    document.documentElement.dataset.uiStyle = activeUiStyle;
    return () => {
      delete document.documentElement.dataset.talentTheme;
      delete document.documentElement.dataset.uiStyle;
    };
  }, [talentTheme, activeUiStyle]);
  useEffect(() => {
    if (!settingsOpen && !talentThemeOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (settingsOpen && settingsRef.current && !settingsRef.current.contains(event.target as Node)) {
        setSettingsOpen(false);
      }
      if (talentThemeOpen && talentThemeRef.current && !talentThemeRef.current.contains(event.target as Node)) {
        setTalentThemeOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSettingsOpen(false);
        setTalentThemeOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [settingsOpen, talentThemeOpen]);
  const refreshInFlight = useRef<Promise<void> | null>(null);
  const refresh = (force = false, role: string | undefined = user?.role): Promise<void> => {
    const inFlight = refreshInFlight.current;
    if (inFlight) {
      if (!force) return inFlight;
      return inFlight.catch(() => undefined).then(() => refresh(false, role));
    }
    const request = (async () => {
      if (role === "client") return;
      const d = await api("/workspace");
      setData(d);
    })();
    refreshInFlight.current = request;
    request.then(
      () => {
        if (refreshInFlight.current === request) refreshInFlight.current = null;
      },
      () => {
        if (refreshInFlight.current === request) refreshInFlight.current = null;
      },
    );
    return request;
  };
  const workspaceStarted = useRef(false);
  const onWorkspaceError = (error: unknown) => {
    if (error instanceof ApiError && error.status === 401) {
      setData(null);
      setUser(null);
      setSignInRequired(true);
    } else setError(error instanceof Error ? error.message : "Could not open the workspace.");
  };
  const connectWorkspace = () => {
    setLoading(true);
    setError("");
    api("/me").catch(error => {
      if (error instanceof ApiError && error.status === 401) return api("/guest-session", "POST").then(() => api("/me"));
      throw error;
    }).then(u => {
      setSignInRequired(false);
      setUser(u);
      if (u.role !== "client") {
        void api("/discovery/metrics").then(result => { if (isMetrics(result)) setInitialMetrics(result); }).catch(() => {});
      }
      return refresh(false, u.role);
    }).catch(onWorkspaceError).finally(() => setLoading(false));
  };
  useEffect(() => {
    if (workspaceStarted.current) return;
    workspaceStarted.current = true;
    connectWorkspace();
  }, []);
  useEffect(() => {
    if (!user) return;
    let active = true;
    let timer = 0;
    const poll = async () => {
      if (!active) return;
      if (!document.hidden) {
        try {
          await refresh();
        } catch (error) {
          if (active) onWorkspaceError(error);
        }
      }
      if (active) timer = window.setTimeout(() => void poll(), 15000);
    };
    timer = window.setTimeout(() => void poll(), 15000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [user]);
  const act = async (fn: () => Promise<any>, success = "Saved") => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh(true);
      setNotice(success);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const navigate = (path: string, state: Record<string, unknown> | null = null) => {
    if (path === window.location.pathname) {
      setDrawer(false);
      return;
    }
    window.history.pushState(state, "", path);
    setPathname(path);
  };
  const go = (name: string, jobId?: string) => {
    const job = jobId ? data?.records.find(record => record.kind === "job" && record.id === jobId) : undefined;
    if (name === "Agent’s Match" && jobId) return navigate(matchJobPath(jobId, job?.data.title));
    const path = workspacePath(workflow, name);
    navigate(name === "Suggested matches" && jobId ? path + "/" + encodeURIComponent(jobId) : path);
  };
  const chooseWorkflow = (next: Workflow) =>
    navigate(workspacePath(next, next === "pitch" ? "Vacancy Pitch" : "Dashboard"));
  const isJobStageTab = (name: string) =>
    name === "Discovered jobs" || name === "In verification" || name === "Pending jobs" || name === "Confirmed jobs";
  const navLabel = (name: string) => name.startsWith("Talent ") ? name.slice(7) :
    workflow === "pitch"
      ? name === "Vacancy Pitch"
        ? "Pitch"
        : pageLabel(name)
      : workflow === "jobs" && isJobStageTab(name)
      ? "Vacancies"
      : workflow === "match"
      ? name === "Confirmed jobs"
        ? "Jobs"
        : name === "Candidates"
          ? "Talent"
          : pageLabel(name)
      : pageLabel(name);
  const currentWorkflow = workflowInfo[workflow];
  const workflowNav: Array<[string, typeof SquaresFour]> = workflow === "jobs"
    ? [["Dashboard",SquaresFour],["Job Discovery",MagnifyingGlass],["Discovered jobs",Briefcase],["Clients",UsersThree]]
    : workflow === "match"
    ? [["Dashboard",SquaresFour],["Agent’s Match",Robot],["Placements",Briefcase]]
    : workflow === "pitch"
    ? [["Dashboard",SquaresFour],["Vacancy Pitch",ArrowUpRight]]
    : [["Dashboard",SquaresFour],["Talent Intake",MagnifyingGlass],["Candidates",UsersThree],["Job posts",FileText]];
  const navActive = (name:string) => page === name || (page === "Recruitment" && ((queueView === "records" && (tab === name || (workflow === "jobs" && name === "Discovered jobs" && isJobStageTab(tab)) || (workflow === "pitch" && name === "Vacancy Pitch" && (tab === "Vacancy Pitch" || tab === "Candidate Pitch")))) || (queueView === "tasks" && name === "Tasks") || (queueView === "reviews" && name === "Approvals")));
  if (!loading && signInRequired) return <WorkspaceSignIn onSignedIn={connectWorkspace} />;
  if (!loading && error && (!user || (user.role !== "client" && !data))) return <LoadingLanding error message={error} onRetry={connectWorkspace} />;
  if (loading) return <LoadingLanding />;
  if (!user) return <LoadingLanding error message={error || "Could not open the recruitment workspace."} onRetry={connectWorkspace} />;
  if (user.role === "client")
    return (
      <ClientPortal
        api={api}
        user={user}
        onLogout={() => {
          api("/logout", "POST")
            .then(() => {
              setUser(null);
              setData(null);
              setSignInRequired(true);
            })
            .catch((e) => setError(e.message));
        }}
      />
    );
  if (!data)
    return <LoadingLanding error={!!error} message={error || "Loading recruitment records…"} onRetry={error ? connectWorkspace : undefined} />;
  if (officeOpen)
    return <main className="agent-office-page">
      <AgentOffice initialAgent={initialOfficeAgent} onBack={() => {
        if (window.history.state?.fromWorkspace) window.history.back();
        else go("Dashboard");
      }} />
    </main>;
  if (masterControlOpen)
    return <main className="agent-office-page">
      <MasterControlPage
        api={api}
        records={data.records}
        onNavigate={(path) => navigate(path)}
        onBack={() => {
          if (window.history.state?.fromWorkspace) window.history.back();
          else go("Dashboard");
        }}
      />
    </main>;
  const jobs = data.records.filter((r) => r.kind === "job"),
    pending = data.approvals.filter((a) => a.status === "pending");
  const tasksTable = (tasks: Row[]) =>
    tasks.length ? (
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th>Assigned to</th>
              <th>Status</th>
              <th>Updated</th>
              <th>
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td>
                  <button
                    className="text-button"
                    onClick={() => {
                      setSelected(t);
                      setModal("task");
                    }}
                  >
                    {t.title}
                  </button>
                  <small>
                    {t.parent_id ? "Subtask" : "Recruitment task"} ·{" "}
                    {t.model_calls} model calls
                  </small>
                </td>
                <td>
                  {data.agents.find((a) => a.id === t.agent_id)?.name ||
                    "Unassigned"}
                </td>
                <td>
                  <Badge status={t.status} />
                </td>
                <td className="muted">
                  {new Date(t.updated_at).toLocaleTimeString("en-SG", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </td>
                <td>
                  <button
                    className="icon-button"
                    aria-label={"Open " + t.title}
                    onClick={() => {
                      setSelected(t);
                      setModal("task");
                    }}
                  >
                    <ArrowUpRight size={18} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : (
      <Empty
        title="No tasks here yet"
        text="Create a recruitment task to give your agent team a clear next step."
      />
    );
  const currentTask =
    (selected && data.tasks.find((t) => t.id === selected.id)) || selected;
  const savedRecord = selected && data.records.find((r) => r.id === selected.id);
  const currentRecord = savedRecord?.kind === "candidate"
    ? { ...savedRecord, data: { ...selected?.data, ...savedRecord.data } }
    : savedRecord || selected;
  const recordSourceUrl = currentRecord?.kind === "candidate"
    ? candidateProfileUrl(currentRecord.data)
    : candidateProfileUrl({ sourceUrl: currentRecord?.data?.sourceUrl });
  return (
    <div className={"shell" + (collapsed ? " collapsed" : "") + (page === "Dashboard" ? " dashboard-shell" : "")} data-talent-theme={talentTheme !== "slate" ? talentTheme : undefined}>
      {drawer && (
        <button
          className="drawer-scrim"
          aria-label="Close navigation"
          onClick={() => setDrawer(false)}
        />
      )}
      <aside className={"sidebar " + (drawer ? "open" : "")}>
        <div className="sidebar-brand-row">
        <a
          className="brand"
          href={workspacePath(workflow, "Dashboard")}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
            go("Dashboard");
          }}
        >
          <img className="brand-mark sidebar-circle-logo" src={import.meta.env.BASE_URL + "favicon.png?v=3"} alt="" />
          <span className="brand-copy">
            <strong>Talentor</strong>
            <small>AGENT OS</small>
          </span>
        </a>
        </div>
        {workflowNav.length > 0 && (
          <>
            <div className="nav-label">{workflow === "jobs" ? "JOBS" : workflow === "match" ? "MATCH" : workflow === "pitch" ? "PITCH" : "TALENT"}</div>
            <nav>
              {workflowNav.map(([name, Icon]) => (
                <React.Fragment key={name}>
                  {workflow === "match" && name === "Placements" && (
                    <div className="nav-dropdown-group">
                      <button
                        type="button"
                        title="Data"
                        aria-label="Data"
                        aria-expanded={matchDataOpen}
                        className={
                          "nav-dropdown-toggle" +
                          (navActive("Confirmed jobs") || navActive("Candidates")
                            ? " has-active-child"
                            : "")
                        }
                        onClick={() => setMatchDataOpen((open) => !open)}
                      >
                        <Database size={21} />
                        <span>Data</span>
                        <CaretDown
                          size={16}
                          className={"nav-caret" + (matchDataOpen ? " rotated" : "")}
                        />
                      </button>
                      {matchDataOpen && (
                        <div className="nav-dropdown-items">
                          {(
                            [
                              ["Confirmed jobs", CheckCircle],
                              ["Candidates", UsersThree],
                            ] as const
                          ).map(([subName, SubIcon]) => (
                            <button
                              key={subName}
                              title={navLabel(subName)}
                              aria-label={navLabel(subName)}
                              aria-current={navActive(subName) ? "page" : undefined}
                              className={
                                "nav-sub-btn" + (navActive(subName) ? " active" : "")
                              }
                              onClick={() => go(subName)}
                            >
                              <SubIcon size={18} />
                              <span>{navLabel(subName)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    title={navLabel(name)}
                    aria-label={navLabel(name)}
                    aria-current={navActive(name) ? "page" : undefined}
                    className={navActive(name) ? "active" : ""}
                    onClick={() => go(name)}
                  >
                    <Icon size={21} />
                    <span>{navLabel(name)}</span>
                  </button>
                </React.Fragment>
              ))}
            </nav>
          </>
        )}
        <div className="sidebar-bottom">
          <button
            type="button"
            className="icon-button desktop-toggle sidebar-collapse"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed(!collapsed)}
          >
            <SidebarSimple size={21} />
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button
            className="icon-button mobile-toggle"
            aria-label="Open navigation"
            onClick={() => setDrawer(true)}
          >
            <List size={23} />
          </button>
          <div className="page-heading">
            <div>
              <div className="page-title-row">
                <h1>
                  {page === "Dashboard" ? currentWorkflow.label + " dashboard" : page === "Recruitment" ? (queueView === "records" ? navLabel(tab) : queueView === "tasks" ? "Tasks" : "Reviews") : navLabel(page)}
                </h1>
                {page === "Recruitment" && queueView === "records" && workflow === "jobs" && isJobStageTab(tab) && (() => {
                  const hasEmailOrPhone = (d: Row) =>
                    Boolean(
                      d?.vacancyConfirmed === true ||
                      (typeof d?.contactEmail === "string" && d.contactEmail.trim()) ||
                      (typeof d?.email === "string" && d.email.trim()) ||
                      (typeof d?.contactPhone === "string" && d.contactPhone.trim()) ||
                      (typeof d?.phone === "string" && d.phone.trim()),
                    );
                  const count = tab === "Confirmed jobs"
                    ? data.records.filter(
                        (r) =>
                          r.kind === "job" &&
                          hasEmailOrPhone(r.data) &&
                          !r.data.removedByRecruiter &&
                          !r.data.retiredDiscoveryProvider &&
                          JSON.stringify(r.data).toLowerCase().includes(filter.toLowerCase()),
                      ).length
                    : (tab === "In verification" || tab === "Pending jobs")
                    ? data.records.filter(
                        (r) =>
                          r.kind === "job" &&
                          !r.data.removedByRecruiter &&
                          !r.data.retiredDiscoveryProvider &&
                          r.data.workflowStage === "verification" &&
                          !r.data.vacancyConfirmed &&
                          r.data.agencyRestrictionStatus !== "agency_restricted",
                      ).length
                    : jobsPageCount;
                  return count !== null ? (
                    <span className="discovery-count-badge pending">{count} jobs</span>
                  ) : null;
                })()}
              </div>
              <p>
                {
                  page === "Recruitment" && queueView === "records" && workflow === "match" && (tab === "Suggested matches" || tab === "Placements" || tab === "Agent’s Match") ? ({ "Agent’s Match":"Review automatic matches and trace each finding to the résumé.", "Suggested matches":"Search résumés using job criteria and your instructions.", Placements:"Track the progress of candidate placements." } as Row)[tab] : page === "Recruitment" && queueView === "records" && (workflow === "candidates" || (workflow === "match" && tab === "Candidates")) ? ({Candidates:"Manage candidate profiles and application details.",Resumes:"View and download resumes received from candidates."} as Row)[tab] : page === "Recruitment" && (workflow === "jobs" || (workflow === "match" && tab === "Confirmed jobs")) && queueView === "records" ? ({ "Discovered jobs": "Manage saved job opportunities.", "In verification": "Coordinate client confirmation for reviewed jobs.", "Pending jobs": "Coordinate client confirmation for reviewed jobs.", "Confirmed jobs": "Manage vacancies confirmed by clients.", "Clients": "Manage companies and their recruitment details." } as Row)[tab] : (
                    {
                      Dashboard: currentWorkflow.summary,
                      Recruitment:
                        "Shared records, source evidence and the people behind each opportunity.",
                      "Search Mandate":
                        "Run client briefs, sourcing, assessments and reviewed client deliverables.",
                      "Job posts":
                        "Draft and preview recruitment posts for confirmed jobs.",
                      "Job Discovery":
                        "Describe the jobs you need. Follow the search and inspect every API request.",
                      "Talent Intake":
                        "Source LinkedIn candidates and inspect intake API activity for confirmed jobs.",
                      "Work Queue":
                        "Track agent tasks and review proposed actions in one place.",
                    } as Row
                  )[page]
                }
              </p>
            </div>
          </div>
          <div className="topbar-actions">
            <div className="topbar-controls-row">
              <button
                type="button"
                className="icon-button topbar-settings-btn"
                aria-label="Hard reload (Ctrl+Shift+R)"
                title="Hard reload (Ctrl+Shift+R)"
                onClick={async () => {
                  try {
                    if ("caches" in window) {
                      const keys = await caches.keys();
                      await Promise.all(keys.map((key) => caches.delete(key)));
                    }
                    if ("serviceWorker" in navigator) {
                      const regs = await navigator.serviceWorker.getRegistrations();
                      await Promise.all(regs.map((reg) => reg.unregister()));
                    }
                    await fetch(window.location.href, { cache: "reload", credentials: "same-origin" }).catch(() => null);
                  } catch {
                    // Ignore cache API failures and proceed to reload.
                  }
                  window.location.reload();
                }}
              >
                <ArrowClockwise size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-button topbar-settings-btn"
                title="Agents"
                aria-label="Agents"
                onClick={() => {
                  setDrawer(false);
                  setInitialOfficeAgent(page === "Job posts" ? "drafting" : workflow === "match" ? "match" : workflow === "candidates" ? "intake" : "discovery");
                  navigate("/agents-office", { fromWorkspace: true });
                }}
              >
                <Robot size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-button topbar-settings-btn"
                title="Master Control"
                aria-label="Master Control"
                onClick={() => {
                  setDrawer(false);
                  navigate("/master-control", { fromWorkspace: true });
                }}
              >
                <SlidersHorizontal size={20} aria-hidden="true" />
              </button>
              <nav className="workflow-switcher" aria-label="Recruitment workflows">
                {([["jobs","Vacancies"],["candidates","Candidate"],["match","Rank"],["pitch","Pitch"]] as const).map(([id,title]) => (
                  <button key={id} type="button" aria-current={workflow===id ? "page" : undefined} className={workflow===id ? "selected" : ""} onClick={() => chooseWorkflow(id)}>{title}</button>
                ))}
              </nav>
              <div className="topbar-settings-menu talent-theme-menu" ref={talentThemeRef}>
                <button type="button" className={"icon-button topbar-settings-btn" + (talentThemeOpen ? " active" : "")}
                  aria-label="Color themes" title="Color themes" aria-haspopup="menu"
                  aria-expanded={talentThemeOpen} onClick={() => setTalentThemeOpen(!talentThemeOpen)}>
                  <Palette size={20} aria-hidden="true" />
                </button>
                {talentThemeOpen && (
                  <div className="topbar-settings-dropdown talent-theme-dropdown" role="menu" aria-label="Themes">
                    {uiThemeGroups.map((group) => {
                      const isGroupActive = activeUiStyle === group.id;
                      const isExpanded = expandedThemeGroup === group.id;
                      return (
                        <div key={group.id} className="talent-theme-group">
                          <button
                            type="button"
                            className={"talent-theme-group-btn" + (isGroupActive ? " is-active" : "")}
                            aria-expanded={isExpanded}
                            onClick={() => {
                              setExpandedThemeGroup(group.id);
                              if (!isGroupActive) {
                                const firstColor = group.colors[0].id;
                                setTalentTheme(firstColor);
                                try { localStorage.setItem("talentor.talent.theme", firstColor); } catch {}
                              }
                            }}
                          >
                            <span>{group.label}</span>
                            <span className="talent-theme-group-meta">
                              {group.colors.length}
                            </span>
                          </button>
                          {isExpanded && (
                            <div className="talent-theme-subgrid">
                              {group.colors.map(({ id, label: colorLabel, swatch }) => (
                                <button
                                  key={id}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={talentTheme === id}
                                  className={"talent-theme-subbtn" + (talentTheme === id ? " is-selected" : "")}
                                  onClick={() => {
                                    setTalentTheme(id);
                                    try { localStorage.setItem("talentor.talent.theme", id); } catch {}
                                    setTalentThemeOpen(false);
                                  }}
                                >
                                  <span className="talent-theme-dot" style={{ background: swatch }} aria-hidden="true" />
                                  <span>{colorLabel}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="topbar-settings-menu" ref={settingsRef}>
                <button
                  type="button"
                  className={"icon-button topbar-settings-btn" + (settingsOpen ? " active" : "")}
                  aria-label="Settings"
                  title="Settings"
                  aria-haspopup="menu"
                  aria-expanded={settingsOpen}
                  onClick={() => setSettingsOpen((open) => !open)}
                >
                  <GearSix size={20} aria-hidden="true" />
                </button>
                {settingsOpen && (
                  <div className="topbar-settings-dropdown" role="menu" aria-label="Settings menu">
                    {(user.name || user.email) && (
                      <div className="topbar-settings-meta">
                        <strong>{user.name || "Account"}</strong>
                        {user.email && <small className="muted">{user.email}</small>}
                      </div>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      className="topbar-settings-item"
                      onClick={() => {
                        setSettingsOpen(false);
                        setWhatsappModalOpen(true);
                      }}
                    >
                      <QrCode size={16} aria-hidden="true" />
                      <span>
                        WhatsApp Link{" "}
                        <small className="muted">
                          ({waStatus.status === "connected" ? (waStatus.phone || "Connected") : "Not linked"})
                        </small>
                      </span>
                    </button>
                    {!user.id.startsWith("guest-") ? (
                      <button
                        type="button"
                        role="menuitem"
                        className="topbar-settings-item is-danger"
                        onClick={async () => {
                          setSettingsOpen(false);
                          await api("/logout", "POST");
                          setUser(null);
                          setData(null);
                          setSignInRequired(true);
                        }}
                      >
                        <SignOut size={16} aria-hidden="true" />
                        <span>Sign out</span>
                      </button>
                    ) : (
                      <div className="topbar-settings-meta">
                        <small className="muted">Guest session</small>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
            {page === "Recruitment" && workflow === "match" && queueView !== "records" && (
              <button className="primary" onClick={() => setModal("newtask")}>
                <Plus size={18} /> New task
              </button>
            )}
          </div>
        </header>
        <WhatsAppLinkModal
          open={whatsappModalOpen}
          onClose={() => setWhatsappModalOpen(false)}
          onStatusChange={setWaStatus}
        />
        <main>
          {error && (
            <div className="error" role="alert">
              {error}
              <button aria-label="Dismiss error" onClick={() => setError("")}>
                <X />
              </button>
            </div>
          )}
          {notice && (
            <div className="success" role="status">
              {notice}
              <button
                aria-label="Dismiss notification"
                onClick={() => setNotice("")}
              >
                <X />
              </button>
            </div>
          )}
          {page === "Search Mandate" && (
            <SearchWorkspace api={api} user={user} navigate={go} />
          )}
          {page === "Dashboard" && (
            workflow === "jobs" ? (
              <DiscoveryDashboard
                initialMetrics={initialMetrics}
                onNavigate={(stage) =>
                  stage === "Pitch"
                    ? chooseWorkflow("pitch")
                    : go(stage === "Leads" ? "Discovered jobs" : "Confirmed jobs")
                }
              />
            ) : workflow === "pitch" ? (
              <div className="metric-grid">
                <section className="panel">
                  <div className="eyebrow">Vacancies</div>
                  <h2>{data.records.filter((r) => r.kind === "job" && (r.data?.workflowStage === "pitch" || r.data?.inPitch === true || r.data?.stage === "pitch")).length}</h2>
                  <p className="muted">Vacancy leads ready for pitch and verification.</p>
                  <button type="button" className="primary" onClick={() => go("Vacancy Pitch")}>
                    Open Vacancy Pitch
                  </button>
                </section>
                <section className="panel">
                  <div className="eyebrow">Candidate</div>
                  <h2>{data.records.filter((r) => r.kind === "candidate" && (r.data?.workflowStage === "pitch" || r.data?.inPitch === true)).length}</h2>
                  <p className="muted">Candidates staged for employer pitch.</p>
                  <button type="button" className="primary" onClick={() => go("Candidate Pitch")}>
                    Open Candidate Pitch
                  </button>
                </section>
              </div>
            ) : (
              <WorkspaceDashboard
                workflow={workflow}
                records={data.records}
                onNavigate={(target) => {
                  if (workflow === "candidates") {
                    navigate(talentStagePath(target as "leads" | "pitch" | "talent"));
                  } else {
                    go(target);
                  }
                }}
              />
            )
          )}
          {page === "Job Discovery" && (
            <PublicJobSources api={api} saved={refresh} records={data.records} onResults={() => go("Discovered jobs")} routedMode={mode} onModeChange={next => navigate(searchPath("/vacancies/fetch", next))} />
          )}
          {workflow === "candidates" && page === "Talent Intake" && (
            <TalentSourcing records={data.records} saved={refresh} onResults={() => go("Candidates")} onOpenCandidate={(record) => { setSelected(record); setModal("record"); }} onOpenJobDetails={(job) => { setSelected(job); setModal("record"); }} mode={mode} onModeChange={next => navigate(searchPath("/candidate/intake", next))} />
          )}
          {page === "Job posts" && (
            <section className="panel separate-app-notice">
              <p>We are going to build this as a separate application, so please wait.</p>
              <button type="button" className="primary" onClick={() => go("Dashboard")}>
                Okay
              </button>
            </section>
          )}
          {page === "Recruitment" && queueView === "tasks" && (
            <section className="panel">
              <div className="toolbar">
                <div className="tabs">
                  {[
                    "all",
                    "queued",
                    "running",
                    "waiting_for_approval",
                    "blocked",
                    "completed",
                    "failed",
                    "cancelled",
                  ].map((s) => (
                    <button
                      className={taskFilter === s ? "selected" : ""}
                      key={s}
                      onClick={() => setTaskFilter(s)}
                    >
                      {label(s)}
                    </button>
                  ))}
                </div>
              </div>
              {tasksTable(
                data.tasks.filter(
                  (t) => taskFilter === "all" || t.status === taskFilter,
                ),
              )}
            </section>
          )}
          {page === "Recruitment" && queueView === "reviews" && (
            <>
              <div className="notice">
                <ShieldCheck size={20} />
                <span>
                  Approving saves a reviewed internal draft. Email delivery and
                  social publishing are disabled.
                </span>
              </div>
              {pending.length ? (
                pending.map((a) => (
                  <ApprovalCard
                    key={a.id}
                    approval={a}
                    busy={busy}
                    onReview={(decision, draft, notes) =>
                      act(
                        () =>
                          api("/approvals/" + a.id + "/review", "POST", {
                            decision,
                            draft,
                            notes,
                          }),
                        decision === "approved"
                          ? "Draft approved. The worker will save the completed deliverable."
                          : "Draft rejected.",
                      )
                    }
                  />
                ))
              ) : (
                <section className="panel">
                  <Empty
                    title="You’re all caught up"
                    text="When an agent prepares an action requiring your review, it will appear here with its evidence."
                  />
                </section>
              )}
              <section className="panel">
                <div className="section-heading">
                  <h2>Review history</h2>
                </div>
                {data.approvals
                  .filter((a) => a.status !== "pending")
                  .map((a) => (
                    <div className="history-row" key={a.id}>
                      <span>
                        Client enquiry draft
                        <small>{a.review_notes || "No review notes"}</small>
                      </span>
                      <Badge status={a.status} />
                    </div>
                  ))}
                {!data.approvals.some((a) => a.status !== "pending") && (
                  <div className="empty">
                    <p>No decisions recorded yet.</p>
                  </div>
                )}
              </section>
            </>
          )}
          {page === "Recruitment" && queueView === "records" && (() => {
            const jobStageTabs = workflow === "jobs" && isJobStageTab(tab) ? (
              <div className="candidate-source-tabs" role="tablist" aria-label="Job stage">
                {(
                  [
                    ["Discovered jobs", "Leads"],
                    ["Confirmed jobs", "Jobs"],
                  ] as const
                ).map(([stageTab, stageTitle]) => {
                  const isSelected = tab === stageTab;
                  return (
                    <button
                      key={stageTab}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      className={isSelected ? "is-active" : ""}
                      onClick={() => go(stageTab)}
                    >
                      {stageTitle}
                    </button>
                  );
                })}
              </div>
            ) : null;
            const pitchStageTabs = workflow === "pitch" ? (
              <div className="candidate-source-tabs" role="tablist" aria-label="Pitch view">
                {(
                  [
                    ["Vacancy Pitch", "Vacancies"],
                    ["Candidate Pitch", "Candidate"],
                  ] as const
                ).map(([pitchTab, pitchTitle]) => (
                  <button
                    key={pitchTab}
                    type="button"
                    role="tab"
                    aria-selected={tab === pitchTab}
                    className={tab === pitchTab ? "is-active" : ""}
                    onClick={() => go(pitchTab)}
                  >
                    {pitchTitle}
                  </button>
                ))}
              </div>
            ) : null;
            return (
            <>
              {(workflow === "pitch" && tab === "Candidate Pitch") ? <CandidateRecords key={tab} view="Candidates" records={data.records} library={data.connections.resumeLibraryAvailable} onOpen={(r) => {setSelected(r);setModal("record");}} onOpenMatch={() => chooseWorkflow("match")} onRefresh={refresh} showStageTabs={false} sourceTab="pitch" pitchOnly pitchHeaderLeft={pitchStageTabs} pitchOnBack={() => go("Dashboard")} /> : (workflow === "candidates" || workflow === "match") && (tab === "Candidates" || (workflow === "candidates" && tab === "Resumes")) ? <CandidateRecords key={tab} view={tab} records={data.records} library={data.connections.resumeLibraryAvailable} indexStatus={tab === "Resumes" ? <ResumeIndexStatus api={api} /> : undefined} onOpen={(r) => {setSelected(r);setModal("record");}} onOpenMatch={() => chooseWorkflow("match")} onRefresh={refresh} showStageTabs={workflow === "candidates"} sourceTab={talentStage} onSourceTabChange={stage => navigate(talentStagePath(stage))} /> : workflow === "match" && tab === "Agent’s Match" ? <AgentMatch initialJobId={matchEntryJobId} onSelectJob={jobId => go("Agent’s Match", jobId)} records={data.records as (Parameters<typeof AgentMatch>[0]["records"])} available={!!data.connections.agentMatchAvailable} onRefresh={refresh} onOpenJobDetails={(job) => { setSelected(job); setModal("record"); }} /> : workflow === "match" && tab === "Placements" ? (
                <section className="panel separate-app-notice">
                  <p>We are going to build this as a separate application, so please wait.</p>
                  <button type="button" className="primary" onClick={() => go("Dashboard")}>
                    Okay
                  </button>
                </section>
              ) : workflow === "match" && tab === "Suggested matches" ? <MatchRecords key={tab} view={tab} initialJobId={matchEntryJobId} records={data.records} accountId={user.id} onOpen={(r) => {setSelected(r);setModal("record");}} onCandidates={() => go("Candidates")} onMatchSaved={refresh} api={api} vectorSearchAvailable={!!data.connections.resumeVectorMatchAvailable} /> : <section className="panel list-records-panel">
                {workflow === "jobs" && tab === "Discovered jobs" ? (
                  <DiscoveryMonitor key={tab} api={api} saved={refresh} refreshTrigger={data.records.filter(r => r.kind === "job").map(r => `${r.id}:${r.data?.contactEmail ?? ""}:${r.data?.contactProfileUrl ?? ""}:${r.data?.title ?? ""}:${r.data?.workflowStage ?? ""}:${r.data?.vacancyConfirmed ?? ""}`).join("|")} onRecord={r => {setSelected({...r,kind:"job"}); setModal("record");}} view="review" headerLeft={jobStageTabs} onJobCount={setJobsPageCount} />
                ) : (workflow === "pitch" && tab === "Vacancy Pitch") || (workflow === "jobs" && (tab === "In verification" || tab === "Pending jobs")) ? (
                  <PitchContacts
                    records={data.records}
                    headerLeft={workflow === "pitch" ? pitchStageTabs : jobStageTabs}
                    onBack={() => go("Dashboard")}
                    onDetails={(record) => {setSelected(record);setModal("record");}}
                  />
                ) : workflow === "jobs" && tab === "Clients" ? (
                  <div className="separate-app-notice">
                    <p>We are going to build this as a separate application, so please wait.</p>
                    <button type="button" className="primary" onClick={() => go("Dashboard")}>
                      Okay
                    </button>
                  </div>
                ) : (
                  <>
                <div className="toolbar">
                  {jobStageTabs}
                  {workflow !== "jobs" && !(workflow === "match" && tab === "Confirmed jobs") && <div className="tabs">
                    {[
                      "Discovered jobs",
                      "Confirmed jobs",
                      "Clients",
                      "Candidates",
                      "Resumes",
                      "Placements",
                      "Suggested matches",
                    ].map((t) => (
                      <button
                        className={tab === t ? "selected" : ""}
                        key={t}
                        onClick={() => go(t)}
                      >
                        {pageLabel(t)}
                      </button>
                    ))}
                  </div>}
                  <div className="search">
                    <MagnifyingGlass size={18} />
                    <input
                      aria-label="Search recruitment records"
                      placeholder="Search records…"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                    />
                  </div>
                  {tab === "Confirmed jobs" && (
                    <div className="rank-view-toggle" role="group" aria-label="View mode">
                      <button
                        type="button"
                        className={"secondary" + (jobsViewMode === "list" ? " is-active" : "")}
                        aria-label="List view"
                        title="List view"
                        aria-pressed={jobsViewMode === "list"}
                        onClick={() => setJobsViewMode("list")}
                      >
                        <List size={18} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className={"secondary" + (jobsViewMode === "grid" ? " is-active" : "")}
                        aria-label="Grid view"
                        title="Grid view"
                        aria-pressed={jobsViewMode === "grid"}
                        onClick={() => setJobsViewMode("grid")}
                      >
                        <SquaresFour size={18} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  {tab.includes("jobs") && tab !== "Confirmed jobs" && (
                    <button
                      className="secondary"
                      onClick={() => setModal("import")}
                    >
                      <Plus /> Import job
                    </button>
                  )}
                  {tab !== "Confirmed jobs" && (
                    <button
                      className="primary"
                      onClick={() => {
                        setSelected(null);
                        setModal("editRecord");
                      }}
                    >
                      Add record <Plus size={18} />
                    </button>
                  )}
                </div>
                <RecruitmentTable
                  confirmed={tab === "Confirmed jobs"}
                  viewMode={tab === "Confirmed jobs" ? jobsViewMode : "list"}
                  rows={data.records.filter(
                    (r) =>
                      r.kind ===
                        (
                          {
                            "Discovered jobs": "job",
                            "Confirmed jobs": "job",
                            Clients: "client",
                            Candidates: "candidate",
                            Resumes: "resume",
                            Placements: "placement",
                            "Suggested matches": "match",
                          } as Row
                        )[tab] &&
                      (tab !== "Confirmed jobs" || (
                        (
                          r.data.vacancyConfirmed === true ||
                          (typeof r.data.contactEmail === "string" && Boolean(r.data.contactEmail.trim())) ||
                          (typeof r.data.email === "string" && Boolean(r.data.email.trim())) ||
                          (typeof r.data.contactPhone === "string" && Boolean(r.data.contactPhone.trim())) ||
                          (typeof r.data.phone === "string" && Boolean(r.data.phone.trim()))
                        ) &&
                        !r.data.removedByRecruiter &&
                        !r.data.retiredDiscoveryProvider
                      )) &&
                      JSON.stringify(r.data)
                        .toLowerCase()
                        .includes(filter.toLowerCase()),
                  )}
                  open={(r) => {
                    setSelected(r);
                    setModal("record");
                  }}
                  findMatches={(job) => go("Agent’s Match", job.id)}
                />
                </>
              )}
            </section>}
            </>
            );
          })()}
          <footer className="page-footer">
            Talentor Agent OS{" "}
            <span>Human recruiters make final selection decisions.</span>
          </footer>
        </main>
      </div>
      {modal === "newtask" && (
        <Modal title="Create a recruitment task" close={() => setModal("")}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (
                await act(
                  () =>
                    api("/tasks", "POST", {
                      title: f.get("title"),
                      jobId: f.get("jobId"),
                    }),
                  "Task queued. Your agent team will begin in the background.",
                )
              ) {
                setModal("");
                go("Tasks");
              }
            }}
          >
            <label>
              What would you like your team to do?
              <textarea
                name="title"
                required
                minLength={5}
                maxLength={500}
                placeholder="Review this vacancy and prepare a client enquiry draft."
                rows={4}
              />
            </label>
            <label>
              Vacancy
              <select name="jobId" required>
                <option value="">Choose a saved job</option>
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.data.title} · {j.data.company}
                  </option>
                ))}
              </select>
            </label>
            <div className="notice">
              This workflow reviews saved source and contact evidence, compares
              linked applications locally, and prepares a client enquiry for
              your approval. Find new vacancies in Discover.
            </div>
            <p className="muted">
              Coordinator → Discovery & Research → Candidate Matching → Draft →
              Your review. No external messages are sent.
            </p>
            <button disabled={busy || !jobs.length} className="primary">
              Create task <ArrowRight />
            </button>
          </form>
        </Modal>
      )}
      {modal === "editRecord" && (
        <Modal
          title={
            selected ? "Edit recruitment record" : "Add recruitment record"
          }
          close={() => setModal("")}
        >
          <RecordEditor
            api={api}
            record={selected}
            allowedTables={workflow === "jobs" ? ["Clients", "Jobs"] : workflow === "candidates" || (workflow === "match" && tab === "Candidates") ? ["Candidates"] : workflow === "match" && tab === "Confirmed jobs" ? ["Clients", "Jobs"] : workflow === "match" && tab === "Placements" ? ["Placements"] : undefined}
            initialTable={workflow === "jobs" ? (tab === "Clients" ? "Clients" : "Jobs") : workflow === "candidates" || (workflow === "match" && tab === "Candidates") ? "Candidates" : workflow === "match" && tab === "Confirmed jobs" ? "Jobs" : workflow === "match" && tab === "Placements" ? "Placements" : undefined}
            close={() => setModal("")}
            saved={refresh}
          />
        </Modal>
      )}
      {modal === "task" && currentTask && (
        <Modal title="Task details" close={() => setModal("")}>
          <h3>{currentTask.title}</h3>
          <Badge status={currentTask.status} />
          <p className="muted break">Reference: {currentTask.id}</p>
          {currentTask.error && (
            <div className="error">{currentTask.error}</div>
          )}
          <dl>
            <div>
              <dt>Assigned agent</dt>
              <dd>
                {data.agents.find((a) => a.id === currentTask.agent_id)?.name}
              </dd>
            </div>
            <div>
              <dt>Model calls / attempts</dt>
              <dd>
                {currentTask.model_calls} / {currentTask.attempts}
              </dd>
            </div>
          </dl>
          <h3>Subtasks</h3>
          {data.tasks
            .filter((t) => t.parent_id === currentTask.id)
            .map((t) => (
              <div className="history-row" key={t.id}>
                <span>{t.title}{t.result?.summary && <small className="muted"> — {t.result.summary}</small>}{t.result?.publishedContactSuggestion && <small> · Suggested published email: {t.result.publishedContactSuggestion} (review source before use)</small>}</span>
                <Badge status={t.status} />
              </div>
            ))}
          {!data.tasks.some((t) => t.parent_id === currentTask.id) && (
            <p className="muted">
              Subtasks appear when the coordinator starts.
            </p>
          )}
          <h3>Result</h3>
          {currentTask.result ? (
            <>
              <p>{currentTask.result.summary}</p>
              {currentTask.result.draft && (
                <pre className="draft-preview">{currentTask.result.draft}</pre>
              )}
              {currentTask.result.delivery && (
                <div className="notice">{currentTask.result.delivery}</div>
              )}
            </>
          ) : (
            <p className="muted">No result saved yet.</p>
          )}
          {data.approvals.some((a) => a.task_id === currentTask.id && a.status === "approved" && a.kind === "client_email_draft") && <ManualOutreach approvalId={data.approvals.find((a) => a.task_id === currentTask.id && a.status === "approved" && a.kind === "client_email_draft")!.id} />}
          <h3>Activity timeline</h3>
          <Activity
            rows={data.activity
              .filter((a) => a.entity_id === currentTask.id)
              .reverse()}
          />
          <div className="button-row">
            {currentTask.status === "waiting_for_approval" && (
              <button
                className="primary"
                onClick={() => {
                  setModal("");
                  go("Approvals");
                }}
              >
                Review draft
              </button>
            )}
            {["blocked", "failed"].includes(currentTask.status) && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  act(
                    () =>
                      api("/tasks/" + currentTask.id + "/action", "POST", {
                        action: "retry",
                      }),
                    "Task queued for retry",
                  )
                }
              >
                Retry task
              </button>
            )}
            {!["completed", "cancelled"].includes(currentTask.status) && (
              <button
                className="danger"
                disabled={busy}
                onClick={() =>
                  act(
                    () =>
                      api("/tasks/" + currentTask.id + "/action", "POST", {
                        action: "cancel",
                      }),
                    "Task cancelled",
                  )
                }
              >
                Cancel task
              </button>
            )}
          </div>
        </Modal>
      )}
      {modal === "agent" && selected && (
        <Modal title={"Configure " + selected.name} close={() => setModal("")}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (
                await act(
                  () =>
                    api("/agents/" + selected.id, "PATCH", {
                      instructions: f.get("instructions"),
                      max_calls: Number(f.get("max_calls")),
                    }),
                  "Agent configuration saved",
                )
              )
                setModal("");
            }}
          >
            <label>
              Role instructions
              <textarea
                name="instructions"
                defaultValue={selected.instructions}
                rows={5}
                minLength={10}
                maxLength={4000}
                required
              />
            </label>
            <label>
              Maximum model calls per task
              <input
                name="max_calls"
                type="number"
                min={0}
                max={3}
                defaultValue={selected.max_calls}
                required
              />
            </label>
            <p className="muted">
              Tools are scoped in backend code. The test provider uses fixed
              trusted instructions; custom instruction execution is reserved for
              a later agent stage.
            </p>
            <button className="primary" disabled={busy}>
              Save configuration
            </button>
          </form>
        </Modal>
      )}
      {modal === "import" && (
        <Modal title="Import a public Singapore job" close={() => setModal("")}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              if (
                await act(
                  () =>
                    api("/jobs/import", "POST", {
                      title: f.get("title"),
                      company: f.get("company"),
                      category: f.get("category"),
                      location: f.get("location"),
                      sourceUrl: f.get("sourceUrl"),
                      description: f.get("description"),
                      requirements: String(f.get("requirements"))
                        .split("\n")
                        .filter(Boolean),
                    }),
                  "Import processed. Repeat source URLs are skipped.",
                )
              )
                setModal("");
            }}
          >
            {[
              ["title", "Job title"],
              ["company", "Posting company"],
              ["category", "Job category"],
              ["location", "Location"],
              ["sourceUrl", "Original job URL"],
            ].map(([name, title]) => (
              <label key={name}>
                {title}
                <input
                  name={name}
                  type={name === "sourceUrl" ? "url" : "text"}
                  defaultValue={name === "location" ? "Singapore" : undefined}
                  required
                  maxLength={name === "sourceUrl" ? 2000 : 200}
                />
              </label>
            ))}
            <label>
              Description
              <textarea name="description" rows={3} />
            </label>
            <label>
              Requirements (one per line)
              <textarea name="requirements" rows={3} />
            </label>
            <p className="muted">
              Only use permitted public sources. Posting companies may be
              agencies. Contact details remain missing until separately
              verified.
            </p>
            <button className="primary" disabled={busy}>
              Save job
            </button>
          </form>
        </Modal>
      )}
      {modal === "record" && currentRecord && (
        <Modal
          className={currentRecord.kind === "candidate" || currentRecord.kind === "job" ? "modal-linkedin-drawer" : undefined}
          leftDrawer={
            recordEditOpen ? (
              <section
                className="modal modal-record-edit-left"
                role="dialog"
                aria-modal="true"
                aria-label="Edit recruitment record"
                onClick={(e) => e.stopPropagation()}
              >
                <header>
                  <div>
                    <h2>Edit recruitment record</h2>
                  </div>
                  <div className="modal-header-actions">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Close edit panel"
                      title="Close edit panel"
                      onClick={() => setRecordEditOpen(false)}
                    >
                      <X size={20} />
                    </button>
                  </div>
                </header>
                <RecordEditor
                  api={api}
                  record={selected}
                  allowedTables={workflow === "jobs" ? ["Clients", "Jobs"] : workflow === "candidates" || (workflow === "match" && tab === "Candidates") ? ["Candidates"] : workflow === "match" && tab === "Confirmed jobs" ? ["Clients", "Jobs"] : workflow === "match" && tab === "Placements" ? ["Placements"] : undefined}
                  initialTable={workflow === "jobs" ? (tab === "Clients" ? "Clients" : "Jobs") : workflow === "candidates" || (workflow === "match" && tab === "Candidates") ? "Candidates" : workflow === "match" && tab === "Confirmed jobs" ? "Jobs" : workflow === "match" && tab === "Placements" ? "Placements" : undefined}
                  close={() => setRecordEditOpen(false)}
                  saved={async () => {
                    await refresh();
                    try {
                      setSelected(await api("/records/" + encodeURIComponent(currentRecord.id)));
                    } catch {
                      // Keep existing record if refresh lookup fails.
                    }
                    setRecordEditOpen(false);
                  }}
                />
              </section>
            ) : recordSummaryOpen ? (
              <section
                className="modal modal-record-edit-left modal-record-summary-left"
                role="dialog"
                aria-modal="true"
                aria-label={currentRecord.kind === "job" ? "Job summary" : "Candidate summary"}
                onClick={(e) => e.stopPropagation()}
              >
                <header>
                  <div>
                    <h2>{currentRecord.kind === "job" ? "Job summary" : "Candidate summary"}</h2>
                  </div>
                  <div className="modal-header-actions">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Close summary panel"
                      title="Close summary panel"
                      onClick={() => setRecordSummaryOpen(false)}
                    >
                      <X size={20} />
                    </button>
                  </div>
                </header>
                <div className="modal-record-summary-body">
                  {recordSummaryBusy && <p className="muted">Summarizing via {currentRecord.kind === "job" ? "Job Discovery Agent" : "Candidate Intake Agent"}…</p>}
                  {!recordSummaryBusy && recordSummaryError && <p className="error" role="alert">{recordSummaryError}</p>}
                  {!recordSummaryBusy && !recordSummaryError && recordSummaryText && (
                    <div className="modal-record-summary-text">{recordSummaryText}</div>
                  )}
                </div>
              </section>
            ) : undefined
          }
          headerLead={
            currentRecord.kind === "candidate" || currentRecord.kind === "job" ? (
              <span className="li-header-badge" aria-hidden="true">
                {currentRecord.data.source === "linkedin" || /^https?:\/\/(?:[a-z0-9-]+\.)*linkedin\.com\//i.test(recordSourceUrl)
                  ? "in"
                  : currentRecord.kind === "job"
                    ? <Briefcase size={15} />
                    : <User size={15} />}
              </span>
            ) : undefined
          }
          title={
            (currentRecord.kind === "candidate" && currentRecord.data.name) ||
            currentRecord.data.title ||
            currentRecord.data.name ||
            label(currentRecord.kind) + " details"
          }
          subtitle={
            currentRecord.kind === "candidate"
              ? [
                  (typeof currentRecord.data.headline === "string" && currentRecord.data.headline.trim()) ||
                    (typeof currentRecord.data.role === "string" && currentRecord.data.role.trim()),
                  candidateProfileLocation(currentRecord.data),
                ]
                  .filter(Boolean)
                  .join(" · ") || undefined
              : currentRecord.kind === "job"
                ? [
                    typeof currentRecord.data.company === "string" ? currentRecord.data.company.trim() : "",
                    typeof currentRecord.data.location === "string" ? currentRecord.data.location.trim() : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") || undefined
                : undefined
          }
          headerRight={
            currentRecord.kind === "job" &&
            currentRecord.data?.workflowStage === "verification" &&
            !currentRecord.data?.vacancyConfirmed ? (
              <div className="modal-header-actions">
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await api("/discovery/jobs/" + currentRecord.id + "/confirm", "POST", {});
                      setModal("");
                    }, "Job moved to Jobs")
                  }
                >
                  Approve &amp; move to Jobs
                </button>
              </div>
            ) : undefined
          }
          actions={
            <>
              {typeof currentRecord.data?.companyWebsite === "string" &&
                /^https?:\/\//i.test(currentRecord.data.companyWebsite.trim()) && (
                  <a
                    className="icon-button"
                    href={currentRecord.data.companyWebsite.trim()}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Company website"
                    title="Company website"
                  >
                    <Globe size={20} aria-hidden="true" />
                  </a>
                )}
              {recordSourceUrl && (
                <a
                  className="icon-button"
                  href={recordSourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={currentRecord.kind === "candidate" ? "Open source profile" : "Source URL"}
                  title={currentRecord.kind === "candidate" ? "Open source profile" : "Source URL"}
                >
                  <ArrowSquareOut size={20} aria-hidden="true" />
                </a>
              )}
              {(currentRecord.kind === "job" || currentRecord.kind === "candidate") && (
                <button
                  type="button"
                  className={"icon-button" + (recordSummaryOpen ? " is-active" : "")}
                  aria-label="Summarize"
                  title="Summarize"
                  aria-expanded={recordSummaryOpen}
                  onClick={async () => {
                    if (recordSummaryOpen) {
                      setRecordSummaryOpen(false);
                      return;
                    }
                    setRecordEditOpen(false);
                    setRecordSummaryOpen(true);
                    if (recordSummaryId === currentRecord.id && recordSummaryText) return;
                    setRecordSummaryBusy(true);
                    setRecordSummaryError("");
                    setRecordSummaryText("");
                    setRecordSummaryId(currentRecord.id);
                    try {
                      const result = await api("/records/" + encodeURIComponent(currentRecord.id) + "/summarize", "POST", {});
                      setRecordSummaryText(typeof result?.text === "string" ? result.text : "");
                    } catch (e) {
                      setRecordSummaryError((e as Error).message);
                    } finally {
                      setRecordSummaryBusy(false);
                    }
                  }}
                >
                  <Sparkle size={20} />
                </button>
              )}
              {["job", "client", "candidate", "placement"].includes(
                selected?.kind,
              ) && !selected?.data?.localOnly && (
                <button
                  type="button"
                  className={"icon-button" + (recordEditOpen ? " is-active" : "")}
                  aria-label="Edit record"
                  title="Edit record"
                  aria-expanded={recordEditOpen}
                  onClick={async () => {
                    if (recordEditOpen) {
                      setRecordEditOpen(false);
                      return;
                    }
                    setRecordSummaryOpen(false);
                    try {
                      setSelected(await api("/records/" + encodeURIComponent(currentRecord.id)));
                      setRecordEditOpen(true);
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  <PencilSimple size={20} />
                </button>
              )}
            </>
          }
          close={() => { setRecordEditOpen(false); setRecordSummaryOpen(false); setModal(""); }}
        >
          <RecordDetail record={currentRecord} records={data.records} />
        </Modal>
      )}
    </div>
  );
}
function Activity({ rows }: { rows: Row[] }) {
  return rows.length ? (
    <div className="activity-list">
      {rows.map((a) => (
        <div className="activity-row" key={a.id}>
          <div className="activity-icon">
            <CheckCircle size={18} />
          </div>
          <div>
            <strong>{label(a.action.replaceAll(".", " "))}</strong>
            <p>{a.detail}</p>
            <small>
              {a.actor} · {new Date(a.created_at).toLocaleString("en-SG")}
            </small>
          </div>
        </div>
      ))}
    </div>
  ) : (
    <p className="muted">Activity will appear as work progresses.</p>
  );
}
function RecruitmentTable({
  rows,
  open,
  findMatches,
  confirmed,
  viewMode = "list",
}: {
  rows: Row[];
  confirmed?: boolean;
  viewMode?: "list" | "grid";
  open: (r: Row) => void;
  findMatches?: (job: Row) => void;
}) {
  const [pinnedJobIds, setPinnedJobIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("talentor.jobs.pinned");
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const togglePinJob = (id: string) => {
    setPinnedJobIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [id, ...prev];
      try { localStorage.setItem("talentor.jobs.pinned", JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const orderedConfirmedRows = confirmed
    ? [...rows].sort((a, b) => Number(pinnedJobIds.includes(b.id)) - Number(pinnedJobIds.includes(a.id)))
    : rows;
  if (confirmed) return orderedConfirmedRows.length ? (
    viewMode === "grid" ? (
      <div className="rank-jobs-folder-grid" aria-label="Confirmed jobs grid">
        {orderedConfirmedRows.map((job, index) => {
          const artPresets: ArtPreset[] = ["aurora", "glacier", "dusk", "verdant", "ember"];
          const isDarkTheme =
            typeof document !== "undefined" &&
            (document.documentElement.dataset.theme === "dark" ||
              ["sketch-black", "carbon", "graphite", "tahoe-obsidian", "clay-charcoal", "clay-navy", "clay-espresso", "aurora", "cobalt", "midnight", "indigo", "plum", "formal-dark"].includes(
                document.documentElement.dataset.talentTheme ?? "",
              ));
          const folderFiles: FolderFile[] = [
            {
              name: job.data?.location?.trim() || "Location unspecified",
              meta: "Location",
            },
            {
              name: job.data?.company?.trim() || "Company not stated",
              meta: "Company",
            },
            {
              name: job.data?.title || "Untitled job",
              meta: "Role",
            },
          ];
          return (
            <div
              key={job.id}
              className="rank-jobs-folder-cell"
              style={{ flexDirection: "column", alignItems: "center", gap: 12 }}
            >
              <GlassFolder
                label={job.data?.title || "Untitled job"}
                meta={
                  [
                    job.data?.company,
                    job.data?.employmentType && job.data.employmentType !== "Not published"
                      ? job.data.employmentType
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
                logo={<EmployerAvatar company={job.data?.company} logoUrl={job.data?.logoUrl ?? job.data?.companyLogo} size={40} />}
                files={folderFiles}
                menu={[
                  { label: "View details", onSelect: () => open(job) },
                  ...(findMatches
                    ? [{ label: "Find matches", onSelect: () => findMatches(job) }]
                    : []),
                  ...(job.data?.sourceUrl
                    ? [
                        {
                          label: "Open source",
                          onSelect: () =>
                            window.open(job.data.sourceUrl, "_blank", "noopener,noreferrer"),
                        },
                      ]
                    : []),
                ]}
                open={false}
                onOpenChange={() => open(job)}
                onFileSelect={() => open(job)}
              />
              <JobFolderContactActions
                profileUrl={job.data?.contactProfileUrl ?? job.data?.sourceUrl}
                email={job.data?.contactEmail}
                phone={job.data?.contactPhone ?? job.data?.phone}
              />
            </div>
          );
        })}
      </div>
    ) : (
    <div className="discovery-horizontal-list" aria-label="Confirmed jobs">
      {orderedConfirmedRows.map((job) => {
        const timestamp = job.updated_at || job.created_at || job.data?.confirmedAt || job.data?.retrievedAt;
        const isPinned = pinnedJobIds.includes(job.id);
        return (
          <div key={job.id} className="discovery-job-card">
            <article
              className="discovery-horizontal-row is-clickable"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest(".discovery-row-actions")) return;
                open(job);
              }}
            >
              <div className="discovery-row-lead">
                <EmployerAvatar company={job.data.company} logoUrl={job.data.logoUrl ?? job.data.companyLogo} size={68} />
                <div className="discovery-row-main">
                  <div className="discovery-row-title-line">
                    <strong className="discovery-row-title">
                      {job.data.title || "Untitled job"}
                    </strong>
                    {isPinned && (
                      <span className="rank-pinned-badge" title="Pinned job">
                        <PushPin size={13} weight="fill" aria-label="Pinned" />
                      </span>
                    )}
                  </div>
                  <div className="discovery-row-sub">
                    <strong>{job.data.company || "Company not stated"}</strong>
                    {job.data.location && (
                      <>
                        <span>·</span>
                        <span>{job.data.location}</span>
                      </>
                    )}
                    {job.data.category && job.data.category !== "General" && (
                      <>
                        <span>·</span>
                        <span className="discovery-category-tag">
                          {job.data.category}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
              <div className="discovery-row-actions">
                <button
                  type="button"
                  className={"icon-button" + (isPinned ? " is-active" : "")}
                  aria-pressed={isPinned}
                  aria-label={isPinned ? "Unpin job" : "Pin job"}
                  title={isPinned ? "Unpin job" : "Pin job"}
                  onClick={() => togglePinJob(job.id)}
                >
                  <PushPin size={18} weight={isPinned ? "fill" : "regular"} aria-hidden="true" />
                </button>
                <RecruiterContactButtons
                  email={job.data.contactEmail}
                  phone={job.data.contactPhone}
                  profile={job.data.contactProfileUrl}
                  openDraft={false}
                  singleAvailableOnly
                  hideProfile
                  onOpen={() => open(job)}
                />
                <button
                  type="button"
                  className="secondary job-row-action"
                  onClick={() => (findMatches ? findMatches(job) : open(job))}
                >
                  Rank
                </button>
              </div>
            </article>
          </div>
        );
      })}
    </div>
    )
  ) : <p className="muted">No confirmed jobs in this view.</p>;
  return rows.length ? (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Record</th>
            <th>Category / location</th>
            <th>Evidence / stage</th>
            <th>Origin</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <button className="text-button" onClick={() => open(r)}>
                  {r.data.title ||
                    r.data.name ||
                    label(r.kind) + " " + r.id.slice(0, 8)}
                </button>
                <small>
                  {r.data.company ||
                    r.data.email ||
                    r.data.method ||
                    r.data.type ||
                    "Details available"}
                </small>
              </td>
              <td>
                {r.data.category || label(r.kind)}
                <small>{r.data.location || "Singapore"}</small>
              </td>
              <td>
                <Badge
                  status={
                    r.kind === "job"
                      ? r.data.vacancyConfirmed
                        ? "confirmed"
                        : "discovered"
                      : r.data.status ||
                        r.data.contactVerification ||
                        r.data.decision ||
                        r.data.extractionStatus ||
                        "recorded"
                  }
                />
              </td>
              <td>
                {r.data.synthetic ? (
                  <span className="demo-tag">Synthetic</span>
                ) : (
                  <span className="muted">
                    {r.data.classification === "confidential"
                      ? "Private application"
                      : "Public source"}
                  </span>
                )}
              </td>
              <td>
                <button
                  className="icon-button"
                  aria-label="Open record"
                  onClick={() => open(r)}
                >
                  <ArrowUpRight size={18} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty
      title="No records in this view"
      text="Records appear here as recruitment progresses. Add real records here or import the linked Google workbook."
    />
  );
}
function ManualOutreach({approvalId}: {approvalId: string}) {
  const [result, setResult] = useState<{draft: string; actions: {label:string; url:string}[]} | null>(null);
  const [message, setMessage] = useState("");
  return <section className="evidence-box"><h3>Use the reviewed draft</h3><p>Open an available contact method or copy the approved text. You decide whether to send it.</p>
    {!result && <button type="button" className="secondary" onClick={() => api(`/approvals/${encodeURIComponent(approvalId)}/manual-actions`).then(setResult).catch((e: Error) => setMessage(e.message))}>Show contact options</button>}
    {result && <div className="button-row"><button type="button" className="secondary" onClick={() => navigator.clipboard.writeText(result.draft).then(() => setMessage("Approved draft copied.")).catch(() => setMessage("Copy failed; select the draft text above."))}>Copy approved draft</button>{result.actions.map(a => <a className="secondary" key={a.url} href={a.url} target="_blank" rel="noreferrer">{a.label}</a>)}{!result.actions.length && <p className="muted">Verify a published contact in the job record to open a contact method.</p>}</div>}
    {message && <p role="status">{message}</p>}</section>;
}
function ApprovalCard({
  approval: a,
  busy,
  onReview,
}: {
  approval: Row;
  busy: boolean;
  onReview: (
    decision: string,
    draft: string,
    notes: string,
  ) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(a.draft),
    [notes, setNotes] = useState("");
  return (
    <section className="panel approval-card">
      <div className="section-heading">
        <div>
          <div className="eyebrow">RECRUITMENT COORDINATION</div>
          <h2>
            {a.kind === "recruitment_post"
              ? "Recruitment post draft"
              : "Client vacancy enquiry"}
          </h2>
        </div>
        <Badge status="pending" />
      </div>
      <div className="approval-grid">
        <div>
          <label>
            {a.kind === "recruitment_post"
              ? "Proposed recruitment post"
              : "Proposed email draft"}
            <textarea
              rows={13}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={6000}
            />
          </label>
          <label>
            Review notes
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={2000}
              placeholder="Record changes or the reason for your decision…"
            />
          </label>
        </div>
        <aside className="evidence-box">
          <h3>Evidence for your decision</h3>
          <Badge
            status={a.evidence.synthetic ? "synthetic" : "public_source"}
          />
          <p>
            <strong>Original job source</strong>
            <a href={a.evidence.sourceUrl} target="_blank" rel="noreferrer">
              {a.evidence.synthetic
                ? "Synthetic source reference"
                : "Original public source"}{" "}
              <ArrowSquareOut />
            </a>
          </p>
          <p>
            <strong>Contact verification</strong>
            {a.evidence.contactVerified
              ? "Verified by recruiter"
              : "Contact requires recruiter verification"}
          </p>
          {a.evidence.contactEvidenceUrl && (
            <p>
              <a
                href={a.evidence.contactEvidenceUrl}
                target="_blank"
                rel="noreferrer"
              >
                Separate contact evidence <ArrowSquareOut />
              </a>
            </p>
          )}
          <h4>Still needed</h4>
          <ul>
            {a.evidence.missingInformation?.map((s: string) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <div className="notice">
            This draft cannot be delivered. An approved draft remains an
            internal record.
          </div>
        </aside>
      </div>
      <div className="button-row">
        <button
          className="primary"
          disabled={busy || draft.length < 20}
          onClick={() => onReview("approved", draft, notes)}
        >
          <CheckSquare />
          Approve draft
        </button>
        <button
          className="danger"
          disabled={busy || draft.length < 20}
          onClick={() => onReview("rejected", draft, notes)}
        >
          Reject
        </button>
        <span className="muted">Decision and edits are recorded.</span>
      </div>
    </section>
  );
}
type ResumeIndexState = {
  state: string;
  source?: "drive" | "local" | "hosted";
  sourceFiles?: number;
  indexed?: number;
  chunks?: number;
  failed?: number;
  pending?: number;
};

function ResumeIndexStatus({ api }: { api: (path: string) => Promise<ResumeIndexState> }) {
  const [status, setStatus] = useState<ResumeIndexState | null>(null);
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const result = await api("/resume-index");
        if (active) setStatus(result);
      } catch {
        if (active) setStatus(null);
      }
    }
    void refresh();
    const timer = setInterval(refresh, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [api]);
  if (!status || status.state === "Off") return null;
  return (
    <p className="muted resume-index-summary">
      {status.source === "drive" ? "Drive résumé index" : status.source === "hosted" ? "Private résumé index" : "Local résumé index"} · {status.state}
      {" · "}{(status.indexed ?? 0).toLocaleString()} indexed
      {status.sourceFiles !== undefined && " of " + status.sourceFiles.toLocaleString() + " source files"}
      {!!status.chunks && " · " + status.chunks.toLocaleString() + " searchable sections"}
      {!!status.pending && ` · ${status.pending} pending`}
      {!!status.failed && ` · ${status.failed} could not be indexed`}
    </p>
  );
}

type FormattedExperienceRole = {
  title: string;
  subtitle?: string;
  bullets: string[];
};


function JobDescriptionSection({
  jobId,
  rawDescription,
  initialFormatted,
}: {
  jobId: string;
  rawDescription: string;
  initialFormatted?: FormattedExperienceRole[];
}) {
  const [sections, setSections] = useState<FormattedExperienceRole[] | null>(
    initialFormatted?.length ? initialFormatted : null,
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (initialFormatted?.length) {
      setSections(initialFormatted);
      return;
    }
    if (!jobId || !rawDescription.trim()) return;
    let active = true;
    setLoading(true);
    void api(`/job-records/${encodeURIComponent(jobId)}/format-description`, "POST", {})
      .then((res: { items?: FormattedExperienceRole[] }) => {
        if (active && Array.isArray(res?.items) && res.items.length) {
          setSections(res.items);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [jobId, rawDescription, initialFormatted]);

  if (sections?.length) {
    return (
      <div className="candidate-exp-list">
        {sections.map((section, idx) => (
          <div className="candidate-exp-role" key={idx}>
            <strong className="candidate-exp-title">{section.title}</strong>
            {section.subtitle && <div className="candidate-exp-subtitle">{section.subtitle}</div>}
            {section.bullets?.length > 0 && (
              <ul className="candidate-exp-bullets">
                {section.bullets.map((bullet, bi) => (
                  <li key={bi}>{bullet}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    );
  }

  return (
    <>
      {loading && <p className="muted">Arranging description…</p>}
      <FormattedRoleDescription text={rawDescription} />
    </>
  );
}

function RecordDetail({ record: r, records }: { record: Row; records: Row[] }) {
  const d = r.data ?? {};
  if (r.kind === "candidate") {
    const resume = records.find((record) => record.kind === "resume" &&
      (record.id === d.resumeId || record.data?.candidateId === r.id));
    const resumeUrl = resume ? apiUrl(`/resumes/${encodeURIComponent(resume.id)}?view=inline`) : d.resumeUrl;
    if (resumeUrl) {
      return <CandidateResumeProfile key={r.id} name={d.name || d.title || "Candidate"} filename={resume?.data?.filename || d.filename || "Résumé"} resumeUrl={resumeUrl} record={r} />;
    }
    return <CandidateSidebarProfile key={r.id} data={d} recordId={r.id} />;
  }
  if (r.kind === "job") {
    return (
      <JobSidebarProfile
        data={d}
        roleDescription={
          typeof d.description === "string" && d.description.trim() ? (
            <JobDescriptionSection
              jobId={String(r.id)}
              rawDescription={d.description}
              initialFormatted={
                Array.isArray(d.formattedDescription)
                  ? (d.formattedDescription as FormattedExperienceRole[])
                  : undefined
              }
            />
          ) : null
        }
      />
    );
  }
  const excludedKeys = new Set([
    "title",
    "description",
    "formattedDescription",
    "logoUrl",
    "companyLogo",
    "companyLogoUrl",
    "photoUrl",
    "provider",
    "providerJobId",
    "created_at",
    "version",
    "contactVerification",
    "workflowStage",
    "companyWebsite",
    "sourceUrl",
  ]);
  const hiddenTopLevelKeys = new Set(["id", "kind", "data", "fingerprint", "source_id"]);
  const mergedEntries: Array<[string, unknown]> = [
    ...Object.entries(d),
    ...Object.entries(r).filter(([k]) => !hiddenTopLevelKeys.has(k) && !(k in d)),
  ];
  const hasDisplayValue = (v: unknown): boolean => {
    if (v === undefined || v === null || v === "") return false;
    if (Array.isArray(v)) return v.some(hasDisplayValue);
    if (typeof v === "object") return Object.values(v as Record<string, unknown>).some(hasDisplayValue);
    return true;
  };
  const formatEntryValue = (v: unknown) => {
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (Array.isArray(v)) {
      const items = v.filter(hasDisplayValue);
      if (items.every((item) => typeof item !== "object" || item === null)) {
        return items.map(String).join(", ");
      }
      return (
        <ul className="record-field-list">
          {items.map((item, idx) => (
            <li key={idx}>
              {typeof item === "object" && item !== null
                ? Object.entries(item as Record<string, unknown>)
                    .filter(([, val]) => hasDisplayValue(val))
                    .map(([ik, iv]) => `${label(ik.replace(/([A-Z])/g, " $1").replace(/_/g, " "))}: ${typeof iv === "object" ? JSON.stringify(iv) : String(iv)}`)
                    .join(" · ")
                : String(item)}
            </li>
          ))}
        </ul>
      );
    }
    if (typeof v === "object" && v !== null) {
      const entries = Object.entries(v as Record<string, unknown>).filter(([, val]) => hasDisplayValue(val));
      return (
        <ul className="record-field-list">
          {entries.map(([ok, ov]) => (
            <li key={ok}>
              <strong>{label(ok.replace(/([A-Z])/g, " $1").replace(/_/g, " "))}:</strong>{" "}
              {typeof ov === "boolean" ? (ov ? "Yes" : "No") : typeof ov === "object" && ov !== null ? JSON.stringify(ov) : String(ov)}
            </li>
          ))}
        </ul>
      );
    }
    return String(v);
  };
  return (
    <>
      {d.synthetic && (
        <div className="notice">Explicitly synthetic demonstration record.</div>
      )}
      <dl>
        {(() => {
          const fieldOrder = [
            "summary",
            "company",
            "location",
            "employmentType",
            "salary",
            "category",
            "companyWebsite",
            "companyType",
            "sourceUrl",
            "contactName",
            "contactRole",
            "contactEmail",
            "contactPhone",
            "contactProfileUrl",
            "contactEvidenceUrl",
            "contactVerification",
            "contacts",
            "contactEvidence",
            "workflowStage",
            "vacancyConfirmed",
            "serviceAgreed",
            "agencyRestrictionStatus",
            "agencyRestrictionEvidence",
            "sourceStatus",
            "provider",
            "providerJobId",
            "discoveryProposalId",
            "publishedAt",
            "retrievedAt",
            "created_at",
            "updatedAt",
            "version",
            "synthetic",
          ];
          const rank = (key: string) => {
            const idx = fieldOrder.indexOf(key);
            return idx >= 0 ? idx : fieldOrder.length;
          };
          return mergedEntries
            .filter(([k, v]) => !excludedKeys.has(k) && hasDisplayValue(v))
            .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
            .map(([k, v]) => (
              <div key={k}>
                <dt>{label(k.replace(/([A-Z])/g, " $1").replace(/_/g, " "))}</dt>
                <dd className="break">{formatEntryValue(v)}</dd>
              </div>
            ));
        })()}
      </dl>
      {d.description && (
        <div className="record-description-box">
          <h3>Role Description</h3>
          <JobDescriptionSection
            jobId={String(r.id)}
            rawDescription={String(d.description)}
            initialFormatted={
              Array.isArray(d.formattedDescription)
                ? (d.formattedDescription as FormattedExperienceRole[])
                : undefined
            }
          />
        </div>
      )}
      {r.kind === "resume" && (
        <p>
          <a href={apiUrl(`/resumes/${r.id}`)}>Download private resume</a>
        </p>
      )}
      {r.kind === "match" && (
        <>
          <h3>Job-related criteria</h3>
          {d.criteria.map((c: Row) => (
            <div className="evidence-box" key={c.criterion}>
              <h4>{c.criterion}</h4>
              <Badge status={c.status} />
              <p>
                {c.evidence || "No supporting evidence in the available text."}
              </p>
              <small>{c.uncertainty}</small>
            </div>
          ))}
          <p className="notice">
            Final candidate selection belongs to a human recruiter.
          </p>
        </>
      )}
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
root.render(
  <React.StrictMode>
    {location.pathname === "/apply" ? (
      <Application />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
if (import.meta.hot) {
  import.meta.hot.dispose(() => root.unmount());
}

