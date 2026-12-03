import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCandidateSearch,
  normalizeInternationalPhone,
  normalizeLinkedInCandidate,
  normalizeLinkedInProfileUrl,
} from "../src/candidate-sourcing-profile.js";

test("candidate search derives role filters and includes every supported JD language", () => {
  assert.deepEqual(buildCandidateSearch({
    title: "JD_Operations Manager - P3",
    description: "English is required; Mandarin is preferred.",
    requirements: ["French language proficiency"],
  }, {
    criteria: { mustHaves: ["French language proficiency"], niceToHaves: ["German speaking"] },
  }, { location: "Singapore" }), {
    searchQuery: "operations",
    currentJobTitles: ["Operations Manager"],
    locations: ["Singapore"],
    function: ["18"],
    profileLanguages: ["English", "Chinese", "French", "German"],
    maxProfiles: 25,
  });
});

test("candidate search derives different domain phrases from each job description", () => {
  assert.deepEqual(buildCandidateSearch({
    title: "Product Manager",
    description: "Own delivery across the Cloud Security Platform.",
  }, { criteria: { mustHaves: [], niceToHaves: [] } }), {
    searchQuery: "cloud security",
    currentJobTitles: ["Product Manager"],
    maxProfiles: 25,
  });
});

test("candidate search falls back to structured skills when no distinct phrase is available", () => {
  assert.equal(buildCandidateSearch({
    title: "Data Engineer",
    description: "build data pipelines reliably.",
    skills: ["data engineering"],
  }, { criteria: { mustHaves: [], niceToHaves: [] } }).searchQuery, "data engineering");
});

test("candidate search honors an explicitly edited query over inferred domain terms", () => {
  assert.equal(buildCandidateSearch({
    title: "Product Manager",
    description: "Own delivery across the Cloud Security Platform.",
  }, { criteria: { mustHaves: [], niceToHaves: [] } }, {
    searchQuery: "product security platform",
  }).searchQuery, "product security platform");
});

test("candidate search omits profileLanguages when no language is mentioned", () => {
  assert.deepEqual(buildCandidateSearch({ title: "Operations Manager" }, { criteria: { mustHaves: [], niceToHaves: [] } }), {
    searchQuery: "operations",
    currentJobTitles: ["Operations Manager"],
    function: ["18"],
    maxProfiles: 25,
  });
});

test("candidate search supports provider languages from job data and saved preferences", () => {
  assert.deepEqual(buildCandidateSearch({
    title: "Operations Manager",
    language: "Portuguese",
  }, {
    criteria: { mustHaves: [], niceToHaves: [] },
  }, {
    languages: ["Arabic", "Bahasa Indonesia", "Indonesian", "Hindi"],
  }), {
    searchQuery: "operations",
    currentJobTitles: ["Operations Manager"],
    function: ["18"],
    profileLanguages: ["Arabic", "Portuguese", "Bahasa Indonesia"],
    maxProfiles: 25,
  });
});

const managerOperationsJob = {
    title: "Manager - Operations",
    location: "Varies depending on the location",
    level: "P3 (Manager Equivalent Grade)",
    experience: "5 – 7 years of experience preferably in Travel and Tourism or Service industry.",
    skills: ["Operations Management", "Project Management"],
    description: "Manage the Visa Application Unit and improve service processes.",
};

test("candidate search uses one concise domain phrase without duplicating structured job title filters", () => {
  assert.deepEqual(buildCandidateSearch(managerOperationsJob, { criteria: { mustHaves: [], niceToHaves: [] } }), {
    searchQuery: "visa application",
    seniorityLevel: ["210"],
    function: ["18"],
    yearsOfExperience: ["3", "4"],
    currentJobTitles: ["Manager - Operations", "Operations Manager"],
    maxProfiles: 25,
  });
});

test("candidate search combines Manager Operations JD filters with saved location and language preferences", () => {
  assert.deepEqual(buildCandidateSearch(managerOperationsJob, { criteria: { mustHaves: [], niceToHaves: [] } }, {
    location: "Singapore",
    languages: ["English", "French"],
  }), {
    searchQuery: "visa application",
    locations: ["Singapore"],
    seniorityLevel: ["210"],
    function: ["18"],
    yearsOfExperience: ["3", "4"],
    currentJobTitles: ["Manager - Operations", "Operations Manager"],
    profileLanguages: ["English", "French"],
    maxProfiles: 25,
  });
});

test("candidate search accepts the optional structured filters supported by Mindcase", () => {
  assert.deepEqual(buildCandidateSearch({ title: "Operations Manager" }, { criteria: {} }, {
    searchQuery: "operations",
    locations: ["Singapore", "Kuala Lumpur"],
    seniorityLevel: [210],
    function: [18],
    industry: [104],
    yearsOfExperience: [3, 4],
    yearsAtCompany: [2],
    companyHeadcount: ["C"],
    currentCompanies: ["Example Co"],
    pastCompanies: ["Previous Co"],
    currentJobTitles: ["Operations Manager"],
    pastJobTitles: ["Operations Executive"],
    schools: ["NUS"],
    names: ["Jane Doe"],
    companyHQLocations: ["Singapore"],
    profileLanguages: ["English"],
    recentlyChangedJobs: true,
    recentlyPostedOnLinkedIn: false,
  }), {
    searchQuery: "operations",
    locations: ["Singapore", "Kuala Lumpur"],
    seniorityLevel: ["210"],
    function: ["18"],
    industry: ["104"],
    yearsOfExperience: ["3", "4"],
    yearsAtCompany: ["2"],
    companyHeadcount: ["C"],
    currentCompanies: ["Example Co"],
    pastCompanies: ["Previous Co"],
    currentJobTitles: ["Operations Manager"],
    pastJobTitles: ["Operations Executive"],
    schools: ["NUS"],
    names: ["Jane Doe"],
    companyHQLocations: ["Singapore"],
    profileLanguages: ["English"],
    recentlyChangedJobs: true,
    recentlyPostedOnLinkedIn: false,
    maxProfiles: 25,
  });
});

test("contact enrichment accepts only valid LinkedIn profile URLs and international phone numbers", () => {
  assert.equal(
    normalizeLinkedInProfileUrl("https://www.linkedin.com/in/example-person/?trk=public_profile"),
    "https://www.linkedin.com/in/example-person",
  );
  assert.equal(normalizeLinkedInProfileUrl("https://www.linkedin.com/company/example"), undefined);
  assert.equal(normalizeInternationalPhone("+1 (415) 555-0111"), "+14155550111");
  assert.equal(normalizeInternationalPhone("415-555-0111"), undefined);
  const profile = normalizeLinkedInCandidate({
    firstName: "Example",
    profileUrl: "https://www.linkedin.com/in/example-person",
    email: "work@example.test",
    phone: "+14155550111",
  });
  assert.ok(profile);
  assert.equal(profile.email, undefined);
  assert.equal(profile.phone, undefined);
});
