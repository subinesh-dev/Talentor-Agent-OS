import { enqueueCandidateSearches, processCandidateSearch } from "./candidate-sourcing.js";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { agentDatabase } from "./agent-server-db.js";
import { scanHostedDrive, type DriveScanResult } from "./hosted-drive.js";
import { indexHostedResume } from "./hosted-resumes.js";
import { prepareCandidateIntakeProfiles } from "./candidate-intake-profile.js";

const State = Annotation.Root({
  driveScan: Annotation<DriveScanResult>(),
  resumesIndexed: Annotation<number>(),
  resumesUnreadable: Annotation<number>(),
  profilesPrepared: Annotation<number>(),
});

export function buildCandidateIntakeGraph() {
  return new StateGraph(State)
  .addNode("scan_private_drive", async () => ({
    driveScan: await scanHostedDrive(await agentDatabase()),
  }))
  .addNode("index_resumes", async (_state, config) => {
    const db = await agentDatabase();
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
  .addEdge(START, "scan_private_drive")
  .addEdge("scan_private_drive", "index_resumes")
  .addNode("prepare_candidate_profiles", async () => ({
    profilesPrepared: await prepareCandidateIntakeProfiles(await agentDatabase()),
  }))
  .addEdge("index_resumes", "prepare_candidate_profiles")
  .addNode("source_candidates", async () => {
    const db = await agentDatabase();
    await enqueueCandidateSearches(db);
    await processCandidateSearch(db);
    return {};
  })
  .addEdge("prepare_candidate_profiles", "source_candidates")
  .addEdge("source_candidates", END)
    .compile();
}

export const graph = buildCandidateIntakeGraph();
