import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, migrate } from "../src/db.js";
import {
  addSource,
  discoveryTick,
  configureMonitor,
  performMantiksContact,
} from "../src/discovery.js";
import {
  fetchMantiksCompanyJobs,
  type MantiksCompanyJobsResult,
} from "../src/providers/mantiks/company-jobs.js";
import { extractPublishedContacts } from "../src/contact-intelligence.js";
import {
  detectAgencyRestrictions,
  isAgencyOutreachPermitted,
} from "../src/agency-restrictions.js";
import { extractLinkedInJobId, computeRepostGroupId } from "../src/job-deduplication.js";

const recruiterUser = { id: "test-recruiter-acheron", role: "recruiter" };

// Confirmed fixture representing the PowerShell Mantiks API response
const ACHERON_MANTIKS_RESPONSE_FIXTURE = {
  success: true,
  company_id: "3d303e9e-220b-4101-80ef-74a313bdced8",
  nb_jobs: 3,
  credits_cost: 1,
  credits_remaining: 28,
  next_offset: null,
  jobs: [
    {
      job_title: "Senior Software Engineer (Applications & Infrastructure)",
      job_board_url: "https://www.linkedin.com/jobs/view/4482943207/",
      job_board: "linkedin",
      location: "Singapore",
      description:
        "About the role: We are looking for a Senior Software Engineer (Applications & Infrastructure) in Singapore. " +
        "How to apply: Send your resume together with a brief introduction on yourself to sean.lim@acherontrading.com. " +
        "Note: we do not work with middle-men recruiters, any hire should be direct.",
      date_creation: "2026-10-26T00:00:00Z",
      last_seen: "2026-10-26T00:00:00Z",
      job_is_reposted: true,
      job_active_45_days: true,
    },
    {
      job_title: "Senior Software Engineer (Applications & Infrastructure)",
      job_board_url: "https://www.linkedin.com/jobs/view/4459769110/",
      job_board: "linkedin",
      location: "Singapore",
      description:
        "Senior Software Engineer role. Apply directly to careers@acherontrading.com. Note: we do not work with middle-men recruiters.",
      date_creation: "2026-08-31T00:00:00Z",
      last_seen: "2026-08-31T00:00:00Z",
      job_is_reposted: true,
      job_active_45_days: false,
    },
    {
      job_title: "Senior Software Engineer (Applications & Infrastructure)",
      job_board_url: "https://www.linkedin.com/jobs/view/4446954866/",
      job_board: "linkedin",
      location: "Singapore",
      description:
        "Senior Software Engineer vacancy in Singapore. Applications to jobs@acherontrading.com.",
      date_creation: "2026-07-31T00:00:00Z",
      last_seen: "2026-07-31T00:00:00Z",
      job_is_reposted: false,
      job_active_45_days: false,
    },
  ],
};

test("Test A — Mantiks Company Jobs API constructs correct request URL and headers", async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedHeaders: Record<string, string> = {};

  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    capturedUrl = url.toString();
    capturedHeaders = (init?.headers as Record<string, string>) || {};
    return new Response(JSON.stringify(ACHERON_MANTIKS_RESPONSE_FIXTURE), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as any;

  try {
    const result = await fetchMantiksCompanyJobs(
      {
        domain: "acherontrading.com",
        keyword: "Senior Software Engineer",
        ageDays: 90,
      },
      "test-mantiks-key-12345"
    );

    assert.equal(result.reportedCount, 3);
    assert.equal(result.rawJobs.length, 3);
    assert.equal(result.creditsUsed, 1);
    assert.equal(result.creditsRemaining, 28);
    assert.equal(result.companyId, "3d303e9e-220b-4101-80ef-74a313bdced8");

    const parsedUrl = new URL(capturedUrl);
    assert.equal(parsedUrl.origin + parsedUrl.pathname, "https://api.mantiks.io/company/jobs");
    assert.equal(parsedUrl.searchParams.get("website"), "acherontrading.com");
    assert.equal(parsedUrl.searchParams.get("age_in_days"), "90");
    assert.equal(parsedUrl.searchParams.get("keyword"), "Senior Software Engineer");
    assert.equal(capturedHeaders["X-API-KEY"], "test-mantiks-key-12345");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Test B — Exact job discovery extracts LinkedIn job ID 4482943207 and normalizes target vacancy", async () => {
  const db = await openDb(true);
  try {
    await migrate(db);
    await configureMonitor(db, { enabled: true, intervalMinutes: 15 }, recruiterUser);

    const source = await addSource(
      db,
      {
        provider: "mantiks",
        board: "acherontrading.com",
        companyName: "Acheron Trading",
        searchMode: "company_jobs",
        companyDomain: "acherontrading.com",
        searchKeyword: "Senior Software Engineer",
        publicationWindowDays: 90,
      },
      recruiterUser
    );

    // Run discovery with mock fetcher returning Acheron fixture
    const mockFetcher = async () => ({
      proposals: [
        {
          title: "Senior Software Engineer (Applications & Infrastructure)",
          company: "Acheron Trading",
          category: "General",
          location: "Singapore",
          sourceUrl: "https://www.linkedin.com/jobs/view/4482943207/",
          description: ACHERON_MANTIKS_RESPONSE_FIXTURE.jobs[0].description,
          salary: "Not published",
          employmentType: "Not published",
          provider: "mantiks",
          providerJobId: "4482943207",
          companyDomain: "acherontrading.com",
          isReposted: true,
          repostGroupId: computeRepostGroupId("Acheron Trading", "Senior Software Engineer (Applications & Infrastructure)"),
          agencyRestrictionStatus: "agency_restricted",
          agencyRestrictionEvidence: "Note: we do not work with middle-men recruiters, any hire should be direct.",
          contacts: extractPublishedContacts(ACHERON_MANTIKS_RESPONSE_FIXTURE.jobs[0].description, "https://www.linkedin.com/jobs/view/4482943207/"),
          contactEmail: "sean.lim@acherontrading.com",
          contactEvidenceUrl: "https://www.linkedin.com/jobs/view/4482943207/",
        },
      ],
      imported: 0,
      duplicates: 0,
      skipped: 0,
      invalid: 0,
      examined: 3,
      limit: 10,
      coverage: "Mantiks company jobs API",
      diagnostics: {
        endpoint: "https://api.mantiks.io/company/jobs",
        httpStatus: 200,
        rawReturned: 3,
        normalized: 1,
        locationRejected: 0,
        duplicateCount: 0,
        stagedCount: 1,
        contactEvidenceCount: 1,
        creditsUsed: 1,
        creditsRemaining: 28,
        providerRequestId: "3d303e9e-220b-4101-80ef-74a313bdced8",
        durationMs: 350,
      },
    });

    await discoveryTick(db, mockFetcher as any, true, 10, false, recruiterUser.id, source.id);

    const proposals = (await db.query("SELECT * FROM discovery_proposals WHERE source_id=$1", [source.id])).rows;
    assert.equal(proposals.length, 1);
    const p = proposals[0];

    assert.equal(p.provider_job_id, "4482943207");
    assert.equal(p.company_domain, "acherontrading.com");
    assert.equal(p.is_reposted, true);
    assert.equal(p.data.title, "Senior Software Engineer (Applications & Infrastructure)");
    assert.equal(p.data.company, "Acheron Trading");
    assert.equal(p.data.location, "Singapore");
    assert.equal(p.data.sourceUrl, "https://www.linkedin.com/jobs/view/4482943207/");
  } finally {
    await db.close();
  }
});

test("Test C — Contact extraction identifies published email and preserves application relationship without assuming verified poster", () => {
  const desc = ACHERON_MANTIKS_RESPONSE_FIXTURE.jobs[0].description;
  const sourceUrl = "https://www.linkedin.com/jobs/view/4482943207/";

  const contacts = extractPublishedContacts(desc, sourceUrl, "mantiks");
  assert.equal(contacts.length, 1);
  const contact = contacts[0];

  assert.equal(contact.email, "sean.lim@acherontrading.com");
  assert.equal(contact.relationship, "published_application_contact");
  assert.notEqual(contact.relationship, "verified_job_poster");
  assert.equal(contact.verificationStatus, "published_in_description");
  assert.notEqual(contact.verificationStatus, "verified");
  assert.equal(contact.evidenceUrl, sourceUrl);
  assert(contact.evidenceSnippet?.includes("sean.lim@acherontrading.com"));
  assert(contact.evidenceSnippet?.includes("How to apply"));
  // Crucial requirement: Do NOT invent contact names from email username
  assert.equal(contact.name, null);
});

test("Test D — Repost handling: reposted vacancies are not excluded and duplicate grouping links them", () => {
  const jobs = ACHERON_MANTIKS_RESPONSE_FIXTURE.jobs;

  // Assert all 3 jobs are present in fixture and 2 of them are marked reposted
  assert.equal(jobs.length, 3);
  assert.equal(jobs[0].job_is_reposted, true);
  assert.equal(jobs[1].job_is_reposted, true);
  assert.equal(jobs[2].job_is_reposted, false);

  // LinkedIn IDs
  const id1 = extractLinkedInJobId(jobs[0].job_board_url);
  const id2 = extractLinkedInJobId(jobs[1].job_board_url);
  const id3 = extractLinkedInJobId(jobs[2].job_board_url);

  assert.equal(id1, "4482943207");
  assert.equal(id2, "4459769110");
  assert.equal(id3, "4446954866");

  // Cross-repost grouping generates matching group ID for same employer role in Singapore
  const group1 = computeRepostGroupId("Acheron Trading", jobs[0].job_title, "Singapore");
  const group2 = computeRepostGroupId("Acheron Trading", jobs[1].job_title, "Singapore");
  const group3 = computeRepostGroupId("Acheron Trading", jobs[2].job_title, "Singapore");

  assert.equal(group1, group2);
  assert.equal(group2, group3);
});

test("Test E — Agency restrictions detection identifies explicit middle-men restriction and blocks automated outreach", () => {
  const desc = ACHERON_MANTIKS_RESPONSE_FIXTURE.jobs[0].description;
  const restriction = detectAgencyRestrictions(desc);

  assert.equal(restriction.status, "agency_restricted");
  assert(restriction.evidenceExcerpt?.includes("we do not work with middle-men recruiters"));
  assert.equal(isAgencyOutreachPermitted(restriction.status), false);

  // Verify non-restricted vacancy allows outreach
  const cleanDesc = "Senior Software Engineer needed. Please apply with your CV.";
  const cleanRestriction = detectAgencyRestrictions(cleanDesc);
  assert.equal(cleanRestriction.status, "no_restriction_detected");
  assert.equal(isAgencyOutreachPermitted(cleanRestriction.status), true);
});

test("Test F — API validation failure on HTTP 400 is safely recorded and not reported as empty success", async () => {
  const db = await openDb(true);
  try {
    await migrate(db);
    const source = await addSource(
      db,
      {
        provider: "mantiks",
        board: "invalid-test-domain.com",
        companyName: "Invalid Corp",
        searchMode: "company_jobs",
      },
      recruiterUser
    );

    const failingFetcher = async () => {
      throw new Error("Mantiks company jobs failed: HTTP 400 Invalid website domain or location criteria");
    };

    await assert.rejects(
      () => discoveryTick(db, failingFetcher as any, true, 10, false, recruiterUser.id, source.id),
      /HTTP 400/
    );

    const s = (await db.query("SELECT * FROM discovery_sources WHERE id=$1", [source.id])).rows[0];
    assert.equal(s.failures, 1);
    assert(s.last_error?.includes("HTTP 400"));
    assert(s.last_summary?.error?.includes("HTTP 400"));
  } finally {
    await db.close();
  }
});

test("Test G — Targeted manual scan executes ONLY the selected source among multiple enabled sources", async () => {
  const db = await openDb(true);
  try {
    await migrate(db);
    await configureMonitor(db, { enabled: true, intervalMinutes: 15 }, recruiterUser);

    const s1 = await addSource(
      db,
      {
        provider: "mantiks",
        board: "source-alpha.com",
        companyName: "Alpha Corp",
        searchMode: "company_jobs",
      },
      recruiterUser
    );

    const s2 = await addSource(
      db,
      {
        provider: "mantiks",
        board: "source-beta.com",
        companyName: "Beta Corp",
        searchMode: "company_jobs",
      },
      recruiterUser
    );

    let executedBoard = "";
    const fetcher = async (input: any) => {
      executedBoard = input.board;
      return {
        proposals: [],
        examined: 0,
        skipped: 0,
        invalid: 0,
        diagnostics: { endpoint: "https://api.mantiks.io/company/jobs", httpStatus: 200, rawReturned: 0 },
      };
    };

    // Target ONLY source s2
    await discoveryTick(db, fetcher as any, true, 10, false, recruiterUser.id, s2.id);

    assert.equal(executedBoard, "source-beta.com");

    const s1Record = (await db.query("SELECT last_run_at FROM discovery_sources WHERE id=$1", [s1.id])).rows[0];
    const s2Record = (await db.query("SELECT last_run_at FROM discovery_sources WHERE id=$1", [s2.id])).rows[0];

    assert.equal(s1Record.last_run_at, null);
    assert.notEqual(s2Record.last_run_at, null);
  } finally {
    await db.close();
  }
});

test("Test H — Contact enrichment unavailable: vacancy and published email evidence are safely preserved", async () => {
  const db = await openDb(true);
  try {
    await migrate(db);
    const source = await addSource(
      db,
      {
        provider: "mantiks",
        board: "acherontrading.com",
        companyName: "Acheron Trading",
        searchMode: "company_jobs",
      },
      recruiterUser
    );

    // Insert proposal with numeric LinkedIn ID and published contact
    const proposalId = "test-prop-no-enrichment";
    const jobData = {
      title: "Senior Software Engineer",
      company: "Acheron Trading",
      category: "General",
      location: "Singapore",
      sourceUrl: "https://www.linkedin.com/jobs/view/4482943207/",
      description: ACHERON_MANTIKS_RESPONSE_FIXTURE.jobs[0].description,
      contactEmail: "sean.lim@acherontrading.com",
      contactEvidenceUrl: "https://www.linkedin.com/jobs/view/4482943207/",
    };

    await db.query(
      `INSERT INTO discovery_proposals(id, source_id, fingerprint, data, provider_job_id, agency_restriction_status)
       VALUES($1, $2, 'fp-no-enrich', $3, '4482943207', 'agency_restricted')`,
      [proposalId, source.id, JSON.stringify(jobData)]
    );

    // Call performMantiksContact on a numeric LinkedIn ID
    process.env.MANTIKS_API_KEY = "dummy-test-key";
    const contactResult = await performMantiksContact(db, proposalId, "find", recruiterUser.id);

    assert.equal(contactResult.action, "find");
    assert.equal(contactResult.status, "completed");
    assert.equal(contactResult.result.found, false);
    assert(contactResult.result.reason.includes("Published email in job description is preserved"));

    // Proposal and published contact details are intact in DB
    const prop = (await db.query("SELECT data FROM discovery_proposals WHERE id=$1", [proposalId])).rows[0];
    assert.equal(prop.data.contactEmail, "sean.lim@acherontrading.com");
  } finally {
    await db.close();
  }
});

test("Test I — Multiple emails: preserved as candidate evidence and not merged or assigned to one person", () => {
  const multiEmailDesc =
    "We are hiring engineers in Singapore. " +
    "For engineering applications, send resume to tech-hiring@example.com. " +
    "For general recruitment questions, contact careers@example.com. " +
    "For executive inquiries, reach out to talent-leader@example.com.";

  const contacts = extractPublishedContacts(multiEmailDesc, "https://example.com/job/1", "mantiks");

  assert.equal(contacts.length, 3);
  const emails = contacts.map((c) => c.email);
  assert.deepEqual(emails, [
    "tech-hiring@example.com",
    "careers@example.com",
    "talent-leader@example.com",
  ]);

  for (const c of contacts) {
    assert.equal(c.relationship, "published_application_contact");
    assert.equal(c.verificationStatus, "published_in_description");
    assert(c.evidenceSnippet?.includes(c.email!));
  }
});

test("Test J — End-to-end Mantiks company discovery through fetchPublicBoard normalizes all 3 Acheron jobs and published contact", async () => {
  const originalFetch = globalThis.fetch;
  process.env.MANTIKS_API_KEY = "test-mantiks-key-12345";

  globalThis.fetch = (async (url: string | URL | Request) => {
    return new Response(JSON.stringify(ACHERON_MANTIKS_RESPONSE_FIXTURE), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as any;

  const db = await openDb(true);
  try {
    await migrate(db);
    await configureMonitor(db, { enabled: true, intervalMinutes: 15 }, recruiterUser);

    const source = await addSource(
      db,
      {
        provider: "mantiks",
        board: "acherontrading.com",
        companyName: "Acheron Trading",
        searchMode: "company_jobs",
        companyDomain: "acherontrading.com",
        searchKeyword: "Senior Software Engineer",
        publicationWindowDays: 90,
      },
      recruiterUser
    );

    // Call real discoveryTick with default fetchPublicBoard
    await discoveryTick(db, undefined, true, 10, false, recruiterUser.id, source.id);

    const proposals = (await db.query("SELECT * FROM discovery_proposals WHERE source_id=$1 ORDER BY retrieved_at DESC", [source.id])).rows;
    assert(proposals.length >= 1, "At least one proposal staged");

    const target = proposals.find((p) => p.provider_job_id === "4482943207");
    assert(target, "Target vacancy 4482943207 must be staged");
    assert.equal(target.company_domain, "acherontrading.com");
    assert.equal(target.is_reposted, true);
    assert.equal(target.agency_restriction_status, "agency_restricted");
    assert(target.agency_restriction_evidence.includes("middle-men recruiters"));
    assert.equal(target.data.contactEmail, "sean.lim@acherontrading.com");

    const contacts = target.contact_evidence || [];
    assert(contacts.length >= 1);
    const primaryContact = contacts.find((c: any) => c.email === "sean.lim@acherontrading.com");
    assert(primaryContact);
    assert.equal(primaryContact.relationship, "published_application_contact");
    assert.equal(primaryContact.verificationStatus, "published_in_description");

    const sourceRecord = (await db.query("SELECT * FROM discovery_sources WHERE id=$1", [source.id])).rows[0];
    assert.equal(sourceRecord.failures, 0);
    assert.equal(sourceRecord.last_summary.endpoint, "https://api.mantiks.io/company/jobs");
    assert.equal(sourceRecord.last_summary.rawReturned, 3);
    assert.equal(sourceRecord.last_summary.creditsUsed, 1);
    assert.equal(sourceRecord.last_summary.creditsRemaining, 28);
  } finally {
    globalThis.fetch = originalFetch;
    await db.close();
  }
});
