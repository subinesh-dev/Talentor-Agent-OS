import { verifyCriterion, type VerifiedCriterion } from "./match-evidence-verifier.js";
import { matchesProfileLanguage, profileLanguageOptions, type CandidateProfile } from "./candidate-sourcing-profile.js";
import { roleEvidenceCriteria } from "./match-evidence-reasoning.js";
import { calculateEmploymentDuration, mapEvidenceState } from "./match-evaluation.js";

type Scorecard = {
  mustHaves: string[];
  niceToHaves: string[];
};

function structuredEvidence(criterion: string, sections: CandidateProfile["evidence"]) {
  if (/^graduate or postgraduate degree or equivalent$/i.test(criterion)) {
    return sections.find(({ section, text }) => section === "education"
      && /\b(?:bachelor|master|mba|beng|bsc|msc|phd|doctorate|doctor of)\b/i.test(text)
      && !/\b(?:candidate|in progress|expected|incomplete)\b/i.test(text));
  }
}

export function linkedInReasoningSections(profile: CandidateProfile) {
  return [...(profile.evidence ?? []), ...(profile.languages ?? []).map(({ name, proficiency }) => ({
    section: "Languages", text: [name, proficiency].filter(Boolean).join(" · "),
  }))];
}

export function assessLinkedInCandidate(profile: CandidateProfile, scorecard: Scorecard, reasoned?: VerifiedCriterion[]) {
  const sections = profile.evidence ?? [];
  const passages = sections.map((entry, index) => ({ page: index + 1, text: entry.text }));
  const skills = profile.skills?.length ? [{ page: sections.length + 1, text: "Skills: " + profile.skills.join(", ") }] : [];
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
  ].map(({ criterion, priority }) => {
    const language = criterion.match(/^([\p{L}]+(?:[ -][\p{L}]+)*?)(?: language)? (?:proficiency|fluency)$/iu)?.[1];
    if (language && (/ language (?:proficiency|fluency)$/iu.test(criterion)
      || profileLanguageOptions.some(name => matchesProfileLanguage(language, name))
      || profile.languages?.some(({ name }) => matchesProfileLanguage(language, name)))) {
      const listed = profile.languages?.find(({ name }) => matchesProfileLanguage(language, name));
      const level = listed?.proficiency?.trim() ?? "";
      const limited = /\b(?:elementary|limited|beginner|basic)\b/i.test(level);
      const supported = /\b(?:native|bilingual|professional|fluent|advanced)\b/i.test(level) && !limited;
      return {
        criterion, priority,
        verdict: !listed ? "not_found" as const : supported ? "supported" as const : "partial" as const,
        evidenceState: !listed ? "unknown" as const : supported ? "supported" as const : "partial" as const,
        score: supported ? 10 : 0,
        reason: !listed ? language + " was not listed in the profile’s Languages section."
          : !level ? "The profile lists " + language + " without a proficiency level."
          : !supported ? "The listed level does not establish professional " + language + " proficiency." : "",
        references: listed ? [{ section: "Languages", text: [listed.name, level].filter(Boolean).join(" · "), url: profile.sourceUrl }] : [],
      };
    }
    const source = structuredEvidence(criterion, sections);
    if (source) return {
      criterion, priority, verdict: "supported" as const, score: 10,
      reason: "The profile’s education section lists a degree.",
      references: [{ ...source, url: profile.sourceUrl }],
    };
    const input = { criterion, priority, status: "missing" as const, evidence: null };
    const verified = verifyCriterion(input, passages);
    if (!verified.evidence && skills.length && verifyCriterion(input, skills).evidence) return {
      criterion, priority, verdict: "partial" as const, score: 0,
      reason: "The profile lists a related skill. Work evidence is needed to award points.",
      references: [{ section: "Skills", text: skills[0].text, url: profile.sourceUrl }],
    };
    const references = (verified.citations ?? (verified.evidence ? [verified.evidence] : []))
      .map(({ page, text }) => ({ section: sections[page - 1]?.section, text, url: profile.sourceUrl }))
      .filter(reference => reference.section);
    const { evidence: _evidence, citations: _citations, ...assessment } = verified;
    return { ...assessment, priority, reason: assessment.reason.replace(/indexed résumé text/g, "saved LinkedIn profile").replace(/The résumé/g, "The profile"), references };
  });
  const required = checks.filter(check => check.priority === "must");
  const preferred = checks.filter(check => check.priority === "nice");
  const supportedRequired = required.filter(check => check.verdict === "supported").length;
  const supportedPreferred = preferred.filter(check => check.verdict === "supported").length;
  const experienceEntries = (profile.profileSections?.experience ?? []).length
    ? (profile.profileSections?.experience ?? [])
    : sections.filter(entry => /experience/i.test(entry.section ?? "")).map(entry => ({ text: entry.text }));
  const experienceDuration = calculateEmploymentDuration(experienceEntries);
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
    method: reasoned ? "gemini" as const : "rules" as const,
    overallScore: linkedInOverallScore({ checks }),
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
        overallScore: linkedInOverallScore({ checks }),
        experienceDuration,
        requiredMet: supportedRequired,
        requiredTotal: required.length,
        preferredMet: supportedPreferred,
        preferredTotal: preferred.length,
      },
      evidenceVerification: {
        method: reasoned ? "gemini" as const : "rules" as const,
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
  const assessed = assessment.checks.filter(check => check.score !== null);
  const totalWeight = assessed.reduce(
    (sum, check) => sum + (check.priority === "must" ? 2 : 1),
    0,
  );
  if (!totalWeight) return null;
  const weighted = assessed.reduce(
    (sum, check) => sum + (check.score ?? 0) * (check.priority === "must" ? 2 : 1),
    0,
  );
  const criteriaScore = weighted / totalWeight;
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
  return Number(b.assessment.method === "gemini") - Number(a.assessment.method === "gemini")
    || (a.assessment.method === "gemini" && b.assessment.method === "gemini"
    ? difference(roleEvidenceCriteria[0].criterion) || difference(roleEvidenceCriteria[1].criterion)
    : 0)
    || Number(b.assessment.recommended) - Number(a.assessment.recommended)
    || b.assessment.coverage.supportedRequired - a.assessment.coverage.supportedRequired
    || partialRequired(b) - partialRequired(a)
    || (b.assessment.overallScore ?? 0) - (a.assessment.overallScore ?? 0)
    || b.assessment.coverage.supportedPreferred - a.assessment.coverage.supportedPreferred;
}
