import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateEmploymentDuration,
  classifyEvidenceStrength,
  jdAcceptsRelatedIndustries,
  mapEvidenceState,
  parseQualificationCondition,
} from "../src/match-evaluation.js";
import { verifyCriterion } from "../src/match-evidence-verifier.js";
import { assessLinkedInCandidate } from "../src/candidate-sourcing-match.js";
import { validateGroundedMatchCheck } from "../src/match-evidence-reasoning.js";
import type { CandidateProfile } from "../src/candidate-sourcing-profile.js";

test("parseQualificationCondition honors AND, OR, slashes, and equivalent clauses", () => {
  const parsed = parseQualificationCondition(
    "TypeScript and React or Vue, or equivalent frontend framework",
  );
  assert.equal(parsed.allowsEquivalent, true);
  assert.equal(parsed.andGroups.length, 2);
  assert.deepEqual(parsed.andGroups[0].alternatives, ["TypeScript"]);
  assert.deepEqual(parsed.andGroups[1].alternatives, ["React", "Vue", "equivalent frontend framework"]);
});

test("verifyCriterion supports OR alternatives and requires all AND groups", () => {
  const criterion = {
    criterion: "TypeScript and AWS or GCP",
    priority: "must" as const,
    status: "missing" as const,
    evidence: null,
  };

  const supported = verifyCriterion(criterion, [
    { page: 1, text: "Built backend services in TypeScript and deployed them on GCP." },
  ]);
  assert.equal(supported.verdict, "supported");
  assert.equal(supported.evidenceState, "supported");
  assert.equal(supported.score, 10);

  const partial = verifyCriterion(criterion, [
    { page: 1, text: "Built frontend applications using TypeScript across five teams." },
  ]);
  assert.equal(partial.verdict, "partial");
  assert.equal(partial.evidenceState, "partial");
  assert.equal(partial.score, 6);
});

test("calculateEmploymentDuration deduplicates overlapping periods and separates employment types", () => {
  const ref = new Date(Date.UTC(2026, 0, 15)); // Jan 2026
  const summary = calculateEmploymentDuration(
    [
      {
        title: "Operations Lead",
        employmentType: "Full-time",
        startDate: "Jan 2020",
        endDate: "Dec 2022", // 36 months
      },
      {
        title: "Advisory Consultant",
        employmentType: "Contract",
        startDate: "Jan 2021",
        endDate: "Dec 2021", // 12 months completely overlapping with Operations Lead
      },
      {
        title: "Summer Intern",
        employmentType: "Internship",
        startDate: "Jun 2019",
        endDate: "Aug 2019", // 3 months internship
      },
      {
        title: "Seasonal Coordinator",
        employmentType: "Seasonal",
        startDate: "Nov 2023",
        endDate: "Jan 2024", // 3 months seasonal
      },
    ],
    ref,
  );

  // Total unique months: 36 + 3 + 3 = 42 (not 36 + 12 + 3 + 3 = 54)
  assert.equal(summary.totalMonths, 42);
  // Primary excludes internship (3 months): 36 + 3 = 39 months
  assert.equal(summary.primaryMonths, 39);
  assert.equal(summary.fullTimeMonths, 36);
  assert.equal(summary.byType.contract, 12);
  assert.equal(summary.byType.internship, 3);
  assert.equal(summary.byType.seasonal, 3);
});

test("classifyEvidenceStrength distinguishes achievements from generic duties and bare titles", () => {
  assert.equal(
    classifyEvidenceStrength("Led regional operations across 12 hubs and reduced turnaround time by 28%."),
    "achievement",
  );
  assert.equal(
    classifyEvidenceStrength("Responsible for day-to-day operational tasks and team coordination."),
    "generic_duty",
  );
  assert.equal(
    classifyEvidenceStrength("Operations Manager"),
    "title_or_skill_only",
  );
  assert.equal(
    classifyEvidenceStrength("No prior experience managing budgets."),
    "contradicted",
  );
});

test("verifyCriterion treats generic duty boilerplate as partial instead of full achievement", () => {
  const res = verifyCriterion(
    { criterion: "Operations management", priority: "must", status: "missing", evidence: null },
    [{ page: 1, text: "Responsible for operations management duties." }],
  );
  assert.equal(res.verdict, "partial");
  assert.equal(res.evidenceState, "partial");
  assert.equal(res.score, 0);
});

test("missing information maps to unknown while explicit conflict maps to contradicted", () => {
  const missing = verifyCriterion(
    { criterion: "PMP certification", priority: "nice", status: "missing", evidence: null },
    [{ page: 1, text: "Managed enterprise software rollouts for 6 years." }],
  );
  assert.equal(missing.verdict, "not_found");
  assert.equal(missing.evidenceState, "unknown");

  const contradicted = verifyCriterion(
    { criterion: "Budget ownership", priority: "must", status: "missing", evidence: null },
    [{ page: 1, text: "Has no prior experience with budget ownership." }],
  );
  assert.equal(contradicted.evidenceState, "contradicted");
  assert.equal(contradicted.score, 0);

  const outOfRange = validateGroundedMatchCheck({
    criterion: "5-7 years of logistics experience",
    priority: "must",
    verdict: "supported",
    reason: "Stated duration.",
    evidence: { page: 1, text: "2 years of logistics operations experience." },
    score: 10,
  });
  assert.equal(outOfRange.verdict, "not_found");
  assert.equal(outOfRange.evidenceState, "contradicted");
  assert.equal(mapEvidenceState("not_found", "No matching evidence was found."), "unknown");
});

test("jdAcceptsRelatedIndustries dynamically detects accepted adjacent industries", () => {
  assert.equal(
    jdAcceptsRelatedIndustries({
      title: "Operations Manager",
      description: "5+ years in hospitality, retail, or related industries.",
    }),
    true,
  );
  assert.equal(
    jdAcceptsRelatedIndustries({
      title: "Staff Accountant",
      description: "5+ years in public accounting audit practice.",
    }),
    false,
  );
});

test("assessLinkedInCandidate preserves recruiter requirements without hidden must penalties and separates dimensions", () => {
  const profile: CandidateProfile = {
    sourceUrl: "https://example.com/in/candidate-1",
    name: "Candidate One",
    headline: "Operations Manager",
    location: "Singapore",
    openToWork: true,
    skills: ["Process Improvement", "Team Leadership"],
    languages: [{ name: "English", proficiency: "Native or bilingual proficiency" }],
    evidence: [
      {
        section: "Experience",
        text: "Operations Manager (Full-time) Jan 2020 - Dec 2024: Directed a 25-person service team and improved SLA compliance to 98%.",
      },
    ],
  };

  const assessment = assessLinkedInCandidate(
    profile,
    {
      mustHaves: ["Team Leadership"],
      niceToHaves: ["Six Sigma Black Belt"],
    },
    [
      {
        criterion: "Team Leadership",
        priority: "must",
        verdict: "supported",
        reason: "Directed a 25-person service team.",
        evidence: { page: 1, text: "Directed a 25-person service team and improved SLA compliance to 98%." },
        score: 10,
      },
      {
        criterion: "Six Sigma Black Belt",
        priority: "nice",
        verdict: "not_found",
        reason: "Not mentioned in the profile.",
        evidence: null,
        score: 0,
      },
      {
        criterion: "Ownership of the role’s core work",
        priority: "focus",
        verdict: "partial",
        reason: "Partial domain overlap.",
        evidence: { page: 1, text: "Directed a 25-person service team and improved SLA compliance to 98%." },
        score: 6,
      },
    ],
  );

  // Recruiter-approved score: (10*2 + 0*1) / 3 = 6.7 (must weight 2, nice weight 1).
  // Synthetic focus criterion (score 6) must NOT be injected as a hidden `must` requirement.
  assert.equal(assessment.overallScore, 6.7);
  assert.equal(assessment.evaluationDimensions.searchEligibility.inScope, true);
  assert.equal(assessment.evaluationDimensions.capability.requiredMet, 1);
  assert.equal(assessment.evaluationDimensions.evidenceVerification.evidenceSummary.unknown, 1);
  assert.ok(assessment.experienceDuration.totalMonths >= 60);

  // Out-of-scope profile without URL or name marks searchEligibility.inScope = false
  const outOfScope = assessLinkedInCandidate(
    { sourceUrl: "", name: "", evidence: [] },
    { mustHaves: ["Team Leadership"], niceToHaves: [] },
  );
  assert.equal(outOfScope.evaluationDimensions.searchEligibility.inScope, false);
});
