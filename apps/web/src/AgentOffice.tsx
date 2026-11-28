import { devFeatures } from "./dev-features";
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowCounterClockwise, ArrowLeft, ArrowUpRight, CaretDown, Minus, Plus, SlidersHorizontal, X } from "@phosphor-icons/react";
import { api } from "./api";
import type { CameraAction, EnvironmentSettings, Station } from "./AgentOfficeScene";
import type { RoomSceneSnapshot, WorldController } from "./roving-world/talentor-world.js";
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

function loadSavedEnvironment(): EnvironmentSettings {
  const defaults = { building: "simple", season: "summer", timePreset: "live" };
  try {
    const saved = JSON.parse(window.localStorage.getItem("talentor.office.env.v1") ?? "null");
    return { ...defaults, ...(saved ?? {}) };
  } catch {
    return defaults;
  }
}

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
  const steps = (logs.length > 1 ? logs.slice(1) : logs).flatMap(step => {
    if (!step.endedAt) return [];
    const duration = Date.parse(step.endedAt) - Date.parse(step.startedAt);
    return Number.isFinite(duration) && duration >= 0 ? [{ ...step, duration }] : [];
  }).slice(-6);
  const max = Math.max(...steps.map(step => step.duration), 1);
  const completedCount = logs.filter(s => s.status === "completed").length;
  const runningCount = logs.filter(s => s.status === "running").length;
  const failedCount = logs.filter(s => s.status === "failed").length;
  const stoppedCount = logs.filter(s => s.status === "stopped").length;
  const totalCount = Math.max(logs.length, 1);
  const runDurationMs = run?.startedAt && run?.endedAt
    ? Math.max(0, Date.parse(run.endedAt) - Date.parse(run.startedAt))
    : null;
  const formatDuration = (ms: number | null) =>
    ms == null || !Number.isFinite(ms) ? "—" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;

  return <>
    <section className="agent-trace-section" aria-label="Run overview">
      <h3>Run overview</h3>
      <div className="agent-trace-metrics">
        <div>
          <span>Started</span>
          <strong>{run?.startedAt ? new Date(run.startedAt).toLocaleTimeString() : "—"}</strong>
        </div>
        <div>
          <span>Ended</span>
          <strong>{run?.endedAt ? new Date(run.endedAt).toLocaleTimeString() : "—"}</strong>
        </div>
        <div>
          <span>Duration</span>
          <strong>{formatDuration(runDurationMs)}</strong>
        </div>
        <div>
          <span>Log events</span>
          <strong>{logs.length}</strong>
        </div>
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
    <section className="agent-trace-section" aria-labelledby="agent-chart-title">
      <h3 id="agent-chart-title">Recent step durations</h3>
      {steps.length > 0 ? <ul className="agent-trace-chart">
        {steps.map(step => <li key={step.id}>
          <span>{step.label}</span>
          <strong>{step.duration < 1000 ? Math.round(step.duration) + " ms" : (step.duration / 1000).toFixed(1) + " s"}</strong>
          <span className="agent-trace-bar" aria-hidden="true"><span style={{ width: Math.max(2, step.duration / max * 100) + "%" }} /></span>
        </li>)}
      </ul> : <p>Durations appear when a step finishes.</p>}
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
  const [action, setAction] = useState<CameraAction>({ type: "reset" });
  const [sceneState, setSceneState] = useState<"loading" | "ready" | "failed">("loading");
  const [reduced, setReduced] = useState(() => window.matchMedia(motionPreference).matches);
  const [environment] = useState(loadSavedEnvironment);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [world, setWorld] = useState<WorldController | null>(null);
  const [room, setRoom] = useState<RoomSceneSnapshot | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [objectKey, setObjectKey] = useState<string | null>(null);
  const [objectKind, setObjectKind] = useState("");
  const customizeButton = useRef<HTMLButtonElement>(null);
  const selectedObject = room?.objects.find(({ key }) => key === objectKey);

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

  const stations: Station[] = roster.map((agent) => {
    const run = snapshot?.agents[agent.id];
    const working = !unavailable && run?.status === "working";
    const followsTrace = liveEnabled && (agent.id === "intake" || agent.id === "match");
    return {
      ...agent, working, taskTitle: working ? run.task : undefined,
      ...(followsTrace ? { officeMotion: working ? run.motion ?? "resting" : "resting" } : {}),
    };
  });
  const agent = roster.find(({ id }) => id === selected);
  const run = agent && snapshot?.agents[agent.id];
  const workingCount = stations.filter((station) => station.working).length;
  const followsTrace = agent?.id === "intake" || agent?.id === "match";
  const justFinished = followsTrace && run?.status === "idle" && run.endedAt && snapshot &&
    Date.parse(snapshot.checkedAt) - Date.parse(run.endedAt) < 15000;
  const status = unavailable ? "Activity unavailable" : !liveEnabled ? "Dev activity only"
    : !snapshot ? "Checking activity…" : run?.status === "working" ? "Working"
    : run?.status === "failed" ? "Last run failed" : justFinished ? "Just finished" : "IDLE";
  const time = run?.endedAt ?? run?.startedAt;

  return (
    <section className="agent-office" aria-label="Agents Office" onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      if (customizing) {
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
            <Scene stations={stations} selected={selected} action={action} reduced={reduced}
              environment={environment} onSelect={openAgentLogs} onSelectObject={setObjectKey}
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
            <button type="button" ref={customizeButton} className="agent-office-action-btn" disabled={sceneState !== "ready"}
              aria-label="Customize objects" aria-expanded={customizing} aria-controls="office-object-controls"
              onClick={() => setCustomizing((open) => !open)}>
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
        <aside id="office-agent-logs" className="agent-office-detail" aria-label="Agent logs">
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
