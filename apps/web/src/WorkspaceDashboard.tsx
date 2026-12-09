import { useEffect, useState } from "react";
import { CheckCircle, Clock, Robot, UsersThree } from "@phosphor-icons/react";
import { api } from "./api";
import { mergePlacementRecords } from "./agent-placements";
import { ActivityChart, DashboardMetrics } from "./DiscoveryDashboard";
import { hasJobContact } from "./job-page-labels";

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
  onNavigate,
}: {
  workflow: "match" | "candidates";
  records: DashboardRecord[];
  onNavigate?: (target: string) => void;
}) {
  const isMatch = workflow === "match";

  const confirmedJobs = records.filter(
    (record) =>
      record.kind === "job" &&
      hasJobContact(record.data) &&
      !record.data.removedByRecruiter &&
      !record.data.retiredDiscoveryProvider,
  );
  const confirmed = confirmedJobs.length;
  const confirmedJobKey = JSON.stringify(
    confirmedJobs.map((job) => job.id).filter((id): id is string => Boolean(id)),
  );
  const [rankedCount, setRankedCount] = useState(0);
  useEffect(() => {
    if (!isMatch) return;
    const ids: string[] = JSON.parse(confirmedJobKey);
    if (!ids.length) {
      setRankedCount(0);
      return;
    }
    let cancelled = false;
    void (async () => {
      let total = 0;
      for (let offset = 0; offset < ids.length && !cancelled; offset += 4) {
        const counts = await Promise.all(
          ids.slice(offset, offset + 4).map(async (id) => {
            try {
              const result = await api("/jobs/" + encodeURIComponent(id) + "/agent-match");
              const linkedIn = typeof result?.linkedInCount === "number" ? result.linkedInCount : 0;
              const matched =
                result?.report?.recommendedCount ??
                (Array.isArray(result?.report?.matches) ? result.report.matches.length : 0);
              const needsReview =
                result?.report?.needsReviewCount ??
                (Array.isArray(result?.report?.needsReview) ? result.report.needsReview.length : 0);
              return linkedIn + matched + needsReview;
            } catch {
              return 0;
            }
          }),
        );
        total += counts.reduce((sum, n) => sum + n, 0);
      }
      if (!cancelled) setRankedCount(total);
    })();
    return () => {
      cancelled = true;
    };
  }, [isMatch, confirmedJobKey]);
  const candidates = records.filter((record) => record.kind === "candidate");
  const resumes = records.filter((record) => record.kind === "resume");
  const matches = records.filter((record) => record.kind === "match");
  const placements = mergePlacementRecords(
    records.map((r, i) => ({ id: r.id ?? String(i), ...r })),
  );
  const isApiCandidate = (r: DashboardRecord) =>
    r.data?.source === "linkedin" || r.data?.source === "linkedin_api";
  const isMovedToTalent = (r: DashboardRecord) =>
    r.data?.workflowStage === "talent" || r.data?.movedToTalent === true;
  const isPitchedCandidate = (r: DashboardRecord) =>
    r.data?.workflowStage === "pitch";
  const talentLeadsCount = candidates.length;
  const talentPitchCount = candidates.filter(isPitchedCandidate).length;
  const talentSavedCount = candidates.filter(
    (r) => !isPitchedCandidate(r) && (!isApiCandidate(r) || isMovedToTalent(r)),
  ).length;
  const metrics = isMatch
    ? [
        { label: "Vacancies", detail: "Client-confirmed vacancies", value: confirmed, Icon: CheckCircle, onClick: onNavigate ? () => onNavigate("Confirmed jobs") : undefined },
        { label: "Talent", detail: "Saved candidate profiles", value: talentSavedCount, Icon: UsersThree, onClick: onNavigate ? () => onNavigate("Candidates") : undefined },
        { label: "Rank", detail: `${placements.length} selected to jobs`, value: rankedCount, Icon: Robot, onClick: onNavigate ? () => onNavigate("Agent’s Match") : undefined },
      ]
    : [
        { label: "Leads", detail: "Sourced candidate leads", value: talentLeadsCount, Icon: UsersThree, onClick: onNavigate ? () => onNavigate("leads") : undefined },
        { label: "Pitch", detail: "Awaiting candidate outreach", value: talentPitchCount, Icon: Clock, onClick: onNavigate ? () => onNavigate("pitch") : undefined },
        { label: "Talent", detail: "Saved candidate profiles", value: talentSavedCount, Icon: CheckCircle, onClick: onNavigate ? () => onNavigate("talent") : undefined },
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
    ? { Jobs: confirmed, Talent: talentSavedCount, Placements: placements.length }
    : { Leads: talentLeadsCount, Pitch: talentPitchCount, Talent: talentSavedCount };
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
