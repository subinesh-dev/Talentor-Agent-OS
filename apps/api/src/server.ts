import { startDiscoveryWorker } from "./discovery.js";
import { openDb, migrate } from "./db.js";
import { bootstrap } from "./bootstrap.js";
import { config } from "./config.js";
import { startDiscoveryChatWorker } from "./discovery-chat.js";
import { createApp } from "./app.js";
import { startWorker } from "./workflow.js";
const db = await openDb();
await migrate(db);
await bootstrap(db);
const stopChat = process.env.WORKER_ENABLED === "false" ? () => {} : startDiscoveryChatWorker(db);
const stopDiscovery =
  process.env.WORKER_ENABLED === "false" ? () => {} : startDiscoveryWorker(db);
const stop =
  process.env.WORKER_ENABLED === "false" ? () => {} : startWorker(db);
const server = createApp(db).listen(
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
      void db.close().then(() => process.exit(0));
    });
  });
