import type { IncomingMessage, ServerResponse } from "node:http";
import { openDb, migrate } from "./db.js";
import { bootstrap } from "./bootstrap.js";
import { createApp } from "./app.js";
import { hostedAutoSourcing, initializeHostedCandidateSourcing } from "./candidate-sourcing.js";
import { config } from "./config.js";
let app: ReturnType<typeof createApp> | undefined;
let initializing: Promise<ReturnType<typeof createApp>> | undefined;
export async function hostedApi(req: IncomingMessage, res: ServerResponse) {
  if (config.mode !== "postgres" || !process.env.DATABASE_URL) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        error:
          "Hosted API needs DATABASE_MODE=postgres and a private DATABASE_URL. Embedded/local storage cannot run on Vercel.",
      }),
    );
    return;
  }
  try {
    if (!app) {
      initializing ??= (async () => {
        const db = await openDb();
        try {
          await migrate(db);
          await bootstrap(db);
          if (hostedAutoSourcing()) {
            await initializeHostedCandidateSourcing(db);
          }
          return createApp(db);
        } catch (e) {
          await db.close();
          throw e;
        }
      })();
      app = await initializing;
    }
    // Deliberately no startWorker here. SQL tasks are durable; a persistent worker claims them separately.
    await new Promise<void>((resolve) => {
      res.once("finish", resolve);
      res.once("close", resolve);
      app!(req, res);
    });
  } catch (err) {
    console.error("Hosted database initialization failed. Check database connectivity and migrations.");
    initializing = undefined;
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        error:
          "Hosted database initialization failed. Check backend configuration and migrations. Credentials and database errors are not exposed.",
      }),
    );
  }
}

