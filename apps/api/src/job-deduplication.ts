import { createHash } from "node:crypto";

export function extractLinkedInJobId(urlStr: string): string | null {
  try {
    const u = new URL(urlStr);
    // Patterns:
    // /jobs/view/4482943207/
    // /jobs/view/senior-software-engineer-at-company-4482943207
    // ?currentJobId=4482943207
    const currentJobId = u.searchParams.get("currentJobId");
    if (currentJobId && /^\d+$/.test(currentJobId)) {
      return currentJobId;
    }

    const match = u.pathname.match(/\/jobs\/view\/(?:[a-z0-9_-]+-)?(\d+)/i);
    if (match && match[1]) {
      return match[1];
    }
    return null;
  } catch {
    return null;
  }
}

export function normalizeJobUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = "";
    // Remove analytics and tracking query parameters
    const paramsToDelete: string[] = [];
    for (const key of u.searchParams.keys()) {
      if (
        key.startsWith("utm_") ||
        key === "ref" ||
        key === "trackingId" ||
        key === "trk" ||
        key === "position" ||
        key === "pageNum"
      ) {
        paramsToDelete.push(key);
      }
    }
    for (const k of paramsToDelete) {
      u.searchParams.delete(k);
    }
    u.searchParams.sort();
    return u.toString().replace(/\/$/, "");
  } catch {
    return rawUrl.trim();
  }
}

export function computeCanonicalFingerprint(normalizedUrl: string): string {
  return createHash("sha256").update(normalizedUrl).digest("hex");
}

export function computeRepostGroupId(
  company: string,
  title: string,
  location = "Singapore"
): string {
  const normCompany = company
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, "");
  const normTitle = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]/g, " ")
    .replace(/\s+/g, " ");
  const normLoc = location.toLowerCase().trim();

  return createHash("sha256")
    .update(`${normCompany}:${normTitle}:${normLoc}`)
    .digest("hex")
    .slice(0, 24);
}
