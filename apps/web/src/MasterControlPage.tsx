import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Briefcase,
  Robot,
  SlidersHorizontal,
  UsersThree,
} from "@phosphor-icons/react";

type RecordRow = {
  id: string;
  kind: string;
  data: Record<string, any>;
};

export function MasterControlPage({
  api,
  records,
  onNavigate,
  onBack,
}: {
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  records: RecordRow[];
  onNavigate: (path: string) => void;
  onBack: () => void;
}) {
  const [autoFetch, setAutoFetch] = useState(false);
  const [autoError, setAutoError] = useState("");
  const [savingAuto, setSavingAuto] = useState(false);
  const [autoLoaded, setAutoLoaded] = useState(false);
  const [activeIntakeCount, setActiveIntakeCount] = useState<number | null>(null);

  const loadControls = useCallback(async () => {
    try {
      const [chatRes, sourcingRes] = await Promise.all([
        api("/discovery/chat").catch(() => null),
        api("/talent-sourcing?includeCandidates=0").catch(() => null),
      ]);
      if (chatRes?.auto) {
        setAutoFetch(Boolean(chatRes.auto.enabled));
        setAutoError(typeof chatRes.auto.last_error === "string" ? chatRes.auto.last_error : "");
      }
      setAutoLoaded(true);
      if (Array.isArray(sourcingRes?.autoSettings)) {
        setActiveIntakeCount(sourcingRes.autoSettings.filter((item: { enabled?: boolean }) => item?.enabled).length);
      }
    } catch {
      setAutoLoaded(true);
    }
  }, [api]);

  useEffect(() => {
    void loadControls();
  }, [loadControls]);

  const toggleAutoFetch = async () => {
    setSavingAuto(true);
    setAutoError("");
    try {
      const result = await api("/discovery/auto", "PUT", { enabled: !autoFetch });
      setAutoFetch(Boolean(result?.enabled));
    } catch (e) {
      setAutoError((e as Error).message);
    } finally {
      setSavingAuto(false);
    }
  };

  const activeJobs = records.filter(
    (r) => r.kind === "job" && !r.data?.removedByRecruiter && !r.data?.retiredDiscoveryProvider,
  );
  const jobLeadsCount = activeJobs.filter(
    (r) => r.data?.workflowStage !== "verification" && !r.data?.vacancyConfirmed,
  ).length;
  const confirmedJobsCount = activeJobs.filter((r) => Boolean(r.data?.vacancyConfirmed)).length;
  const vacancyPitchCount = activeJobs.filter(
    (r) =>
      r.data?.workflowStage === "verification" &&
      !r.data?.vacancyConfirmed &&
      r.data?.agencyRestrictionStatus !== "agency_restricted",
  ).length;

  const activeCandidates = records.filter(
    (r) => r.kind === "candidate" && !r.data?.removedByRecruiter,
  );
  const candidatePitchCount = activeCandidates.filter(
    (r) => r.data?.workflowStage === "pitch" || r.data?.inPitch === true,
  ).length;
  const candidateTalentCount = activeCandidates.filter((r) => {
    if (r.data?.workflowStage === "pitch") return false;
    const isApi =
      r.data?.source === "linkedin" ||
      r.data?.source === "linkedin_api" ||
      (!r.data?.resumeId && Boolean(r.data?.profileUrl || r.data?.sourceUrl));
    return !isApi || r.data?.workflowStage === "talent" || r.data?.movedToTalent === true;
  }).length;
  const candidateLeadsCount = Math.max(0, activeCandidates.length - candidatePitchCount - candidateTalentCount);

  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", width: "100%", display: "grid", gap: 20 }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button
            type="button"
            className="discovery-header-icon-btn"
            aria-label="Back to workspace"
            title="Back to workspace"
            onClick={onBack}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </button>
          <div>
            <div className="eyebrow">Master Control</div>
            <h1 style={{ margin: 0 }}>Workflow Control Center</h1>
          </div>
        </div>
        <SlidersHorizontal size={22} className="muted" aria-hidden="true" />
      </header>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
        <section className="panel" aria-labelledby="mc-vacancies-title" style={{ display: "grid", gap: 14, alignContent: "start" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Briefcase size={18} aria-hidden="true" />
              <h2 id="mc-vacancies-title" style={{ margin: 0 }}>Vacancies</h2>
            </div>
            <button
              type="button"
              className={"discovery-auto-toggle" + (autoFetch ? " enabled" : "")}
              role="switch"
              aria-checked={autoFetch}
              aria-label="Automatic vacancy fetch"
              disabled={!autoLoaded || savingAuto}
              onClick={() => void toggleAutoFetch()}
            >
              <span className="discovery-auto-track" aria-hidden="true"><span /></span>
              <span>{autoLoaded ? (autoFetch ? "Auto On" : "Auto Off") : "Loading…"}</span>
            </button>
          </div>
          {autoError && <p className="error" role="status" style={{ margin: 0 }}>{autoError}</p>}
          <p className="muted" style={{ margin: 0 }}>
            {jobLeadsCount} leads · {confirmedJobsCount} confirmed jobs
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="secondary" onClick={() => onNavigate("/vacancies/fetch/auto")}>
              Fetch (Auto)
            </button>
            <button type="button" className="secondary" onClick={() => onNavigate("/vacancies/fetch/chat")}>
              Fetch (Chat)
            </button>
            <button type="button" className="secondary" onClick={() => onNavigate("/vacancies/jobs/leads")}>
              Leads
            </button>
            <button type="button" className="secondary" onClick={() => onNavigate("/vacancies/jobs")}>
              Jobs
            </button>
          </div>
        </section>

        <section className="panel" aria-labelledby="mc-candidate-title" style={{ display: "grid", gap: 14, alignContent: "start" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <UsersThree size={18} aria-hidden="true" />
              <h2 id="mc-candidate-title" style={{ margin: 0 }}>Candidate</h2>
            </div>
            {activeIntakeCount !== null && (
              <span className="muted" style={{ fontSize: 12 }}>
                {activeIntakeCount} auto {activeIntakeCount === 1 ? "job" : "jobs"} active
              </span>
            )}
          </div>
          <p className="muted" style={{ margin: 0 }}>
            {candidateLeadsCount} leads · {candidateTalentCount} talent
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="secondary" onClick={() => onNavigate("/candidate/intake/auto")}>
              Intake (Auto)
            </button>
            <button type="button" className="secondary" onClick={() => onNavigate("/candidate/intake/chat")}>
              Intake (Chat)
            </button>
            <button type="button" className="secondary" onClick={() => onNavigate("/candidate/profiles/leads")}>
              Leads
            </button>
            <button type="button" className="secondary" onClick={() => onNavigate("/candidate/profiles")}>
              Talent
            </button>
            <button type="button" className="secondary" onClick={() => onNavigate("/candidate/resumes")}>
              Resumes
            </button>
          </div>
        </section>

        <section className="panel" aria-labelledby="mc-rank-title" style={{ display: "grid", gap: 14, alignContent: "start" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Robot size={18} aria-hidden="true" />
            <h2 id="mc-rank-title" style={{ margin: 0 }}>Rank</h2>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            {confirmedJobsCount} confirmed vacancies · {candidateTalentCount} eligible talent
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="secondary" onClick={() => onNavigate("/rank")}>
              Agent Match
            </button>
            <button type="button" className="secondary" onClick={() => onNavigate("/rank/placements")}>
              Placements
            </button>
          </div>
        </section>

        <section className="panel" aria-labelledby="mc-pitch-title" style={{ display: "grid", gap: 14, alignContent: "start" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ArrowUpRight size={18} aria-hidden="true" />
            <h2 id="mc-pitch-title" style={{ margin: 0 }}>Pitch</h2>
          </div>
          <p className="muted" style={{ margin: 0 }}>
            {vacancyPitchCount} vacancy pitch · {candidatePitchCount} candidate pitch
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" className="secondary" onClick={() => onNavigate("/pitch")}>
              Vacancy Pitch
            </button>
            <button type="button" className="secondary" onClick={() => onNavigate("/pitch/candidate")}>
              Candidate Pitch
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
