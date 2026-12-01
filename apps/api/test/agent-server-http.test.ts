import assert from "node:assert/strict";
import { test } from "node:test";
import { app } from "../src/agent-server-http.js";

test("hosted Agent Server API requires the Vercel backend proxy token", async (t) => {
  const keys = [
    "DATABASE_MODE",
    "DATABASE_URL",
    "TALENTOR_AGENT_DATABASE_PROJECT",
    "TALENTOR_AGENT_SERVER",
    "TALENTOR_BACKEND_PROXY_TOKEN",
  ] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.TALENTOR_AGENT_SERVER = "true";
  delete process.env.DATABASE_MODE;
  delete process.env.DATABASE_URL;
  delete process.env.TALENTOR_AGENT_DATABASE_PROJECT;

  delete process.env.TALENTOR_BACKEND_PROXY_TOKEN;
  const unconfigured = await app.request("/api/health");
  assert.equal(unconfigured.status, 503);

  process.env.TALENTOR_BACKEND_PROXY_TOKEN = "t".repeat(32);
  const unauthorized = await app.request("/api/health", {
    headers: { "x-talentor-backend-token": "incorrect" },
  });
  assert.equal(unauthorized.status, 401);

  const authorized = await app.request("/api/health", {
    headers: { "x-talentor-backend-token": "t".repeat(32) },
  });
  assert.equal(authorized.status, 503);
});
