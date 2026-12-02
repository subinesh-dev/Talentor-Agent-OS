import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../src/db.js";
import { createApp } from "../src/app.js";
import { persistentBackendEnabled } from "../src/config.js";

const keys = [
  "TALENTOR_PERSISTENT_BACKEND",
  "TALENTOR_VERCEL_DAEMON_RUNTIME",
  "TALENTOR_BACKEND_PROXY_TOKEN",
  "DATABASE_MODE",
  "VERCEL",
] as const;

test("persistent backend is allowed in Vercel only for the daemon runtime", (t) => {
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.TALENTOR_PERSISTENT_BACKEND = "true";
  process.env.TALENTOR_BACKEND_PROXY_TOKEN = "test-backend-proxy-token-with-32-bytes";
  process.env.DATABASE_MODE = "postgres";
  process.env.VERCEL = "1";
  delete process.env.TALENTOR_VERCEL_DAEMON_RUNTIME;

  assert.throws(() => persistentBackendEnabled(), /cannot run in Vercel Functions/);
  process.env.TALENTOR_VERCEL_DAEMON_RUNTIME = "true";
  assert.equal(persistentBackendEnabled(), true);
});

test("persistent backend rejects API requests without its shared proxy token", async (t) => {
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.TALENTOR_PERSISTENT_BACKEND = "true";
  process.env.TALENTOR_BACKEND_PROXY_TOKEN = "test-backend-proxy-token-with-32-bytes";
  process.env.DATABASE_MODE = "postgres";
  delete process.env.VERCEL;

  const db = await openDb(true);
  const server = createApp(db).listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  t.after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()),
    );
    await db.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/health`;
  const denied = await fetch(url);
  assert.equal(denied.status, 401);
  const accepted = await fetch(url, {
    headers: { "x-talentor-backend-token": process.env.TALENTOR_BACKEND_PROXY_TOKEN },
  });
  assert.equal(accepted.status, 200);
  assert.deepEqual(await accepted.json(), { ok: true });
});
