import assert from "node:assert/strict";
import { test } from "node:test";
import type { Sql } from "../src/db.js";
import { readAgentMatch } from "../src/hosted-job-outputs.js";
import { linkedinCandidateSearchEnabled } from "../src/candidate-sourcing.js";
import { normalizeLinkedInCandidate } from "../src/candidate-sourcing-profile.js";

test("dev Match Evidence shows LinkedIn evidence with an empty résumé index and paid sourcing paused", async (t) => {
  const env = {
    VERCEL_ENV: undefined,
    TALENTOR_AGENT_SERVER: "true",
    TALENTOR_IMMEDIATE_MATCH_DEV: "true",
    TALENTOR_LINKEDIN_SOURCING_DEV: "false",
    MINDCASE_API_KEY: "test-only",
  };
  const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const profile = normalizeLinkedInCandidate({
    firstName: "Jamie", profileUrl: "https://www.linkedin.com/in/demo-match-profile", openToWork: false,
    languages: [{ name: "French", proficiency: "Professional working proficiency" }],
  });
  assert.ok(profile);
  const saved = { source_id: "demo-profile", profile, assessment: {
    checks: [{ criterion: "French language proficiency", priority: "must" }],
  } };
  const db: Sql = {
    async query<T>(sql: string) {
      let rows: unknown[];
      if (sql.startsWith("WITH library")) rows = [{
        data: { title: "Operations Manager" }, indexed: 0,
        agent_match: null, match_version: null, pending_scorecard: false,
      }];
      else if (sql.includes("FROM job_match_scorecards")) rows = [{
        revision: 1, criteria: { mustHaves: ["Inventory management"], niceToHaves: [] }, origin: "recruiter",
      }];
      else if (sql.includes("SELECT count(*)::int AS count")) rows = [{ count: 1 }];
      else if (sql.includes("FROM candidate_sourcing_results")) rows = [saved];
      else throw Error("Unexpected database query");
      return { rows: rows as T[] };
    },
  };

  assert.equal(linkedinCandidateSearchEnabled(), false);
  const summary = await readAgentMatch(db, "job-1");
  assert.equal(summary?.indexed, 0);
  assert.equal(summary?.linkedInCount, 1);
  assert.equal(summary?.linkedInMatches, undefined);
  const details = await readAgentMatch(db, "job-1", true);
  assert.equal(details?.linkedInMatches?.[0].profile.openToWork, false);
  assert.equal(details?.linkedInMatches?.[0].assessment.recommended, false);
  assert.deepEqual(details?.linkedInMatches?.[0].assessment.checks.map(check => [check.criterion, check.verdict]), [
    ["Inventory management", "unassessable"],
    ["French language proficiency", "supported"],
  ]);
});
