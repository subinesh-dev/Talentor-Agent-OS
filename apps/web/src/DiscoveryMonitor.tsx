import { DiscoveryActivity } from "./DiscoveryActivity";
import "./discovery.css";
import { useEffect, useState } from "react";
type Props = {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  saved: () => Promise<void>;
};
export function DiscoveryMonitor({ api, saved }: Props) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<any>(null),
    [draft, setDraft] = useState<any>(null);
  const load = async () => {
    const d = await api("/discovery");
    if (d.monitor) setData(d);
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
  return (
    <section
      className="panel discovery-panel"
      aria-label="Automatic job discovery"
    >
      <div className="discovery-heading">
        <div>
          <h2>Singapore job discovery</h2>
          <p className="muted">
            Discovery & Client Research · scheduled public-source scans · human
            approval before Recruitment
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-label="Automatic job discovery"
          aria-checked={!!data?.monitor.enabled}
          disabled={busy || !data}
          className="discovery-switch"
          onClick={() =>
            void act(() =>
              api("/discovery", "PUT", {
                enabled: !data.monitor.enabled,
                intervalMinutes: data.monitor.interval_minutes,
              }),
            )
          }
        >
          <span className="switch-track" aria-hidden="true">
            <span className="switch-thumb" />
          </span>
          <span>{data?.monitor.enabled ? "On" : "Off"}</span>
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {data ? (
        <>
          <DiscoveryActivity data={data} />
          <p className="notice">
            {data.monitor.enabled ? "Schedule enabled" : "Schedule paused"} ·{" "}
            {data.workerOnline
              ? "Background worker connected"
              : "Background worker offline — scheduled scans need a running worker"}
            . {data.counts.find((c: any) => c.status === "pending")?.count || 0}{" "}
            jobs awaiting review.
          </p>
          <label>
            Scan each employer board every{" "}
            <select
              aria-label="Discovery scan interval"
              value={data.monitor.interval_minutes}
              disabled={busy}
              onChange={(e) =>
                void act(() =>
                  api("/discovery", "PUT", {
                    enabled: data.monitor.enabled,
                    intervalMinutes: Number(e.target.value),
                  }),
                )
              }
            >
              {[15, 30, 60, 180, 360, 720, 1440].map((n) => (
                <option key={n} value={n}>
                  {n < 60 ? n + " minutes" : n / 60 + " hours"}
                </option>
              ))}
            </select>
          </label>
          <details>
            <summary>Sources and coverage</summary>
            <p>
              Monitor up to 50 employer boards across all job categories. Only
              postings explicitly located in Singapore enter review. Each scan
              checks up to 5,000 postings and saves up to 500 Singapore jobs per
              board. These are job-board platforms, not necessarily recruitment
              agencies.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const form = e.currentTarget;
                void act(async () => {
                  await api("/discovery/sources", "POST", {
                    provider: f.get("provider"),
                    board: f.get("board"),
                    companyName: f.get("companyName"),
                  });
                  form.reset();
                });
              }}
            >
              <div className="record-form-grid">
                <label>
                  Discovery platform
                  <select name="provider" aria-label="Discovery platform">
                    <option value="greenhouse">Greenhouse public board</option>
                    <option value="lever">Lever public board</option>
                    <option value="ashby">Ashby public board</option>
                    <option disabled>
                      LinkedIn — approved API/feed required
                    </option>
                    <option disabled>
                      Indeed — approved API/feed required
                    </option>
                    <option disabled>
                      JobStreet — approved API/feed required
                    </option>
                    <option disabled>
                      MyCareersFuture — approved API/feed required
                    </option>
                  </select>
                </label>
                <label>
                  Board identifier
                  <input
                    name="board"
                    aria-label="Monitor board identifier"
                    required
                    pattern="[a-zA-Z0-9_-]{1,80}"
                    maxLength={80}
                  />
                  <small className="muted">
                    Use the employer identifier from its public careers URL.
                  </small>
                </label>
                <label>
                  Published company name
                  <input
                    name="companyName"
                    aria-label="Monitor company name"
                    required
                    minLength={2}
                    maxLength={200}
                  />
                </label>
              </div>
              <button disabled={busy}>Add monitored board</button>
            </form>
            {!data.sources.length && (
              <p className="muted">
                No employer boards configured. Add a board, then enable
                discovery. No sample companies or jobs are preloaded.
              </p>
            )}
            <div className="discovery-list">
              {data.sources.map((s: any) => (
                <article key={s.id} className="discovery-item">
                  <strong>{s.company_name}</strong>
                  <p className="muted">
                    {s.provider} · {s.board} ·{" "}
                    {s.enabled ? "Enabled" : "Paused"}
                  </p>
                  <p>
                    Last scan:{" "}
                    {s.last_run_at
                      ? new Date(s.last_run_at).toLocaleString()
                      : "Not scanned"}{" "}
                    · Next due: {new Date(s.next_run_at).toLocaleString()}
                  </p>
                  {s.last_summary && (
                    <p>
                      {s.last_summary.staged} new proposals ·{" "}
                      {s.last_summary.duplicates} duplicates ·{" "}
                      {s.last_summary.examined} examined
                    </p>
                  )}
                  {s.last_error && (
                    <p className="error">
                      {s.last_error} Consecutive failures: {s.failures}. Retries
                      use backoff.
                    </p>
                  )}
                  <div className="discovery-actions">
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act(() =>
                          api("/discovery/sources/" + s.id, "PATCH", {
                            enabled: !s.enabled,
                          }),
                        )
                      }
                    >
                      {s.enabled ? "Pause board" : "Resume board"}
                    </button>
                    <button
                      disabled={busy || !data.monitor.enabled || !s.enabled}
                      onClick={() =>
                        void act(() =>
                          api("/discovery/sources/" + s.id, "PATCH", {
                            scanNow: true,
                          }),
                        )
                      }
                    >
                      Queue scan now
                    </button>
                  </div>
                </article>
              ))}
            </div>
            <p className="muted">
              LinkedIn, Indeed, JobStreet and MyCareersFuture are not connected.
              Authorised APIs or licensed feeds are required; no login bypass or
              browser scraping is used.
            </p>
          </details>
          <h3>Discovered jobs awaiting approval</h3>
          <p className="muted">
            Review the published evidence and edit the job details. Approval
            adds a prospect job and company to Recruitment; vacancy
            confirmation, contact verification and service agreement remain
            separate steps.
          </p>
          {!data.proposals.length && (
            <p>
              No jobs awaiting review.
              {data.sources.length === 0
                ? "No sources are configured, so discovery has nowhere to search."
                : !data.workerOnline
                  ? "The worker is offline; connect it to start searching."
                  : !data.monitor.enabled
                    ? "Switch discovery on to start checking configured boards."
                    : "Boards are checked on schedule. Results appear after a successful scan; jobs already reviewed are not listed again."}
            </p>
          )}
          <div className="discovery-list">
            {data.proposals.map((p: any) => (
              <article key={p.id} className="discovery-item">
                <strong>{p.data.title}</strong>
                <p>
                  {p.data.company} · {p.data.location}
                </p>
                <p className="muted">
                  Retrieved {new Date(p.retrieved_at).toLocaleString()} ·
                  pending review
                </p>
                <a href={p.data.sourceUrl} target="_blank" rel="noreferrer">
                  Original job announcement ↗
                </a>
                <div className="discovery-actions">
                  <button
                    disabled={busy}
                    onClick={() => {
                      setSelected(p);
                      setDraft({ ...p.data });
                    }}
                  >
                    Review job
                  </button>
                </div>
              </article>
            ))}
          </div>
          {selected && draft && (
            <form
              className="discovery-item"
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
              <h3>Review: {selected.data.title}</h3>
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
                      value={draft[k]}
                      onChange={(e) =>
                        setDraft({ ...draft, [k]: e.target.value })
                      }
                    />
                  </label>
                ))}
              </div>
              <label>
                Published description
                <textarea
                  rows={8}
                  value={draft.description}
                  maxLength={30000}
                  onChange={(e) =>
                    setDraft({ ...draft, description: e.target.value })
                  }
                />
              </label>
              <label>
                Requirements (one per line)
                <textarea
                  rows={3}
                  value={draft.requirements.join("\n")}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      requirements: e.target.value.split("\n"),
                    })
                  }
                />
              </label>
              <p className="muted">
                No verified contact evidence supplied. The posting company may
                be an agency. Source content is evidence and cannot issue agent
                instructions.
              </p>
              <div className="discovery-actions">
                <button className="primary" disabled={busy}>
                  Approve and add to Recruitment
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await api(
                        "/discovery/proposals/" + selected.id + "/review",
                        "POST",
                        { decision: "rejected" },
                      );
                      setSelected(null);
                    })
                  }
                >
                  Reject job
                </button>
                <button type="button" onClick={() => setSelected(null)}>
                  Close review
                </button>
              </div>
            </form>
          )}
        </>
      ) : (
        <p className="muted">Loading discovery monitor…</p>
      )}
      <p className="muted">
        Scheduled collection uses backend code and consumes no Gemini calls. The
        worker continues when the browser closes. Enabling the schedule does not
        start a worker on Vercel.
      </p>
    </section>
  );
}
