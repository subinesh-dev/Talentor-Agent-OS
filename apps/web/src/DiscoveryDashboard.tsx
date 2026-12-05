import { useEffect, useState, type ReactNode } from "react";
import { api } from "./api";
import { Briefcase, Clock, CheckCircle } from "@phosphor-icons/react";
import "./dashboard-charts.css";

type Day = {day: string; jobs: number; requests: number | null};
export type Metrics = {sources?: {source: string; count: number}[]; days: Day[]; trackingSince: string; timezone: string; counts: {discovered: number; pending: number; confirmed: number}};
export function isMetrics(result: any): result is Metrics {
  return !!result && Array.isArray(result.days) && typeof result.trackingSince === "string" && !!result.counts && [result.counts.discovered,result.counts.pending,result.counts.confirmed].every(Number.isFinite);
}

type DashboardMetric = {
  label: string;
  value: number;
  detail: string;
  Icon: typeof Briefcase;
  onClick?: () => void;
};

export function DashboardMetrics({ metrics, label }: { metrics: DashboardMetric[]; label: string }) {
  return (
    <div className={"job-counts" + (metrics.length === 4 ? " job-counts-four" : "")} role="group" aria-label={label}>
      {metrics.map(({ label, value, detail, Icon, onClick }) => (
        <section
          className={"metric job-count" + (onClick ? " is-clickable" : "")}
          key={label}
          role={onClick ? "button" : undefined}
          tabIndex={onClick ? 0 : undefined}
          onClick={onClick}
          onKeyDown={onClick ? (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onClick();
            }
          } : undefined}
        >
          <div>
            <span>{label}</span>
            <Icon size={21} aria-hidden="true" />
          </div>
          <strong>{value.toLocaleString()}</strong>
          <small>{detail}</small>
        </section>
      ))}
    </div>
  );
}

export function ActivityChart({
  id, title, description, points, valueLabel, color, unavailableMessage, headerBadge,
}: {
  id: string; title: string; description: string; points: { day: string; value: number | null }[];
  valueLabel: string; color: string; unavailableMessage?: string; headerBadge?: ReactNode;
}) {
  const values = points.map(({ value }) => value);
  const max = Math.max(2, ...values.map(value => value ?? 0));
  const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const width = 700, left = 38, top = 18, bottom = 172, plotWidth = 642;
  const chartLabel = `${title}: ${total} recorded over the past 14 UTC days. ${description}${unavailableMessage ? " " + unavailableMessage : ""}`;
  return <section className="panel chart-panel" aria-labelledby={`${id}-chart-title`}>
    <div className="chart-heading">
      <div><p className="chart-kicker">LAST 14 DAYS · UTC</p><h2 id={`${id}-chart-title`}>{title}</h2><p>{description}</p></div>
      <div className="chart-heading-end">
        {headerBadge}
        <div className="chart-total"><strong>{total.toLocaleString()}</strong><span>Total in period</span></div>
      </div>
    </div>
    <div className="chart-scroll"><svg className="activity-chart" viewBox={`0 0 ${width} 215`} role="img" aria-label={chartLabel}>
      {[0, .5, 1].map(fraction => { const y = bottom - fraction * (bottom - top); return <g key={fraction}><line x1={left} x2={left + plotWidth} y1={y} y2={y} className="chart-gridline"/><text x={left - 8} y={y + 4} textAnchor="end" className="chart-axis">{Math.round(max * fraction)}</text></g>; })}
      {points.map(({day, value}, i) => { const slot = plotWidth / points.length; const x = left + i * slot + slot * .17; const height = value === null ? 0 : value / max * (bottom - top); return <g key={day}>
        {value === null ? <line x1={x} x2={x + slot * .66} y1={bottom} y2={bottom} className="chart-unavailable"><title>{day}: Not tracked</title></line> : <rect x={x} y={bottom - height} width={slot * .66} height={height} rx="4" fill={color}><title>{day}: {value} {valueLabel}</title></rect>}
        {(i === 0 || i === points.length - 1 || i % 3 === 0) && <text x={x + slot * .33} y="196" textAnchor="middle" className="chart-axis">{day.slice(5)}</text>}
      </g>})}
    </svg></div>
    <div className="sr-only"><table><caption>{title}, daily counts in UTC</caption><thead><tr><th>Date</th><th>Count</th></tr></thead><tbody>{points.map(({day, value}) => <tr key={day}><th>{day}</th><td>{value ?? "Not tracked"}</td></tr>)}</tbody></table></div>
  </section>;
}

export function DiscoveryDashboard({
  initialMetrics,
  onNavigate,
}: {
  initialMetrics?: Metrics | null;
  onNavigate?: (stage: "Leads" | "Pitch" | "Jobs") => void;
}) {
  const [metrics, setMetrics] = useState<Metrics | null>(initialMetrics ?? null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const refresh = async () => { try { const result = await api("/discovery/metrics"); if (!isMetrics(result)) throw new Error("Invalid metrics"); if (active) { setMetrics(result); setError(""); } } catch { if (active) setError("Could not load discovery activity. Check the backend connection."); } };
    void refresh();
    const timer = setInterval(() => { if (!document.hidden) void refresh(); }, 30000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  if (!metrics) return <section className="panel" role={error ? "alert" : "status"}>{error || "Loading discovery activity…"}</section>;
  const totalJobs = metrics.counts.discovered + metrics.counts.pending + metrics.counts.confirmed;
  return <div className="dashboard-charts jobs-dashboard-charts">
    {error && <p className="error" role="alert">{error}</p>}
    <DashboardMetrics label="Job counts" metrics={[
        {label:"Leads", value:totalJobs, detail:"Saved jobs across all stages", Icon:Briefcase, onClick: onNavigate ? () => onNavigate("Leads") : undefined},
        {label:"Pitch", value:metrics.counts.pending, detail:"Awaiting client confirmation", Icon:Clock, onClick: onNavigate ? () => onNavigate("Pitch") : undefined},
        {label:"Jobs", value:metrics.counts.confirmed, detail:"Vacancy confirmed", Icon:CheckCircle, onClick: onNavigate ? () => onNavigate("Jobs") : undefined},
      ]} />
    <section className="panel vacancy-overview" aria-label="Vacancy pipeline">
      <div className="vacancy-heading"><h2>Vacancy pipeline</h2>
      {metrics.sources?.length ? <ul aria-label="Job source breakdown">{metrics.sources.map(({source,count}) => <li key={source}>{source} · {count}</li>)}</ul> : null}
      </div><div className="vacancy-stages">{Object.entries({ Leads: totalJobs, Pitch: metrics.counts.pending, Jobs: metrics.counts.confirmed })
        .map(([stage, count]) => <div key={stage} className="workflow-meter"><span>{stage}</span><strong>{count}</strong><meter min={0} max={Math.max(1,totalJobs)} value={count} aria-label={stage} /></div>)}</div>
    </section>
    <ActivityChart id="jobs" valueLabel="new jobs" title="Jobs added" description="Current saved jobs found in this period, across all stages. Deleted and rejected jobs are excluded." points={metrics.days.map(({day, jobs}) => ({day, value: jobs}))} color="#17191c" />
  </div>;
}
