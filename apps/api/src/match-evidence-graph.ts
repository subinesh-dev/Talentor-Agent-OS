import { randomUUID } from "node:crypto";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { agentDatabase } from "./agent-server-db.js";
import type { Database } from "./db.js";
import { matchConfirmedJob } from "./hosted-job-outputs.js";

const State = Annotation.Root({
  outcome: Annotation<"completed" | "already_claimed_or_current">(),
  matchesReviewed: Annotation<number>(),
  matchesSaved: Annotation<number>(),
  confirmationToStartMs: Annotation<number>(),
});

export function buildMatchEvidenceGraph(
  input?: { db?: Database; jobId?: string; confirmedAt?: string },
) {
  return new StateGraph(State)
    .addNode("match_confirmed_job", async (_state, config) => {
      const db = input?.db ?? await agentDatabase();
      const result = await matchConfirmedJob(db, randomUUID(), input?.jobId, config);
      return {
        outcome: result ? "completed" as const : "already_claimed_or_current" as const,
        matchesReviewed: result?.reviewed ?? 0,
        matchesSaved: result?.saved ?? 0,
        ...(result && input?.confirmedAt ? {
          confirmationToStartMs: Math.max(0, result.claimedAt - Date.parse(input.confirmedAt)),
        } : {}),
      };
    })
    .addEdge(START, "match_confirmed_job")
    .addEdge("match_confirmed_job", END)
    .compile();
}

export const graph = buildMatchEvidenceGraph();
