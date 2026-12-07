import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import type { RunnableConfig } from "@langchain/core/runnables";
import { planDiscoveryWithGemini, searchSchema, validateSearchMessage } from "./discovery-planner.js";
import { fetchMindcaseJobsDirect, MindcaseError } from "./providers/mindcase.js";
import { mindcaseRequest, mindcaseSources } from "./providers/mindcase-sources.js";
import { agentDatabase } from "./agent-server-db.js";
import { tickDiscoveryAuto } from "./discovery-auto.js";
import { discoveryChatTick } from "./discovery-chat.js";
import { discoveryTick } from "./discovery.js";
import { discoveryOfficePhase } from "./discovery-spans.js";
import { scanJobDrive } from "./job-drive.js";
import { synthesizeContent } from "./content-synthesis-graph.js";
import type { Database } from "./db.js";

const requestSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("scheduled") }).strict(),
  z.object({
    operation: z.literal("plan"),
    message: z.string().max(1200),
    previous: z.array(searchSchema).max(8).nullable(),
  }).strict(),
  z.object({
    operation: z.literal("search"),
    run: z.object({
      source: z.enum(mindcaseSources).default("linkedin"),
      board: z.string().max(100).default(""),
      idempotencyKey: z.string().uuid(),
      jobId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).nullish(),
      params: z.object({
        jobTitles: z.string().min(2).max(160),
        locations: z.string().max(160).regex(/\bsingapore\b/i),
        maxResults: z.number().int().min(1).max(50),
        postedLimit: z.enum(["week", "month"]),
      }).strict(),
      createdAt: z.iso.datetime(),
    }).strict(),
  }).strict(),
  z.object({
    operation: z.literal("summarize_job"),
    sourceText: z.string().trim().min(1).max(16000),
    context: z.string().trim().max(2000).optional(),
  }).strict(),
]);

const State = Annotation.Root({
  request: Annotation<unknown>(),
  result: Annotation<unknown>(),
});

async function plan(state: typeof State.State, config: RunnableConfig) {
  const request = requestSchema.parse(state.request);
  if (request.operation !== "plan") throw Error("Expected a planning request.");
  const message = validateSearchMessage(request.message);
  return { result: await planDiscoveryWithGemini(message, request.previous, async () => {}, config) };
}

async function search(state: typeof State.State, config: RunnableConfig) {
  const request = requestSchema.parse(state.request);
  if (request.operation !== "search") throw Error("Expected a Mindcase search request.");
  const { run } = request;
  validateSearchMessage(`Jobs for ${run.params.jobTitles} in ${run.params.locations}`);
  mindcaseRequest(run.source, run.params, run.board);
  let jobId = run.jobId ?? null;
  try {
    const result = await discoveryOfficePhase("office_discovery_search", () => fetchMindcaseJobsDirect({
      ...run,
      checkpoint: async (id) => { jobId = id; },
    }, undefined, undefined, config), config);
    return { result: { jobId, result } };
  } catch (error) {
    const status = error instanceof MindcaseError && error.pending ? "pending"
      : error instanceof MindcaseError && error.terminal ? "terminal" : "unavailable";
    return { result: { jobId, error: status } };
  }
}

export function buildJobDiscoveryGraph(database?: Database) {
  return new StateGraph(State)
  .addNode("plan_with_gemini", plan)
  .addNode("search_mindcase", search)
  .addNode("summarize_job", async ({ request }) => {
    const parsed = requestSchema.parse(request);
    if (parsed.operation !== "summarize_job") throw Error("Expected a job summary request.");
    return {
      result: await synthesizeContent({
        kind: "job_summary",
        sourceText: parsed.sourceText,
        instruction: "Summarize this job clearly in 3-5 concise bullet points covering the role focus, key responsibilities, required qualifications, and location or work setup.",
        context: parsed.context,
      }),
    };
  })
  .addNode("queue_due_searches", async () => {
    await tickDiscoveryAuto(database ?? await agentDatabase());
    return {};
  })
  .addNode("process_queued_searches", async (_state, config) => {
    const db = database ?? await agentDatabase();
    await discoveryChatTick(db, undefined, undefined, undefined, config);
    await discoveryTick(db, undefined, false, 10, false, "system", undefined, config);
    const driveScan = await scanJobDrive(db);
    return { result: { queueChecked: true, driveScan } };
  })
  .addConditionalEdges(START, (state) => requestSchema.parse(state.request).operation, {
    plan: "plan_with_gemini",
    search: "search_mindcase",
    scheduled: "queue_due_searches",
    summarize_job: "summarize_job",
  })
  .addEdge("queue_due_searches", "process_queued_searches")
  .addEdge("process_queued_searches", END)
  .addEdge("plan_with_gemini", END)
  .addEdge("search_mindcase", END)
  .addEdge("summarize_job", END)
    .compile();
}

export const graph = buildJobDiscoveryGraph();
