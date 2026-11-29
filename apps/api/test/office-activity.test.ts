import assert from "node:assert/strict";
import { test } from "node:test";
import { officeActivitySnapshot } from "../src/agent-office-activity.js";

const now = Date.parse("2026-11-29T00:00:40Z");
const matchProject = "01a210c9-da83-767c-9d41-c5079fc90e64";
const intakeProject = "01a21111-5be3-77d6-a2ab-2f2db9e742a4";

test("office picks the newest active step from the selected workflow trace", () => {
  const base = {
    id: "match-root", trace_id: "match-root", session_id: matchProject, name: "Scheduled match backup",
    status: "pending", start_time: "2026-11-29T00:00:05Z", end_time: null,
  };
  const parent = { ...base, id: "claim", name: "match_confirmed_job" };
  const retrieval = { ...base, id: "retrieve", name: "office_match_retrieve", end_time: "2026-11-29T00:00:15Z" };
  const comparison = { ...base, id: "verify", name: "office_match_verify", start_time: "2026-11-29T00:00:16Z" };
  const unrelated = { ...base, id: "save", trace_id: "other", name: "office_match_save", start_time: "2026-11-29T00:00:25Z" };
  const output = officeActivitySnapshot([base], [unrelated, comparison, retrieval, parent], now);
  assert.equal(output.agents.match?.status, "working");
  assert.equal(output.agents.match?.phase, "office_match_verify");
  assert.equal(output.agents.match?.motion, "reading");

  const finished = officeActivitySnapshot([{ ...base, status: "success", end_time: "2026-11-29T00:00:20Z" }],
    [{ ...parent, end_time: "2026-11-29T00:00:20Z", outputs: { outcome: "already_claimed_or_current" } }], now);
  assert.equal(finished.agents.match?.status, "idle");
  assert.equal(finished.agents.match?.motion, undefined);
  assert.equal(finished.agents.match?.task, "No matching work was available");
});

test("office distinguishes real indexing and a Drive listing failure", () => {
  const root = {
    id: "intake-root", trace_id: "intake-root", session_id: intakeProject, name: "Scheduled candidate intake",
    status: "pending", start_time: "2026-11-29T00:00:10Z", end_time: null,
  };
  const scan = {
    ...root, id: "scan", name: "scan_private_drive", end_time: "2026-11-29T00:00:11Z",
    outputs: { driveScan: { status: "failed" } },
  };
  const index = { ...root, id: "index", name: "index_resumes", start_time: "2026-11-29T00:00:12Z" };
  const active = officeActivitySnapshot([root], [scan, index], now);
  assert.equal(active.agents.intake?.motion, "typing");
  assert.equal(active.agents.intake?.task, "Indexing résumé text");

  const finished = officeActivitySnapshot([{ ...root, status: "success", end_time: "2026-11-29T00:00:20Z" }],
    [scan, { ...index, end_time: "2026-11-29T00:00:18Z" }], now);
  assert.equal(finished.agents.intake?.status, "failed");
  assert.equal(finished.agents.intake?.task, "Drive scan failed");
});

test("telemetry groups distinct traces into time buckets and times only finished steps", () => {
  const at = (seconds: number) => new Date(now + seconds * 1000).toISOString();
  const root = {
    id: "active", trace_id: "active", session_id: matchProject, name: "Match",
    status: "pending", start_time: at(-20), end_time: null,
  };
  const done = { ...root, id: "done", trace_id: "done", status: "success", start_time: at(-240), end_time: at(-230) };
  const failed = { ...done, id: "failed", trace_id: "failed", status: "error", start_time: at(-400), end_time: at(-390) };
  const old = { ...done, id: "old", trace_id: "old", start_time: at(-2701) };
  const step = { ...done, id: "step", name: "office_match_retrieve", end_time: at(-238) };
  const second = { ...step, id: "step-2", trace_id: "failed", start_time: at(-399), end_time: at(-395) };
  const active = { ...root, id: "step-3", name: step.name };
  const unrelated = { ...step, id: "other", name: "private_payload" };
  const result = officeActivitySnapshot([done, root, done, old, failed], [step, step, second, active, unrelated], now, true);
  const match = result.telemetry.agents.match;
  assert.equal(result.agents.match?.status, "working");
  assert.equal(result.telemetry.windowStart, at(-2700));
  assert.equal(result.telemetry.bucketMinutes, 5);
  assert.equal(result.telemetry.stepLimitReached, true);
  assert.deepEqual(match.counts, { running: 1, completed: 1, failed: 1, stopped: 0 });
  assert.deepEqual(match.recentRuns.map(run => [run.id, run.durationMs]), [["active", null], ["done", 10000], ["failed", 10000]]);
  assert.deepEqual(match.recentSteps.map(row => [row.id, row.runId]), [["step-3", "active"], ["step", "done"], ["step-2", "failed"]]);
  assert.equal(match.activityBuckets.filter(bucket => Object.values(bucket.counts).some(Boolean)).length, 3);
  assert.deepEqual(match.stepTimings, [{
    step: step.name, label: "Retrieving résumé evidence",
    counts: { running: 1, completed: 2, failed: 0, stopped: 0 },
    timed: 2, meanDurationMs: 3000, maxDurationMs: 4000,
  }]);
  assert.equal(result.telemetry.agents.intake.recentRuns.length, 0);
});
