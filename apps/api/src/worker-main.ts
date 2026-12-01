import { startDiscoveryWorker, ensureDiscoverySources } from "./discovery.js";
import { agentServerEnabled, config } from "./config.js";
import { startDiscoveryChatWorker } from "./discovery-chat.js";
import { agentDatabase } from "./agent-server-db.js";
import { openDb, migrate } from "./db.js";
import { startWorker } from "./workflow.js";
import { configuredResumeDrive, initializeHostedDriveIntake, scanHostedDrive } from "./hosted-drive.js";
import { tickDiscoveryAuto } from "./discovery-auto.js";
if (config.mode !== "postgres")
  throw new Error(
    "Separate workers require DATABASE_MODE=postgres; embedded mode owns its in-process worker.",
  );
const db = agentServerEnabled() ? await agentDatabase() : await openDb();
if (!agentServerEnabled()) await migrate(db);
const workerEnabled = process.env.WORKER_ENABLED !== "false";
// Upgrade older workspaces even when the worker starts before the API bootstrap.
await db.query("INSERT INTO agents(id,name,role,tools,instructions) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING", [
  "matcher", "Candidate Matching", "Evidence for confirmed vacancies", JSON.stringify(["suggest_match"]),
  "Compare documented criteria only. Show missing evidence and leave decisions to the recruiter.",
]);
await ensureDiscoverySources(db);
if (configuredResumeDrive()) await initializeHostedDriveIntake(db);
const stopChat = workerEnabled ? startDiscoveryChatWorker(db) : () => {};
const stopDiscovery = workerEnabled ? startDiscoveryWorker(db) : () => {};
const stop = workerEnabled ? startWorker(db) : () => {};
let maintenanceBusy = false;
const maintenanceTick = async () => {
  if (maintenanceBusy || !workerEnabled) return;
  maintenanceBusy = true;
  try {
    await tickDiscoveryAuto(db);
    if (configuredResumeDrive()) await scanHostedDrive(db);
  } catch (error) {
    console.error("Hosted maintenance worker tick failed:", error instanceof Error ? error.message : "Unknown error");
  } finally {
    maintenanceBusy = false;
  }
};
void maintenanceTick();
const maintenanceTimer = setInterval(() => void maintenanceTick(), 60000);
console.log(workerEnabled
  ? "Persistent SQL worker started; concurrency 1, no idle model calls."
  : "Persistent SQL worker disabled.");
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stop();
    stopDiscovery();
    stopChat();
    clearInterval(maintenanceTimer);
    void db.close().then(() => process.exit(0));
  });
