import assert from "node:assert/strict";
import { test } from "node:test";
import { recordMindcaseSave } from "../src/mindcase-telemetry.js";
import { fetchMindcaseJobs, type MindcaseRun } from "../src/providers/mindcase.js";

test("dev Mindcase traces include metrics only and stay off in production", async (t) => {
  const env = {
    DISCOVERY_EXECUTION: "local",
    NODE_ENV: "development",
    VERCEL: "",
    LANGSMITH_API_KEY: "test-langsmith-key",
    LANGSMITH_ENDPOINT: "https://api.smith.langchain.com",
    LANGSMITH_PROJECT: "",
    LANGSMITH_WORKSPACE_ID: "test-workspace",
    MINDCASE_API_KEY: "test-mindcase-key",
    MINDCASE_JOB_SEARCH_ENABLED: "true",
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  const oldArgs = process.argv;
  process.argv = [...oldArgs, "--local-dev"];
  t.after(() => {
    process.argv = oldArgs;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const traces: Record<string, any>[] = [];
  let providerFails = false;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    if (new URL(url).hostname === "api.smith.langchain.com") {
      assert.equal(url, "https://api.smith.langchain.com/api/v1/runs");
      assert.equal(new Headers(options.headers).get("x-tenant-id"), env.LANGSMITH_WORKSPACE_ID);
      traces.push(JSON.parse(String(options.body)));
      return new Response(null, { status: 202 });
    }
    assert.equal(new URL(url).hostname, "api.mindcase.co");
    if (providerFails) return new Response("private provider error", { status: 429 });
    return Response.json({
      status: "completed",
      job_id: "private-provider-id",
      data: [{
        jobTitle: "Private sample title",
        companyName: "Example Company",
        jobUrl: "https://example.com/job",
        country: "Singapore",
        description: "Reach recruiter@example.com for details",
      }],
    });
  });
  const run: MindcaseRun = {
    idempotencyKey: "private-idempotency-key",
    createdAt: new Date().toISOString(),
    params: { jobTitles: "Private search keyword", locations: "Singapore", maxResults: 5, postedLimit: "week" },
    checkpoint: async () => {},
  };
  const result = await fetchMindcaseJobs(run);
  assert.equal(result.proposals.length, 1);
  providerFails = true;
  await assert.rejects(fetchMindcaseJobs(run), /rate limit/);
  recordMindcaseSave(Date.now(), { requested: 5, rawReturned: 1, staged: 1, duplicates: 0, skipped: 0, invalid: 0 });

  assert.equal(traces.length, 3);
  for (const trace of traces) {
    assert.deepEqual(trace.inputs, { provider: "mindcase" });
    assert.equal(trace.session_name, "talentor-job-discovery-development");
    assert.ok(trace.outputs.duration_ms >= 0);
    assert.match(JSON.stringify(trace), /^(?!.*(?:private|recruiter@|Example Company|example\.com))/i);
  }
  const [{ outputs: submit }, { outputs: poll }, { outputs: save }] = traces;
  assert.deepEqual(submit, {
    operation: "submit", status: "completed", http_status: 200, jobs_requested: 5,
    jobs_returned: 1, duration_ms: submit.duration_ms,
  });
  assert.deepEqual(poll, {
    operation: "poll", status: "http_error", http_status: 429, jobs_requested: 5,
    duration_ms: poll.duration_ms,
  });
  assert.deepEqual(save, {
    status: "completed", jobs_requested: 5, jobs_returned: 1, jobs_saved: 1,
    duplicates: 0, skipped: 0, invalid: 0, duration_ms: save.duration_ms,
  });

  for (const disable of [
    () => { process.env.NODE_ENV = "production"; },
    () => { process.env.VERCEL = "1"; },
    () => { process.argv = oldArgs.filter((arg) => arg !== "--local-dev"); },
    () => { delete process.env.LANGSMITH_API_KEY; },
  ]) {
    Object.assign(process.env, env);
    process.argv = [...oldArgs, "--local-dev"];
    disable();
    await assert.rejects(fetchMindcaseJobs(run), /rate limit/);
    assert.equal(traces.length, 3);
  }
});
