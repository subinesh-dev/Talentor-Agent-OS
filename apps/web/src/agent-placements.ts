export type LocalPlacementEntry = {
  id: string;
  kind: "placement";
  created_at: string;
  data: {
    id: string;
    jobId: string;
    clientId: string;
    candidateId: string;
    resumeHash: string;
    candidateName: string;
    fileName: string;
    cvScore: number | null;
    jobTitle: string;
    company: string;
    location: string;
    status: "Passed";
    source: "agent_match";
    passedAt: string;
    localOnly: true;
  };
};

const STORAGE_KEY = "talentor.agentMatch.placements.v1";

function entryKey(jobId: string, candidateOrHash: string) {
  return `${jobId}:${candidateOrHash}`;
}

export function readLocalPlacements(): LocalPlacementEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalPlacements(items: LocalPlacementEntry[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota / restricted context errors.
  }
}

export function setLocalPlacementPassed(
  input: {
    jobId: string;
    clientId?: string;
    jobTitle?: string;
    company?: string;
    location?: string;
    resumeHash: string;
    candidateName: string;
    fileName?: string;
    cvScore?: number | null;
  },
  passed: boolean,
) {
  const existing = readLocalPlacements().filter(
    (item) =>
      !(item.data.jobId === input.jobId && item.data.resumeHash === input.resumeHash),
  );
  if (passed) {
    const now = new Date().toISOString();
    const id = `local_pl_${input.jobId}_${input.resumeHash.slice(0, 12)}`;
    existing.unshift({
      id,
      kind: "placement",
      created_at: now,
      data: {
        id,
        jobId: input.jobId,
        clientId: input.clientId ?? "",
        candidateId: input.resumeHash,
        resumeHash: input.resumeHash,
        candidateName: input.candidateName,
        fileName: input.fileName ?? "",
        cvScore: input.cvScore ?? null,
        jobTitle: input.jobTitle ?? "",
        company: input.company ?? "",
        location: input.location ?? "",
        status: "Passed",
        source: "agent_match",
        passedAt: now,
        localOnly: true,
      },
    });
  }
  writeLocalPlacements(existing);
}

export function mergePlacementRecords<
  T extends { id?: string; kind?: string; created_at?: string; data?: Record<string, any> },
>(records: T[]): T[] {
  const serverPlacements = records.filter((r) => r.kind === "placement");
  const seen = new Set(
    serverPlacements.flatMap((r) => {
      const keys: string[] = [];
      if (r.data?.jobId && r.data?.resumeHash) keys.push(entryKey(r.data.jobId, r.data.resumeHash));
      if (r.data?.jobId && r.data?.candidateId) keys.push(entryKey(r.data.jobId, r.data.candidateId));
      return keys;
    }),
  );
  const locals = readLocalPlacements().filter(
    (item) => !seen.has(entryKey(item.data.jobId, item.data.resumeHash)),
  );
  return [...serverPlacements, ...(locals as unknown as T[])];
}
