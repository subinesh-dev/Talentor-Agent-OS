import { startDiscoveryWorker } from "./discovery.js";
import { openDb, migrate } from "./db.js";
import { bootstrap } from "./bootstrap.js";
import { config, persistentBackendEnabled } from "./config.js";
import { startDiscoveryChatWorker } from "./discovery-chat.js";
import { createApp } from "./app.js";
import { startWorker } from "./workflow.js";
import { startDevJobSheetMirror } from "./sheets-job-mirror.js";
const persistentBackend = persistentBackendEnabled();
const db = await openDb();
await migrate(db);
await bootstrap(db);
const stopSheetMirror = startDevJobSheetMirror(db);
const workerEnabled = process.env.WORKER_ENABLED !== "false" && !persistentBackend;
const stopChat =
  workerEnabled ? startDiscoveryChatWorker(db) : () => {};
const stopDiscovery =
  workerEnabled ? startDiscoveryWorker(db) : () => {};
const stop = workerEnabled ? startWorker(db) : () => {};
const resumeIndex =
  process.argv.includes("--local-dev") &&
  !process.env.VERCEL &&
  process.env.NODE_ENV !== "production" &&
  process.env.TALENTOR_DEV_RESUME_INDEX === "true"
    ? (await import("./resume-index.js")).startResumeIndex()
    : undefined;
const server = createApp(db, resumeIndex).listen(
  config.port,
  process.env.HOST || "127.0.0.1",
  () =>
    console.log(
      `Talentor API listening on http://127.0.0.1:${config.port}. First-run setup: open the dashboard and use .data/setup-token.txt.`,
    ),
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    stop();
    stopDiscovery();
    stopChat();
    server.close(() => {
      void Promise.all([stopSheetMirror(), resumeIndex?.stop()])
        .then(() => db.close())
        .then(() => process.exit(0));
    });
  });
