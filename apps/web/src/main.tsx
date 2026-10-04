import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  SquaresFour,
  Briefcase,
  UsersThree,
  ListChecks,
  CheckSquare,
  Plugs,
  ChartBar,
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
  CaretDown,
  CaretUp,
} from "@phosphor-icons/react";
import "./style.css";
import "./theme.css";
import { ThemeControl } from "./theme";
import { SearchWorkspace, ClientPortal } from "./SearchWorkspace";
import { SetupGate, RecordEditor, SheetPanel } from "./OperationalControls";
import { cleanHtmlText } from "./utils";
import "@fontsource/dm-sans/400.css";
import "@fontsource/dm-sans/500.css";
import "@fontsource/dm-sans/600.css";
import "@fontsource/dm-sans/700.css";
type Row = Record<string, any>;
type Workspace = {
  records: Row[];
  tasks: Row[];
  agents: Row[];
  approvals: Row[];
  activity: Row[];
  usage: Row[];
  connections: Row;
  limits: Row;
};
export const API_BASE = (
  (import.meta.env.VITE_API_URL as string | undefined) ||
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ||
  "/api"
).replace(/\/$/, "");

async function api(path: string, method = "GET", body?: unknown) {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = path.startsWith("http") ? path : `${API_BASE}${normalizedPath}`;
  const r = await fetch(url, {
    method,
    headers:
      body instanceof FormData ? {} : { "Content-Type": "application/json" },
    body:
      body instanceof FormData
        ? body
        : body === undefined
          ? undefined
          : JSON.stringify(body),
    credentials: "include",
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Request failed");
  return data;
}
const primaryNav = [
  ["Dashboard", SquaresFour],
  ["Recruitment", Briefcase],
  ["Search Mandates", FileText],
  ["Agent Team", UsersThree],
  ["Tasks", ListChecks],
  ["Approvals", CheckSquare],
] as const;

const secondaryNav = [
  ["Connections", Plugs],
  ["Usage", ChartBar],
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
                Resume (PDF or text, up to 5 MB)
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
    [data, setData] = useState<Workspace | null>(null),
    [page, setPage] = useState("Dashboard"),
    [collapsed, setCollapsed] = useState(false),
    [drawer, setDrawer] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [modal, setModal] = useState(""),
    [selected, setSelected] = useState<Row | null>(null),
    [tab, setTab] = useState("Discovered jobs"),
    [filter, setFilter] = useState(""),
    [taskFilter, setTaskFilter] = useState("all"),
    [busy, setBusy] = useState(false),
    [moreNavOpen, setMoreNavOpen] = useState(false);
  const refresh = async () => {
    const me = await api("/me");
    if (me.role === "client") return;
    const d = await api("/workspace");
    setData(d);
  };
  useEffect(() => {
    api("/me")
      .then((u) => {
        setUser(u);
        return refresh();
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => {
      refresh().catch((e) => setError(e.message));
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
  const go = (p: string) => {
    setPage(p);
    setDrawer(false);
    setFilter("");
    setSelected(null);
  };
  if (loading) return <div className="loading">Opening your workspace…</div>;
  if (!user)
    return (
      <div className="login">
        <div className="login-story">
          <a className="brand" href="/">
            <span className="brand-mark">T</span>
            <strong>Talentor</strong>
            <span className="brand-sub">AGENT OS</span>
          </a>
          <div>
            <div className="eyebrow">RECRUITMENT, WORKING TOGETHER</div>
            <h1>
              Your expertise.
              <br />A team behind it.
            </h1>
            <p>
              A shared workspace for opportunities, candidates and the work that
              connects them. Every consequential step stays in your hands.
            </p>
            <div className="login-principle">
              <ShieldCheck size={24} /> Human decisions. Traceable work.
            </div>
          </div>
          <small>Singapore · All industries · All job categories</small>
        </div>
        <section className="login-form">
          <ThemeControl />
          <div className="eyebrow">LOCAL WORKSPACE</div>
          <h2>Welcome to Talentor</h2>
          <p className="muted">Sign in to your recruitment workspace.</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              setError("");
              try {
                const u = await api("/login", "POST", {
                  email: f.get("email"),
                  password: f.get("password"),
                });
                setUser(u);
                await refresh();
              } catch (err) {
                setError((err as Error).message);
              }
            }}
          >
            <label>
              Email
              <input
                name="email"
                type="email"
                placeholder="you@company.com"
                autoComplete="username"
                required
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            {error && (
              <div role="alert" className="error">
                {error}
              </div>
            )}
            <button className="primary">
              Sign in <ArrowRight size={18} />
            </button>
          </form>
          <p className="login-help">
            Use your workspace account. Contact your administrator if you need
            access.
          </p>
        </section>
      </div>
    );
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
            })
            .catch((e) => setError(e.message));
        }}
      />
    );
  if (!data)
    return <div className="loading">Loading recruitment records… {error}</div>;
  const jobs = data.records.filter((r) => r.kind === "job"),
    candidates = data.records.filter((r) => r.kind === "candidate"),
    parents = data.tasks.filter((t) => !t.parent_id),
    pending = data.approvals.filter((a) => a.status === "pending"),
    running = parents.filter((t) => ["queued", "running"].includes(t.status)),
    blocked = data.tasks.filter((t) => t.status === "blocked");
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
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            go("Dashboard");
          }}
        >
          <span className="brand-mark">T</span>
          <span className="brand-copy">
            <strong>Talentor</strong>
            <small>AGENT OS</small>
          </span>
        </a>
        <div className="workspace-name">
          <span className="workspace-avatar">SG</span>
          <span>
            Singapore workspace<small>Recruitment operations</small>
          </span>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav>
          {primaryNav.map(([name, Icon]) => (
            <button
              key={name}
              title={name}
              aria-label={name}
              className={page === name ? "active" : ""}
              onClick={() => go(name)}
            >
              <Icon size={21} />
              <span>{name}</span>
              {name === "Approvals" && pending.length > 0 && (
                <b>{pending.length}</b>
              )}
            </button>
          ))}

          <div className="nav-dropdown-group">
            <button
              type="button"
              title="Connections & Usage"
              aria-label="Connections & Usage"
              className={`nav-dropdown-toggle ${
                ["Connections", "Usage"].includes(page)
                  ? "has-active-child"
                  : ""
              }`}
              onClick={() =>
                setMoreNavOpen(
                  !(moreNavOpen || ["Connections", "Usage"].includes(page)),
                )
              }
            >
              <Plugs size={21} />
              <span>Connections & Usage</span>
              <CaretDown
                size={14}
                className={`nav-caret ${
                  moreNavOpen || ["Connections", "Usage"].includes(page)
                    ? "rotated"
                    : ""
                }`}
              />
            </button>

            {(moreNavOpen || ["Connections", "Usage"].includes(page)) && (
              <div className="nav-dropdown-items">
                {secondaryNav.map(([name, Icon]) => (
                  <button
                    key={name}
                    title={name}
                    aria-label={name}
                    className={`nav-sub-btn ${page === name ? "active" : ""}`}
                    onClick={() => go(name)}
                  >
                    <Icon size={18} />
                    <span>{name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </nav>
        <div className="sidebar-bottom">
          <div className="sandbox">
            <ShieldCheck size={20} />
            <span>
              Recruitment workspace<small>Private records · human review</small>
            </span>
          </div>
          <div className="user">
            <div className="avatar">{user.name[0]}</div>
            <span>
              {user.name}
              <small>{label(user.role)}</small>
            </span>
            <button
              className="icon-button"
              aria-label="Sign out"
              onClick={async () => {
                await api("/logout", "POST");
                setUser(null);
                setData(null);
              }}
            >
              <SignOut size={20} />
            </button>
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button
            className="icon-button desktop-toggle"
            aria-label="Collapse sidebar"
            onClick={() => setCollapsed(!collapsed)}
          >
            <SidebarSimple size={21} />
          </button>
          <button
            className="icon-button mobile-toggle"
            aria-label="Open navigation"
            onClick={() => setDrawer(true)}
          >
            <List size={23} />
          </button>
          <span>
            Workspace <span className="crumb">/</span> <strong>{page}</strong>
          </span>
          <div className="topbar-right">
            <ThemeControl />
            <span className="demo-tag">Recruitment operations</span>
            <button
              className="review-shortcut"
              aria-label="Review pending approvals"
              onClick={() => go("Approvals")}
            >
              <CheckSquare size={19} />{" "}
              <span>{pending.length} pending reviews</span>
            </button>
          </div>
        </header>
        <main>
          <div className="page-heading">
            <div>
              <div className="eyebrow">SINGAPORE RECRUITMENT</div>
              <h1>
                {page === "Dashboard" ? "Your recruitment workspace" : page}
              </h1>
              <p>
                {
                  (
                    {
                      Dashboard:
                        "A clear view of your pipeline, your team, and what needs you next.",
                      Recruitment:
                        "Shared records, source evidence and the people behind each opportunity.",
                      "Search Mandates":
                        "Run client briefs, sourcing, assessments and reviewed client deliverables.",
                      "Agent Team":
                        "Specialist responsibilities. Shared context. Human oversight.",
                      Tasks:
                        "Turn recruitment goals into tracked, reviewable work.",
                      Approvals:
                        "Review the evidence, refine the draft, and decide what happens next.",
                      Connections:
                        "Manage the services available to your recruitment team.",
                      Usage:
                        "Understand execution limits and recorded provider activity.",
                    } as Row
                  )[page]
                }
              </p>
            </div>
            <button className="primary" onClick={() => setModal("newtask")}>
              <Plus size={18} /> New task
            </button>
          </div>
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
          {page === "Search Mandates" && (
            <SearchWorkspace api={api} user={user} navigate={go} />
          )}
          {page === "Dashboard" && (
            <>
              <div className="metric-grid">
                {[
                  [
                    jobs.length,
                    "Discovered opportunities",
                    Briefcase,
                    "Across all industries",
                  ],
                  [
                    candidates.length,
                    "Candidates in review",
                    UsersThree,
                    "Human-led selection",
                  ],
                  [
                    running.length,
                    "Active recruitment tasks",
                    ListChecks,
                    "Tracked in the background",
                  ],
                  [
                    pending.length,
                    "Awaiting your approval",
                    CheckSquare,
                    "Your review moves work forward",
                  ],
                ].map(([n, title, Icon, caption]: any) => (
                  <div className="metric" key={title}>
                    <div>
                      <span>{title}</span>
                      <Icon size={21} />
                    </div>
                    <strong>{n.toString().padStart(2, "0")}</strong>
                    <small>{caption}</small>
                  </div>
                ))}
              </div>
              <div className="dashboard-grid">
                <div>
                  <section className="panel action-panel">
                    <div className="action-icon">
                      <CheckSquare size={28} />
                    </div>
                    <div>
                      <div className="eyebrow">YOUR NEXT STEP</div>
                      <h2>
                        {pending.length
                          ? "Your team has work ready for review"
                          : "Give your team its next assignment"}
                      </h2>
                      <p>
                        {pending.length
                          ? "Review a proposed client enquiry. Contacts and evidence remain visible before you decide."
                          : "Add a vacancy in Recruitment or import your workbook from Connections to start work."}
                      </p>
                    </div>
                    <button
                      className="secondary"
                      onClick={() =>
                        pending.length ? go("Approvals") : setModal("newtask")
                      }
                    >
                      {pending.length
                        ? "Review drafts"
                        : "Create recruitment task"}{" "}
                      <ArrowRight size={18} />
                    </button>
                  </section>
                  <section className="panel">
                    <div className="section-heading">
                      <h2>
                        Recruitment tasks{" "}
                        <span className="count">{parents.length}</span>
                      </h2>
                      <button
                        className="text-button"
                        onClick={() => go("Tasks")}
                      >
                        View all <ArrowRight size={16} />
                      </button>
                    </div>
                    {tasksTable(parents.slice(0, 5))}
                  </section>
                  <section className="panel">
                    <div className="section-heading">
                      <h2>Recent activity</h2>
                      <span className="muted">Accountable by design</span>
                    </div>
                    <Activity rows={data.activity.slice(0, 5)} />
                  </section>
                </div>
                <div>
                  <section className="panel team-summary">
                    <div className="section-heading">
                      <h2>Your agent team</h2>
                      <button
                        className="icon-button"
                        aria-label="View agent team"
                        onClick={() => go("Agent Team")}
                      >
                        <ArrowUpRight size={18} />
                      </button>
                    </div>
                    <p className="muted">Four roles, one shared workspace.</p>
                    {data.agents.map((a) => (
                      <div className="team-row" key={a.id}>
                        <div className={"agent-icon " + a.id}>
                          <Robot size={22} />
                        </div>
                        <div>
                          <strong>{a.name}</strong>
                          <small>
                            {a.paused
                              ? "Paused"
                              : data.tasks.some(
                                    (t) =>
                                      t.agent_id === a.id &&
                                      t.status === "running",
                                  )
                                ? "Working on a task"
                                : "Ready when assigned"}
                          </small>
                        </div>
                        <span
                          className={"status-dot " + (a.paused ? "paused" : "")}
                        />
                      </div>
                    ))}
                  </section>
                  <section className="panel workflow-panel">
                    <div className="eyebrow">THE RECRUITMENT FLOW</div>
                    <h2>Evidence to opportunity</h2>
                    {[
                      "Discover & research",
                      "Confirm vacancy & service",
                      "Receive applications",
                      "Review suggested matches",
                      "Coordinate & place",
                    ].map((s, i) => (
                      <div className="flow-step" key={s}>
                        <span>{i + 1}</span>
                        <div>
                          {s}
                          <small>
                            {
                              [
                                "Preserve sources and contacts",
                                "Record the client’s agreement",
                                "Keep resumes private",
                                "Recruiters make the decision",
                                "Approve communication first",
                              ][i]
                            }
                          </small>
                        </div>
                      </div>
                    ))}
                  </section>
                  {blocked.length > 0 && (
                    <section className="panel">
                      <WarningCircle size={22} />
                      <h3>{blocked.length} blocked tasks</h3>
                      <p>
                        Review the reason and resolve the dependency before
                        retrying.
                      </p>
                      <button
                        className="secondary"
                        onClick={() => {
                          go("Tasks");
                          setTaskFilter("blocked");
                        }}
                      >
                        View blocked work
                      </button>
                    </section>
                  )}
                </div>
              </div>
            </>
          )}
          {page === "Tasks" && (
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
          {page === "Agent Team" && (
            <>
              <section className="panel org">
                <div className="eyebrow">ORGANISATION</div>
                <div className="org-node human">
                  <UsersThree size={21} /> Recruiter · final decisions
                </div>
                <div className="org-line" />
                <div className="org-node">
                  <Robot size={21} /> Coordinator
                </div>
                <div className="org-line" />
                <div className="org-children">
                  {data.agents
                    .filter((a) => a.id !== "coordinator")
                    .map((a) => (
                      <span key={a.id}>{a.name}</span>
                    ))}
                </div>
              </section>
              <div className="agent-grid">
                {data.agents.map((a) => (
                  <section className="panel agent-card" key={a.id}>
                    <div className="section-heading">
                      <div className={"agent-icon " + a.id}>
                        <Robot size={26} />
                      </div>
                      <Badge status={a.paused ? "paused" : "ready"} />
                    </div>
                    <h2>{a.name}</h2>
                    <p>{a.role}</p>
                    <p className="instructions">{a.instructions}</p>
                    <div className="agent-tools">
                      <small>PERMITTED TOOLS</small>
                      <div>
                        {a.tools.map((t: string) => (
                          <code key={t}>{label(t)}</code>
                        ))}
                      </div>
                    </div>
                    <dl>
                      <div>
                        <dt>Provider</dt>
                        <dd>{data.connections.provider} · shared</dd>
                      </div>
                      <div>
                        <dt>Call limit</dt>
                        <dd>{a.max_calls} per task</dd>
                      </div>
                      <div>
                        <dt>Current work</dt>
                        <dd>
                          {data.tasks.find(
                            (t) =>
                              t.agent_id === a.id && t.status === "running",
                          )?.title || "No running task"}
                        </dd>
                      </div>
                    </dl>
                    {user.role === "admin" ? (
                      <div className="button-row">
                        <button
                          disabled={busy}
                          className="secondary"
                          onClick={() =>
                            act(
                              () =>
                                api("/agents/" + a.id, "PATCH", {
                                  paused: !a.paused,
                                }),
                              "Agent " + (a.paused ? "resumed" : "paused"),
                            )
                          }
                        >
                          {a.paused ? <Play /> : <Pause />}
                          {a.paused ? "Resume" : "Pause"} agent
                        </button>
                        <button
                          className="text-button"
                          onClick={() => {
                            setSelected(a);
                            setModal("agent");
                          }}
                        >
                          Configure
                        </button>
                      </div>
                    ) : (
                      <small className="muted">
                        Agent controls require an administrator.
                      </small>
                    )}
                  </section>
                ))}
              </div>
            </>
          )}
          {page === "Approvals" && (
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
          {page === "Recruitment" && (
            <section className="panel">
              <div className="section-heading">
                <h2>Recruitment records</h2>
                <button
                  className="primary"
                  onClick={() => {
                    setSelected(null);
                    setModal("editRecord");
                  }}
                >
                  Add record <Plus size={18} />
                </button>
              </div>
              <div className="toolbar">
                <div className="tabs">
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
                      {t}
                    </button>
                  ))}
                </div>
                <div className="search">
                  <MagnifyingGlass size={18} />
                  <input
                    aria-label="Search recruitment records"
                    placeholder="Search records…"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </div>
                {tab.includes("jobs") && (
                  <button
                    className="secondary"
                    onClick={() => setModal("import")}
                  >
                    <Plus /> Import job
                  </button>
                )}
              </div>
              <RecruitmentTable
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
                    (tab !== "Confirmed jobs" || r.data.vacancyConfirmed) &&
                    JSON.stringify(r.data)
                      .toLowerCase()
                      .includes(filter.toLowerCase()),
                )}
                open={(r) => {
                  setSelected(r);
                  setModal("record");
                }}
              />
            </section>
          )}
          {page === "Connections" && (
            <>
              <SheetPanel
                api={api}
                sheet={data.connections.sheets}
                admin={user.role === "admin"}
                saved={refresh}
              />
              <div className="connection-grid">
                <section className="panel">
                  <div className="section-heading">
                    <div className="agent-icon">
                      <Robot size={27} />
                    </div>
                    <Badge
                      status={
                        data.connections.aiConfigured
                          ? "configured"
                          : "local_templates"
                      }
                    />
                  </div>
                  <h2>Shared AI provider</h2>
                  <p>
                    Local templates prepare operational drafts without model
                    calls. Gemini remains restricted to synthetic testing; real
                    candidate data is excluded.
                  </p>
                  <dl>
                    <div>
                      <dt>Model</dt>
                      <dd>{data.connections.model}</dd>
                    </div>
                    <div>
                      <dt>API key</dt>
                      <dd>
                        {data.connections.keyConfigured
                          ? "Configured in backend"
                          : "Not configured"}
                      </dd>
                    </div>
                  </dl>
                  <p className="muted">
                    Configure the provider in backend environment variables. No
                    paid fallback. Uploaded applications never enter unpaid
                    Gemini.
                  </p>
                </section>
                <section className="panel">
                  <div className="section-heading">
                    <div className="agent-icon">
                      <Briefcase size={27} />
                    </div>
                    <Badge status="available" />
                  </div>
                  <h2>Greenhouse public job boards</h2>
                  <p>
                    Import Singapore vacancies from a company’s public board
                    using the documented Job Board API. Other locations are
                    excluded.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      act(async () => {
                        const r = await api("/sources/greenhouse", "POST", {
                          board: f.get("board"),
                        });
                        setNotice(
                          `${r.imported} jobs imported; ${r.duplicates} duplicates skipped.`,
                        );
                      }, "Import finished. Check recruitment records.");
                    }}
                  >
                    <label>
                      Company board token
                      <input
                        name="board"
                        placeholder="e.g. a company’s board token"
                        required
                        pattern="[a-zA-Z0-9_-]+"
                      />
                    </label>
                    <button disabled={busy} className="secondary">
                      Import public vacancies <ArrowRight />
                    </button>
                  </form>
                  <small>
                    <a
                      href="https://docs.greenhouse.io/job-board.html"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Supported source documentation <ArrowSquareOut />
                    </a>
                  </small>
                </section>
                {[
                  "Google Forms",
                  "Google Drive",
                  "Gmail",
                  "Google Calendar",
                  "LinkedIn",
                ].map((name) => (
                  <section className="panel" key={name}>
                    <div className="section-heading">
                      <Plugs size={25} />
                      <Badge status="connection_required" />
                    </div>
                    <h2>{name}</h2>
                    <p>
                      {name === "LinkedIn"
                        ? "Recruitment post drafts are available. OAuth and publishing require an approved developer application."
                        : name === "Gmail"
                          ? "Approved email delivery requires OAuth, delivery reconciliation and explicit enablement."
                          : "Integration point reserved. The operational database remains the source of truth."}
                    </p>
                    <small className="muted">
                      Future integration · no connection configured
                    </small>
                  </section>
                ))}
              </div>
            </>
          )}
          {page === "Usage" && (
            <>
              <div className="metric-grid">
                {[
                  [data.usage.length, "Recorded model attempts"],
                  [
                    data.usage.filter((u) => u.outcome === "success").length,
                    "Successful calls",
                  ],
                  [
                    data.usage.filter((u) => u.outcome === "quota").length,
                    "Quota errors",
                  ],
                  [data.limits.maxModelCalls, "Maximum calls / task"],
                ].map(([n, t]) => (
                  <div className="metric" key={t}>
                    <span>{t}</span>
                    <strong>{n}</strong>
                  </div>
                ))}
              </div>
              <section className="panel">
                <h2>Predictable execution</h2>
                <div className="limit-grid">
                  <div>
                    <Clock />
                    <strong>1 task at a time</strong>
                    <p>Serial worker execution. No idle model calls.</p>
                  </div>
                  <div>
                    <ShieldCheck />
                    <strong>3 attempts maximum</strong>
                    <p>
                      Backoff for temporary failures; exhausted quota pauses
                      work.
                    </p>
                  </div>
                  <div>
                    <ChartBar />
                    <strong>Quota & cost unavailable</strong>
                    <p>
                      Only provider-reported tokens are recorded. No account
                      balance is inferred.
                    </p>
                  </div>
                </div>
              </section>
              <section className="panel">
                <h2>Provider activity</h2>
                {data.usage.length ? (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Provider / model</th>
                          <th>Outcome</th>
                          <th>Input tokens</th>
                          <th>Output tokens</th>
                          <th>Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.usage.map((u) => (
                          <tr key={u.id}>
                            <td>
                              {u.provider}
                              <small>{u.model}</small>
                            </td>
                            <td>
                              <Badge status={u.outcome} />
                            </td>
                            <td>{u.input_tokens ?? "Not reported"}</td>
                            <td>{u.output_tokens ?? "Not reported"}</td>
                            <td>
                              {new Date(u.created_at).toLocaleString("en-SG")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <Empty
                    title="No model calls yet"
                    text="Usage appears when a configured model is called. Record-based workflows use local templates."
                  />
                )}
              </section>
            </>
          )}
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
              your approval. Import new vacancies through Connections first.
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
                <span>{t.title}</span>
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
}: {
  rows: Row[];
  open: (r: Row) => void;
}) {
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
function RecordDetail({
  record: r,
  data,
  act,
  busy,
}: {
  record: Row;
  data: Workspace;
  act: (fn: () => Promise<any>, success?: string) => Promise<boolean>;
  busy: boolean;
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
      {r.kind === "job" && (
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
                  "Client enquiry draft added to Approvals",
                )
              }
            >
              Prepare client enquiry
            </button>
            <button
              className="secondary"
              disabled={busy || !d.vacancyConfirmed || !d.serviceAgreed}
              onClick={() =>
                act(
                  () =>
                    api("/jobs/" + r.id + "/draft", "POST", {
                      kind: "recruitment_post",
                    }),
                  "Recruitment post draft added to Approvals",
                )
              }
            >
              Prepare recruitment post
            </button>
          </div>
          <p className="muted">
            Post drafting requires vacancy confirmation and a service agreement.
            Publishing needs a future connection.
          </p>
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
              <a href={`${API_BASE}/resumes/${d.resumeId}`}>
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
          <a href={`${API_BASE}/resumes/${r.id}`}>Download private resume</a>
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
      <SetupGate api={api}>
        <App />
      </SetupGate>
    )}
  </React.StrictMode>,
);
