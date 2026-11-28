import type { verifyCandidate } from "./match-evidence-verifier.js";

type Assessment = ReturnType<typeof verifyCandidate>;

const score = (assessment: Assessment) => assessment.cvScore ?? 0;

export function previousMatchOrder(assessments: Assessment[]) {
  return [...assessments].sort((a, b) =>
    score(b) - score(a) || b.coverage.supportedRequired - a.coverage.supportedRequired);
}

export function meetsRequiredCriteria({ coverage }: Assessment) {
  return coverage.required > 0 && coverage.supportedRequired === coverage.required;
}

export function rankRecommendations(assessments: Assessment[], limit: number) {
  const ranked = [...assessments].sort((a, b) =>
    b.coverage.supportedRequired - a.coverage.supportedRequired ||
    b.coverage.partialRequired - a.coverage.partialRequired ||
    b.coverage.supportedPreferred - a.coverage.supportedPreferred ||
    score(b) - score(a) ||
    a.resumeHash.localeCompare(b.resumeHash)
  );
  const recommended = ranked.filter(meetsRequiredCriteria);
  const needsReview = ranked.filter(({ coverage }) =>
    coverage.required > 0
      ? coverage.supportedRequired < coverage.required && (coverage.supportedRequired + coverage.partialRequired > 0)
      : coverage.supportedPreferred > 0
  );
  return {
    recommended: recommended.slice(0, limit),
    needsReview: needsReview.slice(0, limit),
    recommendedCount: recommended.length,
    needsReviewCount: needsReview.length,
  };
}
