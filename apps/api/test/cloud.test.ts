import { config } from "../src/config.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { openDb, migrate } from "../src/db.js";
import { PostgresResumeStorage } from "../src/storage.js";
import { bootstrap } from "../src/bootstrap.js";
import { createApp } from "../src/app.js";
import proxy from "../../../api/proxy.js";
test("private PostgreSQL resume adapter preserves bytes, rejects duplicate writes and unknown keys", async () => {
  const db = await openDb(true);
  try {
    await migrate(db);
    const storage = new PostgresResumeStorage(db),
      id = randomUUID(),
      bytes = Buffer.from("%PDF-synthetic-test");
    await storage.put(id, bytes);
    assert.deepEqual(await storage.get(id), bytes);
    await assert.rejects(storage.put(id, bytes));
    await assert.rejects(storage.get("../secret"));
    await assert.rejects(storage.get(randomUUID()), /not found/);
    await assert.rejects(
      storage.put(randomUUID(), Buffer.alloc(3 * 1024 * 1024 + 1)),
    );
  } finally {
    await db.close();
  }
});
test("hosted setup uses private environment token once and never requires filesystem token", async () => {
  const old = process.env.VERCEL,
    oldToken = process.env.SETUP_TOKEN;
  process.env.VERCEL = "1";
  process.env.SETUP_TOKEN = "Synthetic-cloud-setup-token-32-characters";
  const db = await openDb(true);
  await migrate(db);
  await bootstrap(db);
  const server = createServer(createApp(db));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + (server.address() as any).port;
  try {
    const status = await (await fetch(url + "/api/setup")).json();
    assert.equal(status.required, true);
    assert.equal(status.tokenLocation, "backend_environment");
    const body = {
      token: process.env.SETUP_TOKEN,
      name: "Synthetic hosted admin",
      email: "hosted@example.test",
      password: "Synthetic-hosted-password-123",
    };
    const r = await fetch(url + "/api/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, 201);
    assert.equal(
      (await (await fetch(url + "/api/setup")).json()).required,
      false,
    );
    assert.equal(
      (
        await fetch(url + "/api/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        })
      ).status,
      409,
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    await db.close();
    if (old === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = old;
    if (oldToken === undefined) delete process.env.SETUP_TOKEN;
    else process.env.SETUP_TOKEN = oldToken;
  }
});
test("Vercel API mode rejects embedded storage with a configuration response", async () => {
  const previousMode = config.mode;
  config.mode = "embedded";
  process.env.TALENTOR_HOSTED_API = "true";
  const server = createServer(proxy);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const r = await fetch(
      "http://127.0.0.1:" + (server.address() as any).port + "?route=health",
    );
    assert.equal(r.status, 503);
    assert.match((await r.json()).error, /DATABASE_MODE=postgres/);
  } finally {
    delete process.env.TALENTOR_HOSTED_API;
    config.mode = previousMode;
    await new Promise<void>((r) => server.close(() => r()));
  }
});
