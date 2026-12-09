import { verifyCriterion, type VerifiedCriterion } from "./match-evidence-verifier.js";
import { matchesProfileLanguage, profileLanguageOptions, type CandidateProfile } from "./candidate-sourcing-profile.js";
import { roleEvidenceCriteria } from "./match-evidence-reasoning.js";
import { calculateEmploymentDuration, mapEvidenceState } from "./match-evaluation.js";

type Scorecard = {
  mustHaves: string[];
  niceToHaves: string[];
};

function structuredEvidence(
  criterion: string,
  sections: CandidateProfile["evidence"],
  profile: CandidateProfile,
  experienceDuration: ReturnType<typeof calculateEmploymentDuration>,
) {
  const degreePattern = /\b(?:bachelor|master|mba|beng|bsc|bcom|bba|msc|phd|doctorate|doctor of)\b/i;
  const bachelorPattern = /\b(?:bachelor|beng|bsc|bcom|bba|ba\b|undergraduate)\b/i;
  const incompletePattern = /\b(?:candidate|in progress|expected|incomplete|pursuing)\b/i;
  const eduEntries = sections.filter(({ section }) => (section ?? "").toLowerCase() === "education");
  if (/^graduate or postgraduate degree or equivalent$/i.test(criterion)) {
    const match = eduEntries.find(({ text }) => degreePattern.test(text) && !incompletePattern.test(text));
    return match ? { entry: match, score: 10, reason: "The profile’s education section lists a degree." } : null;
  }
  if (/\b(?:degree|bachelor|master|mba|diploma)\b/i.test(criterion)) {
    const requiresBachelor = /\bbachelor/i.test(criterion) && !/\bmaster|mba|postgraduate\b/i.test(criterion);
    const levelPattern = requiresBachelor ? bachelorPattern : degreePattern;
    const completedEntries = eduEntries.filter(({ text }) => levelPattern.test(text) && !incompletePattern.test(text));
    if (completedEntries.length) {
      const criterionWords = criterion.toLowerCase().match(/\b[a-z]{4,}\b/g)?.filter((w) => !["degree", "bachelor", "master", "field", "related", "equivalent", "with", "from", "relevant"].includes(w)) ?? [];
      const exactEntry = completedEntries.find(({ text }) => {
        const lower = text.toLowerCase();
        return criterionWords.length === 0 || criterionWords.some((w) => lower.includes(w));
      });
      const entry = exactEntry ?? completedEntries[0];
      return {
        entry,
        score: exactEntry ? 10 : 4,
        reason: exactEntry
          ? "The profile’s education section lists a completed degree in a relevant field."
          : "The profile’s education section lists a completed degree, but the field is not an exact match.",
      };
    }
  }
  if (/\b(?:accounting qualification|professional.*qualification|cpa|acca|chartered|certification)\b/i.test(criterion)) {
    const qualPattern = /\b(?:cpa|ca\s*\(?singapore\)?|acca|cima|cfa|chartered accountant)\b/i;
    const allText = [profile.name, profile.headline, ...sections.map((s) => s.text)].filter(Boolean).join(" ");
    if (qualPattern.test(allText)) {
      const source = sections.find((s) => qualPattern.test(s.text)) ?? { section: "Profile", text: profile.headline || profile.name || "" };
      return { entry: source, score: 10, reason: "The profile lists a professional accounting qualification." };
    }
  }
  const yearsMatch = criterion.match(/(\d+)\s*(?:[–-]\s*(\d+))?\s*\+?\s*years?/i);
  if (yearsMatch && experienceDuration.totalYears > 0) {
    const minYears = Number(yearsMatch[1]);
    const totalYears = experienceDuration.totalYears;
    const score = totalYears >= minYears ? 10 : Math.max(2, Math.round((totalYears / minYears) * 8));
    return {
      entry: { section: "Experience", text: `${totalYears} years calculated from employment history.` },
      score,
      reason: totalYears >= minYears
        ? `Employment history documents ${totalYears} years (meets ${minYears}+ years).`
        : `Employment history documents ${totalYears} years (below ${minYears} years).`,
    };
  }
  return null;
}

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
    const source = structuredEvidence(criterion, sections, profile, experienceDuration);
    if (source) return {
      criterion, priority, verdict: source.score >= 8 ? "supported" as const : "partial" as const, score: source.score,
      reason: source.reason,
      references: [{ ...source.entry, url: profile.sourceUrl }],
    };
    const input = { criterion, priority, status: "missing" as const, evidence: null };
    const verified = verifyCriterion(input, passages);
    if (!verified.evidence && skills.length && verifyCriterion(input, skills).evidence) return {
      criterion, priority, verdict: "partial" as const, score: 5,
      reason: "The profile lists a related skill. Work evidence is needed to award full points.",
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
