import assert from "node:assert/strict";
import { test } from "node:test";
import { rankRecommendations } from "../src/match-recommendations.js";
import { verifyCandidate } from "../src/match-evidence-verifier.js";

function assess(id: string, text: string, required = ["Python", "REST APIs"]) {
  return verifyCandidate({
    resumeHash: id, fileName: id + ".pdf", candidateName: id, score: 0,
    criteria: [
      ...required.map(criterion => ({ criterion, priority: "must" as const, status: "missing" as const, evidence: null })),
      { criterion: "Docker", priority: "nice", status: "missing", evidence: null },
    ],
    excerpts: [{ page: 1, text }],
  });
}

test("verified requirements decide recommendations and preferred evidence orders qualified candidates", () => {
  const morePreferred = assess("qualified-docker", "Built Python services. Implemented REST APIs. Deployed services with Docker.");
  const fewerPreferred = assess("qualified", "Built Python services. Implemented REST APIs.");
  const partial = assess("partial", "Built Python services and deployed them with Docker.");
  const preferredOnly = assess("preferred-only", "Deployed services with Docker.");
  const { recommended, needsReview } = rankRecommendations([preferredOnly, partial, fewerPreferred, morePreferred], 20);
  assert.deepEqual(recommended.map(candidate => candidate.resumeHash), ["qualified-docker", "qualified"]);
  assert.deepEqual(needsReview.map(candidate => candidate.resumeHash), ["partial"]);
  assert(recommended.every(candidate => candidate.criteria.filter(criterion => criterion.priority === "must").every(criterion => criterion.evidence?.page === 1)));
});

test("a skills list or an empty required scorecard cannot produce a recommendation", () => {
  const listed = assess("listed", "Skills: Python, REST APIs, Docker.");
  const noRequired = assess("no-scorecard", "Deployed services with Docker.", []);
  const result = rankRecommendations([listed, noRequired], 20);
  assert.deepEqual(result.recommended, []);
  assert.deepEqual(result.needsReview.map(candidate => candidate.resumeHash), ["no-scorecard"]);
});
