import { startDiscoveryWorker } from "./discovery.js";
import { openDb, migrate } from "./db.js";
import { bootstrap } from "./bootstrap.js";
import { config } from "./config.js";
import { createApp } from "./app.js";
import { startWorker } from "./workflow.js";
const db = await openDb();
await migrate(db);
await bootstrap(db);
await db.transaction(async (tx) => {
  await tx.query(
    "DELETE FROM discovery_proposals WHERE source_id IN (SELECT id FROM discovery_sources WHERE (provider='greenhouse' AND board IN ('adyen', 'stripe')) OR (provider='ashby' AND board='airwallex'))",
  );
  await tx.query(
    "DELETE FROM discovery_sources WHERE (provider='greenhouse' AND board IN ('adyen', 'stripe')) OR (provider='ashby' AND board='airwallex')",
  );
});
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
    server.close(() => {
      void db.close().then(() => process.exit(0));
    });
  });
