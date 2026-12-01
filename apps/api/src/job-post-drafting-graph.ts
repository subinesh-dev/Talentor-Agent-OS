import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { agentDatabase } from "./agent-server-db.js";
import { prepareConfirmedJobDrafts } from "./hosted-job-outputs.js";
import { buildReviewOutreach, reviewDraftRequest } from "./review-outreach-drafts.js";
import { rewriteOutreach } from "./outreach-rewrite.js";
import type { Database } from "./db.js";

const State = Annotation.Root({
  draftsPrepared: Annotation<number>(),
  request: Annotation<unknown>(),
  result: Annotation<unknown>(),
});

export function buildJobPostDraftingGraph(database?: Database) {
  return new StateGraph(State)
  .addNode("prepare_confirmed_job_drafts", async (_state, config) => ({
    draftsPrepared: await prepareConfirmedJobDrafts(database ?? await agentDatabase(), config),
  }))
  .addNode("prepare_review_outreach", async ({ request }) => {
    const input = reviewDraftRequest.parse(request);
    const db = database ?? await agentDatabase();
    return { result: input.operation === "outreach_draft"
      ? await buildReviewOutreach(db, input.jobId)
      : await rewriteOutreach(db, input) };
  })
  .addConditionalEdges(START, ({ request }) => request ? "prepare_review_outreach" : "prepare_confirmed_job_drafts",
    ["prepare_review_outreach", "prepare_confirmed_job_drafts"])
  .addEdge("prepare_review_outreach", END)
  .addEdge("prepare_confirmed_job_drafts", END)
    .compile();
}

export const graph = buildJobPostDraftingGraph();
