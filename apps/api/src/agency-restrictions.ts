export type AgencyRestrictionStatus =
  | "no_restriction_detected"
  | "agency_restricted"
  | "requires_manual_review";

export type AgencyRestrictionResult = {
  status: AgencyRestrictionStatus;
  evidenceExcerpt?: string | null;
  detectedPhrase?: string | null;
};

// Patterns that unambiguously indicate restriction on recruitment agencies / headhunters / intermediaries
const STRICT_RESTRICTION_PATTERNS = [
  /\b(?:note:\s*)?we\s+do\s+not\s+work\s+with\s+(?:middle-men|middlemen|intermediary|third-party|third\s+party)?\s*recruiters\b/i,
  /\bmiddle-men\s+recruiters\b/i,
  /\bmiddlemen\s+recruiters\b/i,
  /\bany\s+hire\s+should\s+be\s+direct\b/i,
  /\bdirect\s+(?:hire|hires|applicants?|candidates?|applications?)\s+only\b/i,
  /\bno\s+(?:recruitment|staffing|placement|search|employment)\s+agenc(?:y|ies)\b/i,
  /\bno\s+(?:third-party|third\s+party|3rd\s+party)\s+(?:recruiters?|agenc(?:y|ies)|submissions?)\b/i,
  /\bno\s+(?:intermediary|intermediaries)\s+(?:recruiters?|agenc(?:y|ies))\b/i,
  /\bno\s+unsolicited\s+(?:agency|recruiter|staffing|candidate|resume|cv)\s*(?:submissions?|resumes?|cvs?|profiles?)?\b/i,
  /\bwe\s+do\s+not\s+accept\s+(?:unsolicited\s+)?(?:resumes?|cvs?|applications?|submissions?)\s+from\s+(?:agenc(?:y|ies)|recruiters?|third\s+parties)\b/i,
  /\bnot\s+accepting\s+(?:agency|unsolicited|third-party)\s+(?:resumes?|submissions?|candidates?)\b/i,
  /\bstrictly\s+no\s+(?:recruitment\s+)?agenc(?:y|ies)\b/i,
  /\bagenc(?:y|ies)\s+need\s+not\s+apply\b/i,
];

// Softer phrases that require recruiter review before proceeding
const REVIEW_REQUIRED_PATTERNS = [
  /\bprefer\s+direct\s+applicants?\b/i,
  /\bpreference\s+for\s+direct\s+candidates?\b/i,
  /\bagency\s+(?:fees?|rates?|terms?)\b/i,
  /\bunsolicited\s+(?:resumes?|cvs?)\b/i,
];

export function detectAgencyRestrictions(
  description: string
): AgencyRestrictionResult {
  if (!description || typeof description !== "string") {
    return { status: "no_restriction_detected" };
  }

  for (const pattern of STRICT_RESTRICTION_PATTERNS) {
    const match = description.match(pattern);
    if (match && match.index !== undefined) {
      const start = Math.max(0, match.index - 100);
      const end = Math.min(
        description.length,
        match.index + match[0].length + 100
      );
      const excerpt = description.slice(start, end).trim();

      return {
        status: "agency_restricted",
        evidenceExcerpt: excerpt,
        detectedPhrase: match[0],
      };
    }
  }

  for (const pattern of REVIEW_REQUIRED_PATTERNS) {
    const match = description.match(pattern);
    if (match && match.index !== undefined) {
      const start = Math.max(0, match.index - 80);
      const end = Math.min(
        description.length,
        match.index + match[0].length + 80
      );
      const excerpt = description.slice(start, end).trim();

      return {
        status: "requires_manual_review",
        evidenceExcerpt: excerpt,
        detectedPhrase: match[0],
      };
    }
  }

  return { status: "no_restriction_detected" };
}

export function isAgencyOutreachPermitted(
  status: AgencyRestrictionStatus
): boolean {
  return status === "no_restriction_detected";
}
