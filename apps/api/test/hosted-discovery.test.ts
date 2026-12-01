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
  "TALENTOR_PERSISTENT_BACKEND",
  "TALENTOR_BACKEND_PROXY_TOKEN",
  "DATABASE_MODE",
  "VERCEL",
  "GEMINI_API_KEY",
  "MINDCASE_API_KEY",
  "MINDCASE_JOB_SEARCH_ENABLED",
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
  delete process.env.TALENTOR_PERSISTENT_BACKEND;
  delete process.env.VERCEL;
  assert.equal(hostedDiscoveryEnabled(), false);
});

test("hosted production discovery accepts a configured HTTPS self-hosted Agent Server", (t) => {
  const restore = saveEnvironment();
  t.after(restore);
  process.env.DISCOVERY_EXECUTION = "langsmith";
  process.env.NODE_ENV = "production";
  process.env.TALENTOR_AGENT_SERVER = "true";
  delete process.env.TALENTOR_PERSISTENT_BACKEND;
  delete process.env.VERCEL;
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
  delete process.env.TALENTOR_PERSISTENT_BACKEND;
  delete process.env.VERCEL;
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

test("persistent backend invokes the compiled graph without calling managed LangGraph", async (t) => {
  const restore = saveEnvironment();
  t.after(restore);
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const plan = {
    reply: "I will search for one accountant role in Singapore.",
    clarification: false,
    searches: [{
      provider: "mindcase",
      source: "linkedin",
      board: "",
      keyword: "accountant",
      location: "Singapore",
      maxJobs: 1,
      companyDomain: "",
      searchId: "",
      windowDays: 7,
    }],
  };
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    return Response.json({
      candidates: [{ content: { parts: [{ text: JSON.stringify(plan) }] } }],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 },
    });
  };
  process.env.TALENTOR_PERSISTENT_BACKEND = "true";
  process.env.TALENTOR_BACKEND_PROXY_TOKEN = "test-backend-proxy-token-with-32-bytes";
  process.env.DATABASE_MODE = "postgres";
  process.env.NODE_ENV = "production";
  process.env.DISCOVERY_EXECUTION = "langsmith";
  process.env.DISCOVERY_LANGSMITH_URL = "https://agents.example.com";
  process.env.GEMINI_API_KEY = "test-gemini-key";
  process.env.MINDCASE_API_KEY = "test-mindcase-key";
  process.env.MINDCASE_JOB_SEARCH_ENABLED = "true";
  delete process.env.TALENTOR_AGENT_SERVER;
  delete process.env.LANGSMITH_API_KEY;
  delete process.env.VERCEL;

  const result = await runHostedDiscovery({
    operation: "plan",
    message: "Find 1 accountant in Singapore",
    previous: null,
  });
  assert.deepEqual((result as { plan: unknown }).plan, plan);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /^https:\/\/generativelanguage\.googleapis\.com\//);
});
