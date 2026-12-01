import assert from "node:assert/strict";
import { test } from "node:test";
import type { Sql } from "../src/db.js";
import { readAgentMatch } from "../src/hosted-job-outputs.js";
import { linkedinCandidateSearchEnabled } from "../src/candidate-sourcing.js";
import { normalizeLinkedInCandidate } from "../src/candidate-sourcing-profile.js";

test("Agent Match shows saved LinkedIn evidence when new sourcing is unavailable", async (t) => {
  const env = {
    VERCEL_ENV: undefined,
    TALENTOR_AGENT_SERVER: undefined,
    TALENTOR_IMMEDIATE_MATCH_DEV: undefined,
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
    profilePicture: "https://media.example.test/profile.jpg",
    experience: [{ title: "Operations Manager", description: "Led inventory management across regional warehouses." }],
    skills: ["Inventory management", "Warehouse management systems (WMS)"],
    languages: [{ name: "French", proficiency: "Professional working proficiency" }],
  });
  assert.ok(profile);
  const saved = { source_id: "demo-profile", profile };
  const db: Sql = {
    async query<T>(sql: string) {
      let rows: unknown[];
      if (sql.startsWith("WITH library")) rows = [{
        data: { title: "Operations Manager" }, indexed: 0,
        agent_match: null, match_version: null, pending_scorecard: false,
      }];
      else if (sql.includes("FROM job_match_scorecards")) rows = [{
        revision: 1, criteria: {
          mustHaves: ["Inventory management"],
          niceToHaves: ["French language proficiency", "Warehouse management systems (WMS)"],
        }, origin: "recruiter",
      }];
      else if (sql.includes("SELECT count(*)::int AS count")) rows = [{ count: 1 }];
      else if (sql.includes("FROM candidate_sourcing_results")) {
        assert.match(sql, /DISTINCT ON \(c\.source_id\)/);
        assert.match(sql, /r\.data->>'vacancyConfirmed'='true'/);
        assert.doesNotMatch(sql, /WHERE job_id=\$1/);
        rows = [saved];
      }
      else throw Error("Unexpected database query");
      return { rows: rows as T[] };
    },
  };

  assert.equal(linkedinCandidateSearchEnabled(), false);
  const details = await readAgentMatch(db, "job-1", true);
  assert.equal(details?.linkedInCount, 1);
  assert.equal(details?.linkedInMatches?.[0].profile.photoUrl, "https://media.example.test/profile.jpg");
  assert.deepEqual(details?.linkedInMatches?.[0].profile.skills, [
    "Inventory management",
    "Warehouse management systems (WMS)",
  ]);
  assert.equal(details?.linkedInMatches?.[0].profile.openToWork, false);
  assert.equal(details?.linkedInMatches?.[0].assessment.recommended, true);
  assert.deepEqual(details?.linkedInMatches?.[0].assessment.checks.map(check => [check.criterion, check.priority, check.verdict]), [
    ["Inventory management", "must", "supported"],
    ["French language proficiency", "nice", "supported"],
    ["Warehouse management systems (WMS)", "nice", "partial"],
  ]);
  assert.equal(details?.linkedInMatches?.[0].assessment.checks[0].references[0].section, "experience");
  assert.equal(details?.linkedInMatches?.[0].assessment.checks[2].references[0].section, "Skills");
});
