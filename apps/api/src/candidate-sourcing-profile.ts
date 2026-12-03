import { z } from "zod";

export const profileLanguageOptions = [
  "Arabic", "English", "Spanish", "Portuguese", "Chinese", "French", "Italian", "Russian", "German", "Dutch",
  "Turkish", "Tagalog", "Polish", "Korean", "Japanese", "Malay", "Norwegian", "Danish", "Romanian", "Swedish",
  "Bahasa Indonesia", "Czech",
] as const;
const profileLanguageAliases: Partial<Record<typeof profileLanguageOptions[number], readonly string[]>> = {
  Chinese: ["Mandarin"],
  "Bahasa Indonesia": ["Indonesian"],
};

const seniorityLevelOptions = ["100", "110", "120", "130", "200", "210", "220", "300", "310", "320"] as const;
const functionOptions = Array.from({ length: 26 }, (_, index) => String(index + 1));
const industryCode = z.string().regex(/^\d+$/);
const companyHeadcountOptions = ["A", "B", "C", "D", "E", "F", "G", "H", "I"] as const;
const companyHeadcountSet = new Set<string>(companyHeadcountOptions);
const textFilter = (maxItems: number) =>
  z.array(z.string().trim().min(1).max(100)).min(1).max(maxItems).optional();
const experienceFilter = z.array(z.enum(["1", "2", "3", "4", "5"])).min(1).max(5).optional();

export const linkedInCandidateSearch = z.object({
  searchQuery: z.string().trim().min(1).max(4000).optional(),
  locations: textFilter(70),
  seniorityLevel: z.array(z.enum(seniorityLevelOptions)).min(1).max(10).optional(),
  function: z.array(z.string().refine(value => functionOptions.includes(value))).min(1).max(26).optional(),
  industry: z.array(industryCode).min(1).max(50).optional(),
  yearsOfExperience: experienceFilter,
  yearsAtCompany: experienceFilter,
  companyHeadcount: z.array(z.enum(companyHeadcountOptions)).min(1).max(companyHeadcountOptions.length).optional(),
  currentCompanies: textFilter(50),
  pastCompanies: textFilter(50),
  currentJobTitles: z.array(z.string().trim().min(1).max(100)).min(1).max(50),
  pastJobTitles: textFilter(50),
  schools: textFilter(50),
  names: textFilter(50),
  companyHQLocations: textFilter(70),
  profileLanguages: z.array(z.enum(profileLanguageOptions)).min(1).max(profileLanguageOptions.length).optional(),
  recentlyChangedJobs: z.boolean().optional(),
  recentlyPostedOnLinkedIn: z.boolean().optional(),
  maxProfiles: z.number().int().min(25).max(25),
}).strict();
export type LinkedInCandidateSearch = z.infer<typeof linkedInCandidateSearch>;
export type CandidateSearchPreferences = Partial<Omit<
  LinkedInCandidateSearch,
  "maxProfiles" | "seniorityLevel" | "function" | "industry" | "yearsOfExperience" | "yearsAtCompany"
>> & {
  location?: string;
  languages?: string[];
  frenchFromEvidence?: boolean;
  seniorityLevel?: number[];
  function?: number[];
  industry?: number[];
  yearsOfExperience?: number[];
  yearsAtCompany?: number[];
};

export type CandidateProfile = {
  sourceId: string;
  sourceUrl: string;
  name: string;
  headline: string;
  location: string;
  city?: string;
  state?: string;
  country?: string;
  email?: string;
  phone?: string;
  phoneType?: string;
  photoUrl?: string;
  openToWork: boolean | null;
  skills: string[];
  languages?: { name: string; proficiency: string }[];
  evidence: { section: string; text: string }[];
};

function boundedText(value: unknown, limit: number): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function safeHttpsPhoto(value: unknown): string | undefined {
  const raw = typeof value === "string"
    ? value.trim()
    : value && typeof value === "object" && typeof (value as Record<string, unknown>).url === "string"
      ? String((value as Record<string, unknown>).url).trim()
      : "";
  if (!raw || raw.length > 500) return undefined;
  const parsed = URL.parse(raw);
  return parsed && parsed.protocol === "https:" && !parsed.username && !parsed.password
    ? parsed.href
    : undefined;
}

export const frenchRequirement = "French language proficiency";

export function isFrenchRequirement(value: string) {
  return /\b(?:french\s+(?:language|proficiency|fluency|speaking|speaker)|french[- ]speaking|(?:fluency|fluent|proficiency|proficient)\s+(?:in\s+)?french)\b/i.test(value);
}

export function normalizeLinkedInProfileUrl(value: unknown): string | undefined {
  const rawUrl = boundedText(value, 300);
  const url = URL.parse(/^https?:\/\//i.test(rawUrl) ? rawUrl : "https://" + rawUrl);
  const host = url?.hostname.toLowerCase() ?? "";
  if (!url || url.protocol !== "https:" || !/^(?:[a-z]{2,3}\.)?linkedin\.com$/i.test(host) ||
      !/^\/in\/[^/]+\/?$/i.test(url.pathname)) return undefined;
  return "https://www.linkedin.com" + url.pathname.replace(/\/$/, "");
}

export function normalizeInternationalPhone(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const compact = value.trim().replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : undefined;
}

function jobTitle(value: unknown): string {
  const title = boundedText(value, 150).replace(/^JD[ _:-]+/i, "").replace(/\s+-\s+P\d+$/i, "").trim().slice(0, 100);
  if (!title || /https?:\/\/|[\r\n]/i.test(title)) throw new Error("A valid job title is required.");
  return title;
}

function textValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function numberValues(value: unknown): number[] {
  const values = Array.isArray(value) ? value : [value];
  return values.flatMap(item => {
    const number = typeof item === "number"
      ? item
      : typeof item === "string" && /^\d+$/.test(item.trim()) ? Number(item) : NaN;
    return Number.isInteger(number) ? [number] : [];
  });
}

function preferredStrings(preferred: string[] | undefined, jobValue: unknown, maxItems: number): string[] | undefined {
  const values = preferred !== undefined ? preferred : textValues(jobValue);
  const clean = values.map(value => value.trim()).filter(Boolean).slice(0, maxItems);
  return clean.length ? clean : undefined;
}

function preferredNumbers(preferred: number[] | undefined, jobValue: unknown, maxItems: number): number[] | undefined {
  const values = preferred !== undefined ? preferred : numberValues(jobValue);
  return values.length ? values.slice(0, maxItems) : undefined;
}

function preferredHeadcount(preferred: string[] | undefined, jobValue: unknown): string[] | undefined {
  if (preferred !== undefined) return preferred.length ? preferred : undefined;
  const values = textValues(jobValue).filter(value => companyHeadcountSet.has(value));
  return values.length ? values : undefined;
}

function defaultJobTitles(value: unknown): string[] {
  const title = jobTitle(value);
  const managerPrefix = title.match(/^manager\s*[-,:]\s*(.+)$/i);
  if (!managerPrefix) return [title];
  const alternate = `${managerPrefix[1].trim()} Manager`;
  return alternate.toLowerCase() === title.toLowerCase() ? [title] : [title, alternate];
}

function yearsRange(text: string): [number, number] | undefined {
  const range = text.match(/\b(\d{1,2})\s*(?:-|[\u2010-\u2015]|to)\s*(\d{1,2})\s*(?:years?|yrs?)\b/i);
  if (range) return [Number(range[1]), Number(range[2])];
  const lowerBound = text.match(/\b(\d{1,2})\s*\+\s*(?:years?|yrs?)\b/i)
    ?? text.match(/\b(?:at least|minimum of?)\s*(\d{1,2})\s*(?:years?|yrs?)\b/i);
  if (lowerBound) return [Number(lowerBound[1]), Number.POSITIVE_INFINITY];
  const exact = text.match(/\b(\d{1,2})\s*(?:years?|yrs?)\b/i);
  return exact ? [Number(exact[1]), Number(exact[1])] : undefined;
}

function experienceBands(texts: string[]): number[] | undefined {
  const text = texts.join("\n");
  const range = yearsRange(text);
  if (!range) return undefined;
  const [minimum, maximum] = range;
  const bands: [number, number, number][] = [
    [1, 0, 0],
    [2, 1, 2],
    [3, 3, 5],
    [4, 6, 10],
    [5, 11, Number.POSITIVE_INFINITY],
  ];
  const matches = bands.filter(([, start, end]) => start <= maximum && end >= minimum).map(([code]) => code);
  return matches.length ? matches : undefined;
}

const searchQueryStopWords = new Set([
  "a", "an", "and", "as", "at", "by", "experience", "familiarity", "for", "from",
  "description", "in", "industry", "job", "knowledge", "language", "of", "on", "or",
  "overview", "position", "preferred", "proficiency", "proficient", "qualifications",
  "related", "requirements", "required", "responsibilities", "role", "skill", "skills",
  "speaking", "summary", "the", "title", "to", "understanding", "with",
]);
const genericSearchPhrases = new Set([
  "job description", "job overview", "job requirements", "job summary", "key responsibilities", "role overview",
]);
const genericPreferredTerms = new Set([
  "business", "customer", "management", "operation", "operations", "process", "service", "services",
  "support", "system", "systems", "team",
]);
const profileLanguageTerms = new Set([
  ...profileLanguageOptions,
  ...Object.values(profileLanguageAliases).flat(),
].map(value => value.toLowerCase()));

function titleCaseSearchPhrases(sources: unknown[], title: unknown, preferredTerms: Set<string>): string[] {
  const phrasePattern = /\b\p{Lu}[\p{L}\p{M}\p{N}'’&-]*(?:\s+\p{Lu}[\p{L}\p{M}\p{N}'’&-]*){1,3}\b/gu;
  const titleTerms = new Set((jobTitle(title).toLowerCase().match(/\p{L}[\p{L}\p{M}\p{N}'’&-]*/gu) ?? []));
  const phrases: Array<{ value: string; score: number }> = [];
  for (const text of sources.flatMap(textValues)) {
    for (const match of text.matchAll(phrasePattern)) {
      const phrase = match[0].trim();
      const meaningfulTerms = phrase.toLowerCase().split(/\s+/)
        .filter(term => !searchQueryStopWords.has(term) && !profileLanguageTerms.has(term) && !titleTerms.has(term));
      const preferredMatches = meaningfulTerms.filter(term => preferredTerms.has(term)).length;
      if (meaningfulTerms.length >= 2 && !genericSearchPhrases.has(phrase.toLowerCase()) &&
          (!preferredTerms.size || preferredMatches > 0) &&
          !phrases.some(value => value.value.toLowerCase() === phrase.toLowerCase())) {
        phrases.push({ value: phrase, score: meaningfulTerms.length + preferredMatches * 4 });
      }
    }
  }
  return phrases.sort((a, b) => b.score - a.score).map(({ value }) => value);
}

function conciseSearchPhrase(value: string): string {
  return (value.match(/\p{L}[\p{L}\p{M}\p{N}'’&-]*/gu) ?? [])
    .filter(word => !searchQueryStopWords.has(word.toLowerCase()) && !profileLanguageTerms.has(word.toLowerCase()))
    .slice(0, 2)
    .join(" ");
}

function inferredSearchQuery(job: Record<string, unknown>, criteria: { mustHaves?: unknown; niceToHaves?: unknown }): string | undefined {
  const direct = boundedText(job.searchQuery, 4000);
  if (direct) return direct;
  const category = boundedText(job.category, 120);
  const industry = boundedText(job.industry, 120);
  const sector = category || industry;
  const title = jobTitle(job.title)
    .replace(/\b(?:senior|junior|assistant|associate|manager|director|executive|officer|supervisor|lead)\b/gi, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim();
  const keyword = sector && !/\b(?:and|or)\b/i.test(sector)
    ? sector
    : title.split(/\s+/).find(Boolean);
  const sources = [
    job.description, job.requirements, job.skills, job.experience, job.education,
    criteria.mustHaves, criteria.niceToHaves,
  ];
  const preferredTerms = new Set(textValues(criteria.niceToHaves).flatMap(value =>
    (value.toLowerCase().match(/\p{L}[\p{L}\p{M}\p{N}'’&-]*/gu) ?? [])
      .filter(term => !searchQueryStopWords.has(term) && !profileLanguageTerms.has(term) && !genericPreferredTerms.has(term))));
  const domainPhrase = titleCaseSearchPhrases(sources, job.title, preferredTerms)[0];
  const structuredPhrase = [
    ...textValues(job.skills),
    ...textValues(criteria.niceToHaves),
    ...textValues(criteria.mustHaves),
    ...textValues(job.requirements),
  ].map(conciseSearchPhrase).find(Boolean);
  const role = /^operation(?:s)?$/i.test(keyword ?? "") ? "operations" : keyword?.toLowerCase();
  const candidate = domainPhrase ?? structuredPhrase ?? role;
  const query = candidate ? conciseSearchPhrase(candidate).toLowerCase() : "";
  return query || undefined;
}

function inferredFunction(job: Record<string, unknown>): number[] | undefined {
  const direct = numberValues(job.function);
  if (direct.length) return direct;
  const text = [jobTitle(job.title), job.category, job.industry].flatMap(textValues).join(" ");
  const functions: Array<[RegExp, number]> = [
    [/\boperations?\b/i, 18],
    [/\baccount(?:ing|ant)\b/i, 1],
    [/\badministrative|administrator\b/i, 2],
    [/\barts?\s+and\s+design\b/i, 3],
    [/\bbusiness\s+development\b/i, 4],
    [/\bcommunity\s+and\s+social\s+services\b/i, 5],
    [/\bconsult(?:ing|ant)\b/i, 6],
    [/\beducation\b/i, 7],
    [/\bengineer(?:ing)?\b/i, 8],
    [/\bentrepreneur(?:ship)?\b/i, 9],
    [/\bfinance|financial\b/i, 10],
    [/\bhealthcare\b/i, 11],
    [/\bhuman\s+resources?\b/i, 12],
    [/\b(?:information\s+technology|software|it)\b/i, 13],
    [/\blegal\b/i, 14],
    [/\bmarketing\b/i, 15],
    [/\bmedia\s+and\s+communication\b/i, 16],
    [/\bmilitary|protective\s+services\b/i, 17],
    [/\bproduct\s+management\b/i, 19],
    [/\bprogram|project\s+management\b/i, 20],
    [/\bpurchasing\b/i, 21],
    [/\bquality\s+assurance\b/i, 22],
    [/\breal\s+estate\b/i, 23],
    [/\bresearch\b/i, 24],
    [/\bsales\b/i, 25],
  ];
  const match = functions.find(([pattern]) => pattern.test(text));
  return match ? [match[1]] : undefined;
}

function inferredSeniority(job: Record<string, unknown>, experience: number[] | undefined): number[] | undefined {
  const direct = numberValues(job.seniorityLevel);
  if (direct.length) return direct;
  const text = [job.title, job.level].flatMap(textValues).join(" ");
  if (/\b(?:chief|cxo)\b/i.test(text)) return [310];
  if (/\b(?:vice president|vp)\b/i.test(text)) return [300];
  if (/\b(?:owner|partner)\b/i.test(text)) return [320];
  if (/\bdirector\b/i.test(text)) return [220];
  if (/\bentry[- ]level\b/i.test(text) && /\bmanager\b/i.test(text)) return [200];
  if (/\bmanager\b/i.test(text) && (/\bmanager equivalent\b/i.test(text) || (experience ?? []).some(value => value >= 3))) return [210];
  if (/\bstrategic\b/i.test(text)) return [130];
  if (/\bsenior\b/i.test(text)) return [120];
  if (/\bentry[- ]level\b/i.test(text)) return [110];
  if (/\bin training\b/i.test(text)) return [100];
  return undefined;
}

export function buildCandidateSearch(
  job: Record<string, unknown>,
  scorecard: { criteria?: { mustHaves?: unknown; niceToHaves?: unknown } },
  preferences: CandidateSearchPreferences = {},
) {
  const criteria = scorecard.criteria ?? {};
  const languageSources = [
    job.title, job.description, job.language, job.languages, job.skills, job.experience, job.education, job.requirements,
    criteria.mustHaves, criteria.niceToHaves, preferences.languages,
  ].flatMap(textValues);
  const profileLanguages = profileLanguageOptions.filter(language =>
    languageSources.some(text =>
      [language, ...(profileLanguageAliases[language] ?? [])]
        .some(name => new RegExp(`\\b${name}\\b`, "iu").test(text))));
  const locationSources = preferences.locations !== undefined
    ? preferences.locations
    : preferences.location !== undefined
      ? [preferences.location]
      : textValues(job.location);
  const locations = locationSources.map(value => value.trim()).filter(value => value && !/^varies\b/i.test(value)).slice(0, 70);
  const currentJobTitles = preferredStrings(preferences.currentJobTitles, job.currentJobTitles, 50)
    ?? defaultJobTitles(job.title);
  const yearsOfExperience = preferredNumbers(
    preferences.yearsOfExperience,
    job.yearsOfExperience,
    5,
  ) ?? experienceBands([
    ...textValues(job.experience),
    ...textValues(job.description),
    ...textValues(job.requirements),
    ...textValues(criteria.mustHaves),
    ...textValues(criteria.niceToHaves),
  ]);
  const seniorityLevel = preferredNumbers(
    preferences.seniorityLevel,
    job.seniorityLevel,
    10,
  ) ?? inferredSeniority(job, yearsOfExperience);
  const functions = preferredNumbers(preferences.function, job.function, 26) ?? inferredFunction(job);
  const industries = preferredNumbers(preferences.industry, job.industry, 50);
  const yearsAtCompany = preferredNumbers(preferences.yearsAtCompany, job.yearsAtCompany, 5);
  const companyHeadcount = preferredHeadcount(preferences.companyHeadcount, job.companyHeadcount);
  const currentCompanies = preferredStrings(preferences.currentCompanies, job.currentCompanies, 50);
  const pastCompanies = preferredStrings(preferences.pastCompanies, job.pastCompanies, 50);
  const pastJobTitles = preferredStrings(preferences.pastJobTitles, job.pastJobTitles, 50);
  const schools = preferredStrings(preferences.schools, job.schools, 50);
  const names = preferredStrings(preferences.names, job.names, 50);
  const companyHQLocations = preferredStrings(preferences.companyHQLocations, job.companyHQLocations, 70);
  const searchQuery = preferences.searchQuery !== undefined
    ? boundedText(preferences.searchQuery, 4000)
    : inferredSearchQuery(job, criteria);
  const candidateLanguages = new Set([
    ...profileLanguages,
    ...(preferences.profileLanguages ?? []),
  ]);
  if (preferences.frenchFromEvidence) candidateLanguages.delete("French");
  const params = {
    ...(searchQuery ? { searchQuery } : {}),
    ...(locations.length ? { locations } : {}),
    ...(seniorityLevel?.length ? { seniorityLevel: seniorityLevel.map(String) } : {}),
    ...(functions?.length ? { function: functions.map(String) } : {}),
    ...(industries?.length ? { industry: industries.map(String) } : {}),
    ...(yearsOfExperience?.length ? { yearsOfExperience: yearsOfExperience.map(String) } : {}),
    ...(yearsAtCompany?.length ? { yearsAtCompany: yearsAtCompany.map(String) } : {}),
    ...(companyHeadcount?.length ? { companyHeadcount } : {}),
    ...(currentCompanies?.length ? { currentCompanies } : {}),
    ...(pastCompanies?.length ? { pastCompanies } : {}),
    currentJobTitles,
    ...(pastJobTitles?.length ? { pastJobTitles } : {}),
    ...(schools?.length ? { schools } : {}),
    ...(names?.length ? { names } : {}),
    ...(companyHQLocations?.length ? { companyHQLocations } : {}),
    ...(candidateLanguages.size ? { profileLanguages: [...candidateLanguages] } : {}),
    ...(preferences.recentlyChangedJobs !== undefined
      ? { recentlyChangedJobs: preferences.recentlyChangedJobs }
      : typeof job.recentlyChangedJobs === "boolean" ? { recentlyChangedJobs: job.recentlyChangedJobs } : {}),
    ...(preferences.recentlyPostedOnLinkedIn !== undefined
      ? { recentlyPostedOnLinkedIn: preferences.recentlyPostedOnLinkedIn }
      : typeof job.recentlyPostedOnLinkedIn === "boolean" ? { recentlyPostedOnLinkedIn: job.recentlyPostedOnLinkedIn } : {}),
    maxProfiles: 25,
  };
  return linkedInCandidateSearch.parse({
    ...params,
  });
}

export function normalizeLinkedInCandidate(value: unknown): CandidateProfile | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const sourceUrl = normalizeLinkedInProfileUrl(row.profileUrl);
  if (!sourceUrl) return null;
  const name = [boundedText(row.firstName, 80), boundedText(row.lastName, 80)].filter(Boolean).join(" ");
  if (!name) return null;
  const flag = typeof row.openToWork === "boolean" ? row.openToWork :
    typeof row.openToWork === "string" && /^(true|false)$/i.test(row.openToWork.trim())
      ? row.openToWork.trim().toLowerCase() === "true" : null;
  const evidence: CandidateProfile["evidence"] = [];
  const about = boundedText(row.about, 4000);
  if (about) evidence.push({ section: "About", text: about });
  for (const section of ["experience", "education", "projects"] as const) {
    if (!Array.isArray(row[section])) continue;
    for (const item of row[section].slice(0, 30)) {
      if (!item || typeof item !== "object") continue;
      const fields = item as Record<string, unknown>;
      const text = [fields.title, fields.position, fields.company, fields.description, fields.school, fields.degree]
        .map(value => boundedText(value, 1200)).filter(Boolean).join(" · ");
      if (text) evidence.push({ section, text });
    }
  }
  const skills = Array.isArray(row.skills) ? row.skills.map(skill => {
    if (typeof skill === "string") return boundedText(skill, 100);
    return skill && typeof skill === "object" ? boundedText((skill as Record<string, unknown>).name, 100) : "";
  }).filter(Boolean).slice(0, 80) : [];
  const languages = Array.isArray(row.languages) ? row.languages.slice(0, 50).flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Record<string, unknown>;
    const name = boundedText(raw.name, 100);
    return name ? [{ name, proficiency: boundedText(raw.proficiency, 100) }] : [];
  }) : [];
  const photoUrl = safeHttpsPhoto(
    row.profilePicture ?? row.profilePicUrl ?? row.photoUrl ?? row.pictureUrl ?? row.avatarUrl ?? row.photo ?? row.imageUrl ?? row.img,
  );
  const city = boundedText(row.city, 100);
  const state = boundedText(row.state, 100);
  const country = boundedText(row.country, 100);
  return {
    sourceId: boundedText(row.profileId, 150) || sourceUrl.slice("https://www.linkedin.com".length).toLowerCase(),
    sourceUrl,
    name,
    headline: boundedText(row.headline, 300),
    location: [city, state, country].filter(Boolean).join(", "),
    ...(city ? { city } : {}),
    ...(state ? { state } : {}),
    ...(country ? { country } : {}),
    ...(photoUrl ? { photoUrl } : {}),
    openToWork: flag,
    skills,
    languages,
    evidence,
  };
}
