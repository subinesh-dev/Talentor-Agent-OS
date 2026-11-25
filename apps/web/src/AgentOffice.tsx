import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { ArrowCounterClockwise, Minus, Plus, X } from "@phosphor-icons/react";
import { api } from "./api";
import type { CameraAction, Station } from "./AgentOfficeScene";
import "./agent-office.css";

const Scene = lazy(() => import("./AgentOfficeScene"));
const colors = [
  "#709db4",
  "#72a996",
  "#9294bd",
  "#b18b72",
  "#b0a16f",
  "#a2809e",
];
const names: Record<string, string> = {
  coordinator: "Planning",
  discovery: "Discovery",
  intake: "Intake",
  coordination: "Coordination",
  matcher: "Matching",
};
const liveStatuses = new Set(["running", "planning", "waiting"]);

export type Agent = {
  id: string;
  name: string;
  role?: string;
  paused?: boolean;
};
export type Task = {
  id: string;
  agent_id: string;
  title: string;
  status: string;
  updated_at?: string;
};
export type Activity = {
  id: string | number;
  actor: string;
  entity_id?: string;
  action: string;
  detail?: string;
};
type SearchRun = {
  id: string;
  message: string;
  status: string;
  updated_at?: string;
};

function readable(status: string) {
  return status
    .replace(/[_.]/g, " ")
    .replace(/^./, (initial) => initial.toUpperCase());
}

const fallback = (
  <p className="agent-office-fallback">
    3D view unavailable. Select a station below to inspect agent activity.
  </p>
);

class SceneBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? fallback : this.props.children;
  }
}

export function AgentOffice({
  agents,
  tasks,
  activity,
}: {
  agents: Agent[];
  tasks: Task[];
  activity: Activity[];
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [action, setAction] = useState<CameraAction>({ type: "reset" });
  const [ready, setReady] = useState(false);
  const [reduced, setReduced] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [searchRuns, setSearchRuns] = useState<SearchRun[]>([]);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setReduced(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  const hasDiscovery = agents.some((agent) => agent.id === "discovery");
  useEffect(() => {
    if (!hasDiscovery) return;
    let mounted = true;
    let timer: number;
    async function refresh() {
      try {
        const result = await api("/discovery/chat");
        if (mounted) setSearchRuns(result.runs ?? []);
      } catch {
        if (mounted) setSearchRuns([]);
      } finally {
        if (mounted) timer = window.setTimeout(refresh, 3500);
      }
    }
    void refresh();
    return () => {
      mounted = false;
      window.clearTimeout(timer);
    };
  }, [hasDiscovery]);

  const stations = agents.map((agent, index) => {
    const agentTasks = tasks.filter((task) => task.agent_id === agent.id);
    if (agent.id === "discovery") {
      agentTasks.push(
        ...searchRuns.map((run) => ({
          id: run.id,
          agent_id: agent.id,
          title: run.message,
          status: run.status,
          updated_at: run.updated_at,
        })),
      );
    }
    agentTasks.sort((a, b) =>
      (b.updated_at ?? "").localeCompare(a.updated_at ?? ""),
    );
    const working = agentTasks.some((task) => liveStatuses.has(task.status));
    const queued = agentTasks.some((task) => task.status === "queued");
    const review = agentTasks.some((task) =>
      ["waiting_for_approval", "blocked"].includes(task.status),
    );
    return {
      ...agent,
      color: colors[index % colors.length],
      working,
      tasks: agentTasks,
      status: working
        ? "Working"
        : agent.paused
          ? "Paused"
          : review
            ? "Needs review"
            : queued
              ? "Queued"
              : "Idle",
      shortName: names[agent.id] ?? agent.name,
    };
  });
  const current = stations.find((station) => station.id === selected);
  const recent = current
    ? activity
        .filter(
          (entry) =>
            entry.actor === current.id ||
            current.tasks.some((task) => task.id === entry.entity_id),
        )
        .slice(0, 5)
    : [];
  const visibleTasks = current
    ? [
        ...current.tasks.filter(
          (task) =>
            liveStatuses.has(task.status) ||
            ["queued", "waiting_for_approval", "blocked"].includes(task.status),
        ),
        ...current.tasks.filter(
          (task) =>
            !liveStatuses.has(task.status) &&
            !["queued", "waiting_for_approval", "blocked"].includes(
              task.status,
            ),
        ),
      ].slice(0, 5)
    : [];
  const pick = (id: string) => {
    setSelected(id);
    setAction({
      type: "focus",
      station: stations.findIndex((station) => station.id === id),
    });
  };
  const reset = () => {
    setSelected(null);
    setAction({ type: "reset" });
  };
  const sceneStations: Station[] = stations.map(
    ({ id, shortName, color, working }) => ({
      id,
      name: shortName,
      color,
      working,
    }),
  );

  if (stations.length === 0)
    return <p className="agent-office-empty">No agents are configured.</p>;

  return (
    <main className="agent-office" aria-label="Agent office">
      <div className="agent-office-toolbar">
        <span>
          {stations.length} stations <span aria-hidden="true">·</span>{" "}
          {stations.filter((agent) => agent.working).length} working
        </span>
        <div
          className="agent-office-zoom"
          role="group"
          aria-label="Office camera controls"
        >
          <button
            type="button"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={!ready}
            onClick={() => setAction({ type: "zoom-out" })}
          >
            <Minus size={18} />
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={!ready}
            onClick={() => setAction({ type: "zoom-in" })}
          >
            <Plus size={18} />
          </button>
          <button
            type="button"
            aria-label="Reset view"
            title="Reset view"
            disabled={!ready}
            onClick={reset}
          >
            <ArrowCounterClockwise size={18} />
          </button>
        </div>
      </div>
      <div className="agent-office-stage">
        <SceneBoundary>
          <Suspense
            fallback={
              <p className="agent-office-fallback" role="status">
                Loading the 3D office…
              </p>
            }
          >
            <Scene
              stations={sceneStations}
              selected={selected}
              action={action}
              reduced={reduced}
              onSelect={pick}
              onReady={() => setReady(true)}
            />
          </Suspense>
        </SceneBoundary>
      </div>
      <div className="agent-office-caption">
        {ready
          ? "Drag to orbit · Ctrl + scroll or pinch to zoom · Select a station to inspect"
          : "Select a station to inspect"}
      </div>
      <div
        className="agent-office-stations"
        role="group"
        aria-label="Agent stations"
      >
        {stations.map((station) => (
          <button
            key={station.id}
            type="button"
            aria-pressed={selected === station.id}
            aria-controls={
              selected === station.id ? "agent-office-detail" : undefined
            }
            onClick={() => pick(station.id)}
          >
            <span
              className="agent-office-station-dot"
              style={{ backgroundColor: station.color }}
              aria-hidden="true"
            />
            <span>
              <strong>{station.shortName}</strong>
              <small>{station.status}</small>
            </span>
          </button>
        ))}
      </div>
      {current && (
        <section
          id="agent-office-detail"
          className="agent-office-detail"
          aria-labelledby="agent-office-agent"
        >
          <header>
            <div>
              <h2 id="agent-office-agent">{current.name}</h2>
              <p>
                {current.role} · {current.status}
              </p>
            </div>
            <button
              type="button"
              aria-label="Close agent details"
              title="Close agent details"
              onClick={reset}
            >
              <X size={18} />
            </button>
          </header>
          <div className="agent-office-work">
            <section aria-label="Agent tasks">
              <h3>Work</h3>
              {visibleTasks.length ? (
                <ul>
                  {visibleTasks.map((task) => (
                    <li key={task.id}>
                      <span>{task.title}</span>
                      <small>{readable(task.status)}</small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No recorded tasks for this agent.</p>
              )}
            </section>
            <section aria-label="Recent agent activity">
              <h3>Recent activity</h3>
              {recent.length ? (
                <ul>
                  {recent.map((entry) => (
                    <li key={entry.id}>
                      <span>{readable(entry.action)}</span>
                      {entry.detail && <small>{entry.detail}</small>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No recent activity recorded.</p>
              )}
            </section>
          </div>
        </section>
      )}
    </main>
  );
}
