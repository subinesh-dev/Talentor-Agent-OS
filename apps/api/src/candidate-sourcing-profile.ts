import { z } from "zod";

export const linkedInCandidateSearch = z.object({
  currentJobTitles: z.array(z.string().trim().min(1).max(100)).min(1).max(1),
  locations: z.array(z.string().trim().min(1).max(100)).length(1),
  searchQuery: z.literal("French").optional(),
  maxProfiles: z.number().int().min(25).max(25),
}).strict();

export type CandidateProfile = {
  sourceId: string;
  sourceUrl: string;
  name: string;
  headline: string;
  location: string;
  openToWork: boolean | null;
  skills: string[];
  languages?: { name: string; proficiency: string }[];
  evidence: { section: string; text: string }[];
};

function boundedText(value: unknown, limit: number): string {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

export const frenchRequirement = "French language proficiency";

export function isFrenchRequirement(value: string) {
  return /\b(?:french\s+(?:language|proficiency|fluency|speaking|speaker)|french[- ]speaking|(?:fluency|fluent|proficiency|proficient)\s+(?:in\s+)?french)\b/i.test(value);
}

function jobTitle(value: unknown): string {
  const title = boundedText(value, 150).replace(/^JD[ _:-]+/i, "").replace(/\s+-\s+P\d+$/i, "").trim().slice(0, 100);
  if (!title || /https?:\/\/|[\r\n]/i.test(title)) throw new Error("A valid job title is required.");
  return title;
}

export function buildCandidateSearch(job: { title?: unknown }, scorecard: { criteria?: { mustHaves?: unknown } }, french = false, location = "Singapore") {
  const required = scorecard.criteria?.mustHaves;
  return linkedInCandidateSearch.parse({
    currentJobTitles: [jobTitle(job.title)],
    locations: [location],
    ...(french || (Array.isArray(required) && required.some(item => typeof item === "string" && isFrenchRequirement(item))) ? { searchQuery: "French" } : {}),
    maxProfiles: 25,
  });
}

export function normalizeLinkedInCandidate(value: unknown): CandidateProfile | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const rawUrl = boundedText(row.profileUrl, 300);
  const url = URL.parse(/^https?:\/\//i.test(rawUrl) ? rawUrl : "https://" + rawUrl);
  if (!url || url.protocol !== "https:" || !["linkedin.com", "www.linkedin.com"].includes(url.hostname.toLowerCase()) ||
      !/^\/in\/[^/]+\/?$/i.test(url.pathname)) return null;
  url.search = "";
  url.hash = "";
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
  return {
    sourceId: boundedText(row.profileId, 150) || url.pathname.toLowerCase().replace(/\/$/, ""),
    sourceUrl: url.origin + url.pathname.replace(/\/$/, ""),
    name,
    headline: boundedText(row.headline, 300),
    location: [row.city, row.state, row.country].map(part => boundedText(part, 100)).filter(Boolean).join(", "),
    openToWork: flag,
    skills,
    languages,
    evidence,
  };
}
