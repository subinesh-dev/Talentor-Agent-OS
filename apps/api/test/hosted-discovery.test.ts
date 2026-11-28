import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import { planDiscovery } from "../src/discovery-planner.js";
import { hostedDiscoveryEnabled } from "../src/hosted-discovery.js";
import { graph } from "../src/job-discovery-graph.js";
import { fetchMindcaseJobs, MindcaseError, type MindcaseRun } from "../src/providers/mindcase.js";

test("Talentor delegates planning and search to LangGraph, then resumes a pending Mindcase run", async (t) => {
  const values = {
    DISCOVERY_EXECUTION: "langsmith",
    DISCOVERY_LANGSMITH_URL: "https://talentor-development.us.langgraph.app",
    LANGSMITH_API_KEY: "mock-server-key",
    GEMINI_API_KEY: "mock-gemini-key",
    MINDCASE_API_KEY: "mock-mindcase-key",
    MINDCASE_JOB_SEARCH_ENABLED: "true",
    NODE_ENV: "development",
    VERCEL: "",
  };
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  const argv = process.argv;
  Object.assign(process.env, values);
  process.argv = [...argv, "--local-dev"];
  t.after(() => {
    process.argv = argv;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const calls: string[] = [];
  const spans: { type: string; value: unknown }[] = [];
  const recorder = BaseCallbackHandler.fromMethods({
    async handleChatModelStart(_model, messages) { spans.push({ type: "llm-start", value: messages }); },
    async handleLLMEnd(output) { spans.push({ type: "llm-end", value: output }); },
    async handleToolStart(_tool, input) { spans.push({ type: "tool-start", value: input }); },
    async handleToolEnd(output) { spans.push({ type: "tool-end", value: output }); },
  });
  recorder.awaitHandlers = true;
  let hosted = false;
  t.mock.method(globalThis, "fetch", async (url: URL | string, init: RequestInit) => {
    const target = new URL(url);
    if (target.hostname.endsWith(".langgraph.app")) {
      assert.equal(target.pathname, "/runs/wait");
      const headers = new Headers(init.headers);
      assert.equal(headers.get("x-api-key"), "mock-server-key");
      const body = JSON.parse(String(init.body));
      assert.equal(body.assistant_id, "job_discovery");
      assert.equal(body.on_completion, "delete");
      assert.doesNotMatch(String(init.body), /mock-.*-key|checkpoint/);
      calls.push(body.input.request.operation);
      const clientArgs = process.argv;
      process.argv = argv.filter((arg) => arg !== "--local-dev");
      hosted = true;
      try {
        const { result } = await graph.invoke(body.input, { ...body.config, callbacks: [recorder] });
        return Response.json({ result });
      } finally {
        hosted = false;
        process.argv = clientArgs;
      }
    }
    assert.equal(hosted, true);
    if (target.hostname === "generativelanguage.googleapis.com") {
      assert.equal(new Headers(init.headers).get("x-goog-api-key"), "mock-gemini-key");
      calls.push("gemini");
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
        reply: "Searching", clarification: false, searches: [{
          provider: "mindcase", source: "linkedin", board: "", keyword: "engineer",
          location: "Singapore", maxJobs: 1, companyDomain: "", searchId: "", windowDays: 7,
        }],
      }) }] } }], usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 8, thoughtsTokenCount: 3, totalTokenCount: 22 } });
    }
    assert.equal(target.hostname, "api.mindcase.co");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer mock-mindcase-key");
    calls.push(init.method!);
    if (init.method === "POST") return Response.json({ status: "queued", job_id: "mock-job-id" });
    assert.match(target.pathname, /\/mock-job-id\/results$/);
    return Response.json({
      status: "completed",
      data: [{ jobTitle: "Engineer", companyName: "Example Company", country: "Singapore", jobUrl: "https://example.com/job" }],
    });
  });
  const planned = await planDiscovery("Find 1 engineer job in Singapore", null, async () => {});
  assert.equal(planned.plan.searches[0].maxJobs, 1);
  let checkpoint: string | undefined;
  const run: MindcaseRun = {
    source: "linkedin",
    idempotencyKey: randomUUID(),
    createdAt: new Date().toISOString(),
    params: { jobTitles: "engineer", locations: "Singapore", maxResults: 1, postedLimit: "week" },
    checkpoint: async (id) => { checkpoint = id; },
  };
  await assert.rejects(fetchMindcaseJobs(run), (error) => error instanceof MindcaseError && error.pending);
  assert.equal(checkpoint, "mock-job-id");
  const result = await fetchMindcaseJobs(run);
  assert.equal(result.proposals[0].title, "Engineer");
  assert.deepEqual(calls, ["plan", "gemini", "search", "POST", "search", "GET"]);
  assert.deepEqual(spans.map(({ type }) => type), ["llm-start", "llm-end", "tool-start", "tool-end", "tool-start", "tool-end"]);
  const spanText = JSON.stringify(spans);
  assert.doesNotMatch(spanText, /engineer|Example Company|mock-job-id|mock-.*-key/i);
  assert.match(spanText, /"input_tokens":11/);
  assert.match(spanText, /"output_tokens":11/);
  for (const [index, status, returned] of [[3, "queued", undefined], [5, "completed", 1]] as const) {
    const outcome = spans[index].value as Record<string, unknown>;
    assert.equal(outcome.status, status);
    assert.equal(outcome.jobs_requested, 1);
    assert.equal(outcome.jobs_returned, returned);
    assert.equal(typeof outcome.duration_ms, "number");
  }
  await assert.rejects(planDiscovery("candidate profile and resume", null, async () => {}), /public job-search instructions/);
  assert.equal(calls.length, 6);
  process.env.NODE_ENV = "production";
  assert.equal(hostedDiscoveryEnabled(), false);
});
