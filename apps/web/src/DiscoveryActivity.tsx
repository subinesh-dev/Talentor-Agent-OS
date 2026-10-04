type Source = {
  id: string;
  company_name: string;
  provider: string;
  board: string;
  enabled: boolean;
  lease_until?: string;
  scan_phase?: string;
  scan_started_at?: string;
  next_run_at: string;
  last_error?: string;
};
const time = (v?: string) => (v ? new Date(v).toLocaleString() : "Not yet");
export function DiscoveryActivity({ data }: { data: any }) {
  const sources: Source[] = data.sources || [];
  const active = sources.find(
    (s) => s.lease_until && new Date(s.lease_until).getTime() > Date.now(),
  );
  const live = !!active && !!data.workerOnline;
  const next = sources
    .filter((s) => s.enabled)
    .sort(
      (a, b) =>
        new Date(a.next_run_at).getTime() - new Date(b.next_run_at).getTime(),
    )[0];
  const recovering = sources.some(
    (s) => s.lease_until && new Date(s.lease_until).getTime() <= Date.now(),
  );
  const state = !data.monitor.enabled
    ? active
      ? "Pausing after the current request"
      : "Paused"
    : sources.length === 0
      ? "No sources configured"
      : !data.workerOnline
        ? "Waiting for a worker"
        : active
          ? "Searching now"
          : !next
            ? "Waiting for sources"
            : recovering
              ? "Recovering interrupted work"
              : next.last_error
                ? "Waiting to retry"
                : "Waiting for the next scan";
  const phase =
    active?.scan_phase === "validating"
      ? "Checking Singapore locations, validating fields and removing duplicates"
      : "Reading published job announcements";
  return (
    <section className="discovery-live" aria-label="Discovery agent activity">
      <div className="discovery-heading">
        <div>
          <p className="eyebrow">DISCOVERY & CLIENT RESEARCH</p>
          <h3>{state}</h3>
        </div>
        <span className="badge">
          {active && data.workerOnline ? "Active scan" : "Scheduled worker"}
        </span>
      </div>
      <div className="discovery-live-grid">
        <div>
          <small>Where it is searching</small>
          <strong>
            {active
              ? active.company_name
              : next
                ? "Next: " + next.company_name
                : "No employer board configured"}
          </strong>
          <p className="muted">
            {active
              ? active.provider + " · " + active.board
              : next
                ? next.provider + " · " + next.board
                : "Add a Greenhouse, Lever or Ashby board below."}
          </p>
        </div>
        <div>
          <small>What it is doing</small>
          <strong>
            {live
              ? phase
              : !data.monitor.enabled
                ? "Collection is switched off"
                : !data.workerOnline
                  ? "No scans can run until the worker connects"
                  : next?.last_error
                    ? "Backing off after a source error"
                    : "Waiting for a due board"}
          </strong>
          <p className="muted">
            {active
              ? "Scan started: " + time(active.scan_started_at)
              : next
                ? "Next board due: " + time(next.next_run_at)
                : "No search is running."}
          </p>
        </div>
        <div>
          <small>Human decision</small>
          <strong>
            {data.counts?.find((c: any) => c.status === "pending")?.count || 0}{" "}
            jobs awaiting review
          </strong>
          <p className="muted">
            No discovered job enters Recruitment until you approve it.
          </p>
        </div>
      </div>
      <p className="muted">
        Status refreshes every 5 seconds while this tab is open. Collection uses
        backend code; no Gemini model call is running during these scans.
      </p>
      <details>
        <summary>Recent discovery activity</summary>
        {data.activity?.length ? (
          <ol className="discovery-timeline">
            {data.activity.map((event: any) => (
              <li key={event.id}>
                <strong>
                  {(
                    {
                      "discovery.scan_started": "Scan started",
                      "discovery.scanned": "Scan completed",
                      "discovery.scan_failed": "Scan failed",
                      "discovery.approved": "Job approved",
                      "discovery.rejected": "Job rejected",
                      "discovery.configured": "Schedule updated",
                      "discovery.source_added": "Source added",
                      "discovery.starter_sources_added":
                        "Starter sources configured",
                      "discovery.source_changed": "Source updated",
                    } as Record<string, string>
                  )[event.action] || "Discovery activity"}
                  {event.company_name ? " · " + event.company_name : ""}
                </strong>
                <p>{event.detail}</p>
                <small>{time(event.created_at)}</small>
              </li>
            ))}
          </ol>
        ) : (
          <p className="muted">
            No discovery activity yet. Scan results and review decisions will
            appear here.
          </p>
        )}
      </details>
    </section>
  );
}
