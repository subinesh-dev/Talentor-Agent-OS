import assert from "node:assert/strict";
import { test } from "node:test";
import type { Sql } from "../src/db.js";
import { openDb, migrate } from "../src/db.js";
import { readAgentMatch, talentSourcedProfilesSQL } from "../src/hosted-job-outputs.js";
import { initializeCandidateSourcing } from "../src/candidate-sourcing.js";
import { activeHostedResumeHashes } from "../src/hosted-drive-scope.js";
import { linkedinCandidateSearchEnabled } from "../src/candidate-sourcing.js";
import { normalizeLinkedInCandidate } from "../src/candidate-sourcing-profile.js";
import { assessLinkedInCandidate, compareLinkedInAssessments, linkedInOverallScore } from "../src/candidate-sourcing-match.js";

test("LinkedIn Rank puts verified requirements ahead of preferred evidence and skills-only mentions", () => {
  const criteria = {
    mustHaves: ["Graduate or postgraduate degree or equivalent", "Inventory management", "Direct team management, staff supervision and coaching"],
    niceToHaves: ["French language proficiency", "Visa, immigration, travel, tourism, hospitality or related service industry experience"],
  };
  const hotel = normalizeLinkedInCandidate({
    firstName: "Hotel Manager",
    profileUrl: "https://www.linkedin.com/in/rank-hotel",
    experience: [{ title: "Hotel General Manager", company: "Example Hotel" }],
    skills: ["Inventory management"],
    languages: [{ name: "French", proficiency: "Native or bilingual proficiency" }],
  });
  const graduate = normalizeLinkedInCandidate({
    firstName: "Graduate",
    profileUrl: "https://www.linkedin.com/in/rank-graduate",
    education: [{ degree: "Bachelor of Engineering" }],
    experience: [{ title: "Operations Manager", description: "Co-managing a 7-member team delivering airline partnerships." }],
  });
  assert.ok(hotel && graduate);
  const preferredOnly = assessLinkedInCandidate(hotel, criteria);
  const requiredEvidence = assessLinkedInCandidate(graduate, criteria);
  assert.equal(preferredOnly.checks[1].verdict, "partial");
  assert.equal(preferredOnly.checks[1].score, 0);
  assert.equal(preferredOnly.overallScore, 2.5);
  assert.equal(preferredOnly.coverage.supportedPreferred, 2);
  assert.equal(requiredEvidence.coverage.supportedRequired, 1);
  assert.equal(requiredEvidence.checks[2].score, 6);
  assert.ok(compareLinkedInAssessments({ assessment: requiredEvidence }, { assessment: preferredOnly }) < 0);
});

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

test("LinkedIn Rank requires application work context and puts visa operations ownership first", () => {
  const criterion = "Visa, immigration, travel, tourism, hospitality or related service industry experience";
  const criteria = { mustHaves: ["Inventory management"], niceToHaves: [criterion] };
  const assess = (title: string, description: string) => {
    const profile = normalizeLinkedInCandidate({
      firstName: "Example", profileUrl: "https://www.linkedin.com/in/rank-visa-evidence",
      experience: [{ title, description }],
    });
    assert.ok(profile);
    return assessLinkedInCandidate(profile, criteria);
  };
  const payment = assess("Card Operations", "Processed Visa card settlements and reconciliation.");
  const traveller = assess("Senior Operations Manager", "Holding a US visa. Led three onsite transitions.");
  const relocation = assess("Career Transition and Development", "Preparation for relocation: Used the 5-month visa processing period to earn a German certification.");
  const hotel = assess("Hotel General Manager", "Managed the front office.");
  const adviser = assess("Travel Operations Manager", "Streamlined visa application processes for clients.");
  const manager = assess("Field Support Manager", "Lead and oversee visa application interview processes and review applications before submission.");
  assert.equal(payment.coverage.supportedPreferred, 0);
  assert.equal(traveller.coverage.supportedPreferred, 0);
  assert.equal(relocation.coverage.supportedPreferred, 0);
  assert.equal(hotel.coverage.supportedPreferred, 1);
  assert.deepEqual([payment, traveller, hotel, adviser, manager].map(x => x.visaOperationsEvidence), [0, 0, 0, 1, 2]);
  assert.deepEqual([payment, traveller, hotel, adviser, manager].map(x => x.overallScore), [0, 0, 3.3, 3.8, 4.3]);
  assert.equal(linkedInOverallScore({ checks: [{ priority: "must", score: 10 }], visaOperationsEvidence: 2 }), 10);
  const sorted = [hotel, adviser, manager].map(assessment => ({ assessment })).sort(compareLinkedInAssessments);
  assert.deepEqual(sorted.map(x => x.assessment), [manager, adviser, hotel]);
});

test("Rank includes Talent candidates and excludes Leads and Pitch", async t => {
  const db = await openDb(true);
  t.after(() => db.close());
  await migrate(db);
  await initializeCandidateSourcing(db);
  await db.query("INSERT INTO records(id,kind,data) VALUES('job-1','job',$1)", [JSON.stringify({vacancyConfirmed:true})]);
  for (const [id, stage] of [["lead", "leads"], ["pitch", "pitch"], ["talent", "talent"]]) {
    await db.query("INSERT INTO records(id,kind,data) VALUES($1,'candidate',$2)", [id,JSON.stringify({name:id,source:"linkedin",workflowStage:stage})]);
    await db.query("INSERT INTO candidate_sourcing_results(job_id,source_id,profile,assessment,scorecard_revision) VALUES('job-1',$1,$2,'{}',1)", [id,JSON.stringify({sourceUrl:`https://linkedin.com/in/${id}`,name:id})]);
  }
  const list = async () => (await db.query<{source_id:string}>(talentSourcedProfilesSQL)).rows.map(row => row.source_id);
  assert.deepEqual(await list(), ["talent"]);
  await db.query("UPDATE records SET data=data || '{\"workflowStage\":\"talent\"}'::jsonb WHERE id='pitch'");
  assert.deepEqual((await list()).sort(), ["pitch", "talent"]);

  await db.query("CREATE TABLE indexed_resume(hash text PRIMARY KEY)");
  await db.query("CREATE TABLE hosted_resume_ingest(resume_id text, resume_hash text, state text)");
  await db.query("CREATE TABLE hosted_drive_import(resume_id text)");
  await db.query("INSERT INTO indexed_resume(hash) VALUES ('lead-hash'),('pitch-hash'),('talent-hash'),('local-hash')");
  for (const id of ["lead", "pitch", "talent"]) {
    await db.query("INSERT INTO records(id,kind,data) VALUES($1,'resume',$2)", [`${id}-resume`, JSON.stringify({candidateId:id})]);
    await db.query("INSERT INTO hosted_resume_ingest(resume_id,resume_hash,state) VALUES($1,$2,'indexed')", [`${id}-resume`,`${id}-hash`]);
  }
  assert.deepEqual((await activeHostedResumeHashes(db, null)).sort(), ["local-hash","pitch-hash","talent-hash"]);
});
