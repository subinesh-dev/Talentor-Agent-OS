import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Stop,
  TerminalWindow,
  ChatCircleText,
  CircleNotch,
  ArrowRight,
} from "@phosphor-icons/react";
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
type Props = {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  saved: () => Promise<void>;
};
const working = (status: string) =>
  ["queued", "planning", "running", "waiting"].includes(status);
const names: Record<string, string> = {
  gemini: "Gemini",
  mindcase: "Mindcase",
  jsearch: "JSearch",
  serpapi: "SerpAPI",
  jooble: "Jooble",
  mantiks: "Mantiks",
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
export function DiscoveryChat({ api, saved }: Props) {
  const [runs, setRuns] = useState<Run[]>([]),
    [capabilities, setCapabilities] = useState<Capability[]>([]),
    [gemini, setGemini] = useState<{
      configured: boolean;
      model: string;
    } | null>(null);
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
    tail.current?.scrollIntoView({ block: "nearest" });
  }, [runs.length, runs.at(-1)?.reply]);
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
  const providers = [
    "gemini",
    ...new Set([
      ...(current?.plan?.searches?.map((s) => s.provider) || []),
      ...events.map((e) => e.provider).filter((p) => p !== "gemini"),
    ]),
  ];
  return (
    <div className="discovery-chat-page">
      <section
        className="discovery-conversation"
        aria-label="Job discovery assistant"
      >
        <div className="discovery-conversation-header">
          <div>
            <ChatCircleText size={21} />
            <h2>Let’s find your next opportunity.</h2>
          </div>
          <span
            className={
              gemini?.configured
                ? "chat-connection connected"
                : "chat-connection"
            }
          >
            {gemini?.configured ? "Gemini configured" : "Gemini setup required"}
          </span>
        </div>
        <div className="discovery-transcript" aria-label="Search conversation">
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
          {runs.map((run) => (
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
                      ? "Your request is saved. The search worker will pick it up shortly."
                      : "No response was saved.")}
                </p>
                <div className="discovery-turn-meta">
                  <span className={`chat-run-status ${run.status}`}>
                    {working(run.status) && (
                      <CircleNotch size={14} className="chat-spinner" />
                    )}
                    {statusLabel[run.status] || run.status}
                  </span>
                  <button
                    type="button"
                    aria-pressed={current?.id === run.id}
                    onClick={() => setSelected(run.id)}
                  >
                    Inspect requests <ArrowRight size={13} />
                  </button>
                </div>
              </div>
            </article>
          ))}
          <div ref={tail} />
        </div>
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
        <form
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
        </form>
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
                className="discovery-terminal"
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
    </div>
  );
}
