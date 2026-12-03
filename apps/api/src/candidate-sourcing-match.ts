import { evidencePassages, verifyCriterion } from "./match-evidence-verifier.js";
import { isFrenchRequirement, type CandidateProfile } from "./candidate-sourcing-profile.js";

type Scorecard = {
  mustHaves: string[];
  niceToHaves: string[];
};

const visaServicesCriterion = /^visa, immigration, travel, tourism, hospitality or related service industry experience$/i;
const applicationWork = /\b(?:visa|immigration|residency)\s+(?:applications?|case(?:work|s)|processing|interviews?|documentation|applications? cent(?:re|er)s?)\b/i;
const applicationAction = /\b(?:review(?:ed|s|ing)?|process(?:ed|es|ing)?|verif(?:y|ied|ies|ying)|coordinat(?:e|ed|es|ing)|handl(?:e|ed|es|ing)|streamlin(?:e|ed|es|ing)|advis(?:e|ed|es|ing)|responsible for)\s+(?:[\w-]+\s+){0,5}(?:visa|immigration|residency)\s+(?:applications?|case(?:work|s)|processing|interviews?|documentation)\b/i;
const applicationOwnership = /\b(?:lead|led|manag(?:e|ed|es|ing)|overse(?:e|es|eing)|oversaw|supervis(?:e|ed|es|ing))\s+(?:(?:and\s+)?[\w-]+\s+){0,5}(?:visa|immigration|residency)\s+(?:applications?|case(?:work|s)|processing|interviews?|documentation)\b/i;
const serviceIndustryRole = /\b(?:travel|tourism|hospitality|hotels?|resorts?|airlines?|airports?)\b/i;

function structuredEvidence(criterion: string, sections: CandidateProfile["evidence"]) {
  if (/^graduate or postgraduate degree or equivalent$/i.test(criterion)) {
    return sections.find(({ section, text }) => section === "education"
      && /\b(?:bachelor|master|mba|beng|bsc|msc|phd|doctorate|doctor of)\b/i.test(text)
      && !/\b(?:candidate|in progress|expected|incomplete)\b/i.test(text));
  }
}

export function assessLinkedInCandidate(profile: CandidateProfile, scorecard: Scorecard) {
  const sections = profile.evidence ?? [];
  const passages = sections.map((entry, index) => ({ page: index + 1, text: entry.text }));
  const work = passages.filter(({ page }) => sections[page - 1].section === "experience").flatMap(evidencePassages);
  const visaRelevant = [...scorecard.mustHaves, ...scorecard.niceToHaves].some(criterion => visaServicesCriterion.test(criterion));
  const visaWork = visaRelevant ? work.filter(({ text }) => applicationWork.test(text)
    && !/\b(?:no experience|never|unfamiliar with|looking to learn|without experience|(?:my|own) visa application|visa processing period|preparation for relocation)\b/i.test(text)) : [];
  const visaOwnership = visaWork.find(({ text }) => applicationOwnership.test(text));
  const visaDelivery = visaWork.find(({ text }) => applicationAction.test(text));
  const visaEvidence = visaOwnership ?? visaDelivery;
  const skills = profile.skills?.length ? [{ page: sections.length + 1, text: "Skills: " + profile.skills.join(", ") }] : [];
  const checks = [
    ...scorecard.mustHaves.map(criterion => ({ criterion, priority: "must" as const })),
    ...scorecard.niceToHaves.map(criterion => ({ criterion, priority: "nice" as const })),
  ].map(({ criterion, priority }) => {
    if (isFrenchRequirement(criterion)) {
      const french = profile.languages?.find(({ name }) => /^(?:french|français|francais)$/iu.test(name));
      const level = french?.proficiency?.trim() ?? "";
      const limited = /\b(?:elementary|limited|beginner|basic)\b/i.test(level);
      const supported = /\b(?:native|bilingual|professional|fluent|advanced)\b/i.test(level) && !limited;
      return {
        criterion, priority,
        verdict: !french ? "not_found" as const : supported ? "supported" as const : "partial" as const,
        score: supported ? 10 : 0,
        reason: !french ? "French was not listed in the profile’s Languages section."
          : !level ? "The profile lists French without a proficiency level."
          : !supported ? "The listed level does not establish professional French proficiency." : "",
        references: french ? [{ section: "Languages", text: [french.name, level].filter(Boolean).join(" · "), url: profile.sourceUrl }] : [],
      };
    }
    if (visaServicesCriterion.test(criterion)) {
      const relatedRole = sections.find(({ section, text }) => section === "experience" && serviceIndustryRole.test(text.split(" · ")[0]));
      const source = visaEvidence ? { section: "experience", text: visaEvidence.text } : relatedRole;
      return {
        criterion, priority, verdict: source ? "supported" as const : "not_found" as const, score: source ? 10 : 0,
        reason: visaEvidence ? "The profile describes work on visa or immigration applications."
          : relatedRole ? "The profile lists a role in a related service industry."
          : "The profile did not show work on applications or a role in one of the listed service industries.",
        references: source ? [{ ...source, url: profile.sourceUrl }] : [],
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
    const relevantWork = /^direct team management, staff supervision and coaching$/i.test(criterion)
      ? work.find(({ text }) => /\b(?:co-manag(?:ed|ing)|manag(?:e|ed|ing)|supervis(?:e|ed|ing)|lead|led|oversaw)(?: and lead)? (?:a |the |my )?(?:[\w-]+ ){0,3}teams?\b/i.test(text))
      : /^process improvement and operational efficiency$/i.test(criterion)
        ? work.find(({ text }) => /\b(?:led|drove|delivered|implemented|launched|improved|streamlined)\b.{0,90}\b(?:operational transformation|process improvements?|operational efficiency|customer satisfaction improvement)\b/i.test(text))
        : undefined;
    if (relevantWork && (verified.score ?? 0) === 0) return {
      criterion, priority, verdict: "partial" as const, score: 6,
      reason: "The profile describes relevant work. Full coverage of the criterion needs follow-up.",
      references: [{ section: "experience", text: relevantWork.text, url: profile.sourceUrl }],
    };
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
  const visaOperationsEvidence = visaOwnership ? 2 : visaDelivery ? 1 : 0;
  return {
    checks,
    visaOperationsEvidence,
    overallScore: linkedInOverallScore({ checks, visaOperationsEvidence }),
    coverage: { required: required.length, supportedRequired, preferred: preferred.length, supportedPreferred },
    recommended: required.some(check => !isFrenchRequirement(check.criterion)) && supportedRequired === required.length,
    availability: profile.openToWork === true ? "open_to_work" : profile.openToWork === false ? "not_marked_open" : "unknown",
  };
}

export function linkedInOverallScore(
  assessment: {
    checks: ReadonlyArray<{ priority: "must" | "nice"; score: number | null }>;
    visaOperationsEvidence: 0 | 1 | 2;
  },
) {
  const totalWeight = assessment.checks.reduce(
    (sum, check) => sum + (check.priority === "must" ? 2 : 1),
    0,
  );
  if (!totalWeight) return null;
  const weighted = assessment.checks.reduce(
    (sum, check) => sum + (check.score ?? 0) * (check.priority === "must" ? 2 : 1),
    0,
  );
  const criteriaScore = weighted / totalWeight;
  // Reflect the same role-specific evidence that Rank prioritizes. A share of
  // the remaining points preserves the 10/10 ceiling for full coverage.
  const directExperienceWeight = [0, 0.075, 0.15][assessment.visaOperationsEvidence];
  return Math.round(10 * (criteriaScore + (10 - criteriaScore) * directExperienceWeight)) / 10;
}

export function compareLinkedInAssessments(
  a: { assessment: ReturnType<typeof assessLinkedInCandidate> },
  b: { assessment: ReturnType<typeof assessLinkedInCandidate> },
) {
  const partialRequired = ({ assessment }: typeof a) =>
    assessment.checks.filter(check => check.priority === "must" && check.verdict === "partial" && (check.score ?? 0) > 0).length;
  return Number(b.assessment.recommended) - Number(a.assessment.recommended)
    || b.assessment.visaOperationsEvidence - a.assessment.visaOperationsEvidence
    || b.assessment.coverage.supportedRequired - a.assessment.coverage.supportedRequired
    || partialRequired(b) - partialRequired(a)
    || (b.assessment.overallScore ?? 0) - (a.assessment.overallScore ?? 0)
    || b.assessment.coverage.supportedPreferred - a.assessment.coverage.supportedPreferred;
}
