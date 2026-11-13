import { z } from "zod";

export type ContactRelationship =
  | "verified_job_poster"
  | "published_application_contact"
  | "recommended_hiring_contact"
  | "company_hiring_contact"
  | "unverified_candidate";

export type ContactVerificationStatus =
  | "verified"
  | "provider_reported"
  | "published_in_description"
  | "unverified";

export type ContactEvidence = {
  relationship: ContactRelationship;
  name?: string | null;
  role?: string | null;
  email?: string | null;
  phone?: string | null;
  linkedinUrl?: string | null;
  sourceProvider: string;
  evidenceUrl?: string | null;
  evidenceSnippet?: string | null;
  verificationStatus: ContactVerificationStatus;
  observedAt: string;
};

// Patterns indicating application or recruitment inquiries
const APPLICATION_CONTEXT_PATTERNS = [
  /\bhow\s+to\s+apply\b/i,
  /\bsend\s+(?:your\s+)?(?:resume|cv|application|profile)\b/i,
  /\bapply\s+(?:at|to|via|by|with)\b/i,
  /\bforward\s+(?:your\s+)?(?:resume|cv)\b/i,
  /\b(?:contact|reach\s+out|email|e-mail)\s+(?:us|our\s+team|hiring|recruitment|to|at)?\b/i,
  /\b(?:recruitment|hiring|job|career|application)s?\s*(?:inquiries|queries|questions|contact)\b/i,
  /\bplease\s+(?:contact|write\s+to|reach\s+out)\b/i,
];

// Domains/emails to ignore as false positives
const IGNORED_DOMAINS = new Set([
  "w3.org",
  "schema.org",
  "sentry.io",
]);

export function extractPublishedContacts(
  description: string,
  sourceUrl: string,
  provider = "mantiks"
): ContactEvidence[] {
  if (!description || typeof description !== "string") {
    return [];
  }

  const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gi;
  const found = new Map<string, ContactEvidence>();
  const now = new Date().toISOString();

  for (const match of description.matchAll(emailRegex)) {
    const rawEmail = match[0];
    const email = rawEmail.toLowerCase();

    // Check basic email syntax
    if (!z.string().email().safeParse(email).success) continue;

    // Filter out obvious false positives and static assets
    const domain = email.split("@")[1];
    if (!domain || IGNORED_DOMAINS.has(domain)) continue;
    if (/\.(?:png|jpg|jpeg|gif|svg|webp|css|js)$/i.test(email)) continue;
    if (found.has(email)) continue;

    const index = match.index ?? 0;
    const start = Math.max(0, index - 160);
    const end = Math.min(description.length, index + match[0].length + 160);
    const evidenceSnippet = description.slice(start, end).trim();

    // Check if nearby context mentions application/hiring
    const hasApplicationContext = APPLICATION_CONTEXT_PATTERNS.some((pattern) =>
      pattern.test(evidenceSnippet)
    );

    // Context classification:
    // Important distinction: We never invent a contact name from an email username (e.g. sean.lim -> Sean Lim).
    // We only attach a name if explicitly written out in the nearby text like "Contact Sean Lim at..."
    let explicitName: string | null = null;
    let explicitRole: string | null = null;

    // Look for explicit name patterns like "Contact <FirstName LastName> at <email>" or "Send to <FirstName LastName> (<Role>)"
    const nameRoleMatch = evidenceSnippet.match(
      /(?:contact|reach|to|ask for)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})(?:,\s*([A-Za-z\s&]{3,40}))?\s*(?:at|via|on|:)?\s*[\w.-]+@/i
    );
    if (nameRoleMatch) {
      explicitName = nameRoleMatch[1].trim();
      if (nameRoleMatch[2]) {
        explicitRole = nameRoleMatch[2].trim();
      }
    }

    found.set(email, {
      relationship: "published_application_contact",
      name: explicitName,
      role: explicitRole,
      email,
      phone: null,
      linkedinUrl: null,
      sourceProvider: provider,
      evidenceUrl: sourceUrl,
      evidenceSnippet,
      verificationStatus: "published_in_description",
      observedAt: now,
    });
  }

  return [...found.values()];
}
