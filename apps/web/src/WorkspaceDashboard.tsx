import { useEffect, useState } from "react";
import { Briefcase, CheckCircle, Clock, UsersThree } from "@phosphor-icons/react";
import { api } from "./api";
import { mergePlacementRecords } from "./agent-placements";
import { ActivityChart, DashboardMetrics } from "./DiscoveryDashboard";

type DashboardRecord = {
  id?: string;
  kind: string;
  created_at?: string;
  data: Record<string, any>;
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

export function WorkspaceDashboard({
  workflow,
  records,
}: {
  workflow: "match" | "candidates";
  records: DashboardRecord[];
}) {
  const isMatch = workflow === "match";
  const [apiLeadCount, setApiLeadCount] = useState(0);

  useEffect(() => {
    if (isMatch) return;
    let active = true;
    void api("/talent-sourcing")
      .then((result) => {
        if (!active) return;
        const list = Array.isArray(result?.candidates) ? result.candidates : [];
        const unique = new Set(list.map((c: any) => c?.source_id).filter(Boolean));
        setApiLeadCount(unique.size);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [isMatch]);

  const talentPitchCount = (() => {
    try {
      const raw = JSON.parse(localStorage.getItem("talentor.talent.pitchCandidates.v2") || "[]");
      return Array.isArray(raw) ? raw.length : 0;
    } catch {
      return 0;
    }
  })();

  const confirmed = records.filter(
    (record) => record.kind === "job" && record.data.vacancyConfirmed === true,
  ).length;
  const candidates = records.filter((record) => record.kind === "candidate");
  const resumes = records.filter((record) => record.kind === "resume");
  const matches = records.filter((record) => record.kind === "match");
  const placements = mergePlacementRecords(
    records.map((r, i) => ({ id: r.id ?? String(i), ...r })),
  );
  const talentLeadsCount = apiLeadCount + candidates.length;
  const metrics = isMatch
    ? [
        { label: "Jobs", detail: "Client-confirmed vacancies", value: confirmed, Icon: CheckCircle },
        { label: "Talent", detail: "Saved candidate profiles", value: candidates.length, Icon: UsersThree },
        { label: "Placements", detail: "Recorded placements", value: placements.length, Icon: Briefcase },
      ]
    : [
        { label: "Leads", detail: "Sourced & saved candidate leads", value: talentLeadsCount, Icon: UsersThree },
        { label: "Pitch", detail: "Awaiting candidate outreach", value: talentPitchCount, Icon: Clock },
        { label: "Talent", detail: "Saved candidate profiles", value: candidates.length, Icon: CheckCircle },
      ];
  const charts = isMatch
    ? [
        { id: "saved-matches", title: "Match suggestions saved", description: "Saved suggestions by the date they were recorded.", records: matches, label: "saved matches" },
        { id: "recorded-placements", title: "Placements recorded", description: "Placement records by the date they were created.", records: placements, label: "placements" },
      ]
    : [
        { id: "candidate-intake", title: "Candidates added", description: "Saved candidate profiles by the date they were created.", records: candidates, label: "candidates" },
        { id: "resumes-saved", title: "Résumés saved", description: "Workspace résumé records by the date they were created.", records: resumes, label: "résumés" },
      ];
  const today = new Date();

  const pipelineTitle = isMatch ? "Match pipeline" : "Talent pipeline";
  const pipelineStages = isMatch
    ? { Jobs: confirmed, Talent: candidates.length, Placements: placements.length }
    : { Leads: talentLeadsCount, Pitch: talentPitchCount, Talent: candidates.length };
  const pipelineMax = Math.max(1, Object.values(pipelineStages).reduce((sum, n) => sum + n, 0));

  return (
    <div className="dashboard-charts workspace-dashboard-charts">
      <DashboardMetrics metrics={metrics} label={isMatch ? "Matching pipeline" : "Candidate intake"} />
      <section className="panel vacancy-overview" aria-label={pipelineTitle}>
        <div className="vacancy-heading">
          <h2>{pipelineTitle}</h2>
        </div>
        <div className="vacancy-stages">
          {Object.entries(pipelineStages).map(([stage, count]) => (
            <div key={stage} className="workflow-meter">
              <span>{stage}</span>
              <strong>{count}</strong>
              <meter min={0} max={pipelineMax} value={count} aria-label={stage} />
            </div>
          ))}
        </div>
      </section>
      {charts.map(({ id, title, description, records, label }, index) => (
        <ActivityChart
          key={id}
          id={id}
          title={title}
          description={description}
          points={recentRecordCounts(records, today)}
          valueLabel={label}
          color={index === 0 ? "#17191c" : "#507bd0"}
        />
      ))}
    </div>
  );
}
