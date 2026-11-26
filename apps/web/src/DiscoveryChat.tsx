import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowLeft,
  ArrowRight,
  Clock,
  ListBullets,
  Stop,
  TerminalWindow,
  ChatCircleText,
  CircleNotch,
} from "@phosphor-icons/react";
import { RecentFetchedJobs, type JobHistoryRecord } from "./RecentFetchedJobs";
import "./discovery-chat.css";
type Run = {
  id: string;
  message: string;
  reply?: string;
  status: string;
  created_at: string;
  plan?: {
    searches: {
      provider: string;
      maxJobs: number;
      keyword: string;
      location: string;
    }[];
  };
};
type Event = {
  id: string;
  provider: string;
  kind: string;
  payload: unknown;
  created_at: string;
};
type Capability = { provider: string; name: string; ready: boolean };
export type DiscoveryChatProps = {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  saved: () => Promise<void>;
  records: JobHistoryRecord[];
  onResults: () => void;
};
const working = (status: string) =>
  ["queued", "planning", "running", "waiting"].includes(status);
const names: Record<string, string> = {
  gemini: "Gemini",
  mindcase: "Mindcase",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  system: "Search worker",
};
const statusLabel: Record<string, string> = {
  queued: "Queued",
  planning: "Understanding your request",
  running: "Searching",
  waiting: "Waiting for the provider",
  completed: "Complete",
  partial: "Partially complete",
  failed: "Needs attention",
  clarification: "Your input needed",
  cancelled: "Stopped",
};
const discoveryModes = [
  { id: "auto", label: "Auto", description: "Schedule recurring job searches.", icon: Clock },
  { id: "chat", label: "Chat", description: "Describe the jobs you want to find.", icon: ChatCircleText },
  { id: "preloaded", label: "Pre-loaded", description: "Choose or edit a saved search prompt.", icon: ListBullets },
] as const;

export function DiscoveryChat({ api, saved, records, onResults }: DiscoveryChatProps) {
  const [runs, setRuns] = useState<Run[]>([]),
    [capabilities, setCapabilities] = useState<Capability[]>([]),
    [gemini, setGemini] = useState<{
      configured: boolean;
      model: string;
    } | null>(null);
  const [mode, setMode] = useState<(typeof discoveryModes)[number]["id"] | null>(null);
  const [savingAuto, setSavingAuto] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const lastMode = useRef<typeof mode>(null);
  const modeButtons = useRef<Partial<Record<NonNullable<typeof mode>, HTMLButtonElement>>>({});
  useEffect(() => {
    if (mode) heading.current?.focus();
    else if (lastMode.current) modeButtons.current[lastMode.current]?.focus();
    lastMode.current = mode;
  }, [mode]);
  const [prompts, setPrompts] = useState<string[]>(() => {
    const defaults = ["Find 10 jobs in Singapore using Mindcase", "Find 10 accounting jobs in Singapore", "Find 10 sales jobs in Singapore"];
    try { const saved = JSON.parse(localStorage.getItem("talentor.discovery.prompts") || "null"); return Array.isArray(saved) && saved.every(p => typeof p === "string" && p.length <= 1200) ? saved : defaults; } catch { return defaults; }
  });
  const [editingPrompts, setEditingPrompts] = useState(false);
  const [promptDrafts, setPromptDrafts] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [auto, setAuto] = useState(false);
  const [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [connectionError, setConnectionError] = useState(""),
    [sending, setSending] = useState(false),
    [selected, setSelected] = useState<string | null>(null),
    [events, setEvents] = useState<Event[]>([]),
    [loaded, setLoaded] = useState(false),
    [workerRequired, setWorkerRequired] = useState(false);
  const clientKey = useRef<{ message: string; key: string } | null>(null),
    done = useRef(new Map<string, string>()),
    tail = useRef<HTMLDivElement>(null);
  const active = runs.find((r) => working(r.status));
  const current = runs.find((r) => r.id === selected) || runs.at(-1);
  const load = useCallback(async () => {
    const result = await api("/discovery/chat");
    setRuns(result.runs || []);
    setAuto(!!result.auto?.enabled);
    setCapabilities(result.capabilities || []);
    setGemini(result.gemini || null);
    setWorkerRequired(
      !!result.workerRequired || result.workerEnabled === false,
    );
    setLoaded(true);
  }, [api]);
  useEffect(() => {
    let live = true;
    const refresh = async () => {
      try {
        await load();
        if (live) setConnectionError("");
      } catch (e) {
        if (live) setConnectionError((e as Error).message);
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 2500);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [load]);
  useEffect(() => {
    let live = true;
    if (!current) {
      setEvents([]);
      return;
    }
    const refresh = async () => {
      try {
        const result = await api(`/discovery/chat/${current.id}/events`);
        if (live) setEvents(result.events || []);
      } catch (e) {
        if (live) setConnectionError((e as Error).message);
      }
    };
    setEvents([]);
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [api, current?.id]);
  useEffect(() => {
    if (mode !== "chat") return;
    tail.current?.scrollIntoView({ block: "nearest" });
  }, [mode, runs.length, runs.at(-1)?.reply]);
  useEffect(() => {
    for (const r of runs) {
      if (
        working(done.current.get(r.id) || "") &&
        ["completed", "partial"].includes(r.status)
      )
        void saved();
      done.current.set(r.id, r.status);
    }
  }, [runs, saved]);
  const send = async () => {
    const text = message.trim();
    if (!text || sending || active) return;
    setSending(true);
    setError("");
    if (clientKey.current?.message !== text)
      clientKey.current = { message: text, key: crypto.randomUUID() };
    try {
      const result = await api("/discovery/chat", "POST", {
        message: text,
        clientKey: clientKey.current.key,
        ...(runs.at(-1) ? { parentId: runs.at(-1)!.id } : {}),
      });
      setSelected(result.id);
      setMessage("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  const toggleAuto = async () => {
    setSavingAuto(true);
    setError("");
    try {
      const result = await api("/discovery/auto", "PUT", { enabled: !auto });
      setAuto(result.enabled);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSavingAuto(false);
    }
  };
  const ModeIcon = discoveryModes.find((option) => option.id === mode)?.icon ?? ChatCircleText;

  const providers = [
    "system",
    "gemini",
    ...new Set([
      ...(current?.plan?.searches?.map((s) => s.provider) || []),
      ...events.map((e) => e.provider).filter((p) => p !== "gemini" && p !== "system"),
    ]),
  ];
  return (
    <div className="discovery-chat-page">
      {!mode ? (
        <>
        <div className="discovery-mode-grid" role="group" aria-label="Job discovery options">
          {discoveryModes.map(({ id, label, description, icon: Icon }) => (
            <button
              key={id}
              ref={(button) => { if (button) modeButtons.current[id] = button; }}
              type="button"
              className="discovery-mode-card"
              onClick={() => setMode(id)}
            >
              <span className="discovery-mode-card-top">
                <Icon size={28} aria-hidden="true" />
                <ArrowRight size={20} aria-hidden="true" />
              </span>
              <strong>{label}</strong>
              <span>{description}</span>
            </button>
          ))}
        </div>
        <RecentFetchedJobs api={api} records={records} onResults={onResults} />
        </>
      ) : (
      <>
      <section className="discovery-conversation" aria-labelledby="discovery-mode-heading">
        <div className="discovery-conversation-header">
          <div>
            <ModeIcon size={21} aria-hidden="true" />
            <h2 ref={heading} tabIndex={-1} id="discovery-mode-heading">Let’s find your next opportunity.</h2>
          </div>
          <div className="discovery-conversation-actions">
            {mode === "chat" && runs.length > 1 && (
              <button
                type="button"
                className="secondary"
                aria-expanded={expanded}
                aria-controls="discovery-transcript"
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? "Show latest exchange" : "Show conversation history"}
              </button>
            )}
            <button type="button" className="secondary" onClick={() => { setError(""); setMode(null); }}>
              <ArrowLeft size={16} aria-hidden="true" /> Back to options
            </button>
          </div>
        </div>
        {mode === "auto" && (
          <div className="discovery-auto-panel">
            <div>
              <h3>Automatic job search</h3>
              <p>Search for up to 10 jobs in Singapore every 10 minutes using Mindcase.</p>
            </div>
            <button
              type="button"
              className={"discovery-auto-toggle" + (auto ? " enabled" : "")}
              role="switch"
              aria-checked={auto}
              aria-label="Automatic job search"
              disabled={!loaded || savingAuto}
              onClick={() => void toggleAuto()}
            >
              <span className="discovery-auto-track" aria-hidden="true"><span /></span>
              <span>{loaded ? (auto ? "Auto On" : "Auto Off") : "Loading…"}</span>
            </button>
          </div>
        )}
        {mode === "chat" && <div id="discovery-transcript" className={"discovery-transcript" + (expanded ? " expanded" : "")} aria-label="Search conversation">
          {!runs.length && (
            <div className="discovery-chat-intro">
              <p>
                Tell me the roles, location and number of jobs you need. I’ll
                prepare the API requests and bring the results back for review.
              </p>
              <p className="discovery-chat-examples">
                Try “Find 10 accounting jobs in Singapore” or “Search for sales
                roles around Jurong, Singapore using Mindcase.”
              </p>
            </div>
          )}
          {(expanded ? runs : runs.slice(-1)).map((run) => (
            <article key={run.id} className="discovery-turn">
              <div className="discovery-user-message">
                <span>You</span>
                <p>{run.message}</p>
              </div>
              <div className="discovery-agent-message">
                <span>Talentor assistant</span>
                <p>
                  {run.reply ||
                    (working(run.status)
                      ? "Your request is saved and queued for processing."
                      : "No response was saved.")}
                </p>
                <div className="discovery-turn-meta">
                  <span className={`chat-run-status ${run.status}`}>
                    {working(run.status) && (
                      <CircleNotch size={14} className="chat-spinner" />
                    )}
                    {statusLabel[run.status] || run.status}
                  </span>

                </div>
              </div>
            </article>
          ))}
          <div ref={tail} />
        </div>}
        {(error || connectionError) && (
          <div className="discovery-chat-error" role="alert">
            {error || connectionError}
          </div>
        )}
        {workerRequired && active && (
          <p className="discovery-chat-note">
            This deployment needs a persistent worker to process the saved
            search.
          </p>
        )}
        {mode === "preloaded" && <section className="saved-search-prompts" aria-label="Saved search suggestions">
          <div className="discovery-header-controls"><h3>Saved suggestions</h3>{!editingPrompts && <button type="button" className="secondary" onClick={() => { setPromptDrafts([...prompts]); setEditingPrompts(true); }}>Edit</button>}</div>
          {editingPrompts ? <div className="suggestion-editor">
            {promptDrafts.map((prompt, index) => <div key={index}><label>Suggestion {index + 1}<textarea rows={2} maxLength={1200} value={prompt} onChange={e => setPromptDrafts(rows => rows.map((row, i) => i === index ? e.target.value : row))} /></label><button type="button" className="secondary" onClick={() => setPromptDrafts(rows => rows.filter((_, i) => i !== index))}>Remove suggestion {index + 1}</button></div>)}
            <div className="discovery-header-controls"><button type="button" className="secondary" disabled={promptDrafts.length >= 30} onClick={() => setPromptDrafts(rows => [...rows, ""])}>Add suggestion</button><button type="button" className="secondary" onClick={() => { const next = promptDrafts.map(p => p.trim()).filter(Boolean); try { localStorage.setItem("talentor.discovery.prompts", JSON.stringify(next)); setPrompts(next); setEditingPrompts(false); } catch { setError("Suggestions could not be saved in this browser."); } }}>Save suggestions</button><button type="button" className="secondary" onClick={() => setEditingPrompts(false)}>Cancel</button></div>
            <p className="muted">Saved in this browser.</p>
          </div> : <div className="discovery-chat-examples">{prompts.map((prompt, index) => <button type="button" className="secondary" key={index} onClick={() => { setMessage(prompt); setMode("chat"); }}>{prompt}</button>)}{!prompts.length && <p>No suggestions yet. Choose Edit suggestions to add one.</p>}</div>}
        </section>}

        {mode === "chat" && <form
          className="discovery-composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label className="sr-only" htmlFor="discovery-prompt">
            Describe the jobs to search for
          </label>
          <textarea
            id="discovery-prompt"
            rows={2}
            maxLength={1200}
            value={message}
            disabled={sending || !!active}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Find 10 accounting jobs in Singapore…"
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="discovery-composer-footer">
            <span>
              {active
                ? statusLabel[active.status]
                : "Search instructions only · Up to 50 jobs per request"}
            </span>
            {active ? (
              <button
                className="discovery-stop"
                type="button"
                onClick={() => {
                  void api(`/discovery/chat/${active.id}/cancel`, "POST", {})
                    .then(load)
                    .catch((e) => setError(e.message));
                }}
              >
                <Stop size={15} /> Stop search
              </button>
            ) : (
              <button
                className="discovery-send"
                type="submit"
                aria-label="Send job search"
                disabled={!message.trim() || sending || !loaded}
              >
                {sending ? (
                  <CircleNotch size={18} className="chat-spinner" />
                ) : (
                  <ArrowUp size={19} />
                )}
              </button>
            )}
          </div>
        </form>}
        <p className="discovery-chat-note">
          Source APIs may use prepaid credits. The assistant uses configured
          providers, keeps source evidence and saves jobs for human review.
        </p>
      </section>
      <section
        className="discovery-api-section"
        aria-labelledby="api-console-title"
      >
        <div className="discovery-api-heading">
          <div>
            <h2 id="api-console-title">API activity</h2>
            <p>
              Request JSON, response previews and progress for{" "}
              {current ? "the selected search" : "your next search"}.
            </p>
          </div>
          <span>
            {capabilities.filter((c) => c.ready).length} job source
            {capabilities.filter((c) => c.ready).length === 1 ? "" : "s"} ready
          </span>
        </div>
        <div className="discovery-console-grid">
          {providers.map((provider) => {
            const entries = events.filter((e) => e.provider === provider);
            const last = entries.at(-1);
            return (
              <section
                key={provider}
                className={"discovery-terminal" + (provider === "system" ? " discovery-worker-terminal" : "")}
                aria-label={`${names[provider] || provider} API console`}
              >
                <header>
                  <div>
                    <TerminalWindow size={17} />
                    <h3>{names[provider] || provider}</h3>
                  </div>
                  <span>
                    {last?.kind === "error"
                      ? "Error"
                      : entries.length
                        ? "Request activity"
                        : "Waiting"}
                  </span>
                </header>
                <div className="discovery-terminal-body">
                  {!entries.length ? (
                    <p className="terminal-empty">
                      {current
                        ? "No API request recorded yet."
                        : "Requests will appear when you start a search."}
                    </p>
                  ) : (
                    entries.map((entry) => (
                      <div
                        key={entry.id}
                        className={`terminal-entry ${entry.kind}`}
                      >
                        <div className="terminal-entry-line">
                          <time dateTime={entry.created_at}>
                            {new Date(entry.created_at).toLocaleTimeString()}
                          </time>
                          <strong>{entry.kind.toUpperCase()}</strong>
                          {entry.kind === "response" && <span>Preview</span>}
                        </div>
                        <pre>{JSON.stringify(entry.payload, null, 2)}</pre>
                      </div>
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </section>
      </>
      )}
    </div>
  );
}



