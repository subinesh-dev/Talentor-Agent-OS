import { enqueueCandidateSearches, processCandidateSearch, runCandidateIntakeTargetRequest } from "./candidate-sourcing.js";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { agentDatabase } from "./agent-server-db.js";
import { scanHostedDrive, type DriveScanResult } from "./hosted-drive.js";
import { indexHostedResume } from "./hosted-resumes.js";
import { prepareCandidateIntakeProfiles } from "./candidate-intake-profile.js";
import { synthesizeContent } from "./content-synthesis-graph.js";
import type { Database } from "./db.js";

const State = Annotation.Root({
  driveScan: Annotation<DriveScanResult>(),
  resumesIndexed: Annotation<number>(),
  resumesUnreadable: Annotation<number>(),
  profilesPrepared: Annotation<number>(),
  request: Annotation<unknown>(),
  result: Annotation<unknown>(),
});

export function buildCandidateIntakeGraph(database?: Database) {
  return new StateGraph(State)
  .addNode("handle_targets", async ({ request }) => {
    if (
      request &&
      typeof request === "object" &&
      (request as { operation?: unknown }).operation === "summarize_candidate"
    ) {
      const req = request as { sourceText?: unknown; context?: unknown };
      const sourceText = typeof req.sourceText === "string" ? req.sourceText.trim().slice(0, 16000) : "";
      const context = typeof req.context === "string" ? req.context.trim().slice(0, 2000) : undefined;
      if (!sourceText) throw new Error("Candidate content is required to summarize.");
      return {
        result: await synthesizeContent({
          kind: "candidate_summary",
          sourceText,
          instruction: "Summarize this candidate clearly in 3-5 concise bullet points covering their current or recent roles, core skills, domain experience, and location or availability.",
          context,
        }),
      };
    }
    return {
      result: await runCandidateIntakeTargetRequest(database ?? await agentDatabase(), request),
    };
  })
  .addNode("scan_private_drive", async () => ({
    driveScan: await scanHostedDrive(database ?? await agentDatabase()),
  }))
  .addNode("index_resumes", async (_state, config) => {
    const db = database ?? await agentDatabase();
    let resumesIndexed = 0;
    let resumesUnreadable = 0;
    for (let attempted = 0; attempted < 4; attempted++) {
      const result = await indexHostedResume(db, config);
      if (result === "idle") break;
      if (result === "indexed") resumesIndexed++;
      else resumesUnreadable++;
    }
    return { resumesIndexed, resumesUnreadable };
  })
  .addConditionalEdges(START, ({ request }) => request ? "handle_targets" : "scan_private_drive", [
    "handle_targets",
    "scan_private_drive",
  ])
  .addEdge("handle_targets", END)
  .addEdge("scan_private_drive", "index_resumes")
  .addNode("prepare_candidate_profiles", async () => ({
    profilesPrepared: await prepareCandidateIntakeProfiles(database ?? await agentDatabase()),
  }))
  .addEdge("index_resumes", "prepare_candidate_profiles")
  .addNode("source_candidates", async () => {
    const db = database ?? await agentDatabase();
    await enqueueCandidateSearches(db);
    await processCandidateSearch(db);
    return {};
  })
  .addEdge("prepare_candidate_profiles", "source_candidates")
  .addEdge("source_candidates", END)
    .compile();
}

export const graph = buildCandidateIntakeGraph();
