import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hostedDiscoveryConfigured,
  hostedDiscoveryEnabled,
  runHostedDiscovery,
} from "../src/hosted-discovery.js";

const keys = [
  "DISCOVERY_EXECUTION",
  "DISCOVERY_LANGSMITH_URL",
  "LANGSMITH_API_KEY",
  "NODE_ENV",
  "TALENTOR_AGENT_SERVER",
  "VERCEL",
] as const;

function saveEnvironment() {
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const argv = [...process.argv];
  return () => {
    for (const key of keys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    process.argv.splice(0, process.argv.length, ...argv);
  };
}

test("hosted discovery stays off in production unless the Agent Server runtime opts in", (t) => {
  const restore = saveEnvironment();
  t.after(restore);
  process.env.DISCOVERY_EXECUTION = "langsmith";
  process.env.NODE_ENV = "production";
  delete process.env.TALENTOR_AGENT_SERVER;
  assert.equal(hostedDiscoveryEnabled(), false);
});

test("hosted production discovery accepts a configured HTTPS self-hosted Agent Server", (t) => {
  const restore = saveEnvironment();
  t.after(restore);
  process.env.DISCOVERY_EXECUTION = "langsmith";
  process.env.NODE_ENV = "production";
  process.env.TALENTOR_AGENT_SERVER = "true";
  process.env.DISCOVERY_LANGSMITH_URL = "https://agents.example.com";
  process.env.LANGSMITH_API_KEY = "test-agent-server-key";
  assert.equal(hostedDiscoveryEnabled(), true);
  assert.equal(hostedDiscoveryConfigured(), true);
});

test("hosted discovery invokes the configured graph with the API key and production metadata", async (t) => {
  const restore = saveEnvironment();
  t.after(restore);
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let requestUrl = "";
  let requestHeaders: Headers | undefined;
  let requestBody: Record<string, unknown> | undefined;
  globalThis.fetch = async (input, init) => {
    requestUrl = String(input);
    requestHeaders = new Headers(init?.headers);
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ result: { status: "completed" } });
  };
  process.env.DISCOVERY_EXECUTION = "langsmith";
  process.env.NODE_ENV = "production";
  process.env.TALENTOR_AGENT_SERVER = "true";
  process.env.DISCOVERY_LANGSMITH_URL = "https://agents.example.com";
  process.env.LANGSMITH_API_KEY = "test-agent-server-key";

  const result = await runHostedDiscovery({ operation: "scheduled" });
  assert.equal(requestUrl, "https://agents.example.com/runs/wait");
  assert.equal(requestHeaders?.get("x-api-key"), "test-agent-server-key");
  assert.deepEqual((requestBody?.config as { metadata: unknown }).metadata, {
    talentor_environment: "production",
  });
  assert.deepEqual(result, { status: "completed" });
});
