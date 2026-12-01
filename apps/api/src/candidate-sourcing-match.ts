import { verifyCriterion } from "./match-evidence-verifier.js";
import { isFrenchRequirement, type CandidateProfile } from "./candidate-sourcing-profile.js";

type Scorecard = {
  mustHaves: string[];
  niceToHaves: string[];
};

export function assessLinkedInCandidate(profile: CandidateProfile, scorecard: Scorecard) {
  const sections = [...(profile.evidence ?? [])];
  if (profile.skills?.length) {
    sections.push({ section: "Skills", text: "Skills: " + profile.skills.join(", ") });
  }
  const passages = sections.map((entry, index) => ({ page: index + 1, text: entry.text }));
  const checks = [
    ...scorecard.mustHaves.map(criterion => ({ criterion, priority: "must" as const })),
    ...scorecard.niceToHaves.map(criterion => ({ criterion, priority: "nice" as const })),
  ].map(({ criterion, priority }) => {
    if (isFrenchRequirement(criterion)) {
      const french = profile.languages?.find(({ name }) => /^(?:french|français|francais)$/iu.test(name));
      const level = french?.proficiency ?? "";
      const limited = /\b(?:elementary|limited|beginner|basic)\b/i.test(level);
      const verified = Boolean(french) && !limited;
      return {
        criterion, priority,
        verdict: verified ? "supported" : limited ? "partial" : "not_found",
        reason: verified ? "" : limited ? "The profile reports a limited level of French." : "French was not listed in the profile’s Languages section.",
        references: french ? [{ section: "Languages", text: [french.name, level].filter(Boolean).join(" · "), url: profile.sourceUrl }] : [],
      };
    }
    const verified = verifyCriterion({ criterion, priority, status: "missing", evidence: null }, passages);
    const references = (verified.citations ?? (verified.evidence ? [verified.evidence] : []))
      .map(({ page, text }) => ({ section: sections[page - 1]?.section, text, url: profile.sourceUrl }))
      .filter(reference => reference.section);
    const { evidence: _evidence, citations: _citations, ...assessment } = verified;
    return { ...assessment, references };
  });
  const required = checks.filter(check => check.priority === "must");
  const preferred = checks.filter(check => check.priority === "nice");
  const supportedRequired = required.filter(check => check.verdict === "supported").length;
  const supportedPreferred = preferred.filter(check => check.verdict === "supported").length;
  return {
    checks,
    coverage: { required: required.length, supportedRequired, preferred: preferred.length, supportedPreferred },
    recommended: required.some(check => !isFrenchRequirement(check.criterion)) && supportedRequired === required.length,
    availability: profile.openToWork === true ? "open_to_work" : profile.openToWork === false ? "not_marked_open" : "unknown",
  };
}

export function linkedInOverallScore(
  assessment: Pick<ReturnType<typeof assessLinkedInCandidate>, "checks">,
) {
  const totalWeight = assessment.checks.reduce(
    (sum, check) => sum + (check.priority === "must" ? 2 : 1),
    0,
  );
  if (!totalWeight) return 0;
  const weighted = assessment.checks.reduce((sum, check) => {
    const pts = check.verdict === "supported" ? 10 : check.verdict === "partial" ? 6 : 0;
    return sum + pts * (check.priority === "must" ? 2 : 1);
  }, 0);
  return Math.round((10 * weighted) / totalWeight) / 10;
}

export function compareLinkedInAssessments(
  a: { assessment: ReturnType<typeof assessLinkedInCandidate> },
  b: { assessment: ReturnType<typeof assessLinkedInCandidate> },
) {
  return Number(b.assessment.recommended) - Number(a.assessment.recommended)
    || linkedInOverallScore(b.assessment) - linkedInOverallScore(a.assessment)
    || b.assessment.coverage.supportedRequired - a.assessment.coverage.supportedRequired
    || b.assessment.coverage.supportedPreferred - a.assessment.coverage.supportedPreferred;
}
