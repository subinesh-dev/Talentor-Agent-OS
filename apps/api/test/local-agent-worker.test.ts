import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAgentWorkerGraph } from "../src/agent-worker-graph.js";
import type { Database, Sql } from "../src/db.js";

const keys = [
  "TALENTOR_PERSISTENT_BACKEND",
  "TALENTOR_BACKEND_PROXY_TOKEN",
  "TALENTOR_AGENT_SERVER",
  "DATABASE_MODE",
  "VERCEL",
  "VERCEL_ENV",
  "NODE_ENV",
  "TALENTOR_HOSTED_DRIVE_FOLDER_ID",
  "TALENTOR_HOSTED_DRIVE_OAUTH_JSON",
  "TALENTOR_HOSTED_DRIVE_SERVICE_ACCOUNT_JSON",
  "TALENTOR_JOB_DRIVE_FOLDER_ID",
  "TALENTOR_JOB_DRIVE_OAUTH_JSON",
  "TALENTOR_JOB_DRIVE_SERVICE_ACCOUNT_JSON",
  "GEMINI_API_KEY",
  "MINDCASE_API_KEY",
  "MINDCASE_JOB_SEARCH_ENABLED",
  "TALENTOR_LANGSMITH_TRACING",
  "LANGSMITH_API_KEY",
] as const;

test("persistent coordinator runs compiled maintenance graphs without external services", async (t) => {
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    for (const key of keys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    globalThis.fetch = originalFetch;
  });
  process.env.TALENTOR_PERSISTENT_BACKEND = "true";
  process.env.TALENTOR_BACKEND_PROXY_TOKEN = "test-backend-proxy-token-with-32-bytes";
  process.env.DATABASE_MODE = "postgres";
  process.env.NODE_ENV = "production";
  process.env.VERCEL_ENV = "production";
  delete process.env.TALENTOR_AGENT_SERVER;
  delete process.env.VERCEL;
  for (const key of [
    "TALENTOR_HOSTED_DRIVE_FOLDER_ID",
    "TALENTOR_HOSTED_DRIVE_OAUTH_JSON",
    "TALENTOR_HOSTED_DRIVE_SERVICE_ACCOUNT_JSON",
    "TALENTOR_JOB_DRIVE_FOLDER_ID",
    "TALENTOR_JOB_DRIVE_OAUTH_JSON",
    "TALENTOR_JOB_DRIVE_SERVICE_ACCOUNT_JSON",
    "GEMINI_API_KEY",
    "MINDCASE_API_KEY",
    "MINDCASE_JOB_SEARCH_ENABLED",
    "TALENTOR_LANGSMITH_TRACING",
    "LANGSMITH_API_KEY",
  ]) delete process.env[key];
  globalThis.fetch = async () => {
    throw new Error("The direct maintenance graph must not call an external service while idle.");
  };

  let taskQueueClaims = 0;
  const query = async <T = unknown>(sql = "") => {
    if (sql.startsWith("UPDATE tasks SET status=CASE WHEN attempts>=3")) taskQueueClaims++;
    return { rows: [] as T[] };
  };
  const db: Database = {
    mode: "embedded",
    query,
    transaction: async <T>(fn: (tx: Sql) => Promise<T>) => fn({ query }),
    close: async () => {},
  };

  const result = await buildAgentWorkerGraph(db).invoke({ scheduleMode: "maintenance" });
  assert.equal(result.completed, true);
  assert.equal(taskQueueClaims, 0, "the SQL worker owns persistent queue polling");
});
