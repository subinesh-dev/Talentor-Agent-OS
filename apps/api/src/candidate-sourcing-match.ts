import { type VerifiedCriterion } from "./match-evidence-verifier.js";
import { type CandidateProfile } from "./candidate-sourcing-profile.js";
import { roleEvidenceCriteria } from "./match-evidence-reasoning.js";
import { calculateEmploymentDuration, mapEvidenceState } from "./match-evaluation.js";

type Scorecard = {
  mustHaves: string[];
  niceToHaves: string[];
};

export function linkedInReasoningSections(profile: CandidateProfile) {
  return [...(profile.evidence ?? []), ...(profile.languages ?? []).map(({ name, proficiency }) => ({
    section: "Languages", text: [name, proficiency].filter(Boolean).join(" · "),
  }))];
}

export function assessLinkedInCandidate(profile: CandidateProfile, scorecard: Scorecard, reasoned?: VerifiedCriterion[]) {
  const sections = profile.evidence ?? [];
  const experienceEntries = (profile.profileSections?.experience ?? []).length
    ? (profile.profileSections?.experience ?? [])
    : sections.filter(entry => /experience/i.test(entry.section ?? "")).map(entry => ({ text: entry.text }));
  const experienceDuration = calculateEmploymentDuration(experienceEntries);
  const reasoningSections = reasoned ? linkedInReasoningSections(profile) : [];
  const reviewedChecks = reasoned?.map(({ priority, evidence, citations, ...check }) => ({
    ...check, priority,
    references: (citations ?? (evidence ? [evidence] : [])).map(({ page, text }) => ({
      section: reasoningSections[page - 1]?.section, text, url: profile.sourceUrl,
    })),
  }));
  const roleEvidence = reviewedChecks?.filter(check => check.priority === "focus") ?? [];
  const checks = reviewedChecks?.flatMap(({ priority, ...check }) => priority === "focus" ? [] : [{ ...check, priority }]) ?? [
    ...scorecard.mustHaves.map(criterion => ({ criterion, priority: "must" as const })),
    ...scorecard.niceToHaves.map(criterion => ({ criterion, priority: "nice" as const })),
  ].map(({ criterion, priority }) => ({
    criterion,
    priority,
    verdict: "unassessable" as const,
    evidenceState: "unknown" as const,
    score: null as number | null,
    reason: "Pending Gemini evaluation.",
    references: [] as Array<{ section?: string; text: string; url?: string }>,
  }));
  const required = checks.filter(check => check.priority === "must");
  const preferred = checks.filter(check => check.priority === "nice");
  const supportedRequired = required.filter(check => check.verdict === "supported").length;
  const supportedPreferred = preferred.filter(check => check.verdict === "supported").length;
  const evidenceStates = checks.map(check =>
    (check as { evidenceState?: string }).evidenceState ?? mapEvidenceState(check.verdict, check.reason),
  );
  const evidenceSummary = {
    supported: evidenceStates.filter(state => state === "supported").length,
    partial: evidenceStates.filter(state => state === "partial").length,
    unknown: evidenceStates.filter(state => state === "unknown").length,
    contradicted: evidenceStates.filter(state => state === "contradicted").length,
  };
  const availability = profile.openToWork === true ? "open_to_work" : profile.openToWork === false ? "not_marked_open" : "unknown";
  return {
    checks,
    roleEvidence,
    method: reasoned ? "gemini" as const : "pending" as const,
    overallScore: reasoned ? linkedInOverallScore({ checks }) : null,
    coverage: { required: required.length, supportedRequired, preferred: preferred.length, supportedPreferred },
    recommended: supportedRequired === required.length &&
      required.some(check => check.references.some(reference => reference.section !== "Languages")),
    availability,
    experienceDuration,
    evaluationDimensions: {
      searchEligibility: {
        inScope: Boolean(profile.sourceUrl || profile.name),
        availability,
      },
      capability: {
        overallScore: reasoned ? linkedInOverallScore({ checks }) : null,
        experienceDuration,
        requiredMet: supportedRequired,
        requiredTotal: required.length,
        preferredMet: supportedPreferred,
        preferredTotal: preferred.length,
      },
      evidenceVerification: {
        method: reasoned ? "gemini" as const : "pending" as const,
        roleEvidence,
        evidenceSummary,
      },
    },
  };
}

export function linkedInOverallScore(
  assessment: {
    checks: ReadonlyArray<{ priority: "must" | "nice"; score: number | null }>;
  },
) {
  if (!assessment.checks.length) return null;
  const mustChecks = assessment.checks.filter(check => check.priority === "must");
  const niceChecks = assessment.checks.filter(check => check.priority === "nice");
  const avg = (items: ReadonlyArray<{ score: number | null }>) =>
    items.reduce((sum, item) => sum + (item.score ?? 0), 0) / items.length;
  let criteriaScore = 0;
  if (mustChecks.length && niceChecks.length) {
    criteriaScore = avg(mustChecks) * 0.8 + avg(niceChecks) * 0.2;
  } else if (mustChecks.length) {
    criteriaScore = avg(mustChecks);
  } else {
    criteriaScore = avg(niceChecks);
  }
  return Math.round(10 * criteriaScore) / 10;
}

export function compareLinkedInAssessments(
  a: { assessment: ReturnType<typeof assessLinkedInCandidate> },
  b: { assessment: ReturnType<typeof assessLinkedInCandidate> },
) {
  const partialRequired = ({ assessment }: typeof a) =>
    assessment.checks.filter(check => check.priority === "must" && check.verdict === "partial" && (check.score ?? 0) > 0).length;
  const difference = (criterion: string) => {
    const score = ({ assessment }: typeof a) => assessment.roleEvidence.find(check => check.criterion === criterion)?.score ?? 0;
    return score(b) - score(a);
  };
  return Number(b.assessment.recommended) - Number(a.assessment.recommended)
    || b.assessment.coverage.supportedRequired - a.assessment.coverage.supportedRequired
    || (b.assessment.overallScore ?? 0) - (a.assessment.overallScore ?? 0)
    || partialRequired(b) - partialRequired(a)
    || b.assessment.coverage.supportedPreferred - a.assessment.coverage.supportedPreferred
    || (a.assessment.method === "gemini" && b.assessment.method === "gemini"
      ? difference(roleEvidenceCriteria[0].criterion) || difference(roleEvidenceCriteria[1].criterion)
      : 0);
}
