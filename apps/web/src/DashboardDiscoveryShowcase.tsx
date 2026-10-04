import { useEffect, useState } from "react";
import {
  Broadcast,
  Compass,
  Pause,
  WarningCircle,
  ArrowRight,
  ArrowsClockwise,
} from "@phosphor-icons/react";

type Props = {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  go: (page: string) => void;
};

export function DashboardDiscoveryShowcase({ api, go }: Props) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    let refreshing = false;

    const fetchDiscovery = async () => {
      if (refreshing) return;
      refreshing = true;
      try {
        const d = await api("/discovery?statusOnly=true");
        if (active && d?.monitor) {
          setData(d);
          setLoading(false);
        }
      } catch {
        // Keep prior state during brief network hiccups
      } finally {
        refreshing = false;
      }
    };

    void fetchDiscovery();
    const timer = setInterval(() => {
      if (!document.hidden) void fetchDiscovery();
    }, 5000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api]);

  const monitor = data?.monitor;
  const sources = data?.sources || [];
  const counts = data?.counts || [];
  const pendingCount =
    counts.find((c: any) => c.status === "pending")?.count || 0;
  const workerOnline = !!data?.workerOnline;

  const activeSource = sources.find(
    (s: any) => s.lease_until && new Date(s.lease_until).getTime() > Date.now(),
  );
  const live = !!activeSource && workerOnline;

  const enabledSources = sources.filter((s: any) => s.enabled);
  const nextSource = [...enabledSources].sort(
    (a: any, b: any) =>
      new Date(a.next_run_at).getTime() - new Date(b.next_run_at).getTime(),
  )[0];

  const formatCountdown = (dateStr?: string) => {
    if (!dateStr) return "soon";
    const diffMs = new Date(dateStr).getTime() - Date.now();
    if (diffMs <= 0) return "due now";
    const totalMinutes = Math.max(1, Math.round(diffMs / 60000));
    if (totalMinutes < 60) return `in ${totalMinutes}m`;
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return mins > 0 ? `in ${hours}h ${mins}m` : `in ${hours}h`;
  };

  let statusClass = "scheduled";
  let badgeText = "On schedule";
  let title = "Singapore job discovery";
  let detail = "Monitoring public employer boards for verified Singapore vacancies";
  let btnText = "Open Job Discovery";
  let IconComponent = Compass;

  if (loading && !data) {
    statusClass = "loading";
    badgeText = "Connecting…";
    title = "Singapore job discovery agent";
    detail = "Loading employer board schedule and scanner telemetry…";
  } else if (!monitor?.enabled) {
    statusClass = "paused";
    badgeText = "Schedule paused";
    IconComponent = Pause;
    title = "Singapore job discovery is paused";
    detail = `${enabledSources.length} employer board${enabledSources.length === 1 ? "" : "s"} configured · ${pendingCount} discovered ${pendingCount === 1 ? "job" : "jobs"} awaiting review`;
    btnText = pendingCount > 0 ? `Review jobs (${pendingCount})` : "Configure & resume";
  } else if (!workerOnline) {
    statusClass = "offline";
    badgeText = "Worker standby";
    IconComponent = WarningCircle;
    title = "Discovery scanner awaiting background worker";
    detail = `${enabledSources.length} board${enabledSources.length === 1 ? "" : "s"} scheduled · Scans resume automatically when worker connects`;
    btnText = pendingCount > 0 ? `Review jobs (${pendingCount})` : "Check status";
  } else if (live) {
    statusClass = "active";
    badgeText = "Live scanning";
    IconComponent = Broadcast;
    title = `Scanning ${activeSource.company_name} (${activeSource.provider})`;
    detail = `${
      activeSource.scan_phase === "validating"
        ? "Filtering Singapore locations & deduplicating postings"
        : "Fetching published job vacancies via official board API"
    } · ${pendingCount} awaiting review`;
    btnText = pendingCount > 0 ? `Review jobs (${pendingCount})` : "View live scan";
  } else {
    statusClass = "scheduled";
    const interval = monitor?.interval_minutes || 60;
    const intervalLabel = interval < 60 ? `${interval}m` : `${interval / 60}h`;
    badgeText = `Scheduled · ${intervalLabel}`;
    IconComponent = Compass;

    if (nextSource) {
      title = `Next: ${nextSource.company_name} (${nextSource.provider}) · ${enabledSources.length} active board${enabledSources.length === 1 ? "" : "s"}`;
      detail = `Next scan ${formatCountdown(nextSource.next_run_at)} · ${pendingCount} discovered ${pendingCount === 1 ? "vacancy" : "vacancies"} awaiting human review`;
    } else {
      title = "Job discovery monitor active";
      detail = `${sources.length} board${sources.length === 1 ? "" : "s"} configured · ${pendingCount} discovered vacancies awaiting human review`;
    }
    btnText = pendingCount > 0 ? `Review jobs (${pendingCount})` : "Open Job Discovery";
  }

  return (
    <section
      className={`panel action-panel discovery-dashboard-card ${statusClass}`}
      aria-label="Current job discovery status"
    >
      <div className={`action-icon ${live ? "active-scanner" : ""}`}>
        {live ? (
          <Broadcast size={24} weight="bold" />
        ) : (
          <IconComponent size={24} weight="bold" />
        )}
      </div>
      <div className="discovery-dashboard-info">
        <div className="discovery-dashboard-eyebrow-row">
          <span className="eyebrow">JOB DISCOVERY AGENT</span>
          <span className={`discovery-badge ${statusClass}`}>
            <span className={`pulse-indicator ${live ? "active" : ""}`} />
            {badgeText}
          </span>
        </div>
        <h2>{title}</h2>
        <p>{detail}</p>
      </div>
      <button
        className="secondary discovery-dashboard-btn"
        onClick={() => go("Job Discovery")}
        aria-label={btnText}
      >
        <span>{btnText}</span> <ArrowRight size={18} />
      </button>
    </section>
  );
}
