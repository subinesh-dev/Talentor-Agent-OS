import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb, migrate } from "../src/db.js";
import { candidateSearchSettings, enqueueCandidateSearches, formatMindcaseHttpError, initializeCandidateSourcing, previewAutoCandidateSearch, processCandidateSearch, queueCandidatePhoneLookup, readRetainedCandidateDetails, saveAutoCandidateSearch, suggestIntakeFilters } from "../src/candidate-sourcing.js";

test("Mindcase HTTP errors retain validation fields and request IDs", () => {
  const body = JSON.stringify({
    error: {
      code: "invalid_params",
      message: "Invalid parameters",
      request_id: "body-id",
      details: { errors: [{ field: "searchQuery", message: "Use one domain or role keyword" }] },
    },
  });
  assert.equal(
    formatMindcaseHttpError(422, body, "header-id"),
    "Mindcase returned HTTP 422: searchQuery: Use one domain or role keyword (request ID header-id)",
  );
  assert.equal(
    formatMindcaseHttpError(422, JSON.stringify({
      error: { message: "Invalid input", request_id: "body-id", details: { errors: { searchQuery: "Too many words" } } },
    })),
    "Mindcase returned HTTP 422: searchQuery: Too many words (request ID body-id)",
  );
  assert.equal(formatMindcaseHttpError(422, "not json"), "Mindcase returned HTTP 422");
});

test("candidate search settings allow a missing or variable location", () => {
  const parsed = candidateSearchSettings.parse({ enabled: false, title: "Manager - Operations" });
  assert.equal(parsed.location, "");
  assert.equal(parsed.searchQuery, "");
});

test("Dev auto intake stops after email and phone lookup needs a manual request", async (t) => {
  const db = await openDb(true);
  t.after(() => db.close());
  const env = ["VERCEL_ENV", "MINDCASE_API_KEY", "TALENTOR_LINKEDIN_SOURCING_DEV", "GEMINI_API_KEY", "CANDIDATE_PHONE_LOOKUP"] as const;
  const before = env.map(key => process.env[key]);
  delete process.env.VERCEL_ENV;
  delete process.env.GEMINI_API_KEY;
  process.env.MINDCASE_API_KEY = "test-only";
  process.env.TALENTOR_LINKEDIN_SOURCING_DEV = "true";
  process.env.CANDIDATE_PHONE_LOOKUP = "true";
  t.after(() => env.forEach((key, index) => {
    if (before[index] === undefined) delete process.env[key];
    else process.env[key] = before[index];
  }));
  await migrate(db);
  await initializeCandidateSourcing(db);
  await db.query("CREATE TABLE job_match_scorecards(job_id text,revision int,criteria jsonb,origin text,created_at timestamptz)");
  const jobId = "drive-job:manual-phone";
  await db.query("INSERT INTO records(id,kind,data) VALUES($1,'job',$2)", [
    jobId, JSON.stringify({title:"Operations Manager", vacancyConfirmed:true}),
  ]);
  const settings = candidateSearchSettings.parse({ enabled: true, title: "Operations Manager", includeEmail: true });
  const { runId } = await saveAutoCandidateSearch(db, jobId, settings, true);
  assert.ok(runId);
  const paused = await saveAutoCandidateSearch(db, jobId, { ...settings, paused: true }, false);
  assert.equal(paused.runId, runId);
  assert.equal(await processCandidateSearch(db, async () => { throw new Error("Paused run must not call Mindcase"); }, runId), false);
  const resumed = await saveAutoCandidateSearch(db, jobId, { ...settings, paused: false }, false);
  assert.equal(resumed.runId, runId);
  assert.equal(resumed.search_key, paused.search_key);
  const emailUrl = "https://www.linkedin.com/in/work-email";
  const noContactUrl = "https://www.linkedin.com/in/missing-contact";
  const existingPhoneUrl = "https://www.linkedin.com/in/saved-phone";
  const requests: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const pathname = new URL(String(input)).pathname;
    const params = JSON.parse(String(init?.body)).params;
    requests.push(pathname);
    if (pathname === "/v1/data/linkedin/profiles/run") {
      assert.equal(params.maxProfiles, 25);
      return Response.json({job_id:"retained-profile-run",status:"completed", data:[
        {profileUrl: emailUrl, profileId:"email", firstName:"Email"},
        {
          profileUrl: noContactUrl, profileId:"missing", firstName:"Missing",
          about: "Leads infrastructure delivery.",
          coverPhoto: "https://media.example.test/cover.jpg",
          experience: [{
            title: "Operations Manager", company: "Example Airport", companyLogo: "https://media.example.test/airport.jpg",
            startDate: { year: 2022, month: 4 }, endDate: "Present", description: "Manage terminal operations.",
          }],
          education: [{
            school: "Example University", degree: "MBA", schoolLogo: { url: "https://media.example.test/university.jpg" },
          }],
          certifications: [{
            name: "Operations Management", authority: "Example Institute", credentialUrl: "https://example.test/credential",
          }],
          courses: [{ name: "Project Management" }],
          languages: [{ name: "French", proficiency: "Professional working proficiency" }],
        },
        {profileUrl: existingPhoneUrl, profileId:"saved", firstName:"Saved"},
      ]});
    }
    if (pathname === "/v1/data/linkedin/emails/run") {
      return Response.json({status:"completed", data:[{profileUrl:emailUrl,email:"candidate@example.test"}]});
    }
    assert.equal(pathname, "/v1/data/people/phone-lookup/run");
    assert.deepEqual(params.linkedinUrls, [noContactUrl]);
    return Response.json({job_id:"manual-phone-run",status:"completed",data:[
      {profileUrl:noContactUrl,phone:"+14155550101",phoneType:"mobile"},
    ]});
  };
  assert.equal(await processCandidateSearch(db, fetcher, runId), true);
  assert.equal(await processCandidateSearch(db, fetcher, runId), true);
  assert.equal(await processCandidateSearch(db, fetcher, runId), false);
  assert.deepEqual(requests, ["/v1/data/linkedin/profiles/run", "/v1/data/linkedin/emails/run"]);
  await db.query("UPDATE records SET data = data || $2::jsonb WHERE id=$1", ["saved", JSON.stringify({phone:"+14155550102"})]);
  await db.query("UPDATE records SET data = data || $2::jsonb WHERE id=$1", ["missing", JSON.stringify({workflowStage:"talent"})]);
  await saveAutoCandidateSearch(db, jobId, { ...settings, enabled: false });
  assert.equal(await queueCandidatePhoneLookup(db, runId), 1);
  assert.equal(await queueCandidatePhoneLookup(db, runId), 0);
  assert.equal(await processCandidateSearch(db, fetcher, runId), true);
  assert.equal(await queueCandidatePhoneLookup(db, runId), 0);
  assert.equal(await processCandidateSearch(db, fetcher, runId), false);
  assert.equal(requests.length, 3);
  const { data } = (await db.query("SELECT data FROM records WHERE id='missing'")).rows[0];
  assert.equal(data.phone, "+14155550101");
  assert.equal(data.workflowStage, "talent");
  assert.equal(data.about, "Leads infrastructure delivery.");
  assert.equal(data.coverPhotoUrl, "https://media.example.test/cover.jpg");
  assert.deepEqual(data.profileSections.experience[0], {
    title: "Operations Manager", subtitle: "Example Airport", logoUrl: "https://media.example.test/airport.jpg",
    dates: "Apr 2022 – Present", current: true, description: "Manage terminal operations.",
  });
  assert.deepEqual(data.profileSections.education[0], {
    title: "Example University", subtitle: "MBA", logoUrl: "https://media.example.test/university.jpg",
  });
  assert.equal(data.profileSections.certifications[0].url, "https://example.test/credential");
  assert.equal(data.profileSections.courses[0].title, "Project Management");
  assert.deepEqual(data.languages, [{ name: "French", proficiency: "Professional working proficiency" }]);
  await db.query("UPDATE candidate_sourcing_results SET profile=profile - 'profileSections' WHERE source_id='missing'");
  const retained = await readRetainedCandidateDetails(db, "missing", async (input, init) => {
    assert.equal(new URL(String(input)).pathname, "/v1/jobs/retained-profile-run/results");
    assert.equal(init?.method, "GET");
    return Response.json({status:"completed", data:[
      {profileUrl: emailUrl, firstName:"Wrong candidate"},
      {profileUrl: noContactUrl, firstName:"Missing", education:[{school:"Example University",schoolLogo:"https://media.example.test/university.jpg"}]},
    ]});
  });
  assert.equal(retained?.profileSections?.education?.[0]?.logoUrl, "https://media.example.test/university.jpg");
  const run = (await db.query("SELECT status,diagnostics FROM candidate_sourcing_runs WHERE id=$1", [runId])).rows[0];
  assert.equal(run.status, "completed");
  assert.equal(run.diagnostics.activity.phones.response.job_id, "manual-phone-run");

  const vfsJob = "drive-job:new-visa-operations-test";
  await db.query("INSERT INTO records(id,kind,data) VALUES($1,'job',$2)", [vfsJob, JSON.stringify({
    title: "Manager - Operations", vacancyConfirmed: true, experience: "5–7 years",
    description: "Manage a visa application unit, customer service, and staff.",
    names: ["Example candidate"],
  })]);
  await db.query("INSERT INTO job_match_scorecards(job_id,revision,criteria) VALUES($1,1,$2)", [vfsJob, JSON.stringify({
    mustHaves: [], niceToHaves: ["French language proficiency"],
  })]);
  process.env.GEMINI_API_KEY = "test-only";
  let suggestionCalls = 0;
  const fetchSuggestions: typeof fetch = async (_input, init) => {
    suggestionCalls++;
    const request = JSON.parse(String(init?.body));
    assert.match(request.contents[0].parts[0].text, /Manage a visa application unit/);
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      searchQuery: "", location: "Singapore", experience: "5–7 years", language: "English, French",
      relatedJobTitles: ["Immigration Manager", "Service Delivery Manager"],
      targetCompanies: ["VFS Global", "TLScontact"],
    }) }] } }] });
  };
  const suggested = await suggestIntakeFilters(db, vfsJob, fetchSuggestions);
  assert.equal(suggested.language, "");
  assert.deepEqual(await suggestIntakeFilters(db, vfsJob, fetchSuggestions), suggested);
  assert.equal(suggestionCalls, 1);
  delete process.env.GEMINI_API_KEY;
  const vfsSettings = candidateSearchSettings.parse({ ...suggested, enabled: true, title: "Manager - Operations", language: "French" });
  const preview = await previewAutoCandidateSearch(db, vfsJob, vfsSettings);
  assert.equal(preview.method, "POST");
  assert.match(preview.endpoint, /linkedin\/profiles\/run/);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM candidate_sourcing_runs WHERE job_id=$1", [vfsJob])).rows[0].count, 0);
  const vfsRun = await saveAutoCandidateSearch(db, vfsJob, vfsSettings, true);
  assert.ok(vfsRun.runId);
  assert.deepEqual(preview.body?.params, (await db.query("SELECT params FROM candidate_sourcing_runs WHERE id=$1", [vfsRun.runId])).rows[0].params);
  const vfsCalls: string[] = [];
  const vfsFetcher: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    vfsCalls.push(path);
    if (init?.method === "GET") {
      assert.equal(path, "/v1/jobs/vfs-test-profile-run/results");
      return Response.json({status:"completed", data:[
        {profileId:"vfs-test-profile",profileUrl:"https://www.linkedin.com/in/vfs-test-profile",firstName:"Test",
          languages:[{name:"French",proficiency:"Professional working proficiency"}]},
        {profileId:"vfs-test-unknown",profileUrl:"https://www.linkedin.com/in/vfs-test-unknown",firstName:"Unknown"},
        {profileId:"vfs-test-unrated",profileUrl:"https://www.linkedin.com/in/vfs-test-unrated",firstName:"Unrated",
          languages:[{name:"French"}]},
      ]});
    }
    assert.equal(path, "/v1/data/linkedin/profiles/run");
    const { params } = JSON.parse(String(init?.body));
    assert.equal(params.maxProfiles, 25);
    assert.ok(params.currentJobTitles.includes("Immigration Manager"));
    assert.ok(params.currentJobTitles.includes("Service Delivery Manager"));
    assert.ok(params.currentCompanies.includes("VFS Global"));
    assert.ok(params.currentCompanies.includes("TLScontact"));
    assert.deepEqual(params.locations, ["Singapore"]);
    assert.deepEqual(params.yearsOfExperience, ["3", "4"]);
    assert.equal(params.names, undefined);
    assert.equal(params.queries, undefined);
    assert.equal(params.profileLanguages, undefined);
    return Response.json({job_id:"vfs-test-profile-run",status:"running"});
  };
  assert.equal(await processCandidateSearch(db, vfsFetcher, vfsRun.runId), true);
  assert.equal(await processCandidateSearch(db, vfsFetcher, vfsRun.runId), true);
  assert.equal(await processCandidateSearch(db, vfsFetcher, vfsRun.runId), false);
  assert.equal(await queueCandidatePhoneLookup(db, vfsRun.runId), 0);
  assert.deepEqual(vfsCalls, ["/v1/data/linkedin/profiles/run", "/v1/jobs/vfs-test-profile-run/results"]);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM records WHERE id='vfs-test-profile'")).rows[0].count, 1);
  const profileOnlyRun = (await db.query("SELECT status, pending_profiles, diagnostics FROM candidate_sourcing_runs WHERE id=$1", [vfsRun.runId])).rows[0];
  assert.equal(profileOnlyRun.status, "completed");
  assert.equal(profileOnlyRun.pending_profiles, null);
  assert.equal(profileOnlyRun.diagnostics.profileOnly, true);
  const vfsChecks = await db.query("SELECT source_id, assessment FROM candidate_sourcing_results WHERE job_id=$1 ORDER BY source_id", [vfsJob]);
  assert.deepEqual(vfsChecks.rows.map(row => [row.assessment.checks[0].priority, row.assessment.checks[0].verdict]), [
    ["nice", "unassessable"], ["nice", "unassessable"], ["nice", "unassessable"],
  ]);
  const adjusted = await saveAutoCandidateSearch(db, vfsJob, {
    ...vfsSettings, relatedJobTitles: ["Centre Manager"], targetCompanies: ["BLS International"], includeEmail: true, experience: "1–2 years",
  }, true);
  const adjustedParams = (await db.query("SELECT params FROM candidate_sourcing_runs WHERE id=$1", [adjusted.runId])).rows[0].params;
  assert.deepEqual(adjustedParams.currentJobTitles, ["Manager - Operations", "Centre Manager"]);
  assert.deepEqual(adjustedParams.currentCompanies, ["BLS International"]);
  assert.deepEqual(adjustedParams.yearsOfExperience, ["2"]);
  const options = [
    { email: true, mobile: false, id: adjusted.runId },
    { email: false, mobile: true, id: undefined },
    { email: true, mobile: true, id: undefined },
  ];
  for (const { email, mobile, id } of options) {
    const runId = id ?? (await saveAutoCandidateSearch(db, vfsJob, {
      ...vfsSettings, includeEmail: email, includeMobile: mobile,
    }, true)).runId;
    assert.ok(runId);
    const label = `${Number(email)}-${Number(mobile)}`;
    const urls = ["first", "second"].map(name => `https://www.linkedin.com/in/${name}-${label}`);
    const stages: string[] = [];
    const request: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      stages.push(path);
      if (path.endsWith("/linkedin/profiles/run")) {
        return Response.json({ status: "completed", data: urls.map((profileUrl, index) => ({
          profileId: `contact-${label}-${index}`, firstName: "Candidate", profileUrl,
        })) });
      }
      if (path.endsWith("/linkedin/emails/run")) {
        assert.equal(email, true);
        return Response.json({ status: "completed", data: [{ profileUrl: urls[0], email: "candidate@example.test" }] });
      }
      assert.equal(path, "/v1/data/people/phone-lookup/run");
      assert.equal(mobile, true);
      assert.deepEqual(JSON.parse(String(init?.body)).params.linkedinUrls, email ? urls.slice(1) : urls);
      return Response.json({ status: "completed", data: [{ profileUrl: urls[1], phone: "+14155550101" }] });
    };
    const expected = ["/v1/data/linkedin/profiles/run",
      ...(email ? ["/v1/data/linkedin/emails/run"] : []),
      ...(mobile ? ["/v1/data/people/phone-lookup/run"] : [])];
    for (const step of expected) assert.equal(await processCandidateSearch(db, request, runId), true, step);
    assert.equal(await processCandidateSearch(db, request, runId), false);
    assert.deepEqual(stages, expected);
  }
});

test("production profile search is manual, bounded, and retains all LinkedIn availability statuses", async (t) => {
  const db = await openDb(true);
  t.after(() => db.close());
  await migrate(db);
  const oldEnv = { VERCEL_ENV: process.env.VERCEL_ENV, MINDCASE_API_KEY: process.env.MINDCASE_API_KEY, GEMINI_API_KEY: process.env.GEMINI_API_KEY, CANDIDATE_PHONE_LOOKUP: process.env.CANDIDATE_PHONE_LOOKUP };
  delete process.env.GEMINI_API_KEY;
  process.env.VERCEL_ENV = "production";
  process.env.CANDIDATE_PHONE_LOOKUP = "true";
  process.env.MINDCASE_API_KEY = "test-only";
  t.after(() => {
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  await initializeCandidateSourcing(db);
  await db.query("CREATE TABLE job_match_scorecards(job_id text,revision int,criteria jsonb,origin text,created_at timestamptz)");
  await db.query("INSERT INTO records(id,kind,data) VALUES($1,'job',$2)", [
    "drive-job:operations-manager", JSON.stringify({ title: "JD_Operations Manager - P3", vacancyConfirmed: false }),
  ]);
  const search = {
    title: "Operations Manager", searchQuery: "operations visa processing",
    location: "Singapore", french: true, enabled: true,
  };
  assert.equal(await enqueueCandidateSearches(db), 0);
  await assert.rejects(saveAutoCandidateSearch(db, "drive-job:operations-manager", search), /Confirm this job/);
  await db.query("UPDATE records SET data=data || '{\"vacancyConfirmed\":true}'::jsonb WHERE id=$1", ["drive-job:operations-manager"]);
  const criteria = { mustHaves: ["French language proficiency"], niceToHaves: ["Inventory management"] };
  await db.query("INSERT INTO job_match_scorecards (job_id, revision, criteria) VALUES ($1, 3, $2)", [
    "drive-job:operations-manager", JSON.stringify(criteria),
  ]);
  await saveAutoCandidateSearch(db, "drive-job:operations-manager", search);
  await saveAutoCandidateSearch(db, "drive-job:operations-manager", search);
  assert.deepEqual((await db.query("SELECT scorecard_revision, criteria FROM candidate_sourcing_runs")).rows, [
    { scorecard_revision: 3, criteria },
  ]);

  const profileRows = [
    { name: "open", openToWork: true, languages: [{ name: "French", proficiency: "Elementary proficiency" }] },
    { name: "passive", openToWork: false, languages: [{ name: "Français", proficiency: "Professional working proficiency" }] },
    { name: "unknown", openToWork: null, languages: [{ name: "English", proficiency: "Native" }] },
    ...Array.from({ length: 22 }, (_, i) => ({ name: "extra-" + i, openToWork: null, languages: [] })),
  ].map(profile => ({
    firstName: profile.name,
    profileId: profile.name,
    profileUrl: "https://www.linkedin.com/in/" + profile.name,
    openToWork: profile.openToWork,
    languages: profile.languages,
  }));
  let fetches = 0;
  let phonePosts = 0;
  const fetcher: typeof fetch = async (input, init) => {
    fetches++;
    const url = new URL(String(input));
    assert.equal(url.hostname, "api.mindcase.co");
    const body = init?.body == null ? undefined : JSON.parse(String(init.body));
    if (url.pathname === "/v1/data/linkedin/profiles/run") {
      assert.deepEqual(body, { params: {
        searchQuery: "operations visa processing",
        locations: ["Singapore"],
        function: ["18"],
        currentJobTitles: ["Operations Manager"],
        profileLanguages: ["French"],
        maxProfiles: 25,
      } });
      return Response.json({ job_id: "fake-run", status: "completed", data: profileRows });
    }
    if (url.pathname === "/v1/data/linkedin/emails/run") {
      assert.deepEqual(body, { params: { urls: profileRows.map(profile => profile.profileUrl) } });
      return Response.json({ job_id: "email-run", status: "running" });
    }
    if (url.pathname === "/v1/jobs/email-run/results") {
      assert.equal(init?.method, "GET");
      return Response.json({ status: "completed", data: profileRows
        .filter(profile => !["extra-0", "extra-1"].includes(profile.profileId))
        .map(profile => ({ profileUrl: profile.profileUrl, email: profile.profileId + "@example.test" })) });
    }
    if (url.pathname === "/v1/data/people/phone-lookup/run") {
      phonePosts++;
      assert.deepEqual(body, { params: { linkedinUrls: profileRows
        .filter(profile => ["extra-0", "extra-1"].includes(profile.profileId))
        .map(profile => profile.profileUrl) } });
      return Response.json({ job_id: "phone-run", status: "running" });
    }
    assert.equal(url.pathname, "/v1/jobs/phone-run/results");
    assert.equal(init?.method, "GET");
    return Response.json({ status: "completed", data: profileRows
      .filter(profile => profile.profileId === "extra-0")
      .map((profile, index) => ({
        profileUrl: profile.profileUrl,
        phone: `+141555501${String(index).padStart(2, "0")}`,
        phoneType: "mobile",
      })) });
  };
  assert.equal(await processCandidateSearch(db, fetcher), true);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM candidate_sourcing_results")).rows[0].count, 25);
  await db.query("UPDATE candidate_sourcing_clock SET minute=minute-interval '1 minute'");
  assert.equal(await processCandidateSearch(db, fetcher), true);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM candidate_sourcing_results")).rows[0].count, 25);
  await db.query("UPDATE candidate_sourcing_settings SET enabled=false");
  await db.query("UPDATE candidate_sourcing_clock SET minute=minute-interval '1 minute'");
  assert.equal(await processCandidateSearch(db, fetcher), true);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM records WHERE kind='candidate' AND data->>'email' IS NOT NULL")).rows[0].count, 23);
  assert.equal(phonePosts, 0);
  const emailRun = (await db.query("SELECT id FROM candidate_sourcing_runs WHERE status='completed'")).rows[0];
  assert.equal(await queueCandidatePhoneLookup(db, emailRun.id), 2);
  await db.query("UPDATE candidate_sourcing_clock SET minute=minute-interval '1 minute'");
  assert.equal(await processCandidateSearch(db, fetcher), true);
  await db.query("UPDATE candidate_sourcing_clock SET minute=minute-interval '1 minute'");
  assert.equal(await processCandidateSearch(db, fetcher), true);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM candidate_sourcing_results")).rows[0].count, 25);
  assert.equal(await processCandidateSearch(db, fetcher), false);
  const finished = (await db.query("SELECT id, diagnostics, email_lookup_done, phone_lookup_done FROM candidate_sourcing_runs WHERE status='completed'")).rows[0];
  assert.equal(finished.diagnostics.profilesRunId, "fake-run");
  const activity = finished.diagnostics.activity;
  assert.equal(activity.profiles.request.method, "POST");
  assert.equal(activity.profiles.request.body.params.searchQuery, "operations visa processing");
  assert.equal(activity.profiles.response.row_count, 25);
  assert.equal(activity.profiles.response.data[0].firstName, "open");
  assert.equal(activity.emails.request.body.params.urls.length, 25);
  assert.equal(activity.emails.resultCheck.endpoint, "/v1/jobs/email-run/results");
  assert.equal(activity.emails.response.data[0].emailReturned, true);
  assert.equal(activity.emails.response.data[0].email, undefined);
  assert.equal(activity.phones.request.body.params.linkedinUrls.length, 2);
  assert.equal(activity.phones.response.data[0].phoneReturned, true);
  assert.equal(activity.phones.response.data[0].phone, undefined);
  assert.equal(finished.email_lookup_done, true);
  assert.equal(finished.phone_lookup_done, true);
  await db.query("UPDATE candidate_sourcing_settings SET enabled=true");
  const requested = await saveAutoCandidateSearch(db, "drive-job:operations-manager", search, true);
  assert.equal(requested.runQueued, true);
  assert.notEqual(requested.runId, finished.id);
  const repeated = await saveAutoCandidateSearch(db, "drive-job:operations-manager", search, true);
  assert.equal(repeated.runQueued, false);
  assert.equal(repeated.runId, requested.runId);
  await saveAutoCandidateSearch(db, "drive-job:operations-manager", { ...search, enabled: false });
  await db.query("UPDATE candidate_sourcing_clock SET minute=minute-interval '1 minute'");
  assert.equal(await processCandidateSearch(db, fetcher), false);
  const restarted = await saveAutoCandidateSearch(db, "drive-job:operations-manager", search);
  assert.equal(restarted.runQueued, true);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM candidate_sourcing_runs")).rows[0].count, 3);
  const unchanged = await saveAutoCandidateSearch(db, "drive-job:operations-manager", search);
  assert.equal(unchanged.runQueued, false);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM candidate_sourcing_results")).rows[0].count, 25);
  assert.equal(fetches, 5);
  assert.equal(phonePosts, 1);
  const { rows } = await db.query("SELECT source_id,assessment FROM candidate_sourcing_results WHERE source_id NOT LIKE 'extra-%' ORDER BY source_id");
  assert.deepEqual(rows.map(({ source_id, assessment }) => [
    source_id, assessment.availability, assessment.checks[0].verdict, assessment.recommended,
  ]), [
    ["open", "open_to_work", "unassessable", false],
    ["passive", "not_marked_open", "unassessable", false],
    ["unknown", "unknown", "unassessable", false],
  ]);
  assert.ok(rows.every(row => row.assessment.method === "pending"));
  const completeProfiles = (await db.query("SELECT source_id,profile FROM candidate_sourcing_results")).rows;
  assert.ok(completeProfiles.find(({ source_id }) => source_id === "extra-0")?.profile.phone);
  assert.equal(completeProfiles.find(({ source_id }) => source_id === "extra-1")?.profile.email, undefined);
  assert.equal(completeProfiles.find(({ source_id }) => source_id === "extra-1")?.profile.phone, undefined);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM records WHERE kind='candidate'")).rows[0].count, 25);
  await db.query("UPDATE candidate_sourcing_clock SET minute=minute-interval '1 minute'");
  assert.equal(await processCandidateSearch(db, async (input, init) => {
    assert.equal(new URL(String(input)).pathname, "/v1/data/linkedin/profiles/run");
    assert.equal(init?.method, "POST");
    return Response.json({job_id:"fresh-provider-run",status:"completed",data:[]});
  }, restarted.runId), true);
  const fresh = (await db.query("SELECT status,diagnostics FROM candidate_sourcing_runs WHERE id=$1", [restarted.runId])).rows[0];
  assert.equal(fresh.status, "completed");
  assert.equal(fresh.diagnostics.profilesRunId, "fresh-provider-run");
});
