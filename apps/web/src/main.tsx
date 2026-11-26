import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  SquaresFour,
  Briefcase,
  UsersThree,
  ListChecks,
  CheckSquare,
  ArrowRight,
  Plus,
  MagnifyingGlass,
  List,
  X,
  SidebarSimple,
  ArrowSquareOut,
  Pause,
  Play,
  Clock,
  WarningCircle,
  CheckCircle,
  SignOut,
  Robot,
  ShieldCheck,
  FileText,
  ArrowUpRight,
} from "@phosphor-icons/react";
import "./style.css";
import "./theme.css";
import { ThemeControl } from "./theme";
import { SearchWorkspace, ClientPortal } from "./SearchWorkspace";
import { RecordEditor } from "./OperationalControls";
import { cleanHtmlText } from "./utils";
import { ApiError, api, apiUrl } from "./api";
import { WorkspaceSignIn } from "./WorkspaceSignIn";
import { PublicJobSources } from "./PublicJobSources";
import { CandidateRecords } from "./CandidateRecords";
import { MatchRecords } from "./MatchRecords";
import { AgentMatch } from "./AgentMatch";
import { JobPostsPage } from "./RecruitmentPostPreview";
import { DiscoveryMonitor } from "./DiscoveryMonitor";
import { pageLabel } from "./job-page-labels";
import { DiscoveryDashboard, isMetrics, type Metrics } from "./DiscoveryDashboard";
import { LoadingLanding } from "./LoadingLanding";
import { WorkspaceDashboard } from "./WorkspaceDashboard";
import { AgentOffice, type Agent, type Task, type Activity } from "./AgentOffice";
import { Waveform } from "@/components/ui/waveform";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
import "./index.css";
import "./redesign.css";
type Row = Record<string, any>;
const workflowInfo = {
  jobs: { label: "Jobs", summary: "Track discovered jobs, client confirmations, and sourcing activity." },
  match: { label: "Match", summary: "Review confirmed jobs, candidates, saved matches, and placements." },
  candidates: { label: "Talent", summary: "Monitor candidate intake, résumés, and recruitment posts." },
} as const;
type Workflow = keyof typeof workflowInfo;
type Workspace = {
  records: (Row & { kind: string; data: Row })[];
  tasks: (Row & Task)[];
  agents: (Row & Agent)[];
  approvals: Row[];
  activity: (Row & Activity)[];
  usage: Row[];
  connections: Row;
  limits: Row;
};
const primaryNav = [
  ["Dashboard", SquaresFour],
  ["Agent Team", UsersThree],
  ["Job Discovery", MagnifyingGlass],
  ["Recruitment", Briefcase],
  ["Search Mandate", FileText],
] as const;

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
  close,
  children,
}: {
  title: string;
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
  return (
    <div className="modal-backdrop" onClick={close}>
      <section
        ref={ref}
        className="modal"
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
    [introComplete, setIntroComplete] = useState(false),
    [initialMetrics, setInitialMetrics] = useState<Metrics | null>(null),
    [data, setData] = useState<Workspace | null>(null),
    [page, setPage] = useState("Dashboard"),
    [workflow, setWorkflow] = useState<Workflow>("jobs"),
    [collapsed, setCollapsed] = useState(false),
    [drawer, setDrawer] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [modal, setModal] = useState(""),
    [selected, setSelected] = useState<Row | null>(null),
    [tab, setTab] = useState("Discovered jobs"),
    [matchEntryJobId, setMatchEntryJobId] = useState<string>(),
    [filter, setFilter] = useState(""),
    [taskFilter, setTaskFilter] = useState("all"),
    [queueView, setQueueView] = useState("records"),
    [busy, setBusy] = useState(false),
    [agentsHovered, setAgentsHovered] = useState(false);
  const refresh = async () => {
    const me = await api("/me");
    if (me.role === "client") return;
    const d = await api("/workspace");
    setData(d);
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
      const metrics = u.role === "client" ? Promise.resolve() : api("/discovery/metrics").then(result => { if (isMetrics(result)) setInitialMetrics(result); }).catch(() => {});
      return Promise.all([refresh(), metrics]);
    }).catch(onWorkspaceError).finally(() => setLoading(false));
  };
  useEffect(() => {
    const timer = window.setTimeout(() => setIntroComplete(true), 5000);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (workspaceStarted.current) return;
    workspaceStarted.current = true;
    connectWorkspace();
  }, []);
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => {
      refresh().catch(onWorkspaceError);
    }, 2500);
    return () => clearInterval(timer);
  }, [user]);
  const act = async (fn: () => Promise<any>, success = "Saved") => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
      setNotice(success);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const go = (p: string, jobId?: string) => {
    setMatchEntryJobId(p === "Suggested matches" ? jobId : undefined);
    const recordTabs = ["Discovered jobs","In verification","Pending jobs","Confirmed jobs","Clients","Candidates","Resumes","Placements","Suggested matches","Agent’s Match"];
    if (recordTabs.includes(p)) { setPage("Recruitment"); setQueueView("records"); setTab(p); }
    else if (p === "Tasks" || p === "Approvals" || p === "Work Queue") { setQueueView(p === "Approvals" ? "reviews" : "tasks"); setPage("Recruitment"); }
    else { if (p === "Recruitment") setQueueView("records"); setPage(p); }
    setDrawer(false); setFilter(""); setSelected(null);
  };
  const chooseWorkflow = (next: Workflow) => {
    setWorkflow(next);
    setQueueView("records");
    go("Dashboard");
  };
  const navLabel = (name: string) =>
    workflow === "match" && name === "Confirmed jobs" ? name : pageLabel(name);
  const currentWorkflow = workflowInfo[workflow];
  const workflowNav: Array<[string, typeof SquaresFour]> = workflow === "jobs"
    ? [["Dashboard",SquaresFour],["Job Discovery",MagnifyingGlass],["Discovered jobs",Briefcase],["In verification",Clock],["Confirmed jobs",CheckCircle],["Clients",UsersThree]]
    : workflow === "match"
    ? [["Dashboard",SquaresFour],["Confirmed jobs",CheckCircle],["Candidates",UsersThree],["Suggested matches",MagnifyingGlass],...(import.meta.env.DEV ? [["Agent’s Match",Robot] as [string, typeof SquaresFour]] : []),["Placements",Briefcase]]
    : [["Dashboard",SquaresFour],["Candidates",UsersThree],["Job posts",FileText]];
  const navActive = (name:string) => page === name || (page === "Recruitment" && ((queueView === "records" && tab === name) || (queueView === "tasks" && name === "Tasks") || (queueView === "reviews" && name === "Approvals")));
  if (!loading && signInRequired) return <WorkspaceSignIn onSignedIn={connectWorkspace} />;
  if (!loading && error && (!user || (user.role !== "client" && !data))) return <LoadingLanding error message={error} onRetry={connectWorkspace} />;
  if (loading || !introComplete) return <LoadingLanding />;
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
  const currentRecord =
    (selected && data.records.find((r) => r.id === selected.id)) || selected;
  return (
    <div className={"shell " + (collapsed ? "collapsed" : "")}>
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
          href="/"
          onClick={(e) => {
            e.preventDefault();
            go("Dashboard");
          }}
        >
          <img className="brand-mark sidebar-circle-logo" src="/favicon.png?v=3" alt="" />
          <span className="brand-copy">
            <strong>Talentor</strong>
            <small>AGENT OS</small>
          </span>
        </a>
        <button
          type="button"
          className="icon-button desktop-toggle sidebar-collapse"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          <SidebarSimple size={21} />
        </button>
        </div>
        <button
          type="button"
          className={`agents-launch ${page === "Agent Team" ? "active" : ""}`}
          aria-label="Agents"
          title="Agents"
          onClick={() => go("Agent Team")}
          onMouseEnter={() => setAgentsHovered(true)}
          onMouseLeave={() => setAgentsHovered(false)}
        >
          <div className="agents-launch-content">
            <span className="workspace-avatar"><Robot size={18} aria-hidden="true" /></span>
            <span className="agents-launch-label">
              <span className="agents-launch-title-row">
                <span>Agents</span>
                <span className={`agents-live-pill ${agentsHovered || page === "Agent Team" ? "live" : ""}`}>
                  Live
                </span>
              </span>
              <small>View the agent team</small>
            </span>
            <ArrowRight className="agents-launch-arrow" size={17} aria-hidden="true" />
          </div>
          <div className="agents-launch-waveform-container" aria-hidden="true">
            <Waveform
              bars={22}
              playing={true}
              variant="default"
              intensity={agentsHovered ? "high" : "low"}
              containerHeight={22}
              className="agents-button-waveform"
            />
          </div>
        </button>
        <div className="nav-label">{workflow === "jobs" ? "JOBS" : workflow === "match" ? "MATCH" : "TALENT"}</div>
        <nav>
          {workflowNav.map(([name, Icon]) => (
            <button
              key={name}
              title={navLabel(name)}
              aria-label={navLabel(name)}
              aria-current={navActive(name) ? "page" : undefined}
              className={navActive(name) ? "active" : ""}
              onClick={() => go(name)}
            >
              <Icon size={21} />
              <span>{navLabel(name)}</span>
            </button>
          ))}

        </nav>
        {!user.id.startsWith("guest-") && <div className="sidebar-bottom"><button className="icon-button" aria-label="Sign out" onClick={async () => { await api("/logout", "POST"); setUser(null); setData(null); setSignInRequired(true); }}><SignOut size={20} /></button></div>}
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
              {page !== "Agent Team" && <div className="eyebrow">SINGAPORE RECRUITMENT</div>}
              <h1>
                {page === "Dashboard" ? currentWorkflow.label + " dashboard" : page === "Agent Team" ? "Agent orchestration" : page === "Recruitment" ? (queueView === "records" ? navLabel(tab) : queueView === "tasks" ? "Tasks" : "Reviews") : pageLabel(page)}
              </h1>
              <p>
                {
                  page === "Recruitment" && queueView === "records" && workflow === "match" && (tab === "Suggested matches" || tab === "Placements" || tab === "Agent’s Match") ? ({ "Agent’s Match":"Review automatic matches and trace each finding to the résumé.", "Suggested matches":"Search résumés using job criteria and your instructions.", Placements:"Track the progress of candidate placements." } as Row)[tab] : page === "Recruitment" && queueView === "records" && (workflow === "candidates" || (workflow === "match" && tab === "Candidates")) ? ({Candidates:"Manage candidate profiles and application details.",Resumes:"View and download resumes received from candidates."} as Row)[tab] : page === "Recruitment" && (workflow === "jobs" || (workflow === "match" && tab === "Confirmed jobs")) && queueView === "records" ? ({ "Discovered jobs": "Manage saved job opportunities.", "In verification": "Coordinate client confirmation for reviewed jobs.", "Pending jobs": "Coordinate client confirmation for reviewed jobs.", "Confirmed jobs": "Manage vacancies confirmed by clients.", "Clients": "Manage companies and their recruitment details." } as Row)[tab] : (
                    {
                      Dashboard: currentWorkflow.summary,
                      Recruitment:
                        "Shared records, source evidence and the people behind each opportunity.",
                      "Search Mandate":
                        "Run client briefs, sourcing, assessments and reviewed client deliverables.",
                      "Agent Team":
                        "Monitor the team, inspect active work and manage agent controls",
                      "Job posts":
                        "Draft and preview recruitment posts for confirmed jobs.",
                      "Job Discovery":
                        "Describe the jobs you need. Follow the search and inspect every API request.",
                      "Work Queue":
                        "Track agent tasks and review proposed actions in one place.",
                    } as Row
                  )[page]
                }
              </p>
            </div>
          </div>
          {page !== "Agent Team" && <div className="topbar-actions">
            <nav className="workflow-switcher" aria-label="Recruitment workflows">
              {([["jobs","Jobs"],["match","Match"],["candidates","Talent"]] as const).map(([id,title]) => (
                <button key={id} type="button" aria-current={workflow===id ? "page" : undefined} className={workflow===id ? "selected" : ""} onClick={() => chooseWorkflow(id)}>{title}</button>
              ))}
            </nav>
            {page === "Recruitment" && workflow === "match" && queueView !== "records" && (
              <button className="primary" onClick={() => setModal("newtask")}>
                <Plus size={18} /> New task
              </button>
            )}
          </div>}
        </header>
        {page === "Agent Team" && <AgentOffice agents={data.agents} tasks={data.tasks} activity={data.activity} />}
        {page !== "Agent Team" && <main>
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
            workflow === "jobs" ? <DiscoveryDashboard initialMetrics={initialMetrics} /> : (
              <WorkspaceDashboard
                workflow={workflow}
                records={data.records}
                onNavigate={go}
                resumeStatus={workflow === "candidates" && (data.connections.resumeLibraryAvailable || data.connections.resumeVectorMatchAvailable) ? <ResumeIndexStatus api={api} /> : undefined}
              />
            )
          )}
          {page === "Job Discovery" && (
            <PublicJobSources api={api} saved={refresh} records={data.records} onResults={() => go("Discovered jobs")} />
          )}
          {page === "Job posts" && (
            <JobPostsPage records={data.records} onSaved={refresh} onReviews={() => go("Approvals")} />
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
                  <p className="muted">No decisions recorded yet.</p>
                )}
              </section>
            </>
          )}
          {page === "Recruitment" && queueView === "records" && (
            <>
              {(workflow === "candidates" || workflow === "match") && (tab === "Candidates" || (workflow === "candidates" && tab === "Resumes")) ? <CandidateRecords key={tab} view={tab} records={data.records} library={data.connections.resumeLibraryAvailable} indexStatus={<ResumeIndexStatus api={api} />} onOpen={(r) => {setSelected(r);setModal("record");}} /> : import.meta.env.DEV && workflow === "match" && tab === "Agent’s Match" ? <AgentMatch records={data.records as (Parameters<typeof AgentMatch>[0]["records"])} available={!!data.connections.agentMatchAvailable} /> : workflow === "match" && (tab === "Suggested matches" || tab === "Placements") ? <MatchRecords key={tab} view={tab} initialJobId={matchEntryJobId} records={data.records} accountId={user.id} onOpen={(r) => {setSelected(r);setModal("record");}} onCandidates={() => go("Candidates")} onMatchSaved={refresh} api={api} vectorSearchAvailable={!!data.connections.resumeVectorMatchAvailable} /> : <section className="panel">
                {workflow === "jobs" && (tab === "Discovered jobs" || tab === "In verification" || tab === "Pending jobs") ? (
                  <DiscoveryMonitor key={tab} api={api} saved={refresh} onRecord={r => {setSelected({...r,kind:"job"}); setModal("record");}} view={tab === "Discovered jobs" ? "review" : "verification"} />
                ) : (
                  <>
                <div className="section-heading">
                  <h2>{workflow === "jobs" || (workflow === "match" && tab === "Confirmed jobs") ? navLabel(tab) : "Recruitment records"}</h2>
                  {tab !== "Confirmed jobs" && <button
                    className="primary"
                    onClick={() => {
                      setSelected(null);
                      setModal("editRecord");
                    }}
                  >
                    Add record <Plus size={18} />
                  </button>}
                </div>
                <div className="toolbar">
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
                        onClick={() => {
                          setTab(t);
                          setFilter("");
                        }}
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
                  {tab.includes("jobs") && tab !== "Confirmed jobs" && (
                    <button
                      className="secondary"
                      onClick={() => setModal("import")}
                    >
                      <Plus /> Import job
                    </button>
                  )}
                </div>
                <RecruitmentTable
                  confirmed={tab === "Confirmed jobs"}
                  findMatches={import.meta.env.DEV && workflow === "match" && tab === "Confirmed jobs"
                    ? (job) => go("Suggested matches", job.id)
                    : undefined}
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
                      (tab !== "Confirmed jobs" || (r.data.vacancyConfirmed === true && !r.data.removedByRecruiter && !r.data.retiredDiscoveryProvider)) &&
                      JSON.stringify(r.data)
                        .toLowerCase()
                        .includes(filter.toLowerCase()),
                  )}
                  open={(r) => {
                    setSelected(r);
                    setModal("record");
                  }}
                />
                </>
              )}
            </section>}
            </>
          )}
          <footer className="page-footer">
            Talentor Agent OS{" "}
            <span>Human recruiters make final selection decisions.</span>
          </footer>
        </main>}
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
          title={
            currentRecord.data.title ||
            currentRecord.data.name ||
            label(currentRecord.kind) + " details"
          }
          close={() => setModal("")}
        >
          {["job", "client", "candidate", "placement"].includes(
            selected?.kind,
          ) && (
            <button
              className="secondary"
              onClick={async () => {
                try {
                  setSelected(await api("/records/" + currentRecord.id));
                  setModal("editRecord");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Edit record
            </button>
          )}
          <RecordDetail
            record={currentRecord}
            data={data}
            act={act}
            busy={busy}
            isConfirmedPage={tab === "Confirmed jobs"}
          />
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
}: {
  rows: Row[];
  confirmed?: boolean;
  open: (r: Row) => void;
  findMatches?: (job: Row) => void;
}) {
  if (confirmed) return rows.length ? (
    <ul className="workspace-record-list" aria-label="Confirmed jobs">
      {rows.map((job) => (
        <li key={job.id} className="workspace-record-row confirmed-record-row">
          <div className="workspace-record-copy">
            <strong>{job.data.title || "Untitled job"}</strong>
            <small>{[job.data.company, job.data.location, job.data.category !== "General" && job.data.category].filter(Boolean).join(" · ")}</small>
          </div>
          <div className="workspace-record-actions">
            <button type="button" className="secondary" onClick={() => open(job)}>View details</button>
            {findMatches && <button type="button" className="primary" onClick={() => findMatches(job)}>Find matches</button>}
          </div>
        </li>
      ))}
    </ul>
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

function RecordDetail({
  record: r,
  data,
  act,
  busy,
  isConfirmedPage,
}: {
  record: Row;
  data: Workspace;
  act: (fn: () => Promise<any>, success?: string) => Promise<boolean>;
  busy: boolean;
  isConfirmedPage?: boolean;
}) {
  const d = r.data;
  return (
    <>
      {d.synthetic && (
        <div className="notice">Explicitly synthetic demonstration record.</div>
      )}
      <dl>
        {Object.entries(d)
          .filter(
            ([k, v]) =>
              ![
                "requirements",
                "criteria",
                "experience",
                "description",
              ].includes(k) &&
              typeof v !== "object" &&
              v !== undefined,
          )
          .map(([k, v]) => (
            <div key={k}>
              <dt>{label(k.replace(/([A-Z])/g, " $1"))}</dt>
              <dd className="break">
                {typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)}
              </dd>
            </div>
          ))}
      </dl>
      {d.description && (
        <div className="record-description-box">
          <h3>Role Description</h3>
          <div className="record-description-content">
            {cleanHtmlText(d.description)
              .split("\n\n")
              .filter(Boolean)
              .map((para, i) => (
                <p key={i}>{para}</p>
              ))}
          </div>
        </div>
      )}
      {r.kind === "job" && !isConfirmedPage && (
        <>
          <h3>Requirements</h3>
          <ul>
            {d.requirements?.map((s: string) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <div className="evidence-box">
            <h3>Source & contact evidence</h3>
            <a href={d.sourceUrl} target="_blank" rel="noreferrer">
              Original job source <ArrowSquareOut />
            </a>
            <p>Contact person: {d.contactName || "Not published"}</p>
            <p>Email: {d.contactEmail || "Not published"}</p>
            <p>Phone: {d.contactPhone || "Not published"}</p>
            <p>
              Contact evidence:{" "}
              {d.contactEvidenceUrl ? (
                <a href={d.contactEvidenceUrl} target="_blank" rel="noreferrer">
                  View evidence
                </a>
              ) : (
                "Not available"
              )}
            </p>
            <Badge status={d.contactVerification || "Missing evidence"} />
          </div>
          <details className="contact-editor">
            <summary>Record published contact evidence</summary>
            <p className="muted">
              Enter only details actually published at the evidence URL.
              Verification records your review; the system does not
              independently verify the page.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                act(
                  () =>
                    api(
                      "/jobs/" + r.id + "/contact",
                      "PATCH",
                      Object.fromEntries(f.entries()),
                    ),
                  "Contact evidence saved with recruiter attribution",
                );
              }}
            >
              {[
                ["contactName", "Contact person name"],
                ["contactRole", "Contact person role"],
                ["contactEmail", "Published email"],
                ["contactPhone", "Published phone"],
                ["contactProfileUrl", "Published profile URL"],
                ["contactEvidenceUrl", "Separate contact-evidence URL"],
                ["companyWebsite", "Company website"],
              ].map(([key, title]) => (
                <label key={key}>
                  {title}
                  <input
                    name={key}
                    type={
                      key === "contactEmail"
                        ? "email"
                        : key.includes("Url") || key === "companyWebsite"
                          ? "url"
                          : "text"
                    }
                    defaultValue={d[key] || ""}
                    required={key === "contactEvidenceUrl"}
                    maxLength={2000}
                  />
                </label>
              ))}
              <label>
                Posting company type
                <select
                  name="companyType"
                  defaultValue={d.companyType || "Unverified"}
                >
                  <option>Unverified</option>
                  <option>Employer</option>
                  <option>Recruitment agency</option>
                </select>
              </label>
              <label>Is the published phone number a WhatsApp contact?
                <select name="contactWhatsApp" defaultValue={d.contactWhatsApp ? "yes" : "no"}>
                  <option value="no">No / not confirmed</option><option value="yes">Yes, shown in the contact evidence</option>
                </select>
                <small className="muted">For WhatsApp, enter the phone in international format, such as +6591234567.</small>
              </label>
              <label>
                Contact verification
                <select
                  name="contactVerification"
                  defaultValue={
                    d.contactVerification === "Verified by recruiter"
                      ? "Verified by recruiter"
                      : "Published evidence recorded"
                  }
                >
                  <option>Published evidence recorded</option>
                  <option>Verified by recruiter</option>
                </select>
              </label>
              <label>
                Verification notes
                <textarea
                  name="verificationNotes"
                  minLength={10}
                  maxLength={2000}
                  required
                  rows={3}
                  defaultValue={d.verificationNotes || ""}
                />
              </label>
              <button className="secondary" disabled={busy}>
                Save published evidence
              </button>
            </form>
          </details>
          <div className="button-row">
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                act(
                  () =>
                    api("/jobs/" + r.id + "/draft", "POST", {
                      kind: "client_email_draft",
                    }),
                  "Client enquiry draft added to Recruitment reviews",
                )
              }
            >
              Prepare client enquiry
            </button>
          </div>
          <h3>Client confirmation</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              act(
                () =>
                  api("/jobs/" + r.id + "/confirmation", "PATCH", {
                    vacancyConfirmed: f.get("vacancy") === "on",
                    serviceAgreed: f.get("service") === "on",
                    confirmationNotes: f.get("notes"),
                  }),
                "Client confirmation saved",
              );
            }}
            key={r.id}
          >
            <label className="check-label">
              <input
                type="checkbox"
                name="vacancy"
                defaultChecked={d.vacancyConfirmed}
              />{" "}
              Client confirmed the vacancy is open
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                name="service"
                defaultChecked={d.serviceAgreed}
              />{" "}
              Client agreed to use the recruitment service
            </label>
            <label>
              Confirmation notes
              <textarea
                name="notes"
                required
                minLength={10}
                rows={3}
                defaultValue={d.confirmationNotes}
                placeholder="Record the confirmation date, source and recruiter notes…"
              />
            </label>
            <button className="secondary" disabled={busy}>
              Save confirmation
            </button>
          </form>
          {d.vacancyConfirmed && d.serviceAgreed && (
            <p>
              <a href={"/apply?job=" + r.id} target="_blank" rel="noreferrer">
                Open native application form <ArrowSquareOut />
              </a>
            </p>
          )}
          <p className="muted">
            Drafts remain internal. Interview actions and placement updates are
            planned for a later workflow stage.
          </p>
        </>
      )}
      {r.kind === "candidate" && (
        <>
          <h3>Prepare a suggested match</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              act(
                () =>
                  api("/matches", "POST", {
                    candidateId: r.id,
                    jobId: f.get("job"),
                  }),
                "Evidence-based suggestion saved under Suggested matches",
              );
            }}
          >
            <label>
              Compare against job
              <select name="job" defaultValue={d.jobId}>
                {data.records
                  .filter((j) => j.kind === "job")
                  .map((j) => (
                    <option value={j.id} key={j.id}>
                      {j.data.title}
                    </option>
                  ))}
              </select>
            </label>
            <button className="secondary" disabled={busy}>
              Compare documented evidence
            </button>
          </form>
          {d.resumeId && (
            <p>
              <a href={apiUrl(`/resumes/${d.resumeId}`)}>
                Download private resume
              </a>
            </p>
          )}
          <p className="muted">
            Local criterion matching is advisory. No candidate is automatically
            selected or rejected.
          </p>
        </>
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
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {location.pathname === "/apply" ? (
      <Application />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);

