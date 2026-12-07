import { randomUUID } from "node:crypto";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { agentDatabase } from "./agent-server-db.js";
import type { Database } from "./db.js";
import { matchConfirmedJob } from "./hosted-job-outputs.js";
import { editJobScorecard, scorecardEdit } from "./job-match-scorecard.js";
import { criteriaRevisionRequest, reviseMatchCriteria } from "./match-criteria.js";

const parametersRequest = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("revise_criteria"),
    job: z.record(z.string(), z.unknown()),
    input: criteriaRevisionRequest,
  }).strict(),
  z.object({
    operation: z.literal("save_scorecard"),
    jobId: z.string().min(1).max(150),
    edit: scorecardEdit,
    userId: z.string().min(1),
  }).strict(),
]);

const State = Annotation.Root({
  outcome: Annotation<"completed" | "already_claimed_or_current">(),
  matchesReviewed: Annotation<number>(),
  matchesSaved: Annotation<number>(),
  confirmationToStartMs: Annotation<number>(),
  request: Annotation<unknown>(),
  result: Annotation<unknown>(),
});

export function buildMatchEvidenceGraph(
  input?: { db?: Database; jobId?: string; confirmedAt?: string },
) {
  return new StateGraph(State)
    .addNode("configure_parameters", async ({ request }) => {
      const parsed = parametersRequest.parse(request);
      if (parsed.operation === "revise_criteria") {
        return { result: await reviseMatchCriteria(parsed.job, parsed.input) };
      }
      const db = input?.db ?? await agentDatabase();
      return { result: await editJobScorecard(db, parsed.jobId, parsed.edit, parsed.userId) };
    })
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
    .addConditionalEdges(START, ({ request }) => request ? "configure_parameters" : "match_confirmed_job", [
      "configure_parameters",
      "match_confirmed_job",
    ])
    .addEdge("configure_parameters", END)
    .addEdge("match_confirmed_job", END)
    .compile();
}

export const graph = buildMatchEvidenceGraph();
