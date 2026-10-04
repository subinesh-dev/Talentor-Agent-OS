import { startDiscoveryWorker, ensureDiscoverySources } from "./discovery.js";
import { config } from "./config.js";
import { openDb, migrate } from "./db.js";
import { startWorker } from "./workflow.js";
if (config.mode !== "postgres")
  throw new Error(
    "Separate workers require DATABASE_MODE=postgres; embedded mode owns its in-process worker.",
  );
const db = await openDb();
await migrate(db);
await ensureDiscoverySources(db);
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
    void db.close().then(() => process.exit(0));
  });
