import test from "node:test";
import assert from "node:assert/strict";
import { restoreEvidencePages, summarizeVerifiedMatch, verifyCriterion } from "../src/match-evidence-verifier.js";
import { resumeChunks } from "../src/resume-index.js";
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

test("verified evidence joins wrapped PDF lines into complete quotations", () => {
  const résumé = [
    "EXPERIENCE",
    "Trellis Lantern 2023 - Present",
    "AI Applications Engineer",
    "Developed AI agents with LangChain and implemented function calling for",
    "ticket lookup and scheduling.",
    "Built multi-agent architectures with separate retrieval and validation steps for",
    "support drafts.",
    "Designed prompt engineering tests and reduced unsupported tool calls from",
    "12% to 3%.",
    "Implemented REST APIs and Python workers for ticket routing across 11",
    "queues.",
    "Fictional résumé for testing 1 / 1",
  ].join("\n");
  const pages = restoreEvidencePages(resumeChunks([{ num: 1, text: résumé }]));
  for (const [criterion, expected] of [
    ["Agent development and function calling", "Developed AI agents with LangChain and implemented function calling for ticket lookup and scheduling."],
    ["Multi-agent architectures", "Built multi-agent architectures with separate retrieval and validation steps for support drafts."],
    ["Prompt engineering", "Designed prompt engineering tests and reduced unsupported tool calls from 12% to 3%."],
    ["Python programming", "Implemented REST APIs and Python workers for ticket routing across 11 queues."],
  ]) {
    const result = verifyCriterion({ criterion, priority: "must", status: "missing", evidence: null }, pages);
    assert.equal(result.verdict, "supported");
    assert.deepEqual(result.evidence, { page: 1, text: expected });
  }
});

test("quotes preserve bullet boundaries, punctuation, and long source sentences", () => {
  const quote = "Built Python services for processing invoices; the services validated customer accounts against billing records and published daily reconciliation reports, " +
    "then alerted finance teams when amounts diverged from the ledger and attached transaction histories so reviewers could resolve exceptions before the next scheduled payment run.";
  const result = evaluate("Python", "• " + quote + "\n• Maintained billing reports");
  assert.equal(result.verdict, "supported");
  assert.equal(result.evidence?.text, quote);
  const bullets = evaluate("Python", "• Built services for staging\n  and production\n• Developed Python automation for daily reports");
  assert.equal(bullets.evidence?.text, "Developed Python automation for daily reports");
  assert.equal(evaluate("Python", "Developed Python automation for").evidence, null);
  assert.equal(evaluate("Kubernetes", "Deployed services using\nManaged Kubernetes clusters.").evidence?.text,
    "Deployed services using Managed Kubernetes clusters.");
});

test("broken or incomplete stored windows are discarded without affecting other pages", () => {
  const source = "Built Python services. ".repeat(34);
  const indexed = resumeChunks([{ num: 1, text: source }, { num: 2, text: "Used Git for code reviews." }]);
  assert.deepEqual(restoreEvidencePages(indexed.filter((_, index) => index !== 1)), [{ page: 2, text: "Used Git for code reviews." }]);
});

test("prompt and context engineering require separate evidence", () => {
  const criterion = "Prompt and context engineering";
  const prompt = "Designed prompt engineering tests and reduced unsupported tool calls from 12% to 3%.";
  const context = "Implemented context engineering for retrieval and conversation history.";
  const partial = evaluate(criterion, prompt);
  assert.equal(partial.verdict, "partial");
  assert.deepEqual(partial.matchedSkills, ["prompt engineering"]);
  assert.equal(evaluate("Context engineering", prompt).verdict, "not_found");
  assert.equal(evaluate("Prompt engineering", context).verdict, "not_found");
  assert.equal(evaluate(criterion, prompt + " " + context).verdict, "supported");
});

test("evidence prefers the concrete implementation to a general experience statement", () => {
  const quote = "Developed AI agents with LangChain and implemented function calling for ticket lookup and scheduling.";
  const result = evaluate("Agent development and function calling",
    "AI Applications Engineer with years of experience and a focus on function calling. " + quote);
  assert.deepEqual(result.evidence, { page: 2, text: quote });
  assert.equal(result.citations, undefined);
});

test("agent summary counts documented partial skills and excludes unsupported skill claims", () => {
  const criteria = [
    evaluate("Prompt and context engineering", "Designed prompt engineering tests."),
    evaluate("Python", "Never used Python."),
    evaluate("Kubernetes", "Managed Kubernetes services."),
  ];
  const coverage = { required: 4, supportedRequired: 1, partialRequired: 2, preferred: 1, supportedPreferred: 0 };
  assert.deepEqual(summarizeVerifiedMatch({ criteria, coverage }), {
    fit: "partial_fit", partialRequired: 1, skills: ["prompt engineering", "Kubernetes"],
  });
});

test("model deployment credit requires both deployment and model or inference work", () => {
  const criterion = "Model deployment with Docker or GPU inference";
  assert.equal(evaluate(criterion, "Built GPU inference dashboards for engineering and operations teams.").score, 0);
  assert.equal(evaluate(criterion, "Deployed Python and Docker services on EKS.").score, 0);
  const quote = "Packaged inference services with Docker and deployed a GPU endpoint for batch document classification.";
  const passage = "Machine Learning Engineer\n" + quote;
  assert.equal(evaluate(criterion, passage).verdict, "supported");
  assert.equal(evaluate(criterion, passage).evidence?.text, quote);
});

test("applied fine-tuning, evaluation, and quantisation get credit for what the quote documents", () => {
  assert.equal(evaluate("Fine-tuning open-weight models", "Fine-tuned open-weight language models in Python.").verdict, "supported");
  assert.equal(evaluate("Model evaluation and benchmarking", "Ran model evaluation and benchmarking for answer grounding.").verdict, "supported");
  const quant = evaluate("Model distillation and quantisation", "Benchmarked model quality and throughput under quantization.");
  assert.equal(quant.score, 6);
  assert.deepEqual(quant.matchedSkills, ["quantisation"]);
  assert.equal(evaluate("Prompt and context engineering", "Evaluated prompt engineering changes against labeled incidents.").score, 6);
});
