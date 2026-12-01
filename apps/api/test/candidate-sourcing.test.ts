import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb, migrate } from "../src/db.js";
import { candidateSearchSettings, enqueueCandidateSearches, formatMindcaseHttpError, initializeCandidateSourcing, processCandidateSearch, saveAutoCandidateSearch } from "../src/candidate-sourcing.js";

test("Mindcase HTTP errors retain validation fields and request IDs", () => {
  const body = JSON.stringify({
    error: {
      code: "invalid_params",
      message: "Invalid parameters",
      request_id: "body-id",
      details: { errors: [{ field: "searchQuery", message: "Use one domain or role keyword" }] },
    },
  });
  assert.equal(
    formatMindcaseHttpError(422, body, "header-id"),
    "Mindcase returned HTTP 422: searchQuery: Use one domain or role keyword (request ID header-id)",
  );
  assert.equal(
    formatMindcaseHttpError(422, JSON.stringify({
      error: { message: "Invalid input", request_id: "body-id", details: { errors: { searchQuery: "Too many words" } } },
    })),
    "Mindcase returned HTTP 422: searchQuery: Too many words (request ID body-id)",
  );
  assert.equal(formatMindcaseHttpError(422, "not json"), "Mindcase returned HTTP 422");
});

test("candidate search settings allow a missing or variable location", () => {
  const parsed = candidateSearchSettings.parse({ enabled: false, title: "Manager - Operations" });
  assert.equal(parsed.location, "");
  assert.equal(parsed.searchQuery, "");
});

test("production profile search is manual, bounded, and retains all LinkedIn availability statuses", async (t) => {
  const db = await openDb(true);
  t.after(() => db.close());
  await migrate(db);
  const oldEnv = { VERCEL_ENV: process.env.VERCEL_ENV, MINDCASE_API_KEY: process.env.MINDCASE_API_KEY };
  process.env.VERCEL_ENV = "production";
  process.env.MINDCASE_API_KEY = "test-only";
  t.after(() => {
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  await initializeCandidateSourcing(db);
  await db.query("CREATE TABLE job_match_scorecards(job_id text,revision int,criteria jsonb,origin text,created_at timestamptz)");
  await db.query("INSERT INTO records(id,kind,data) VALUES($1,'job',$2)", [
    "drive-job:operations-manager", JSON.stringify({ title: "JD_Operations Manager - P3", vacancyConfirmed: false }),
  ]);
  const search = {
    title: "Operations Manager", searchQuery: "operations visa processing",
    location: "Singapore", french: true, enabled: true,
  };
  assert.equal(await enqueueCandidateSearches(db), 0);
  await assert.rejects(saveAutoCandidateSearch(db, "drive-job:operations-manager", search), /Confirm this job/);
  await db.query("UPDATE records SET data=data || '{\"vacancyConfirmed\":true}'::jsonb WHERE id=$1", ["drive-job:operations-manager"]);
  const criteria = { mustHaves: ["French language proficiency"], niceToHaves: ["Inventory management"] };
  await db.query("INSERT INTO job_match_scorecards (job_id, revision, criteria) VALUES ($1, 3, $2)", [
    "drive-job:operations-manager", JSON.stringify(criteria),
  ]);
  await saveAutoCandidateSearch(db, "drive-job:operations-manager", search);
  await saveAutoCandidateSearch(db, "drive-job:operations-manager", search);
  assert.deepEqual((await db.query("SELECT scorecard_revision, criteria FROM candidate_sourcing_runs")).rows, [
    { scorecard_revision: 3, criteria },
  ]);

  let fetches = 0;
  const fetcher: typeof fetch = async (input, init) => {
    fetches++;
    assert.equal(new URL(String(input)).hostname, "api.mindcase.co");
    assert.deepEqual(JSON.parse(String(init?.body)), { params: {
      searchQuery: "operations visa processing",
      locations: ["Singapore"],
      function: ["18"],
      currentJobTitles: ["Operations Manager"],
      profileLanguages: ["French"],
      maxProfiles: 25,
    } });
    const profile = (name: string, openToWork: boolean | null, languages: unknown[]) => ({
      firstName: name, profileId: name, profileUrl: "https://www.linkedin.com/in/" + name,
      openToWork, languages,
    });
    return Response.json({ job_id: "fake-run", status: "completed", data: [
      profile("open", true, [{ name: "French", proficiency: "Elementary proficiency" }]),
      profile("passive", false, [{ name: "Français", proficiency: "Professional working proficiency" }]),
      profile("unknown", null, [{ name: "English", proficiency: "Native" }]),
      ...Array.from({ length: 12 }, (_, i) => profile("extra-" + i, null, [])),
    ] });
  };
  assert.equal(await processCandidateSearch(db, fetcher), true);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM candidate_sourcing_results")).rows[0].count, 15);
  assert.equal(await processCandidateSearch(db, fetcher), false);
  await saveAutoCandidateSearch(db, "drive-job:operations-manager", { ...search, enabled: false });
  await db.query("UPDATE candidate_sourcing_clock SET minute=minute-interval '1 minute'");
  assert.equal(await processCandidateSearch(db, fetcher), false);
  await saveAutoCandidateSearch(db, "drive-job:operations-manager", search);
  await db.query("UPDATE candidate_sourcing_clock SET minute=minute-interval '1 minute'");
  assert.equal(await processCandidateSearch(db, fetcher), false);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM candidate_sourcing_results")).rows[0].count, 15);
  assert.equal(fetches, 1);
  const { rows } = await db.query("SELECT source_id,assessment FROM candidate_sourcing_results WHERE source_id NOT LIKE 'extra-%' ORDER BY source_id");
  assert.deepEqual(rows.map(({ source_id, assessment }) => [
    source_id, assessment.availability, assessment.checks[0].verdict, assessment.recommended,
  ]), [
    ["open", "open_to_work", "partial", false],
    ["passive", "not_marked_open", "supported", false],
    ["unknown", "unknown", "not_found", false],
  ]);
  assert.equal(rows[1].assessment.checks[0].references[0].section, "Languages");
});
