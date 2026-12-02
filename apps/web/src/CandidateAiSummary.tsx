import { Eye, Sparkle } from "@phosphor-icons/react";
import { AgentAvatar } from "./AgentAvatar";

export type SummaryCriterion = {
  criterion: string;
  score: number | null;
  verdict?: "supported" | "partial" | "not_found" | "unassessable";
  priority?: "must" | "nice" | "focus";
  matchedSkills?: string[];
};

type Props = {
  candidateName: string;
  scoreOutOf10: number | null;
  matchedCount: number;
  totalCount: number;
  jobLabel?: string;
  criteria: SummaryCriterion[];
  summary?: { fit: keyof typeof fitLabels; partialRequired: number; skills: string[] };
  coverage?: { required: number; supportedRequired: number; preferred: number; supportedPreferred: number };
  evidenceType?: "resume" | "profile";
  showHeader?: boolean;
  showSummary?: boolean;
};

function shortAxisLabel(criterion: string): string {
  const cleaned = criterion
    .replace(/^(?:experience (?:with|in|within|working with|using)|proficiency in|knowledge of|familiarity with|ability to|track record of|hands-on experience with|strong)\s+/i, "")
    .replace(/\s*\([^)]*\)/g, "")
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 2 && cleaned.length <= 16) return cleaned;
  const two = words.slice(0, 2).join(" ");
  return two.length <= 16 ? two : words[0].slice(0, 14);
}

const fitLabels = {
  required_covered: { text: "Required criteria supported", tone: "high" },
  partial_fit: { text: "Partial fit", tone: "moderate" },
  preferred_only: { text: "Preferred skills only", tone: "moderate" },
  limited_evidence: { text: "Limited evidence", tone: "low" },
};
function manualReadiness(score: number) {
  if (score >= 7) return { text: "Strong", tone: "high" };
  if (score >= 4.5) return { text: "Moderate", tone: "moderate" };
  if (score >= 2.5) return { text: "Low–Moderate", tone: "moderate" };
  return { text: "Low", tone: "low" };
}

function manualSummary(name: string, criteria: SummaryCriterion[], score: number) {
  const supported = criteria.filter(({ verdict }) => verdict === "supported");
  const partial = criteria.filter(({ verdict }) => verdict === "partial");
  const missing = criteria.filter(({ verdict }) => verdict === "not_found" || verdict === "unassessable");
  const labels = (items: SummaryCriterion[], count: number) =>
    items.slice(0, count).map(({ criterion }) => shortAxisLabel(criterion)).join(" and ");
  return [
    supported.length ? name + " demonstrates strong documented evidence in " + labels(supported, 3) + "."
      : name + " has limited direct evidence for the primary requirements.",
    partial.length && "The résumé shows partial coverage for " + labels(partial, 2) + " without full production-scale confirmation.",
    missing.length && "No direct evidence was found for " + labels(missing, 2) + (score < 4 ? ", making targeted follow-up or screening advisable." : "."),
  ].filter(Boolean).join(" ");
}

const skillListFormat = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

export function jobFitSummary({ jobLabel, coverage, criteria, summary }: Pick<Props, "jobLabel" | "coverage" | "criteria" | "summary">) {
  if (!coverage) return "";
  const { required, supportedRequired, supportedPreferred } = coverage;
  const role = jobLabel || "the selected role";
  const supportedSkills = [...new Set(criteria
    .filter(({ priority, verdict }) => priority === "must" && verdict === "supported")
    .flatMap(({ matchedSkills }) => matchedSkills ?? []))].slice(0, 3);
  const strengths = supportedSkills.length
    ? ` The clearest evidence is for ${skillListFormat.format(supportedSkills)}.`
    : "";
  const preferred = supportedPreferred > 0
    ? ` It also supports ${supportedPreferred} preferred ${supportedPreferred === 1 ? "criterion" : "criteria"}.`
    : "";
  if (!required) {
    const skills = summary?.skills.slice(0, 3) ?? [];
    const evidence = skills.length ? ` The résumé documents ${skillListFormat.format(skills)}.` : "";
    return `The scorecard for ${role} has no required criteria, so fit needs recruiter review.${evidence}`;
  }
  if (supportedRequired === required) {
    return `The résumé supports all ${required} required criteria for ${role}, so this candidate is recommended for recruiter review.${strengths}${preferred}`;
  }
  const partial = summary?.partialRequired ?? 0;
  const partialCoverage = partial > 0
    ? `, with partial evidence for ${partial === 1 ? "one more" : partial + " more"}`
    : "";
  return `For ${role}, the résumé supports ${supportedRequired} of ${required} required criteria${partialCoverage}.${strengths}${preferred} The candidate needs further review before shortlisting.`;
}

function verdictTone(score: number): "good" | "warn" | "bad" {
  if (score >= 8) return "good";
  if (score >= 3) return "warn";
  return "bad";
}

function CapabilityRadar({ axes }: { axes: SummaryCriterion[] }) {
  const size = 236;
  const cx = size / 2;
  const cy = size / 2 + 4;
  const radius = 64;
  const count = Math.max(axes.length, 3);
  const angleFor = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / count;
  const point = (i: number, ratio: number) => {
    const a = angleFor(i);
    return [cx + radius * ratio * Math.cos(a), cy + radius * ratio * Math.sin(a)] as const;
  };
  const ringPoints = (ratio: number) =>
    Array.from({ length: count }, (_, i) => point(i, ratio).join(",")).join(" ");
  const dataPoints = axes.map((axis, i) => point(i, Math.max(0, Math.min(1, (axis.score ?? 0) / 10))));

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="ai-radar-svg" role="img" aria-label="Capability profile radar chart">
      {[0.25, 0.5, 0.75, 1].map((r) => (
        <polygon key={r} points={ringPoints(r)} className="ai-radar-ring" />
      ))}
      {axes.map((_, i) => {
        const [x, y] = point(i, 1);
        return <line key={i} x1={cx} y1={cy} x2={x} y2={y} className="ai-radar-spoke" />;
      })}
      <polygon
        points={dataPoints.map((p) => p.join(",")).join(" ")}
        className="ai-radar-area"
      />
      {axes.map((axis, i) => {
        const [dx, dy] = dataPoints[i];
        const a = angleFor(i);
        const lx = cx + (radius + 22) * Math.cos(a);
        const ly = cy + (radius + 20) * Math.sin(a);
        const anchor = Math.abs(Math.cos(a)) < 0.2 ? "middle" : Math.cos(a) > 0 ? "start" : "end";
        const tone = verdictTone(axis.score ?? 0);
        return (
          <g key={axis.criterion + i}>
            <circle cx={dx} cy={dy} r={3.2} className={`ai-radar-dot is-${tone}`} />
            <text x={lx} y={ly - 4} textAnchor={anchor} className="ai-radar-label">
              {shortAxisLabel(axis.criterion)}
            </text>
            <text x={lx} y={ly + 10} textAnchor={anchor} className={`ai-radar-score is-${tone}`}>
              {axis.score == null ? "—" : axis.score + "/10"}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function ReadinessGauge({ score, evidenceLabel }: { score: number; evidenceLabel: string }) {
  const clamped = Math.max(0, Math.min(10, score));
  const cx = 110;
  const cy = 96;
  const r = 68;
  const polar = (deg: number, rad = r) => {
    const rads = (deg * Math.PI) / 180;
    return [cx + rad * Math.cos(rads), cy + rad * Math.sin(rads)] as const;
  };
  const arc = (startDeg: number, endDeg: number) => {
    const [x1, y1] = polar(startDeg);
    const [x2, y2] = polar(endDeg);
    return `M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}`;
  };
  // Semicircle from 180deg (left, 0) to 360deg (right, 10)
  const needleDeg = 180 + (clamped / 10) * 180;
  const [nx, ny] = polar(needleDeg, r - 12);

  return (
    <div className="ai-gauge-wrap">
      <svg viewBox="0 0 220 120" className="ai-gauge-svg" role="img" aria-label={`${evidenceLabel} evidence score ${clamped.toFixed(1)} out of 10`}>
        <path d={arc(180, 238)} className="ai-gauge-arc is-red" />
        <path d={arc(240, 298)} className="ai-gauge-arc is-amber" />
        <path d={arc(300, 360)} className="ai-gauge-arc is-green" />
        <text x="32" y="110" textAnchor="middle" className="ai-gauge-tick">0</text>
        <text x="110" y="18" textAnchor="middle" className="ai-gauge-tick">5</text>
        <text x="188" y="110" textAnchor="middle" className="ai-gauge-tick">10</text>
        <line x1={cx} y1={cy} x2={nx} y2={ny} className="ai-gauge-needle" />
        <circle cx={cx} cy={cy} r={4.5} className="ai-gauge-hub" />
      </svg>
      <div className="ai-gauge-readout">
        <strong>{clamped.toFixed(1)}</strong>
        <span>/ 10</span>
      </div>
      <p className="ai-gauge-caption">{evidenceLabel} evidence score</p>
    </div>
  );
}

export function CandidateAiSummary({
  candidateName,
  scoreOutOf10,
  matchedCount,
  totalCount,
  criteria,
  summary,
  coverage,
  evidenceType = "resume",
  jobLabel,
  showHeader = true,
  showSummary = true,
}: Props) {
  const axes = criteria.slice(0, 5);
  const manual = !coverage && scoreOutOf10 != null;
  const fit = summary ? fitLabels[summary.fit] : manual ? manualReadiness(scoreOutOf10) : undefined;
  const paragraph = jobFitSummary({ jobLabel, coverage, criteria, summary });
  const evidenceLabel = evidenceType === "profile" ? "Profile" : "CV";

  return (
    <section className="agent-ai-summary-card" aria-label="Match Evidence summary">
      {showHeader && (
        <header className="agent-ai-summary-head">
          <div className="agent-ai-summary-title">
            {!manual ? (
              <AgentAvatar agent="match" size={32} />
            ) : (
              <Sparkle size={16} weight="fill" className="agent-ai-sparkle" aria-hidden="true" />
            )}
            <div className="agent-ai-summary-byline">
              <strong>{!manual ? "Match Evidence" : "AI summary"}</strong>
              <span className="muted">
                {!manual ? `Job-specific fit · ${candidateName}` : `· ${candidateName}`}
              </span>
            </div>
          </div>
          {totalCount > 0 && (
            <span className="agent-ai-req-pill">
              {matchedCount} / {totalCount} requirements
            </span>
          )}
        </header>
      )}

      {showSummary && paragraph && <p className="agent-ai-summary-copy">{paragraph}</p>}
      {showSummary && manual && <p className="agent-ai-summary-copy">{manualSummary(candidateName, criteria, scoreOutOf10)}</p>}
      <div className="agent-ai-summary-grid">
        <div className="agent-ai-subcard">
          <div className="agent-ai-subcard-head">
            <span>Capability profile</span>
            <small className="muted">First {axes.length} scorecard criteria</small>
          </div>
          {axes.length >= 3 ? (
            <CapabilityRadar axes={axes} />
          ) : (
            <p className="muted">Add at least 3 requirements to view capability profile.</p>
          )}
        </div>

        <div className="agent-ai-subcard">
          <div className="agent-ai-subcard-head">
            <span>{manual ? "Match readiness" : evidenceType === "profile" ? "Profile fit" : "Résumé fit"}</span>
            {fit && <span className={`agent-ai-readiness-pill is-${fit.tone}`}>{fit.text}</span>}
          </div>
          {scoreOutOf10 != null && <ReadinessGauge score={scoreOutOf10} evidenceLabel={evidenceLabel} />}
        </div>
      </div>
    </section>
  );
}

export function ResumePreviewCard({
  candidateName,
  fileName,
  url,
}: {
  candidateName: string;
  fileName: string;
  url: string;
}) {
  return (
    <section className="agent-resume-preview" aria-label="Résumé preview">
      <header className="agent-resume-preview-head">
        <span>Résumé preview</span>
      </header>
      <div className="agent-resume-preview-frame">
        <iframe
          src={`${url}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
          title={`Résumé preview for ${candidateName}`}
          loading="lazy"
          scrolling="no"
          tabIndex={-1}
        />
        <div className="agent-resume-preview-fade" aria-hidden="true" />
        <a
          className="agent-resume-preview-btn"
          href={url}
          target="_blank"
          rel="noreferrer"
          aria-label={`View full résumé for ${candidateName}`}
        >
          <Eye size={16} aria-hidden="true" />
          <span>View résumé</span>
        </a>
      </div>
    </section>
  );
}
