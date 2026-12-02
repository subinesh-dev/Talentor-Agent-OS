import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { agentDatabase } from "./agent-server-db.js";
import { buildJobDiscoveryGraph } from "./job-discovery-graph.js";
import { buildCandidateIntakeGraph } from "./candidate-intake-graph.js";
import { buildJobPostDraftingGraph } from "./job-post-drafting-graph.js";
import { buildMatchEvidenceGraph } from "./match-evidence-graph.js";
import { invokeDevWorkflow } from "./dev-workflow-trace.js";
import { tick } from "./workflow.js";
import type { Database } from "./db.js";

type Status = "completed" | "failed";
type Step = "discovery" | "recruitment_queue" | "intake" | "drafting" | "match";
const State = Annotation.Root({
  scheduleMode: Annotation<"discovery" | "maintenance">(),
  steps: Annotation<Partial<Record<Step, Status>>>({
    reducer: (previous, next) => ({ ...previous, ...next }),
    default: () => ({}),
  }),
  completed: Annotation<boolean>(),
  matchesReviewed: Annotation<number>(),
  matchesSaved: Annotation<number>(),
});
const metadata = { purpose: "talentor-coordinator-schedule" };

async function runStep<T>(step: Step, run: () => Promise<T>) {
  try {
    const result = await run();
    return { steps: { [step]: "completed" as const }, result };
  } catch (error) {
    console.error(
      `Talentor Coordinator could not complete ${step}:`,
      error instanceof Error ? error.message : "Unknown error",
    );
    return { steps: { [step]: "failed" as const } };
  }
}

export function buildAgentWorkerGraph(database?: Database) {
  const discovery = buildJobDiscoveryGraph(database);
  const intake = buildCandidateIntakeGraph(database);
  const drafting = buildJobPostDraftingGraph(database);
  const match = buildMatchEvidenceGraph({ db: database });

  return new StateGraph(State)
  .addNode("run_job_discovery", async () => {
    const { steps } = await runStep("discovery", () =>
      invokeDevWorkflow("discovery", { runName: "Scheduled job discovery", metadata },
        (config) => discovery.invoke({ request: { operation: "scheduled" } }, config)));
    return { steps };
  })
  .addNode("process_recruitment_queue", async () => {
    if (database) {
      return { steps: { recruitment_queue: "completed" as const } };
    }
    const { steps } = await runStep("recruitment_queue", async () =>
      tick(await agentDatabase()));
    return { steps };
  })
  .addNode("run_job_post_drafting", async () => {
    const { steps } = await runStep("drafting", () =>
      invokeDevWorkflow("drafting", { runName: "Scheduled job post drafting", metadata },
        (config) => drafting.invoke({}, config)));
    return { steps };
  })
  .addNode("run_candidate_intake", async () => {
    const { steps, result } = await runStep("intake", () =>
      invokeDevWorkflow("intake", { runName: "Scheduled candidate intake", metadata },
        (config) => intake.invoke({}, config)));
    return { steps: result?.driveScan?.status === "failed" ? { intake: "failed" as const } : steps };
  })
  .addNode("run_match_backup", async () => {
    const { steps, result } = await runStep("match", () =>
      invokeDevWorkflow("match", { runName: "Scheduled match backup", metadata },
        (config) => match.invoke({}, config)));
    return { steps, matchesReviewed: result?.matchesReviewed ?? 0, matchesSaved: result?.matchesSaved ?? 0 };
  })
  .addNode("report_cycle", ({ steps }) => ({
    completed: Object.values(steps).every((status) => status === "completed"),
  }))
  .addConditionalEdges(START, ({ scheduleMode }) =>
    scheduleMode === "maintenance" ? "process_recruitment_queue" : "run_job_discovery",
    ["process_recruitment_queue", "run_job_discovery"])
  .addConditionalEdges("run_job_discovery", ({ scheduleMode }) =>
    scheduleMode === "discovery" ? "report_cycle" : "process_recruitment_queue",
    ["report_cycle", "process_recruitment_queue"])
  .addEdge("process_recruitment_queue", "run_job_post_drafting")
  .addEdge("run_job_post_drafting", "run_candidate_intake")
  .addEdge("run_candidate_intake", "run_match_backup")
  .addEdge("run_match_backup", "report_cycle")
  .addEdge("report_cycle", END)
  .compile();
}

export const graph = buildAgentWorkerGraph();
