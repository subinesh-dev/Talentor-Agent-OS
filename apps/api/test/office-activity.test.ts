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

test("terminal exposes only labeled LangSmith events for the selected trace", () => {
  const discoveryProject = "01a21b2f-aac4-704f-9db3-f0cdc44b69e7";
  const root = {
    id: "discovery-root", trace_id: "discovery-root", session_id: discoveryProject, name: "Scheduled job discovery",
    status: "success", start_time: "2026-11-29T00:00:10Z", end_time: "2026-11-29T00:00:31Z",
  };
  const planning = {
    ...root, id: "plan", name: "plan_with_gemini", start_time: "2026-11-29T00:00:12Z", end_time: "2026-11-29T00:00:21Z",
  };
  const otherTrace = { ...planning, id: "other", trace_id: "old", name: "search_mindcase" };
  const unknown = { ...planning, id: "unknown", name: "Private step" };
  const { agents } = officeActivitySnapshot([root], [planning, otherTrace, unknown], now);
  assert.deepEqual(agents.discovery?.logs, [
    {
      id: "discovery-root", label: "Checking queued job searches", status: "completed",
      startedAt: "2026-11-29T00:00:10.000Z", endedAt: "2026-11-29T00:00:31.000Z",
    },
    {
      id: "plan", label: "Plan job search", status: "completed",
      startedAt: "2026-11-29T00:00:12.000Z", endedAt: "2026-11-29T00:00:21.000Z",
    },
  ]);
});
