import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { agentDatabase } from "./agent-server-db.js";
import { tickDiscoveryAuto } from "./discovery-auto.js";
import { discoveryChatTick } from "./discovery-chat.js";
import { discoveryTick } from "./discovery.js";
import { tick } from "./workflow.js";
import { indexHostedResume } from "./hosted-resumes.js";
import { randomUUID } from "node:crypto";
import { scanHostedDrive } from "./hosted-drive.js";
import { matchConfirmedJob, prepareConfirmedJobDrafts } from "./hosted-job-outputs.js";

const WorkerState = Annotation.Root({ completed: Annotation<boolean>(), matchesReviewed: Annotation<number>(), matchesSaved: Annotation<number>() });

// Keep job details, credentials, and candidate data inside database-backed nodes.
export const graph = new StateGraph(WorkerState)
  .addNode("queue_due_searches", async () => {
    await tickDiscoveryAuto(await agentDatabase());
    return {};
  })
  .addNode("process_job_discovery", async () => {
    const db = await agentDatabase();
    await discoveryChatTick(db);
    await discoveryTick(db);
    return {};
  })
  .addNode("process_recruitment_tasks", async () => {
    await tick(await agentDatabase());
    return {};
  })
  .addNode("scan_private_drive", async () => {
    await scanHostedDrive(await agentDatabase());
    return {};
  })
  .addNode("index_private_resume", async () => {
    const db = await agentDatabase();
    for (let indexed = 0; indexed < 4; indexed++) {
      if (!(await indexHostedResume(db))) break;
    }
    return {};
  })
  .addNode("prepare_confirmed_job_drafts", async () => {
    await prepareConfirmedJobDrafts(await agentDatabase());
    return {};
  })
  .addNode("match_confirmed_jobs", async () => {
    const result = await matchConfirmedJob(await agentDatabase(), randomUUID());
    return { completed: true, matchesReviewed: result?.reviewed ?? 0, matchesSaved: result?.saved ?? 0 };
  })
  .addEdge(START, "queue_due_searches")
  .addEdge("index_private_resume", "match_confirmed_jobs")
  .addEdge("match_confirmed_jobs", END)
  .addEdge("queue_due_searches", "process_job_discovery")
  .addEdge("process_job_discovery", "process_recruitment_tasks")
  .addEdge("process_recruitment_tasks", "prepare_confirmed_job_drafts")
  .addEdge("prepare_confirmed_job_drafts", "scan_private_drive")
  .addEdge("scan_private_drive", "index_private_resume")
  .compile();
