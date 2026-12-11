import assert from "node:assert/strict";
import { test } from "node:test";
import type { Sql } from "../src/db.js";
import { openDb, migrate } from "../src/db.js";
import { initializeHostedJobOutputs, readAgentMatch, readRankJobStatuses, readRankMatch, talentSourcedProfilesSQL } from "../src/hosted-job-outputs.js";
import { initializeCandidateSourcing } from "../src/candidate-sourcing.js";
import { activeHostedResumeHashes } from "../src/hosted-drive-scope.js";
import { linkedinCandidateSearchEnabled } from "../src/candidate-sourcing.js";
import { normalizeLinkedInCandidate } from "../src/candidate-sourcing-profile.js";
import { assessLinkedInCandidate, compareLinkedInAssessments, linkedInOverallScore, linkedInReasoningSections } from "../src/candidate-sourcing-match.js";
import { reasonMatchEvidence, reasoningInputKey, rejectContradictoryPartial, roleEvidenceCriteria, validateGroundedMatchCheck } from "../src/match-evidence-reasoning.js";

test("verified quotes must establish the work context and required qualifications", () => {
  const assess = (criterion: string, text: string) => validateGroundedMatchCheck({
    criterion, priority: "must", verdict: "supported", score: 10, reason: "Gemini awarded full credit.", evidence: { page: 1, text },
  });
  assert.equal(assess("Visa Application process", "Led pitches to MasterCard and Visa for credit-card-linked loyalty offers.").verdict, "not_found");
  assert.equal(assess("Visa Application process", "I have a US visa and have completed several projects.").score, 0);
  assert.equal(assess("Visa Application process", "Reviewed visa application documents and submitted cases to the embassy.").score, 10);
  const tenure = "5 to 7 years of experience in travel, tourism, or service industry";
  assert.equal(assess(tenure, "10 years of experience across DTC, SaaS and platform ecosystems.").verdict, "not_found");
  assert.equal(assess(tenure, "6 years of experience across DTC and SaaS.").verdict, "unassessable");
  assert.equal(assess(tenure, "6 years managing airport passenger operations.").verdict, "supported");
  assert.equal(assess("Budget management including EBIT targets", "Owned budgeting and forecasting.").verdict, "partial");
  assert.equal(assess("Experience managing and mentoring teams", "Hired and onboarded five team members.").verdict, "partial");
});

test("Rank rejects partial credit when the reason states the entire criterion is missing", () => {
  const check = {
    criterion: "Application process oversight", priority: "must" as const, verdict: "partial" as const, score: 6,
    reason: "They handled customer inquiries but did not document direct application process oversight.",
    evidence: { page: 1, text: "Handled product inquiries." },
  };
  assert.equal(rejectContradictoryPartial(check).score, 0);
  assert.equal(rejectContradictoryPartial({ ...check, reason: "Oversaw intake but did not document direct responsibility for later approvals." }).score, 6);
});

test("Rank limits credit for incomplete evidence and accepts explicit related service operations", () => {
  const assess = (criterion: string, text: string, priority: "must" | "nice" = "must") =>
    validateGroundedMatchCheck({
      criterion, priority, verdict: "supported", score: 10,
      evidence: { page: 1, text }, reason: "Gemini awarded full credit.",
    });
  assert.equal(assess("Service Level Agreement (SLA) and SOP adherence", "Maintained service excellence in airline operations.").score, 6);
  assert.equal(assess("Service Level Agreement (SLA) and SOP adherence", "Monitored SLA adherence and audited standard operating procedures.").score, 10);
  assert.equal(assess("Operations management and unit P&L / budget ownership", "Department budget coordinator.").score, 6);
  assert.equal(assess("Client (Mission / Consulate) relationship management", "Operations account manager for Scoot and 9 Chinese airlines.").score, 6);
  assert.equal(assess("B2C Sales", "Achieved 1st place in Sales Pitch Challenge", "nice").score, 0);
  assert.equal(assess("Value-Added Services (VAS) and revenue growth", "Delivered passenger experience pilots, improving customer satisfaction.", "nice").score, 6);
  assert.equal(assess("Staff training, coaching, and ISO / process certification", "Designed staff training and secured BCA certification.", "nice").score, 6);
  assert.equal(assess("Physical and data security compliance", "Led airport-wide deployment of screening systems.", "nice").score, 6);
  const airportWork = "Led business continuity and peak-readiness planning with a hub carrier. Managed flight recovery operations.";
  assert.equal(assess("Visa application centre or related service-operations experience", airportWork, "nice").score, 10);
  assert.equal(assess("Direct visa application experience", airportWork).score, null);
});

test("Gemini Rank prioritizes core responsibility over preferred criteria across job domains", () => {
  const profile = normalizeLinkedInCandidate({
    firstName: "Test Profile", profileUrl: "https://www.linkedin.com/in/test-core-role",
    experience: [{ title: "Warehouse Lead", description: "Owned daily receiving, inventory control and dispatch across two warehouses." }],
  });
  assert.ok(profile);
  const focus = {
    ...roleEvidenceCriteria[0], verdict: "supported" as const, score: 10,
    evidence: { page: 1, text: "Owned daily receiving, inventory control and dispatch across two warehouses." },
    reason: "Owned the warehouse service from receiving through dispatch.",
  };
  const preference = {
    criterion: "Spreadsheet reporting", priority: "nice" as const, verdict: "supported" as const,
    score: 10, evidence: null, reason: "Profile lists reporting experience.",
  };
  const card = { mustHaves: [], niceToHaves: [preference.criterion] };
  const core = assessLinkedInCandidate(profile, card, [focus, { ...preference, verdict: "not_found", score: 0 }]);
  const pref = assessLinkedInCandidate(profile, card, [{ ...focus, verdict: "not_found", score: 0, evidence: null }, preference]);
  assert.ok(compareLinkedInAssessments({ assessment: core }, { assessment: pref }) < 0);
  assert.equal(core.coverage.preferred, 1);
  assert.equal(core.roleEvidence[0].references[0].section, "experience");
});

test("full core-work credit requires a verified quote in the JD’s specific domain", async t => {
  const key = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-only";
  t.after(() => { if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key; });
  const job = { title: "Clinical Laboratory Lead", description: "Run specimen accessioning and laboratory quality control." };
  const context = {
    coreWork: "running specimen accessioning", domain: "clinical laboratory work", ownership: "daily bench oversight",
    directWorkPhrases: ["specimen accessioning", "laboratory quality control"],
  };
  const raw = ["Oversaw P&L and daily fulfilment at a supermarket.", "Led specimen accessioning and reviewed quality exceptions."];
  const fetcher: typeof fetch = async (_url, request) => {
    const posted = JSON.parse(String(request?.body));
    const payload = JSON.parse(posted.contents[0].parts[0].text);
    if (!payload.candidates) {
      assert.equal(payload.description, job.description);
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(context) }] } }] });
    }
    assert.equal(payload.roleContext.domain, context.domain);
    assert.equal(payload.candidates[0].sources[0].section, "experience");
    const assessments = raw.map((quote, candidateIndex) => ({
      candidateIndex, checks: roleEvidenceCriteria.map((_, criterionIndex) => ({
        criterionIndex, context: "matches_criterion", verdict: "supported", reason: "Managed and carried out the work.",
        references: [{ sourceIndex: 0, quote }],
      })),
    }));
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ assessments }) }] } }] });
  };
  const [unrelated, direct] = await reasonMatchEvidence(job, [...roleEvidenceCriteria], raw.map(text => ({
    sources: [{ page: 1, text, section: "experience" }],
  })), fetcher);
  assert.deepEqual(unrelated.map(check => check.score), [6, null]);
  assert.deepEqual(direct.map(check => check.score), [10, 10]);
});

test("Gemini receives the full job description and only verified quotes earn points", async t => {
  const key = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test-only";
  t.after(() => { if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key; });
  const proof = "Signed off embassy submissions and supervised six case officers.";
  const description = "Read the entire role. ".repeat(1000) + "Last responsibility: protect case records.";
  let requests = 0;
  const checkpointed: number[] = [];
  const fetcher: typeof fetch = async (_url, request) => {
    requests++;
    const { contents } = JSON.parse(String(request?.body));
    const payload = JSON.parse(contents[0].parts[0].text);
    assert.equal(payload.job.description, description);
    assert.doesNotMatch(JSON.stringify(payload.candidates), /private@example\.test/);
    const check = { criterionIndex: 0, context: "matches_criterion", verdict: "supported", reason: "Led staff responsible for application casework.", references: [{ sourceIndex: 0, quote: proof }] };
    const checks = requests === 1 ? [check] : [{ ...check, references: [...check.references, { sourceIndex: 0, quote: "Visa" }] }];
    const assessments = [{ candidateIndex: 0, checks }];
    if (requests === 1) assessments.push({
      candidateIndex: 1,
      checks: [{ ...check, context: "different_context", verdict: "partial", references: [{ sourceIndex: 0, quote: "Processed Visa card payments." }] }],
    });
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ assessments }) }] } }] });
  };
  const [actual, differentContext, wrongProfile] = await reasonMatchEvidence(
    { title: "Visa Operations Manager", description },
    [{ criterion: "Direct team management in immigration services", priority: "must" }],
    [{ sources: [{ page: 4, text: proof + " private@example.test" }] },
      { sources: [{ page: 7, text: "Processed Visa card payments." }] },
      { sources: [{ page: 7, text: "Processed Visa card payments." }] }],
    fetcher,
    async index => { checkpointed.push(index); },
  );
  assert.equal(actual[0].score, 10);
  assert.equal(differentContext[0].score, 0);
  assert.equal(differentContext[0].verdict, "not_found");
  assert.deepEqual(actual[0].evidence, { page: 4, text: proof });
  assert.equal(wrongProfile[0].score, null);
  assert.equal(wrongProfile[0].evidence, null);
  assert.equal(requests, 2);
  assert.deepEqual(checkpointed, [0, 1, 2]);
});

test("LinkedIn Rank puts verified requirements ahead of preferred evidence and skills-only mentions", () => {
  const criteria = {
    mustHaves: ["Graduate or postgraduate degree or equivalent", "Inventory management", "Direct team management, staff supervision and coaching"],
    niceToHaves: ["French language proficiency"],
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
  const preferredOnly = assessLinkedInCandidate(hotel, criteria, [
    { criterion: criteria.mustHaves[1], priority: "must", verdict: "partial", score: 0, reason: "Skills-only mention.", evidence: null },
    ...criteria.mustHaves.filter((_, i) => i !== 1).map(criterion => ({ criterion, priority: "must" as const, verdict: "not_found" as const, score: 0, evidence: null, reason: "" })),
    { criterion: criteria.niceToHaves[0], priority: "nice", verdict: "supported", score: 10, reason: "", evidence: null },
  ]);
  const requiredEvidence = assessLinkedInCandidate(graduate, criteria, [
    { criterion: criteria.mustHaves[0], priority: "must", verdict: "supported", score: 10, reason: "", evidence: null },
  ]);
  assert.equal(preferredOnly.checks[0].verdict, "partial");
  assert.equal(preferredOnly.checks[0].score, 0);
  assert.equal(preferredOnly.overallScore, 1.4);
  assert.equal(preferredOnly.coverage.supportedPreferred, 1);
  assert.equal(requiredEvidence.coverage.supportedRequired, 1);
  assert.ok(compareLinkedInAssessments({ assessment: requiredEvidence }, { assessment: preferredOnly }) < 0);
});

test("Agent Match shows saved LinkedIn evidence when new sourcing is unavailable", async (t) => {
  const env = {
    VERCEL_ENV: undefined,
    TALENTOR_AGENT_SERVER: undefined,
    TALENTOR_IMMEDIATE_MATCH_DEV: undefined,
    TALENTOR_LINKEDIN_SOURCING_DEV: "false",
    MINDCASE_API_KEY: "test-only",
    GEMINI_API_KEY: undefined,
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
  const noEvidence = { source_id: "no-evidence", profile: { ...profile, evidence: [], skills: [], languages: [] } };
  const profileSources = linkedInReasoningSections(profile).map(({ text, section }, i) => ({ page: i + 1, section, text }));
  const report = {
    method: "gemini",
    scorecardRevision: 1,
    matches: [{ resumeHash: "positive", cvScore: 0.5 }],
    needsReview: [{ resumeHash: "zero", cvScore: 0 }, { resumeHash: "negative", cvScore: -1 }, { resumeHash: "unscored" }],
    recommendedCount: 1,
    needsReviewCount: 3,
  };
  const db: Sql = {
    async query<T>(sql: string, params?: unknown[]) {
      let rows: unknown[];
      if (sql.startsWith("WITH library")) rows = [{
        data: { title: "Operations Manager", source: "Google Drive", description: "Lead inventory management.", experience: "5 years" }, indexed: 0,
        job_signature: "fixture",
        linked_in_reasoning: { signature: "fixture", revision: 1, entries: { "demo-profile": {
          inputKey: reasoningInputKey({ sources: profileSources }),
          checks: [
            { criterion: "Inventory management", priority: "must", verdict: "supported", score: 10, evidence: profileSources[0], reason: "" },
            { criterion: "French language proficiency", priority: "nice", verdict: "supported", score: 10, evidence: profileSources.at(-1), reason: "" },
            { criterion: "Warehouse management systems (WMS)", priority: "nice", verdict: "not_found", score: 0, evidence: null, reason: "" },
          ],
        } } },
        agent_match: report, match_version: params?.[1] + ":fixture", pending_scorecard: false,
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
        rows = [saved, noEvidence];
      }
      else throw Error("Unexpected database query");
      return { rows: rows as T[] };
    },
  };

  assert.equal(linkedinCandidateSearchEnabled(), false);
  const details = await readRankMatch(db, "job-1", true);
  assert.equal(details?.linkedInCount, 1);
  assert.deepEqual(details?.searchDetails, {
    jobInputs: { title: "Operations Manager", description: "Lead inventory management.", experience: "5 years" },
    jobSource: "Google Drive",
    indexedResumes: 0,
    linkedInProfiles: 2,
    geminiProfiles: 1,
    geminiEnabled: false,
    resumeMethod: "gemini",
  });
  assert.deepEqual(details?.linkedInMatches?.map(match => match.source_id), ["demo-profile"]);
  assert.deepEqual(details?.report?.matches, [{ resumeHash: "positive", cvScore: 0.5 }]);
  assert.deepEqual(details?.report?.needsReview, [{ resumeHash: "unscored" }]);
  assert.equal(details?.report?.needsReviewCount, 1);
  assert.equal((await readAgentMatch(db, "job-1"))?.report?.needsReview.length, 3);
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
    ["Warehouse management systems (WMS)", "nice", "not_found"],
  ]);
  assert.equal(details?.linkedInMatches?.[0].assessment.checks[0].references[0].section, "experience");
  assert.equal(details?.linkedInMatches?.[0].assessment.checks[1].references[0].section, "Languages");
  assert.equal(details?.excludedLinkedInMatches?.[0].exclusionReason, "Pending Gemini assessment");
});

test("LinkedIn scores follow the same weights across job domains", () => {
  assert.equal(linkedInOverallScore({ checks: [{ priority: "must", score: 10 }, { priority: "nice", score: 0 }] }), 6.7);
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

  await db.query("CREATE TABLE indexed_resume(hash text PRIMARY KEY, indexed_at timestamptz)");
  await db.query("CREATE TABLE hosted_resume_ingest(resume_id text, resume_hash text, state text)");
  await db.query("CREATE TABLE hosted_drive_import(resume_id text)");
  await db.query("INSERT INTO indexed_resume(hash) VALUES ('lead-hash'),('pitch-hash'),('talent-hash'),('local-hash')");
  for (const id of ["lead", "pitch", "talent"]) {
    await db.query("INSERT INTO records(id,kind,data) VALUES($1,'resume',$2)", [`${id}-resume`, JSON.stringify({candidateId:id})]);
    await db.query("INSERT INTO hosted_resume_ingest(resume_id,resume_hash,state) VALUES($1,$2,'indexed')", [`${id}-resume`,`${id}-hash`]);
  }
  assert.deepEqual((await activeHostedResumeHashes(db, null)).sort(), ["local-hash","pitch-hash","talent-hash"]);
  await initializeHostedJobOutputs(db);
  await db.query("CREATE TABLE IF NOT EXISTS job_match_scorecards(job_id text, revision int, criteria jsonb, origin text, created_at timestamptz)");
  const statuses = await readRankJobStatuses(db);
  assert.deepEqual(statuses, [{ id: "job-1", state: "queued", geminiProfiles: 0, rankedCount: 0, count: null }]);
  const rank = await readRankMatch(db, "job-1", true);
  assert.equal(rank?.searchDetails?.linkedInProfiles, 2);
});
