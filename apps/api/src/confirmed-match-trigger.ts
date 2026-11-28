import { randomUUID } from "node:crypto";
import { agentServerEnabled } from "./config.js";
import type { Database } from "./db.js";
import { invokeDevWorkflow } from "./dev-workflow-trace.js";
import { buildMatchEvidenceGraph } from "./match-evidence-graph.js";

export function startConfirmedJobMatch(
  db: Database,
  { jobId, confirmedAt }: { jobId: string; confirmedAt: string },
) {
  if (!agentServerEnabled() || process.env.VERCEL || process.env.TALENTOR_IMMEDIATE_MATCH_DEV !== "true") return;

  const runId = randomUUID();
  setImmediate(() => {
    void invokeDevWorkflow("match", {
      runId,
      runName: "Match after vacancy confirmation",
      metadata: { purpose: "talentor-confirmation-match" },
    }, (config) => buildMatchEvidenceGraph({ db, jobId, confirmedAt }).invoke({}, config)).catch(() => {
      console.warn("Immediate dev matching failed. The scheduled worker will retry eligible jobs.");
    });
  });
  return runId;
}
