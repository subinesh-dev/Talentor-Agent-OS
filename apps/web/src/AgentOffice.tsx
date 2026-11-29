import { devFeatures } from "./dev-features";
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowCounterClockwise, ArrowLeft, ArrowUpRight, CaretDown, Minus, Play, Plus, SlidersHorizontal, X } from "@phosphor-icons/react";
import { api } from "./api";
import type { CameraAction, Station } from "./AgentOfficeScene";
import type { DeskOfficeWork, DiscoveryOfficeWork, RoomSceneSnapshot, WorldCameraMode, WorldController } from "./roving-world/talentor-world.js";
import "./agent-office.css";

const Scene = lazy(() => import("./AgentOfficeScene"));
const roster = [
  { id: "coordinator", name: "Coordinator", color: "#b0a16f" },
  { id: "discovery", name: "Job Discovery", color: "#9294bd" },
  { id: "drafting", name: "Job Post Drafting", color: "#709db4" },
  { id: "intake", name: "Candidate Intake", color: "#72a996" },
  { id: "match", name: "Match Evidence", color: "#a2809e" },
] as const;

type AgentId = (typeof roster)[number]["id"];
type TraceLog = {
  id: string;
  label: string;
  status: "running" | "completed" | "failed" | "stopped";
  startedAt: string;
  endedAt: string | null;
};
type Run = {
  discoveryWork?: DiscoveryOfficeWork;
  officeWork?: DeskOfficeWork;
  status: "working" | "idle" | "failed";
  task: string;
  startedAt: string;
  endedAt: string | null;
  traceUrl: string | null;
  phase?: string;
  motion?: "reading" | "typing";
  logs?: TraceLog[];
};
type Snapshot = { agents: Partial<Record<AgentId, Run>>; checkedAt: string };

export type Agent = { id: string; name: string; role?: string; paused?: boolean };
export type Task = { id: string; agent_id: string; title: string; status: string; updated_at?: string };
export type Activity = { id: string | number; actor: string; entity_id?: string; action: string; detail?: string };

const fallback = <p className="agent-office-fallback">3D view unavailable. Select an agent to see its activity.</p>;

class SceneBoundary extends Component<{ children: ReactNode; onFailure: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFailure();
  }
  render() {
    return this.state.failed ? fallback : this.props.children;
  }
}

const liveEnabled = devFeatures;
const motionPreference = "(prefers-reduced-motion: reduce)";
const cameraControls = [
  { type: "zoom-out", label: "Zoom out", Icon: Minus },
  { type: "zoom-in", label: "Zoom in", Icon: Plus },
  { type: "reset", label: "Reset camera", Icon: ArrowCounterClockwise },
] as const;

function AgentTrace({ run }: { run?: Run }) {
  const logs = run?.logs?.length ? run.logs : run ? [{
    id: run.startedAt,
    label: run.task,
    status: run.status === "working" ? "running" : run.status === "failed" ? "failed" : "completed",
    startedAt: run.startedAt,
    endedAt: run.endedAt,
  }] : [];
  const completedCount = logs.filter(s => s.status === "completed").length;
  const runningCount = logs.filter(s => s.status === "running").length;
  const failedCount = logs.filter(s => s.status === "failed").length;
  const stoppedCount = logs.filter(s => s.status === "stopped").length;
  const totalCount = Math.max(logs.length, 1);

  const buckets = 6;
  const parsed = logs.map((step) => {
    const startMs = Date.parse(step.startedAt);
    const endMs = step.endedAt ? Date.parse(step.endedAt) : startMs;
    const durationSec = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
      ? (endMs - startMs) / 1000
      : 0;
    return {
      ts: Number.isFinite(endMs) ? endMs : Date.now(),
      status: step.status,
      durationSec,
    };
  });
  const minTs = parsed.length ? Math.min(...parsed.map((p) => p.ts)) : Date.now() - 5 * 60_000;
  const maxTs = parsed.length ? Math.max(...parsed.map((p) => p.ts), minTs + 1000) : Date.now();
  const span = Math.max(maxTs - minTs, 1000);

  const countSeries = Array.from({ length: buckets }, (_, idx) => {
    const lo = minTs + (span * idx) / buckets;
    const hi = minTs + (span * (idx + 1)) / buckets;
    const items = parsed.filter((p) => (idx === buckets - 1 ? p.ts >= lo && p.ts <= hi : p.ts >= lo && p.ts < hi));
    const success = items.filter((p) => p.status === "completed" || p.status === "running").length;
    const error = items.filter((p) => p.status === "failed").length;
    const durs = items.map((p) => p.durationSec).sort((a, b) => a - b);
    const p50 = durs.length ? durs[Math.floor((durs.length - 1) * 0.5)] : 0;
    const p99 = durs.length ? durs[Math.floor((durs.length - 1) * 0.99)] : 0;
    return { ts: hi, success, error, p50, p99 };
  });

  const maxRuns = Math.max(4, ...countSeries.map((b) => Math.max(b.success, b.error)));
  const maxLat = Math.max(4, ...countSeries.map((b) => Math.ceil(Math.max(b.p50, b.p99))));
  const plotL = 28;
  const plotR = 266;
  const plotT = 10;
  const plotB = 92;
  const plotW = plotR - plotL;
  const plotH = plotB - plotT;

  const toPoints = (vals: number[], yMax: number) =>
    vals.map((v, i) => {
      const x = plotL + (plotW * i) / Math.max(vals.length - 1, 1);
      const y = plotB - (Math.min(v, yMax) / yMax) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");

  const formatTick = (ts: number) => {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };

  return <>
    <section className="agent-trace-section agent-trace-graphs-grid" aria-label="Trace graphs">
      <div className="agent-trace-graph-card">
        <div className="agent-trace-graph-head">
          <h3>Trace Count</h3>
          <p>Total number of traces over time</p>
        </div>
        <div className="agent-trace-graph-legend">
          <span><i style={{ background: "#4ade80" }} aria-hidden="true" />Success</span>
          <span><i style={{ background: "#f87171" }} aria-hidden="true" />Error</span>
        </div>
        <svg className="agent-trace-svg" viewBox="0 0 280 112" role="img" aria-label="Trace count over time">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const y = plotB - f * plotH;
            const val = Math.round(f * maxRuns);
            return (
              <g key={f}>
                <line x1={plotL} y1={y} x2={plotR} y2={y} className="agent-trace-gridline" />
                <text x={plotL - 5} y={y + 3} textAnchor="end" className="agent-trace-axis-text">{val}</text>
              </g>
            );
          })}
          {[0, 2, 4, 5].map((idx) => {
            const x = plotL + (plotW * idx) / (buckets - 1);
            return (
              <g key={idx}>
                <line x1={x} y1={plotT} x2={x} y2={plotB} className="agent-trace-gridline" />
                <text x={x} y={plotB + 13} textAnchor="middle" className="agent-trace-axis-text">
                  {formatTick(countSeries[idx].ts)}
                </text>
              </g>
            );
          })}
          <polyline fill="none" stroke="#4ade80" strokeWidth="1.75" points={toPoints(countSeries.map((b) => b.success), maxRuns)} />
          <polyline fill="none" stroke="#f87171" strokeWidth="1.75" points={toPoints(countSeries.map((b) => b.error), maxRuns)} />
        </svg>
      </div>
      <div className="agent-trace-graph-card">
        <div className="agent-trace-graph-head">
          <h3>Trace Latency</h3>
          <p>Trace latency percentiles over time</p>
        </div>
        <div className="agent-trace-graph-legend">
          <span><i style={{ background: "#60a5fa" }} aria-hidden="true" />P50</span>
          <span><i style={{ background: "#f59e0b" }} aria-hidden="true" />P99</span>
        </div>
        <svg className="agent-trace-svg" viewBox="0 0 280 112" role="img" aria-label="Trace latency percentiles over time">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const y = plotB - f * plotH;
            const val = +(f * maxLat).toFixed(1);
            return (
              <g key={f}>
                <line x1={plotL} y1={y} x2={plotR} y2={y} className="agent-trace-gridline" />
                <text x={plotL - 5} y={y + 3} textAnchor="end" className="agent-trace-axis-text">{val}</text>
              </g>
            );
          })}
          {[0, 2, 4, 5].map((idx) => {
            const x = plotL + (plotW * idx) / (buckets - 1);
            return (
              <g key={idx}>
                <line x1={x} y1={plotT} x2={x} y2={plotB} className="agent-trace-gridline" />
                <text x={x} y={plotB + 13} textAnchor="middle" className="agent-trace-axis-text">
                  {formatTick(countSeries[idx].ts)}
                </text>
              </g>
            );
          })}
          <polyline fill="none" stroke="#60a5fa" strokeWidth="1.75" points={toPoints(countSeries.map((b) => b.p50), maxLat)} />
          <polyline fill="none" stroke="#f59e0b" strokeWidth="1.75" points={toPoints(countSeries.map((b) => b.p99), maxLat)} />
        </svg>
      </div>
    </section>
    <section className="agent-trace-section" aria-label="Step status breakdown">
      <h3>Step status breakdown</h3>
      <div className="agent-trace-breakdown-bar" role="img" aria-label={`${completedCount} completed, ${runningCount} running, ${failedCount} failed, ${stoppedCount} stopped`}>
        {completedCount > 0 && <span className="is-completed" style={{ width: `${(completedCount / totalCount) * 100}%` }} />}
        {runningCount > 0 && <span className="is-running" style={{ width: `${(runningCount / totalCount) * 100}%` }} />}
        {failedCount > 0 && <span className="is-failed" style={{ width: `${(failedCount / totalCount) * 100}%` }} />}
        {stoppedCount > 0 && <span className="is-stopped" style={{ width: `${(stoppedCount / totalCount) * 100}%` }} />}
      </div>
      <div className="agent-trace-breakdown-legend">
        <span><i className="is-completed" aria-hidden="true" />Completed {completedCount}</span>
        <span><i className="is-running" aria-hidden="true" />Running {runningCount}</span>
        <span><i className="is-failed" aria-hidden="true" />Failed {failedCount}</span>
      </div>
    </section>
    <section className="agent-trace-section" aria-labelledby="agent-terminal-title">
      <div className="agent-mac-terminal">
        <header className="agent-mac-terminal-header">
          <span className="agent-mac-terminal-dots" aria-hidden="true">
            <span className="agent-mac-terminal-dot is-red" />
            <span className="agent-mac-terminal-dot is-yellow" />
            <span className="agent-mac-terminal-dot is-green" />
          </span>
          <h3 id="agent-terminal-title">LangSmith terminal</h3>
        </header>
        {logs.length ? <ol className="agent-trace-terminal" tabIndex={0} aria-label="Recent LangSmith events">
          {[...logs].sort((a, b) => Date.parse(b.endedAt ?? b.startedAt) - Date.parse(a.endedAt ?? a.startedAt)).map(step => (
            <li key={step.id}>
              <time dateTime={step.endedAt ?? step.startedAt}>{new Date(step.endedAt ?? step.startedAt).toLocaleTimeString()}</time>
              <span data-trace-status={step.status}>{step.status}</span>
              <span>{step.label}</span>
            </li>
          ))}
        </ol> : <p className="agent-trace-terminal">No trace events for this agent.</p>}
      </div>
    </section>
  </>;
}

export function AgentOffice({ onBack, initialAgent = null }: { onBack: () => void; initialAgent?: string | null }) {
  const defaultAgent = roster.find(({ id }) => id === initialAgent)?.id ?? "discovery";
  const [selected, setSelected] = useState<string | null>(defaultAgent);
  const lastAgent = useRef<string | null>(defaultAgent);
  const logsButton = useRef<HTMLButtonElement>(null);
  function openAgentLogs(id: string) {
    lastAgent.current = id;
    setSelected(id);
  }
  const [action, setAction] = useState<CameraAction | null>(null);
  const [touchMode, setTouchMode] = useState<WorldCameraMode>("orbit");
  const logsPanel = useRef<HTMLElement>(null);
  const [sceneState, setSceneState] = useState<"loading" | "ready" | "failed">("loading");
  const [reduced, setReduced] = useState(() => window.matchMedia(motionPreference).matches);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [world, setWorld] = useState<WorldController | null>(null);
  const [room, setRoom] = useState<RoomSceneSnapshot | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [mockMenuOpen, setMockMenuOpen] = useState(false);
  const [mockAgents, setMockAgents] = useState<Partial<Record<AgentId, Run>>>({});
  const mockTimers = useRef<number[]>([]);
  const mockSeq = useRef(0);
  const [objectKey, setObjectKey] = useState<string | null>(null);
  const [objectKind, setObjectKind] = useState("");
  const customizeButton = useRef<HTMLButtonElement>(null);
  const mockButton = useRef<HTMLButtonElement>(null);
  const selectedObject = room?.objects.find(({ key }) => key === objectKey);

  useEffect(() => () => {
    mockTimers.current.forEach((id) => window.clearTimeout(id));
  }, []);

  function scheduleMock(delayMs: number, fn: () => void) {
    const id = window.setTimeout(fn, delayMs);
    mockTimers.current.push(id);
  }

  function clearMockActions() {
    mockTimers.current.forEach((id) => window.clearTimeout(id));
    mockTimers.current = [];
    setMockAgents({});
  }

  function setMockRun(id: AgentId, run: Run) {
    setMockAgents((prev) => ({ ...prev, [id]: run }));
  }

  function triggerMockScenario(kind:
    | "all"
    | "coordinator-check"
    | "coordinator-handoff"
    | "discovery"
    | "intake-routine"
    | "intake-pickup"
    | "match-save"
    | "match-review"
    | "drafting"
    | "fail"
  ) {
    const seq = ++mockSeq.current;
    const now = () => new Date().toISOString();
    const runId = (prefix: string) => `${prefix}-${seq}`;

    const runCoordinatorCheck = (delay = 0) => {
      const id = runId("coord-check");
      const started = now();
      scheduleMock(delay, () => setMockRun("coordinator", {
        status: "working",
        task: "Routine room & queue check",
        startedAt: started,
        endedAt: null,
        traceUrl: null,
        officeWork: { id, state: "working", motion: "compare", routine: true },
        logs: [{ id: `${id}-1`, label: "Scanning agent queues from desk", status: "running", startedAt: started, endedAt: null }],
      }));
      scheduleMock(delay + 3200, () => {
        const ended = now();
        setMockRun("coordinator", {
          status: "idle",
          task: "Routine check complete",
          startedAt: started,
          endedAt: ended,
          traceUrl: null,
          officeWork: { id, state: "saved", motion: "compare", routine: true },
          logs: [{ id: `${id}-1`, label: "Scanning agent queues from desk", status: "completed", startedAt: started, endedAt: ended }],
        });
      });
    };

    const runCoordinatorHandoff = (target: "intake" | "match" | "drafting", delay = 0) => {
      const id = runId(`coord-handoff-${target}`);
      const started = now();
      scheduleMock(delay, () => setMockRun("coordinator", {
        status: "working",
        task: `Dispatching task card to ${target}`,
        startedAt: started,
        endedAt: null,
        traceUrl: null,
        officeWork: { id, state: "handoff", target },
        logs: [{ id: `${id}-1`, label: `Walking task card to ${target} desk`, status: "running", startedAt: started, endedAt: null }],
      }));
      scheduleMock(delay + 3800, () => {
        const ended = now();
        setMockRun("coordinator", {
          status: "idle",
          task: `Handed off task to ${target}`,
          startedAt: started,
          endedAt: ended,
          traceUrl: null,
          officeWork: { id, state: "saved", target },
          logs: [{ id: `${id}-1`, label: `Delivered task card to ${target}`, status: "completed", startedAt: started, endedAt: ended }],
        });
      });
    };

    const runDiscovery = (delay = 0) => {
      const id = runId("disc");
      const started = now();
      scheduleMock(delay, () => setMockRun("discovery", {
        status: "working",
        task: "Searching external job sources",
        startedAt: started,
        endedAt: null,
        traceUrl: null,
        discoveryWork: { id, state: "searching" },
        logs: [{ id: `${id}-1`, label: "Stepping outside to fetch new vacancies", status: "running", startedAt: started, endedAt: null }],
      }));
      scheduleMock(delay + 3800, () => {
        const t2 = now();
        setMockRun("discovery", {
          status: "working",
          task: "Saving discovered jobs",
          startedAt: started,
          endedAt: null,
          traceUrl: null,
          discoveryWork: { id, state: "saving" },
          logs: [
            { id: `${id}-1`, label: "Stepping outside to fetch new vacancies", status: "completed", startedAt: started, endedAt: t2 },
            { id: `${id}-2`, label: "Filing results at discovery station", status: "running", startedAt: t2, endedAt: null },
          ],
        });
      });
      scheduleMock(delay + 6800, () => {
        const ended = now();
        setMockRun("discovery", {
          status: "idle",
          task: "Discovered jobs saved",
          startedAt: started,
          endedAt: ended,
          traceUrl: null,
          discoveryWork: { id, state: "done" },
          logs: [
            { id: `${id}-1`, label: "Stepping outside to fetch new vacancies", status: "completed", startedAt: started, endedAt: ended },
            { id: `${id}-2`, label: "Filing results at discovery station", status: "completed", startedAt: started, endedAt: ended },
          ],
        });
      });
    };

    const runIntakeRoutine = (delay = 0) => {
      const id = runId("intake-routine");
      const started = now();
      scheduleMock(delay, () => setMockRun("intake", {
        status: "working",
        task: "Routine Drive folder check",
        startedAt: started,
        endedAt: null,
        traceUrl: null,
        officeWork: { id, state: "working", motion: "reading", routine: true, pickup: false },
        logs: [{ id: `${id}-1`, label: "Checking Drive for updated résumés", status: "running", startedAt: started, endedAt: null }],
      }));
      scheduleMock(delay + 2800, () => {
        const ended = now();
        setMockRun("intake", {
          status: "idle",
          task: "No new résumés found",
          startedAt: started,
          endedAt: ended,
          traceUrl: null,
          officeWork: { id, state: "saved", motion: "reading", routine: true, pickup: false },
          logs: [{ id: `${id}-1`, label: "Checking Drive for updated résumés", status: "completed", startedAt: started, endedAt: ended }],
        });
      });
    };

    const runIntakePickup = (delay = 0) => {
      const id = runId("intake-pickup");
      const started = now();
      scheduleMock(delay, () => setMockRun("intake", {
        status: "working",
        task: "Indexing new résumés from printer",
        startedAt: started,
        endedAt: null,
        traceUrl: null,
        officeWork: { id, state: "working", motion: "reading", pickup: true },
        logs: [{ id: `${id}-1`, label: "Picking up résumé folder at printer & indexing at desk", status: "running", startedAt: started, endedAt: null }],
      }));
      scheduleMock(delay + 4800, () => {
        const ended = now();
        setMockRun("intake", {
          status: "idle",
          task: "Profiles saved & folder closed",
          startedAt: started,
          endedAt: ended,
          traceUrl: null,
          officeWork: { id, state: "saved", motion: "reading", pickup: true },
          logs: [{ id: `${id}-1`, label: "Picking up résumé folder at printer & indexing at desk", status: "completed", startedAt: started, endedAt: ended }],
        });
      });
    };

    const runMatch = (needsReview: boolean, delay = 0) => {
      const id = runId(needsReview ? "match-review" : "match-save");
      const started = now();
      scheduleMock(delay, () => setMockRun("match", {
        status: "working",
        task: "Comparing scorecard & résumé",
        startedAt: started,
        endedAt: null,
        traceUrl: null,
        officeWork: { id, state: "working", motion: "compare" },
        logs: [{ id: `${id}-1`, label: "Comparing requirements across dual screens", status: "running", startedAt: started, endedAt: null }],
      }));
      scheduleMock(delay + 4500, () => {
        const ended = now();
        setMockRun("match", {
          status: "idle",
          task: needsReview ? "Evidence filed — needs recruiter review" : "Assessment filed",
          startedAt: started,
          endedAt: ended,
          traceUrl: null,
          officeWork: { id, state: needsReview ? "review" : "saved", motion: "compare" },
          logs: [{
            id: `${id}-1`,
            label: needsReview ? "Filed report & lit amber review indicator" : "Filed match assessment report",
            status: "completed",
            startedAt: started,
            endedAt: ended,
          }],
        });
      });
    };

    const runDrafting = (delay = 0) => {
      const id = runId("draft");
      const started = now();
      scheduleMock(delay, () => setMockRun("drafting", {
        status: "working",
        task: "Drafting job post",
        startedAt: started,
        endedAt: null,
        traceUrl: null,
        officeWork: { id, state: "working", motion: "typing" },
        logs: [{ id: `${id}-1`, label: "Typing job post draft at desk", status: "running", startedAt: started, endedAt: null }],
      }));
      scheduleMock(delay + 4200, () => {
        const ended = now();
        setMockRun("drafting", {
          status: "idle",
          task: "Draft placed in review tray",
          startedAt: started,
          endedAt: ended,
          traceUrl: null,
          officeWork: { id, state: "saved", motion: "typing" },
          logs: [{ id: `${id}-1`, label: "Closed laptop & delivered draft to review tray", status: "completed", startedAt: started, endedAt: ended }],
        });
      });
    };

    const runFailure = (targetId: AgentId) => {
      const id = runId(`fail-${targetId}`);
      const started = now();
      if (targetId === "discovery") {
        setMockRun("discovery", {
          status: "working",
          task: "Searching external job sources",
          startedAt: started,
          endedAt: null,
          traceUrl: null,
          discoveryWork: { id, state: "searching" },
          logs: [{ id: `${id}-1`, label: "Stepping outside to fetch vacancies", status: "running", startedAt: started, endedAt: null }],
        });
        scheduleMock(2600, () => {
          const ended = now();
          setMockRun("discovery", {
            status: "failed",
            task: "Source request timed out (429)",
            startedAt: started,
            endedAt: ended,
            traceUrl: null,
            discoveryWork: { id, state: "failed" },
            logs: [{ id: `${id}-1`, label: "External source timed out — returned to desk", status: "failed", startedAt: started, endedAt: ended }],
          });
        });
        return;
      }
      setMockRun(targetId, {
        status: "working",
        task: "Running task…",
        startedAt: started,
        endedAt: null,
        traceUrl: null,
        officeWork: { id, state: "working", motion: targetId === "match" ? "compare" : targetId === "drafting" ? "typing" : "reading" },
        logs: [{ id: `${id}-1`, label: "Executing current step", status: "running", startedAt: started, endedAt: null }],
      });
      scheduleMock(2600, () => {
        const ended = now();
        setMockRun(targetId, {
          status: "failed",
          task: "Mock failure: upstream validation error",
          startedAt: started,
          endedAt: ended,
          traceUrl: null,
          officeWork: { id, state: "failed" },
          logs: [{ id: `${id}-1`, label: "Validation error — finished movement & returned to desk", status: "failed", startedAt: started, endedAt: ended }],
        });
      });
    };

    if (kind === "all") {
      runCoordinatorHandoff("intake", 0);
      runDiscovery(200);
      runIntakePickup(1200);
      runMatch(true, 1800);
      runDrafting(2400);
    } else if (kind === "coordinator-check") {
      runCoordinatorCheck(0);
    } else if (kind === "coordinator-handoff") {
      runCoordinatorHandoff("match", 0);
    } else if (kind === "discovery") {
      runDiscovery(0);
    } else if (kind === "intake-routine") {
      runIntakeRoutine(0);
    } else if (kind === "intake-pickup") {
      runIntakePickup(0);
    } else if (kind === "match-save") {
      runMatch(false, 0);
    } else if (kind === "match-review") {
      runMatch(true, 0);
    } else if (kind === "drafting") {
      runDrafting(0);
    } else if (kind === "fail") {
      const targetId = (roster.find(({ id }) => id === selected)?.id ?? "intake") as AgentId;
      runFailure(targetId);
    }
  }

  useEffect(() => {
    world?.setObjectEditMode(customizing);
    world?.setSelectedObject(customizing ? objectKey : null);
  }, [world, customizing, objectKey]);

  useEffect(() => {
    const query = window.matchMedia(motionPreference);
    const update = () => setReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!liveEnabled) return;
    let mounted = true;
    let refreshing = false;
    let timer: number | undefined;
    async function refresh() {
      if (document.hidden || refreshing) return;
      window.clearTimeout(timer);
      refreshing = true;
      try {
        const latest: Snapshot = await api("/agent-office/activity");
        if (mounted) {
          setSnapshot(latest);
          setUnavailable(false);
        }
      } catch {
        if (mounted) setUnavailable(true);
      } finally {
        refreshing = false;
        if (mounted) timer = window.setTimeout(refresh, 6500);
      }
    }
    const refreshWhenVisible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);
    void refresh();
    return () => {
      mounted = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, []);

  const hasMock = Object.keys(mockAgents).length > 0;
  const stations: Station[] = roster.map((agent) => {
    const run = mockAgents[agent.id] ?? snapshot?.agents[agent.id];
    const hasMockRun = Boolean(mockAgents[agent.id]);
    const working = (!unavailable || hasMockRun) && run?.status === "working";
    const ready = hasMockRun || (liveEnabled && !!snapshot);
    return {
      ...agent, working, taskTitle: working ? run.task : undefined,
      ...((liveEnabled || hasMockRun) && agent.id === "discovery" ? { discoveryReady: ready, discoveryWork: run?.discoveryWork } : {}),
      ...((liveEnabled || hasMockRun) && agent.id !== "discovery" ? { deskWorkReady: ready, deskWork: run?.officeWork } : {}),
    };
  });
  const agent = roster.find(({ id }) => id === selected);
  const run = agent && (mockAgents[agent.id] ?? snapshot?.agents[agent.id]);
  const workingCount = stations.filter((station) => station.working).length;
  const followsTrace = agent?.id === "intake" || agent?.id === "match";
  const justFinished = followsTrace && run?.status === "idle" && run.endedAt && (hasMock || snapshot) &&
    Date.now() - Date.parse(run.endedAt) < 15000;
  const status = (unavailable && !hasMock) ? "Activity unavailable" : (!liveEnabled && !hasMock) ? "Dev activity only"
    : (!snapshot && !hasMock) ? "Checking activity…" : run?.status === "working" ? "Working"
    : run?.status === "failed" ? "Last run failed" : justFinished ? "Just finished" : "IDLE";
  const time = run?.endedAt ?? run?.startedAt;

  return (
    <section className="agent-office" aria-label="Agents Office" onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      if (mockMenuOpen) {
        setMockMenuOpen(false);
        mockButton.current?.focus();
      } else if (customizing) {
        setCustomizing(false);
        customizeButton.current?.focus();
      } else if (selected) {
        setSelected(null);
        logsButton.current?.focus();
      }
    }}>
      <div className="agent-office-stage">
        <SceneBoundary onFailure={() => setSceneState("failed")}>
          <Suspense fallback={<p className="agent-office-fallback">Loading the office…</p>}>
            <Scene stations={stations} selected={selected} action={action} touchMode={touchMode} logsPanel={logsPanel} reduced={reduced}
              onSelect={openAgentLogs} onSelectObject={setObjectKey}
              onSceneChange={setRoom} onReady={(controller) => { setWorld(controller); setSceneState("ready"); }} />
          </Suspense>
        </SceneBoundary>
      </div>
      <header className="agent-office-toolbar">
        <div className="agent-office-toolbar-leading">
          <button className="agent-office-mode-btn" onClick={onBack}><ArrowLeft size={16} /> Back</button>
          <h1 className="agent-office-heading">
            <button type="button" className="agent-office-status" ref={logsButton}
              aria-label="Agents Office, open agent logs" aria-expanded={Boolean(agent)} aria-controls={agent ? "office-agent-logs" : undefined}
              title="Open agent logs" onClick={() => openAgentLogs(lastAgent.current ?? stations.find(station => station.working)?.id ?? roster[0].id)}>
              <span className="agent-office-title">Agents Office</span>
            <span aria-hidden="true">·</span>
            <span>{roster.length} agents</span>
            <span aria-hidden="true">·</span>
            <span>{unavailable ? "Offline" : !liveEnabled ? "Dev only" : snapshot ? workingCount + " working" : "Connecting…"}</span>
            </button>
          </h1>
        </div>
        <div className="agent-office-tools">
          <div className="agent-office-customize">
            <button type="button" ref={mockButton} className="agent-office-action-btn" disabled={sceneState !== "ready"}
              aria-label="Mock actions" aria-expanded={mockMenuOpen} aria-controls="office-mock-controls"
              onClick={() => { setMockMenuOpen((open) => !open); setCustomizing(false); }}>
              <Play size={16} aria-hidden="true" />
              <span>Mock action</span>
              <CaretDown size={14} aria-hidden="true" />
            </button>
            {mockMenuOpen && (
              <div id="office-mock-controls" className="agent-office-object-controls agent-office-mock-controls">
                <p>Simulate agent movements in 3D without backend calls.</p>
                <button type="button" className="agent-office-action-btn"
                  onClick={() => { triggerMockScenario("all"); setMockMenuOpen(false); }}>
                  Run all 5 agents
                </button>
                <button type="button" className="agent-office-action-btn"
                  onClick={() => { triggerMockScenario("coordinator-check"); setMockMenuOpen(false); }}>
                  Coordinator · Routine check
                </button>
                <button type="button" className="agent-office-action-btn"
                  onClick={() => { triggerMockScenario("coordinator-handoff"); setMockMenuOpen(false); }}>
                  Coordinator · Dispatch handoff
                </button>
                <button type="button" className="agent-office-action-btn"
                  onClick={() => { triggerMockScenario("discovery"); setMockMenuOpen(false); }}>
                  Job Discovery · Outside search
                </button>
                <button type="button" className="agent-office-action-btn"
                  onClick={() => { triggerMockScenario("intake-routine"); setMockMenuOpen(false); }}>
                  Candidate Intake · Routine check
                </button>
                <button type="button" className="agent-office-action-btn"
                  onClick={() => { triggerMockScenario("intake-pickup"); setMockMenuOpen(false); }}>
                  Candidate Intake · Printer pickup
                </button>
                <button type="button" className="agent-office-action-btn"
                  onClick={() => { triggerMockScenario("match-save"); setMockMenuOpen(false); }}>
                  Match Evidence · Compare &amp; file
                </button>
                <button type="button" className="agent-office-action-btn"
                  onClick={() => { triggerMockScenario("match-review"); setMockMenuOpen(false); }}>
                  Match Evidence · Needs review (amber)
                </button>
                <button type="button" className="agent-office-action-btn"
                  onClick={() => { triggerMockScenario("drafting"); setMockMenuOpen(false); }}>
                  Job Post Drafting · Review tray
                </button>
                <button type="button" className="agent-office-action-btn"
                  onClick={() => { triggerMockScenario("fail"); setMockMenuOpen(false); }}>
                  Simulate failure ({agent?.name ?? "Intake"})
                </button>
                {hasMock && (
                  <button type="button" className="agent-office-action-btn"
                    onClick={() => { clearMockActions(); setMockMenuOpen(false); }}>
                    Clear mock state
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="agent-office-customize">
            <button type="button" ref={customizeButton} className="agent-office-action-btn" disabled={sceneState !== "ready"}
              aria-label="Customize objects" aria-expanded={customizing} aria-controls="office-object-controls"
              onClick={() => { setCustomizing((open) => !open); setMockMenuOpen(false); }}>
              <SlidersHorizontal size={18} aria-hidden="true" />
              <span>Customize objects</span>
              <CaretDown size={14} aria-hidden="true" />
            </button>
            {customizing && room && (
              <div id="office-object-controls" className="agent-office-object-controls">
                <label>Office object
                  <select value={selectedObject?.key ?? ""} onChange={(event) => setObjectKey(event.target.value || null)}>
                    <option value="">Select an object</option>
                    {room.objects.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
                <p>Select an object in the room and drag it to move it.</p>
                {selectedObject && (
                  <>
                    {selectedObject.palette.length > 0 && (
                      <label>Color
                        <select value={selectedObject.color ?? ""} onChange={(event) => world?.colorObject(selectedObject.key, event.target.value || null)}>
                          <option value="">Default color</option>
                          {selectedObject.palette.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                        </select>
                      </label>
                    )}
                    <div className="agent-office-object-actions">
                      <button type="button" className="agent-office-action-btn" disabled={!selectedObject.rotatable}
                        onClick={() => world?.rotateObject(selectedObject.key)}>Rotate</button>
                      <button type="button" className="agent-office-action-btn" disabled={!selectedObject.removable} title={selectedObject.removeReason}
                        onClick={() => world?.removeObject(selectedObject.key)}>Remove</button>
                    </div>
                  </>
                )}
                <label>Add an object
                  <select value={objectKind} onChange={(event) => setObjectKind(event.target.value)}>
                    <option value="">Choose an object</option>
                    {room.addable.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
                <button type="button" className="agent-office-action-btn" disabled={!objectKind}
                  onClick={() => { if (world?.addObject(objectKind)) setObjectKind(""); }}>Add object</button>
              </div>
            )}
          </div>
          <div className="agent-office-zoom" role="group" aria-label="Camera controls">
          {cameraControls.map(({ type, label, Icon }) => (
            <button key={type} type="button" className="agent-office-action-btn" title={label}
              aria-label={label} disabled={sceneState !== "ready"} onClick={() => setAction({ type })}>
              <Icon size={18} />
            </button>
          ))}
          </div>
        </div>
      </header>
      <div className={`agent-office-agent-list${sceneState === "failed" ? " is-visible" : ""}`} aria-label="Select an agent" role="group">
        {roster.map(({ id, name }) => (
          <button key={id} className="agent-office-action-btn" type="button" aria-pressed={selected === id}
            onClick={() => openAgentLogs(id)}>Talentor {name}</button>
        ))}
      </div>
      {agent && (
        <aside ref={logsPanel} id="office-agent-logs" className="agent-office-detail" aria-label="Agent logs">
          <header>
            <div className="agent-office-selector-wrap">
              <select className="agent-office-log-selector" aria-label="Agent" value={agent.id}
                onChange={(event) => openAgentLogs(event.target.value)}>
                {roster.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
              <CaretDown size={14} weight="bold" className="agent-office-selector-caret" aria-hidden="true" />
            </div>
            {run?.traceUrl && (
              <a className="agent-office-action-btn agent-office-trace-header-btn" href={run.traceUrl} target="_blank" rel="noreferrer">
                Trace <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
            <button type="button" className="agent-office-close-btn" onClick={() => { setSelected(null); logsButton.current?.focus(); }} aria-label="Close agent logs">
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="agent-office-log-content">
            <div className="agent-office-work" aria-live="polite">
              <div className="agent-office-status-line">
                <span className="agent-office-status-dot" data-status={unavailable ? undefined : run?.status} aria-hidden="true" />
                <span className="agent-office-run-status" data-status={unavailable ? undefined : run?.status}>{status}</span>
                {run?.task && (
                  <>
                    <span className="agent-office-status-sep" aria-hidden="true">·</span>
                    <span className="agent-office-status-task">{run.task}</span>
                  </>
                )}
                {run && time && (
                  <>
                    <span className="agent-office-status-sep" aria-hidden="true">·</span>
                    <time dateTime={time}>{new Date(time).toLocaleTimeString()}</time>
                  </>
                )}
              </div>
            </div>
            <AgentTrace run={run} />
          </div>
        </aside>
      )}
    </section>
  );
}
