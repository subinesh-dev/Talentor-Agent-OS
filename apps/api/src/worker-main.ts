import { createServer } from "node:http";
import { startDiscoveryWorker, ensureDiscoverySources } from "./discovery.js";
import { agentServerEnabled, config, persistentBackendEnabled } from "./config.js";
import { startDiscoveryChatWorker } from "./discovery-chat.js";
import { agentDatabase } from "./agent-server-db.js";
import { openDb, migrate } from "./db.js";
import { startWorker } from "./workflow.js";
import { configuredResumeDrive, initializeHostedDriveIntake, scanHostedDrive } from "./hosted-drive.js";
import { tickDiscoveryAuto } from "./discovery-auto.js";
import { buildAgentWorkerGraph } from "./agent-worker-graph.js";
import { bootstrap } from "./bootstrap.js";
import { ensureHostedJobOutputs } from "./hosted-job-outputs.js";
import { initializeJobShortlist } from "./job-shortlist.js";
import { initializeRecruiterWorkspace } from "./recruiter-workspace.js";
import { initializeRecruiterWorkflowActions } from "./recruiter-workflow-actions.js";
import { initializeCandidateSourcing } from "./candidate-sourcing.js";
if (config.mode !== "postgres")
  throw new Error(
    "Separate workers require DATABASE_MODE=postgres; embedded mode owns its in-process worker.",
  );
const daemonHealthServer =
  process.env.TALENTOR_VERCEL_DAEMON_RUNTIME === "true"
    ? createServer((req, res) => {
        if (req.method === "GET" && req.url === "/health") {
          res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("ok");
          return;
        }
        res.writeHead(404).end();
      })
    : undefined;
daemonHealthServer?.listen(1234, "0.0.0.0");
const db = agentServerEnabled() ? await agentDatabase() : await openDb();
if (!agentServerEnabled()) {
  await migrate(db);
  if (persistentBackendEnabled()) {
    await bootstrap(db);
    await ensureHostedJobOutputs(db);
    await initializeJobShortlist(db);
    await initializeRecruiterWorkspace(db);
    await initializeRecruiterWorkflowActions(db);
    await initializeCandidateSourcing(db);
  }
}
const workerEnabled = process.env.WORKER_ENABLED !== "false";
const coordinator = persistentBackendEnabled() ? buildAgentWorkerGraph(db) : undefined;
// Upgrade older workspaces even when the worker starts before the API bootstrap.
await db.query("INSERT INTO agents(id,name,role,tools,instructions) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING", [
  "matcher", "Candidate Matching", "Evidence for confirmed vacancies", JSON.stringify(["suggest_match"]),
  "Compare documented criteria only. Show missing evidence and leave decisions to the recruiter.",
]);
await ensureDiscoverySources(db);
if (configuredResumeDrive()) await initializeHostedDriveIntake(db);
const stopChat = workerEnabled ? startDiscoveryChatWorker(db) : () => {};
const stopDiscovery = workerEnabled && !coordinator ? startDiscoveryWorker(db) : () => {};
const stop = workerEnabled ? startWorker(db) : () => {};
let maintenanceBusy = false;
const maintenanceTick = async () => {
  if (maintenanceBusy || !workerEnabled) return;
  maintenanceBusy = true;
  try {
    if (coordinator) {
      const result = await coordinator.invoke({ scheduleMode: "maintenance" });
      if (!result.completed)
        console.error("Persistent maintenance graph did not complete all steps.", result.steps);
    } else {
      await tickDiscoveryAuto(db);
      if (configuredResumeDrive()) await scanHostedDrive(db);
    }
  } catch (error) {
    console.error("Maintenance worker tick failed:", error instanceof Error ? error.message : "Unknown error");
  } finally {
    maintenanceBusy = false;
  }
};
let discoveryBusy = false;
const discoveryGraphTick = async () => {
  if (!coordinator || discoveryBusy || !workerEnabled) return;
  discoveryBusy = true;
  try {
    const result = await coordinator.invoke({ scheduleMode: "discovery" });
    if (!result.completed)
      console.error("Persistent discovery graph did not complete all steps.", result.steps);
  } catch (error) {
    console.error("Persistent discovery graph failed:", error instanceof Error ? error.message : "Unknown error");
  } finally {
    discoveryBusy = false;
  }
};
void maintenanceTick();
const maintenanceTimer = setInterval(() => void maintenanceTick(), 60000);
if (coordinator) void discoveryGraphTick();
const discoveryTimer = coordinator
  ? setInterval(() => void discoveryGraphTick(), 30000)
  : undefined;
console.log(workerEnabled
  ? coordinator
    ? "Persistent SQL and in-process graph workers started."
    : "Persistent SQL worker started; concurrency 1, no idle model calls."
  : "Persistent SQL worker disabled.");
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stop();
    stopDiscovery();
    stopChat();
    clearInterval(maintenanceTimer);
    if (discoveryTimer) clearInterval(discoveryTimer);
    daemonHealthServer?.close();
    void db.close().then(() => process.exit(0));
  });
