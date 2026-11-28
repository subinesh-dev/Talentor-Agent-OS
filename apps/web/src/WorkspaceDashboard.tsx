import { devFeatures } from "./dev-features";
import { useEffect, useState } from "react";
import { Briefcase, CheckCircle, FileText, UsersThree } from "@phosphor-icons/react";
import { AgentAvatar, PersonInitialsAvatar } from "./AgentAvatar";
import { api } from "./api";
import { mergePlacementRecords } from "./agent-placements";
import { ActivityChart, DashboardMetrics } from "./DiscoveryDashboard";

type DashboardRecord = {
  id?: string;
  kind: string;
  created_at?: string;
  data: Record<string, any>;
};

type IntakeActivity = {
  status: "working" | "idle" | "failed";
  task?: string;
};

function recentRecordCounts(records: DashboardRecord[], now: Date) {
  const days = new Map<string, number>();
  for (let offset = 13; offset >= 0; offset--) {
    const date = new Date(now);
    date.setUTCDate(date.getUTCDate() - offset);
    days.set(date.toISOString().slice(0, 10), 0);
  }
  for (const record of records) {
    const timestamp = Date.parse(record.created_at ?? "");
    if (!Number.isFinite(timestamp)) continue;
    const day = new Date(timestamp).toISOString().slice(0, 10);
    const count = days.get(day);
    if (count !== undefined) days.set(day, count + 1);
  }
  return Array.from(days, ([day, value]) => ({ day, value }));
}

function formatMatchDelay(seconds: number) {
  const minutes = Math.max(0, Math.round(seconds / 60));
  if (minutes < 60) return minutes + " min";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h " + minutes % 60 + "m";
  return Math.floor(hours / 24) + "d " + hours % 24 + "h";
}

export function WorkspaceDashboard({
  workflow,
  records,
}: {
  workflow: "match" | "candidates";
  records: DashboardRecord[];
}) {
  const [intakeActivity, setIntakeActivity] = useState<IntakeActivity | null>(null);
  const isMatch = workflow === "match";
  const [matchOverview, setMatchOverview] = useState<Array<{
    id: string; title: string; company: string; needsReview: number; shortlisted: number;
    contacted: number; interview: number; secondsSinceConfirmation: number | null;
  }>>();
  useEffect(() => {
    if (!isMatch || !devFeatures) return;
    let active = true;
    void api("/match/overview").then((result) => {
      if (active && Array.isArray(result?.jobs)) setMatchOverview(result.jobs);
    }).catch(() => { if (active) setMatchOverview(undefined); });
    return () => { active = false; };
  }, [isMatch, records]);

  useEffect(() => {
    if (isMatch || !devFeatures) return;
    let active = true;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const snapshot = await api("/agent-office/activity");
        const intake = snapshot?.agents?.intake;
        if (active) {
          setIntakeActivity(intake ?? { status: "idle" });
        }
      } catch {
        if (active) setIntakeActivity(null);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 12000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isMatch]);

  const confirmed = records.filter(
    (record) => record.kind === "job" && record.data.vacancyConfirmed === true,
  ).length;
  const candidates = records.filter((record) => record.kind === "candidate");
  const resumes = records.filter((record) => record.kind === "resume");
  const matches = records.filter((record) => record.kind === "match");
  const placements = mergePlacementRecords(
    records.map((r, i) => ({ id: r.id ?? String(i), ...r })),
  );
  const metrics = isMatch
    ? [
        { label: "Confirmed jobs", detail: "Client-confirmed vacancies", value: confirmed, Icon: CheckCircle },
        { label: "Candidates", detail: "Saved candidate profiles", value: candidates.length, Icon: UsersThree },
        { label: "Placements", detail: "Recorded placements", value: placements.length, Icon: Briefcase },
      ]
    : [
        { label: "Candidates", detail: "Saved candidate profiles", value: candidates.length, Icon: UsersThree },
        { label: "Saved résumés", detail: "Saved in the workspace", value: resumes.length, Icon: FileText },
        { label: "Job posts", detail: "Confirmed jobs available in the editor", value: confirmed, Icon: Briefcase },
      ];
  const intakeStatusLabel =
    intakeActivity?.status === "working"
      ? "Working"
      : intakeActivity?.status === "failed"
        ? "Last run failed"
        : intakeActivity?.status === "idle"
          ? "Idle"
          : "Intake agent";

  const intakeBadge = (
    <div
      className={"intake-chart-badge" + (intakeActivity?.status === "working" ? " is-working" : "")}
      title={intakeActivity?.task || "Candidate Intake"}
    >
      <AgentAvatar agent="intake" size={30} />
      <div className="intake-chart-badge-copy">
        <span className="intake-chart-badge-status" data-status={intakeActivity?.status}>
          {intakeActivity?.status === "working" && (
            <span className="intake-status-pulse" aria-hidden="true" />
          )}
          {intakeStatusLabel}
        </span>
        <strong>Candidate Intake</strong>
      </div>
    </div>
  );

  const charts = isMatch
    ? [
        { id: "saved-matches", title: "Match suggestions saved", description: "Saved suggestions by the date they were recorded.", records: matches, label: "saved matches" },
        { id: "recorded-placements", title: "Placements recorded", description: "Placement records by the date they were created.", records: placements, label: "placements" },
      ]
    : [
        { id: "candidate-intake", title: "Candidates added", description: "Saved candidate profiles by the date they were created.", records: candidates, label: "candidates", headerBadge: intakeBadge },
        { id: "resumes-saved", title: "Résumés saved", description: "Workspace résumé records by the date they were created.", records: resumes, label: "résumés" },
      ];
  const today = new Date();

  return (
    <div className="dashboard-charts workspace-dashboard-charts">
      <DashboardMetrics metrics={metrics} label={isMatch ? "Matching pipeline" : "Candidate intake"} />
      {charts.map(({ id, title, description, records, label, headerBadge }, index) => (
        <ActivityChart
          key={id}
          id={id}
          title={title}
          description={description}
          points={recentRecordCounts(records, today)}
          valueLabel={label}
          color={index === 0 ? "#17191c" : "#507bd0"}
          headerBadge={headerBadge}
        />
      ))}
      {devFeatures && isMatch && matchOverview && (
        <section className="panel dashboard-match-overview" aria-label="Match pipeline by job">
          <header className="match-pipeline-heading">
            <h2>Match pipeline by job</h2>
            <span className="muted">{matchOverview.reduce((total, job) => total + job.needsReview, 0)} awaiting review</span>
          </header>
          <ul>{matchOverview.map(job => <li key={job.id}>
            <div className="match-pipeline-identity">
              <strong>{job.title}</strong>
              <small>{job.company}</small>
            </div>
            <dl>
              <div><dt>Need review</dt><dd>{job.needsReview}</dd></div>
              <div><dt>Shortlisted</dt><dd>{job.shortlisted}</dd></div>
              {job.contacted > 0 && <div><dt>Contacted</dt><dd>{job.contacted}</dd></div>}
              {job.interview > 0 && <div><dt>Interview</dt><dd>{job.interview}</dd></div>}
              {job.secondsSinceConfirmation !== null && (
                <div><dt>To latest match</dt><dd>{formatMatchDelay(job.secondsSinceConfirmation)}</dd></div>
              )}
            </dl>
          </li>)}</ul>
          {matchOverview.length === 0 && <p className="muted">No confirmed jobs in the match pipeline yet.</p>}
        </section>
      )}
      {devFeatures && !isMatch && (
        <div className="talent-library-overview"><section className="panel dashboard-insight" aria-label="Recently added">
          <h2>Recently added</h2>
          <ul>{[...candidates].filter((candidate) => candidate.created_at)
            .sort((a,b) => Date.parse(b.created_at!) - Date.parse(a.created_at!)).slice(0,5)
            .map((candidate) => <li key={candidate.id}><PersonInitialsAvatar name={candidate.data.name || "Name unavailable"} /><div><strong>{candidate.data.name || "Name unavailable"}</strong>{candidate.data.title && <small>{candidate.data.title}</small>}</div></li>)}</ul>
          </section><section className="panel dashboard-insight" aria-label="Common documented skills"><h2>Common documented skills</h2>
          <ul>{Object.entries(candidates.reduce<Record<string, number>>((counts, candidate) => {
            const skills = Array.isArray(candidate.data.skills) ? candidate.data.skills
              : typeof candidate.data.skills === "string" ? candidate.data.skills.split(/[,;|]/) : [];
            for (const key of new Set(skills.filter((skill: unknown): skill is string => typeof skill === "string")
              .map((skill: string) => skill.trim().toLowerCase()).filter(Boolean))) counts[key] = (counts[key] ?? 0) + 1;
            return counts;
          }, Object.create(null))).sort((a,b) => b[1] - a[1]).slice(0,6).map(([skill,count]) => (
            <li key={skill} className="workflow-meter"><span>{skill}</span><strong>{count}</strong><meter min={0} max={Math.max(1,candidates.length)} value={count} aria-label={skill + " profiles"} /></li>
          ))}</ul>
        </section></div>
      )}
    </div>
  );
}
