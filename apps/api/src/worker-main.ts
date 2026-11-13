import { startDiscoveryWorker, ensureDiscoverySources } from "./discovery.js";
import { config } from "./config.js";
import { startDiscoveryChatWorker } from "./discovery-chat.js";
import { openDb, migrate } from "./db.js";
import { startWorker } from "./workflow.js";
if (config.mode !== "postgres")
  throw new Error(
    "Separate workers require DATABASE_MODE=postgres; embedded mode owns its in-process worker.",
  );
const db = await openDb();
await migrate(db);
// Upgrade older workspaces even when the worker starts before the API bootstrap.
await db.query("INSERT INTO agents(id,name,role,tools,instructions) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING", [
  "matcher", "Candidate Matching", "Evidence for confirmed vacancies", JSON.stringify(["suggest_match"]),
  "Compare documented criteria only. Show missing evidence and leave decisions to the recruiter.",
]);
await ensureDiscoverySources(db);
const stopChat = process.env.WORKER_ENABLED === "false" ? () => {} : startDiscoveryChatWorker(db);
const stopDiscovery =
  process.env.WORKER_ENABLED === "false" ? () => {} : startDiscoveryWorker(db);
const stop = startWorker(db);
console.log(
  "Persistent SQL worker started; concurrency 1, no idle model calls.",
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stop();
    stopDiscovery();
    stopChat();
    void db.close().then(() => process.exit(0));
  });
