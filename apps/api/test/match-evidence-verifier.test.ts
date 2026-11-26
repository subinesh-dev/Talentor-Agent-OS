import test from "node:test";
import assert from "node:assert/strict";
import { verifyCriterion } from "../src/match-evidence-verifier.js";
import { draftJobScorecard } from "../src/job-match-scorecard.js";
import type { CandidateMatchResult } from "../src/resume-index.js";

function evaluate(criterion: string, text: string) {
  const requirement: CandidateMatchResult["criteria"][number] = {
    criterion, priority: "must", status: "supported", evidence: null,
  };
  return verifyCriterion(requirement, text ? [{ page: 2, text }] : []);
}

test("the verifier preserves a verbatim quote and handles common aliases", () => {
  const excerpt = "Deployed Kubernetes services in production.";
  const verdict = evaluate("Deploy K8s services in production", excerpt);
  assert.equal(verdict.verdict, "supported");
  assert.deepEqual(verdict.evidence, { page: 2, text: excerpt });
});

test("bare skill names, a course, and negated experience do not satisfy a requirement", () => {
  for (const text of ["Skills: Python.", "Built Python exercises in a training course.", "Never used Python in production."]) {
    assert.equal(evaluate("Python", text).verdict, "partial");
  }
  assert.equal(evaluate("Python", "Managed invoices and scheduled meetings.").verdict, "not_found");
  assert.equal(evaluate("Python", "").verdict, "unassessable");
});

test("requested duration is evaluated in the same passage", () => {
  assert.equal(evaluate("5 years of Python", "Three years of Python. Worked for 8 years in sales.").verdict, "partial");
  assert.equal(evaluate("5 years of Python", "Over 6 years of Python experience.").verdict, "supported");
});

test("the scorecard drafts genuine requirements and preserves an empty criteria state", () => {
  const scorecard = draftJobScorecard({ requirements: ["Python", "python", "Preferred: Kubernetes", "Candidate age"] });
  assert.deepEqual(scorecard.criteria, { mustHaves: ["Python"], niceToHaves: ["Kubernetes"] });
  assert.deepEqual(draftJobScorecard({ title: "AI Engineer" }).criteria, { mustHaves: [], niceToHaves: [] });
});


test("alternative skills and dotted names can independently satisfy a requirement", () => {
  const quote = "Built and deployed Next.js applications.";
  const finding = verifyCriterion({ criterion: "React or Next.js", priority: "must", status: "missing", evidence: null }, [{ page: 2, text: quote }]);
  assert.equal(finding.score, 10);
  assert.deepEqual(finding.evidence, { page: 2, text: quote });
  assert.deepEqual(finding.matchedSkills, ["Next.js"]);
});

test("a combined requirement surfaces only the skills documented in the résumé", () => {
  const quote = "Built monthly operational reports with Microsoft SQL Server.";
  const finding = verifyCriterion({ criterion: "Experience with REST APIs, SQL/NoSQL databases, Git, Docker, and cloud platforms", priority: "must", status: "missing", evidence: null }, [{ page: 3, text: quote }]);
  assert.equal(finding.verdict, "partial");
  assert.equal(finding.score, 6);
  assert.deepEqual(finding.matchedSkills, ["SQL"]);
  assert.deepEqual(finding.evidence, { page: 3, text: quote });
});

test("generic job titles and unrelated degrees do not produce citations", () => {
  const passage = [{ page: 1, text: "Worked as a sales agent. Earned a bachelor's degree in marketing." }];
  for (const criterion of ["Agent development and function calling", "Bachelor's degree in Computer Science or a related field"]) {
    const result = verifyCriterion({ criterion, priority: "must", status: "missing", evidence: null }, passage);
    assert.equal(result.verdict, "not_found");
    assert.equal(result.evidence, null);
  }
});

test("agent channels and unrelated specification development do not show AI agent work", () => {
  const quote = "Maintain effective cross functional relationship to drive program consistency across retail, agent, and business channels Â Analyze business and system requirements, mange development of specifications to create and execute detailed test plans, and verify bug fixes Analyzed application, system, and securit";
  const result = evaluate("Agent development and function calling", quote);
  assert.equal(result.verdict, "not_found");
  assert.equal(result.evidence, null);
});

test("AI agent work and tool calling get credit when explicitly documented", () => {
  const quote = "Built AI agents with LangGraph and implemented tool calling.";
  const result = evaluate("Agent development and function calling", quote);
  assert.equal(result.verdict, "supported");
  assert.deepEqual(result.evidence, { page: 2, text: quote });
});

test("prompt, motion, and degree terms must occur in their stated context", () => {
  const checks = [
    ["Prompt and context engineering", "Provided prompt support to engineering teams and created sales reports."],
    ["Robotics or motion planning", "Created motion graphics and led event planning."],
    ["Bachelor's degree in Computer Science or a related field", "Education Master of Science Integrated Marketing Communications 2012 University Bachelor of Arts Mass Communications Computer Skills: Excel."],
  ];
  for (const [criterion, text] of checks) assert.equal(evaluate(criterion, text).verdict, "not_found");
  assert.equal(evaluate("Bachelor's degree in Computer Science or a related field", "Bachelor of Science in Computer Science.").verdict, "supported");
});

test("cleans mojibake and isolates bulleted experience without cutting off mid-sentence", () => {
  const raw = ", 08/2012 to 09/2014 Company Name â€“ City , State Provided clear informative lectures on working with Robotics kits, programming, and theory Increased educational expertise and knowledge of design by collaborating across departments.";
  const result = evaluate("Robotics or motion planning", raw);
  assert.equal(result.verdict, "supported");
  assert.equal(
    result.evidence?.text,
    "Provided clear informative lectures on working with Robotics kits, programming, and theory",
  );
});
