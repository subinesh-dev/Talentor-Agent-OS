import { useEffect, useState } from "react";
import { api } from "./api";
import { Briefcase, Clock, CheckCircle } from "@phosphor-icons/react";
import "./dashboard-charts.css";

type Day = {day: string; jobs: number; requests: number | null};
export type Metrics = {days: Day[]; trackingSince: string; timezone: string; counts: {discovered: number; pending: number; confirmed: number}};
export function isMetrics(result: any): result is Metrics {
  return !!result && Array.isArray(result.days) && typeof result.trackingSince === "string" && !!result.counts && [result.counts.discovered,result.counts.pending,result.counts.confirmed].every(Number.isFinite);
}

function ActivityChart({title, description, days, field, color}: {
  title: string; description: string; days: Day[]; field: "jobs" | "requests"; color: string;
}) {
  const values = days.map(day => day[field]);
  const max = Math.max(2, ...values.map(value => value ?? 0));
  const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const width = 700, left = 38, top = 18, bottom = 172, plotWidth = 642;
  const chartLabel = `${title}: ${total} recorded over the past 14 UTC days. ${description}${field === "requests" ? " Days before tracking began are unavailable." : ""}`;
  return <section className="panel chart-panel" aria-labelledby={`${field}-chart-title`}>
    <div className="chart-heading"><div><p className="chart-kicker">LAST 14 DAYS · UTC</p><h2 id={`${field}-chart-title`}>{title}</h2><p>{description}</p></div><div className="chart-total"><strong>{total.toLocaleString()}</strong><span>{field === "requests" ? "Recorded in period" : "Total in period"}</span></div></div>
    <div className="chart-scroll"><svg className="activity-chart" viewBox={`0 0 ${width} 215`} role="img" aria-label={chartLabel}>
      {[0, .5, 1].map(fraction => { const y = bottom - fraction * (bottom - top); return <g key={fraction}><line x1={left} x2={left + plotWidth} y1={y} y2={y} className="chart-gridline"/><text x={left - 8} y={y + 4} textAnchor="end" className="chart-axis">{Math.round(max * fraction)}</text></g>; })}
      {days.map((day, i) => { const value = day[field]; const slot = plotWidth / days.length; const x = left + i * slot + slot * .17; const height = value === null ? 0 : value / max * (bottom - top); return <g key={day.day}>
        {value === null ? <line x1={x} x2={x + slot * .66} y1={bottom} y2={bottom} className="chart-unavailable"><title>{day.day}: request tracking was not yet active</title></line> : <rect x={x} y={bottom - height} width={slot * .66} height={height} rx="4" fill={color}><title>{day.day}: {value} {field === "jobs" ? "new jobs" : "source requests"}</title></rect>}
        {(i === 0 || i === days.length - 1 || i % 3 === 0) && <text x={x + slot * .33} y="196" textAnchor="middle" className="chart-axis">{day.day.slice(5)}</text>}
      </g>})}
    </svg></div>
    <div className="sr-only"><table><caption>{title}, daily counts in UTC</caption><thead><tr><th>Date</th><th>Count</th></tr></thead><tbody>{days.map(day => <tr key={day.day}><td>{day.day}</td><td>{day[field] === null ? "Not tracked" : day[field]}</td></tr>)}</tbody></table></div>
  </section>;
}

export function DiscoveryDashboard({initialMetrics}: {initialMetrics?: Metrics | null}) {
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
  return <div className="dashboard-charts">
    {error && <p className="error" role="alert">{error}</p>}
    <div className="job-counts" aria-label="Job counts">
      {([
        {label:"Discovered jobs", value:metrics.counts.discovered, detail:"Fetched jobs for review", Icon:Briefcase},
        {label:"In verification", value:metrics.counts.pending, detail:"Awaiting client confirmation", Icon:Clock},
        {label:"Confirmed jobs", value:metrics.counts.confirmed, detail:"Vacancy confirmed", Icon:CheckCircle},
      ]).map(({label,value,detail,Icon}) => <section className="metric job-count" key={label}><div><span>{label}</span><Icon size={21} aria-hidden="true" /></div><strong>{value.toLocaleString()}</strong><small>{detail}</small></section>)}
    </div>
    <ActivityChart title="Mindcase jobs" description="Current saved jobs found in this period, across all stages. Deleted and rejected jobs are excluded." days={metrics.days} field="jobs" color="#17191c" />
    <ActivityChart title="Mindcase API requests" description="Recorded HTTP requests to Mindcase, including result checks and failed attempts. These are not billable run counts." days={metrics.days} field="requests" color="#507bd0" />
  </div>;
}
