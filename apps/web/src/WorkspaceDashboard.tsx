import type { ReactNode } from "react";
import { Briefcase, CheckCircle, FileText, MagnifyingGlass, UsersThree } from "@phosphor-icons/react";
import { ActivityChart, DashboardMetrics } from "./DiscoveryDashboard";

type DashboardRecord = {
  kind: string;
  created_at?: string;
  data: { vacancyConfirmed?: boolean };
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
  resumeStatus,
}: {
  workflow: "match" | "candidates";
  records: DashboardRecord[];
  onNavigate: (page: string) => void;
  resumeStatus?: ReactNode;
}) {
  const confirmed = records.filter(
    (record) => record.kind === "job" && record.data.vacancyConfirmed === true,
  ).length;
  const candidates = records.filter((record) => record.kind === "candidate");
  const resumes = records.filter((record) => record.kind === "resume");
  const matches = records.filter((record) => record.kind === "match");
  const placements = records.filter((record) => record.kind === "placement");
  const isMatch = workflow === "match";
  const metrics = isMatch
    ? [
        { label: "Confirmed jobs", detail: "Client-confirmed vacancies", value: confirmed, Icon: CheckCircle, onOpen: () => onNavigate("Confirmed jobs") },
        { label: "Candidates", detail: "Saved candidate profiles", value: candidates.length, Icon: UsersThree, onOpen: () => onNavigate("Candidates") },
        { label: import.meta.env.DEV ? "Manual Match" : "Suggested matches", detail: "Saved suggestions", value: matches.length, Icon: MagnifyingGlass, onOpen: () => onNavigate("Suggested matches") },
        { label: "Placements", detail: "Recorded placements", value: placements.length, Icon: Briefcase, onOpen: () => onNavigate("Placements") },
      ]
    : [
        { label: "Candidates", detail: "Saved candidate profiles", value: candidates.length, Icon: UsersThree, onOpen: () => onNavigate("Candidates") },
        { label: "Saved résumés", detail: "Saved in the workspace", value: resumes.length, Icon: FileText },
        { label: "Job posts", detail: "Confirmed jobs available in the editor", value: confirmed, Icon: Briefcase, onOpen: () => onNavigate("Job posts") },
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

  return (
    <div className="dashboard-charts">
      <DashboardMetrics metrics={metrics} label={isMatch ? "Matching pipeline" : "Candidate intake"} />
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
      {resumeStatus && <div className="dashboard-index-status">{resumeStatus}</div>}
    </div>
  );
}
