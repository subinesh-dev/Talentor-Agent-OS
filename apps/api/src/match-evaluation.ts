export type EvidenceState = "supported" | "partial" | "unknown" | "contradicted";

export type EmploymentType =
  | "full_time"
  | "part_time"
  | "seasonal"
  | "contract"
  | "internship"
  | "volunteer"
  | "unknown";

export type QualificationCondition = {
  raw: string;
  /** Conjunctive (AND) groups; every group must be satisfied. */
  andGroups: Array<{
    /** Disjunctive (OR / alternative) clauses within this group; any one satisfies the group. */
    alternatives: string[];
  }>;
  allowsEquivalent: boolean;
};

export type EmploymentPeriodInput = {
  title?: string | null;
  company?: string | null;
  employmentType?: string | null;
  dates?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  description?: string | null;
  text?: string | null;
};

export type ParsedEmploymentPeriod = {
  startMonthIndex: number;
  endMonthIndex: number;
  months: number;
  employmentType: EmploymentType;
  title?: string;
  company?: string;
};

export type EmploymentDurationSummary = {
  totalMonths: number;
  totalYears: number;
  /** Non-internship, non-volunteer primary career months (full_time, contract, part_time, unknown). */
  primaryMonths: number;
  primaryYears: number;
  fullTimeMonths: number;
  byType: Record<EmploymentType, number>;
  periods: ParsedEmploymentPeriod[];
};

export type EvidenceStrength = "achievement" | "generic_duty" | "title_or_skill_only" | "contradicted" | "none";

const EQUIVALENT_QUALIFICATION_RE =
  /\b(?:or\s+(?:equivalent|similar|related\s+(?:field|discipline|domain|industry|experience|degree)|comparable)|equivalent\s+experience)\b/i;

const RELATED_INDUSTRY_JD_RE =
  /\b(?:related\s+(?:industry|industries|sector|sectors|domain|domains|field|fields)|adjacent\s+(?:industry|industries|sector|sectors)|similar\s+(?:industry|industries|environment|sector|background)|or\s+(?:related|similar|comparable)\s+(?:industry|industries|field|background)|transferable\s+(?:experience|skills|background))\b/i;

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function cleanClause(value: string): string {
  return value.replace(/^[\s,;:()]+|[\s,;:()]+$/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Parses a qualification requirement into conjunctive (AND) groups of disjunctive (OR / `/`) alternatives.
 * Preserves "or equivalent / related / similar" flags instead of discarding them.
 */
export function parseQualificationCondition(criterion: string): QualificationCondition {
  const raw = criterion.trim();
  const allowsEquivalent = EQUIVALENT_QUALIFICATION_RE.test(raw);
  // Normalize Oxford comma ", or " into " or " before splitting AND/OR
  const normalized = raw.replace(/,\s+or\s+/gi, " or ");

  // Split top-level AND clauses while keeping comma-separated OR lists together
  const andRawParts = normalized
    .split(/\s+(?:and|&|\+)\s+|;\s*/i)
    .map(cleanClause)
    .filter(Boolean);

  const andGroups = (andRawParts.length > 0 ? andRawParts : [raw]).map((group) => {
    const alternatives = group
      .split(/\s+or\s+|\s*\/\s*|,\s+/i)
      .map(cleanClause)
      .filter((part) => part.length > 0 && !/^(?:equivalent|similar|related)$/i.test(part));
    return {
      alternatives: alternatives.length > 0 ? alternatives : [group],
    };
  });

  return { raw, andGroups, allowsEquivalent };
}

export function classifyEmploymentType(rawType?: string | null, contextText?: string | null): EmploymentType {
  const combined = `${rawType ?? ""} ${contextText ?? ""}`.toLowerCase();
  if (!combined.trim()) return "unknown";
  if (/\b(?:intern|internship|trainee|apprentice|co-op|coop)\b/.test(combined)) return "internship";
  if (/\b(?:volunteer|voluntary|unpaid)\b/.test(combined)) return "volunteer";
  if (/\b(?:seasonal|casual|temp|temporary|holiday)\b/.test(combined)) return "seasonal";
  if (/\b(?:part[- ]?time|pt)\b/.test(combined)) return "part_time";
  if (/\b(?:contract|contractor|freelance|consultant|consulting)\b/.test(combined)) return "contract";
  if (/\b(?:full[- ]?time|permanent|regular|ft)\b/.test(combined)) return "full_time";
  return "unknown";
}

function parseMonthYearToken(token: string, isEnd: boolean, refDate: Date): number | null {
  const cleaned = token.trim().toLowerCase();
  if (!cleaned) return null;
  if (/^(?:present|current|now|today|ongoing|date)$/.test(cleaned)) {
    return refDate.getUTCFullYear() * 12 + refDate.getUTCMonth();
  }

  // Month Name + Year: e.g., "Jan 2020", "September 2023"
  const namedMonthMatch = cleaned.match(/^([a-z]+)\s*,?\s*(\d{4})$/);
  if (namedMonthMatch) {
    const m = MONTH_INDEX[namedMonthMatch[1]];
    const y = Number(namedMonthMatch[2]);
    if (m !== undefined && y >= 1950 && y <= 2100) {
      return y * 12 + m;
    }
  }

  // MM/YYYY or YYYY-MM or MM-YYYY
  const numericMonthYear = cleaned.match(/^(\d{1,2})[/-](\d{4})$/);
  if (numericMonthYear) {
    const m = Number(numericMonthYear[1]) - 1;
    const y = Number(numericMonthYear[2]);
    if (m >= 0 && m <= 11 && y >= 1950 && y <= 2100) {
      return y * 12 + m;
    }
  }

  const isoYearMonth = cleaned.match(/^(\d{4})[/-](\d{1,2})$/);
  if (isoYearMonth) {
    const y = Number(isoYearMonth[1]);
    const m = Number(isoYearMonth[2]) - 1;
    if (m >= 0 && m <= 11 && y >= 1950 && y <= 2100) {
      return y * 12 + m;
    }
  }

  // Year only: "2020"
  const yearOnly = cleaned.match(/^(\d{4})$/);
  if (yearOnly) {
    const y = Number(yearOnly[1]);
    if (y >= 1950 && y <= 2100) {
      return y * 12 + (isEnd ? 11 : 0);
    }
  }

  return null;
}

const DATE_RANGE_REGEX =
  /((?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*,?\s*\d{4}|\d{1,2}[/-]\d{4}|\d{4}[/-]\d{1,2}|\b(?:19|20)\d{2}\b)\s*(?:-|–|—|\bto\b)\s*(present|current|now|today|ongoing|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*,?\s*\d{4}|\d{1,2}[/-]\d{4}|\d{4}[/-]\d{1,2}|\b(?:19|20)\d{2}\b)/i;

function mergeMonthIntervals(intervals: Array<[number, number]>): number {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let total = 0;
  let [curStart, curEnd] = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const [nextStart, nextEnd] = sorted[i];
    if (nextStart <= curEnd + 1) {
      curEnd = Math.max(curEnd, nextEnd);
    } else {
      total += curEnd - curStart + 1;
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  total += curEnd - curStart + 1;
  return total;
}

/**
 * Deterministically calculates non-overlapping employment duration from structured employment periods
 * or date ranges embedded in experience text, separating employment types.
 */
export function calculateEmploymentDuration(
  entries: ReadonlyArray<EmploymentPeriodInput | string>,
  referenceDate: Date = new Date(),
): EmploymentDurationSummary {
  const byType: Record<EmploymentType, number> = {
    full_time: 0,
    part_time: 0,
    seasonal: 0,
    contract: 0,
    internship: 0,
    volunteer: 0,
    unknown: 0,
  };

  const periods: ParsedEmploymentPeriod[] = [];
  const allIntervals: Array<[number, number]> = [];
  const primaryIntervals: Array<[number, number]> = [];
  const intervalsByType: Record<EmploymentType, Array<[number, number]>> = {
    full_time: [],
    part_time: [],
    seasonal: [],
    contract: [],
    internship: [],
    volunteer: [],
    unknown: [],
  };

  for (const rawEntry of entries) {
    const entry: EmploymentPeriodInput =
      typeof rawEntry === "string" ? { text: rawEntry } : rawEntry;

    let startIdx: number | null = null;
    let endIdx: number | null = null;

    if (entry.startDate) {
      startIdx = parseMonthYearToken(entry.startDate, false, referenceDate);
      endIdx = parseMonthYearToken(entry.endDate ?? "Present", true, referenceDate);
    } else {
      const sourceText = [entry.dates, entry.title, entry.description, entry.text].filter(Boolean).join(" | ");
      const match = sourceText.match(DATE_RANGE_REGEX);
      if (match) {
        startIdx = parseMonthYearToken(match[1], false, referenceDate);
        endIdx = parseMonthYearToken(match[2], true, referenceDate);
      }
    }

    if (startIdx === null || endIdx === null || endIdx < startIdx) {
      continue;
    }

    const months = endIdx - startIdx + 1;
    const employmentType = classifyEmploymentType(
      entry.employmentType,
      [entry.title, entry.dates, entry.description, entry.text].filter(Boolean).join(" "),
    );

    periods.push({
      startMonthIndex: startIdx,
      endMonthIndex: endIdx,
      months,
      employmentType,
      title: entry.title ?? undefined,
      company: entry.company ?? undefined,
    });

    const interval: [number, number] = [startIdx, endIdx];
    allIntervals.push(interval);
    intervalsByType[employmentType].push(interval);
    if (employmentType !== "internship" && employmentType !== "volunteer") {
      primaryIntervals.push(interval);
    }
  }

  for (const type of Object.keys(byType) as EmploymentType[]) {
    byType[type] = mergeMonthIntervals(intervalsByType[type]);
  }

  const totalMonths = mergeMonthIntervals(allIntervals);
  const primaryMonths = mergeMonthIntervals(primaryIntervals);

  return {
    totalMonths,
    totalYears: Math.round((totalMonths / 12) * 10) / 10,
    primaryMonths,
    primaryYears: Math.round((primaryMonths / 12) * 10) / 10,
    fullTimeMonths: byType.full_time,
    byType,
    periods,
  };
}

const CONTRADICTION_RE =
  /\b(?:no\s+(?:prior\s+)?experience|never\s+(?:worked|used|managed)|without\s+(?:any\s+)?experience|does\s+not\s+(?:hold|have|meet)|not\s+authorized|not\s+eligible|unable\s+to\s+relocate)\b/i;

const ACHIEVEMENT_SIGNAL_RE =
  /\b(?:led|managed|directed|spearheaded|launched|built|designed|architected|implemented|delivered|increased|reduced|improved|grew|saved|optimized|achieved|exceeded|resolved|streamlined|migrated|scaled|automated|mentored|trained|drove|generated|negotiated|completed)\b/i;

const MEASURABLE_OUTCOME_RE =
  /(?:\b\d+(?:\.\d+)?%|\$\s*\d+|\b\d+\s*(?:k|m|b|million|thousand|hours?|days?|weeks?|months?|years?|clients?|customers?|users?|engineers?|team\s+members?|projects?|tickets?|accounts?|locations?|sites?)\b)/i;

const GENERIC_DUTY_RE =
  /^(?:responsible\s+for|duties\s+include|tasked\s+with|worked\s+on|assisted\s+with|helped\s+with|involved\s+in|participated\s+in|general\s+duties)\b/i;

/**
 * Distinguishes concrete personal achievements from generic job-description boilerplate,
 * bare titles/skills, and explicit contradictions.
 */
export function classifyEvidenceStrength(text: string): EvidenceStrength {
  const trimmed = text.trim();
  if (!trimmed) return "none";
  if (CONTRADICTION_RE.test(trimmed)) return "contradicted";

  const wordCount = trimmed.split(/\s+/).length;
  const hasAction = ACHIEVEMENT_SIGNAL_RE.test(trimmed);
  const hasOutcome = MEASURABLE_OUTCOME_RE.test(trimmed);

  if (GENERIC_DUTY_RE.test(trimmed) && !hasOutcome) {
    return "generic_duty";
  }

  if (hasAction && (hasOutcome || wordCount >= 7)) {
    return "achievement";
  }

  if (wordCount <= 5 && !hasAction) {
    return "title_or_skill_only";
  }

  if (GENERIC_DUTY_RE.test(trimmed)) {
    return "generic_duty";
  }

  return hasAction ? "achievement" : "title_or_skill_only";
}

/**
 * Dynamically inspects JD text/requirements to determine if the role accepts related or transferable industries.
 */
export function jdAcceptsRelatedIndustries(job: {
  title?: string | null;
  summary?: string | null;
  description?: string | null;
  mustHaves?: ReadonlyArray<string> | null;
  niceToHaves?: ReadonlyArray<string> | null;
}): boolean {
  const combined = [
    job.title,
    job.summary,
    job.description,
    ...(job.mustHaves ?? []),
    ...(job.niceToHaves ?? []),
  ]
    .filter(Boolean)
    .join("\n");

  return RELATED_INDUSTRY_JD_RE.test(combined);
}

/**
 * Maps internal verifier verdicts + contradiction signals to explicit 4-state evidence status:
 * `supported`, `partial`, `unknown`, or `contradicted`.
 */
export function mapEvidenceState(
  verdict: "supported" | "partial" | "not_found" | "unassessable",
  reason?: string | null,
  explicitContradiction = false,
): EvidenceState {
  if (explicitContradiction) return "contradicted";
  if (verdict === "supported") return "supported";
  if (verdict === "partial") return "partial";
  if (
    reason &&
    /\b(?:contradict|explicitly\s+states|does\s+not\s+meet|lacks\s+required|outside\s+(?:the\s+)?target\s+location|below\s+minimum)\b/i.test(
      reason,
    )
  ) {
    return "contradicted";
  }
  return "unknown";
}
