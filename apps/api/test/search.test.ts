import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { openDb, migrate, type Database } from "../src/db.js";
import { seed } from "../src/seed.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { tick, approve } from "../src/workflow.js";
let db: Database, server: any, base: string;
const cookies: Record<string, string> = {};
const password = "Isolated-search-test-password";
before(async () => {
  process.env.DEMO_PASSWORD = password;
  db = await openDb(true);
  await migrate(db);
  await seed(db);
  for (const [id, name, role, client] of [
    ["other", "Other recruiter", "recruiter", null],
    ["client-a", "Client reviewer A", "client", "client-a-record"],
    ["client-b", "Client reviewer B", "client", "client-b-record"],
  ]) {
    if (client)
      await db.query(
        "INSERT INTO records(id,kind,data) VALUES($1,'client',$2)",
        [client, JSON.stringify({ name, synthetic: false })],
      );
    await db.query(
      "INSERT INTO users(id,name,email,password_hash,role,client_record_id) VALUES($1,$2,$3,$4,$5,$6)",
      [id, name, id + "@example.invalid", hashPassword(password), role, client],
    );
  }
  await db.query(
    "UPDATE agents SET tools='[\"review_records\",\"deduplicate\"]' WHERE id='discovery'",
  );
  server = createApp(db).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  base = "http://127.0.0.1:" + server.address().port + "/api";
  for (const [id, email] of [
    ["admin", "admin@talentor.local"],
    ["recruiter", "recruiter@talentor.local"],
    ["other", "other@example.invalid"],
    ["client-a", "client-a@example.invalid"],
    ["client-b", "client-b@example.invalid"],
  ]) {
    const r = await fetch(base + "/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(r.status, 200);
    cookies[id] = r.headers.get("set-cookie")!.split(";")[0];
  }
});
after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await db.close();
});
async function request(user: string, path: string, method = "GET", body?: any) {
  const r = await fetch(base + path, {
    method,
    headers: { Cookie: cookies[user], "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, data: (await r.json()) as any };
}
const competencies = [
  {
    id: "leadership",
    title: "Team leadership",
    description: "Documented delivery through teams",
    weight: 3,
  },
  {
    id: "finance",
    title: "Financial judgement",
    description: "Relevant financial decisions",
    weight: 2,
  },
];
async function mandate(title = "Private search test") {
  const r = await request("recruiter", "/search/mandates", "POST", {
    client_id: "client-a-record",
    title,
    search_type: "executive",
    business_objectives: "Build a strong regional leadership team",
    success_criteria: "Deliver the agreed transformation objectives",
    competencies,
    compensation: "To be confirmed",
    confidentiality: "confidential",
    owner_id: "recruiter",
    status: "active",
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.id;
}
async function person(name = "Isolated test person", company = "Test Company") {
  const r = await request("recruiter", "/search/people", "POST", {
    name,
    email: "test-person@example.invalid",
    current_company: company,
    source_url: "https://example.invalid/public-profile",
    source_notes: "Synthetic profile for isolated automated tests only.",
    contact_permission: "permitted",
    permission_notes: "Synthetic consent for isolated test scenario only.",
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.id;
}
async function application(m: string, p: string) {
  const r = await request(
    "recruiter",
    "/search/mandates/" + m + "/applications",
    "POST",
    {
      person_id: p,
      evidence_summary: "Documented team leadership examples",
      missing_information: "Financial reporting scope needs verification",
    },
  );
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.id;
}
async function move(m: string, id: string, stage: string, extra: any = {}) {
  const detail = await request("recruiter", "/search/mandates/" + m);
  const a = detail.data.applications.find((a: any) => a.id === id);
  return request("recruiter", "/search/applications/" + id, "PATCH", {
    version: a.version,
    stage,
    evidence_summary: a.evidence_summary,
    missing_information: a.missing_information,
    decision_notes: "Human recruiter reviewed documented evidence.",
    share_consent: a.share_consent,
    share_consent_notes: a.share_consent_notes,
    ...extra,
  });
}
const scorecard = {
  kind: "interview",
  criterion_results: [
    {
      criterion_id: "leadership",
      rating: 3,
      evidence: "Interview example describes leading an operational team.",
      missing_information: "",
    },
    {
      criterion_id: "finance",
      rating: null,
      evidence: "",
      missing_information:
        "Financial accountability examples need further evidence.",
    },
  ],
  feedback: "Further recruiter review is needed before a hiring decision.",
};
test("private mandates need no public advert; memberships isolate recruiters and client organisations", async () => {
  const id = await mandate();
  assert.equal(
    (await request("recruiter", "/search/mandates/" + id)).status,
    200,
  );
  assert.equal((await request("other", "/search/mandates/" + id)).status, 404);
  assert.ok(
    !(await request("other", "/search/mandates")).data.some(
      (m: any) => m.id === id,
    ),
  );
  assert.equal(
    (
      await request(
        "recruiter",
        "/search/mandates/" + id + "/members",
        "POST",
        { user_id: "client-b", action: "grant" },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request(
        "recruiter",
        "/search/mandates/" + id + "/members",
        "POST",
        { user_id: "client-a", action: "grant" },
      )
    ).status,
    200,
  );
  assert.equal((await request("client-a", "/search/portal/" + id)).status, 200);
  assert.equal(
    (await request("client-a", "/search/mandates/" + id)).status,
    403,
  );
  assert.equal((await request("client-b", "/search/portal/" + id)).status, 404);
});
test("client sessions cannot use any internal legacy workspace, resume, export, account or agent APIs", async () => {
  for (const path of [
    "/workspace",
    "records/candidate-sample",
    "/resumes/not-a-resume",
    "/records/export/Candidates",
    "/search/options",
  ]) {
    assert.equal(
      (await request("client-a", path.startsWith("/") ? path : "/" + path))
        .status,
      403,
      path,
    );
  }
  assert.equal(
    (
      await request("client-a", "/users", "POST", {
        name: "Bad",
        email: "bad@example.invalid",
        password,
        role: "admin",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request("client-a", "/tasks", "POST", {
        title: "Bad task",
        jobId: "job-accounting",
      })
    ).status,
    403,
  );
  assert.equal(
    (await request("client-a", "/search/people", "POST", {})).status,
    403,
  );
});
test("one person participates in multiple mandates; pipeline stages and duplicate applications are independent", async () => {
  const m1 = await mandate("First independent search"),
    m2 = await mandate("Second independent search"),
    p = await person(),
    a1 = await application(m1, p),
    a2 = await application(m2, p);
  assert.equal((await move(m1, a1, "longlist")).status, 200);
  assert.equal(
    (
      await request("recruiter", "/search/mandates/" + m2)
    ).data.applications.find((a: any) => a.id === a2).stage,
    "prospect",
  );
  assert.equal(
    (
      await request(
        "recruiter",
        "/search/mandates/" + m1 + "/applications",
        "POST",
        { person_id: p },
      )
    ).status,
    409,
  );
  assert.equal((await move(m1, a1, "placed")).status, 409);
  assert.equal((await move(m1, a1, "shortlist")).status, 409);
});
test("target exclusions, evidence requirements and do-not-contact permissions enforce progression limits", async () => {
  const m = await mandate(),
    p = await person("Excluded test person", "Off Limits Test Company");
  const company = await request(
    "recruiter",
    "/search/mandates/" + m + "/companies",
    "POST",
    {
      name: "Off Limits Test Company",
      disposition: "excluded",
      reason: "Existing protected client agreement",
    },
  );
  assert.equal(company.status, 201);
  assert.equal(
    (
      await request(
        "recruiter",
        "/search/mandates/" + m + "/applications",
        "POST",
        { person_id: p },
      )
    ).status,
    409,
  );
  const target = await request(
    "recruiter",
    "/search/mandates/" + m + "/companies",
    "POST",
    { name: "Research target", disposition: "target" },
  );
  assert.equal(
    (
      await request(
        "recruiter",
        "/search/companies/" + target.data.id,
        "PATCH",
        {
          version: 1,
          disposition: "target",
          research_status: "reviewed",
          source_url: "",
          evidence_notes: "",
        },
      )
    ).status,
    400,
  );
  const other = await person("Unknown permission person"),
    a = await application(m, other);
  const profile = (await request("recruiter", "/search/people/" + other)).data;
  assert.equal(
    (
      await request("recruiter", "/search/people/" + other, "PATCH", {
        version: profile.version,
        name: profile.name,
        email: profile.email,
        phone: profile.phone,
        current_company: profile.current_company,
        headline: profile.headline,
        profile_url: profile.profile_url,
        source_url: profile.source_url,
        source_notes: profile.source_notes,
        contact_permission: "unknown",
        permission_notes: "",
      })
    ).status,
    200,
  );
  assert.equal((await move(m, a, "longlist")).status, 200);
  assert.equal((await move(m, a, "screening")).status, 409);
});
test("assessments require criterion evidence, missing-information notes, reference consent and immutable history", async () => {
  const m = await mandate(),
    p = await person(),
    a = await application(m, p);
  assert.equal(
    (
      await request(
        "recruiter",
        "/search/applications/" + a + "/assessments",
        "POST",
        {
          ...scorecard,
          criterion_results: [
            {
              criterion_id: "leadership",
              rating: 5,
              evidence: "",
              missing_information: "",
            },
          ],
        },
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await request(
        "recruiter",
        "/search/applications/" + a + "/assessments",
        "POST",
        { ...scorecard, kind: "reference" },
      )
    ).status,
    400,
  );
  assert.equal((await move(m, a, "longlist")).status, 200);
  assert.equal((await move(m, a, "screening")).status, 200);
  assert.equal((await move(m, a, "shortlist")).status, 409);
  const result = await request(
    "recruiter",
    "/search/applications/" + a + "/assessments",
    "POST",
    scorecard,
  );
  assert.equal(result.status, 201);
  assert.equal((await move(m, a, "shortlist")).status, 200);
  await assert.rejects(
    db.query("UPDATE search_assessments SET feedback='tampered' WHERE id=$1", [
      result.data.id,
    ]),
    /append-only/,
  );
  const detail = (await request("recruiter", "/search/mandates/" + m)).data,
    brief = detail.mandate;
  const {
    version,
    client_id,
    title,
    search_type,
    business_objectives,
    success_criteria,
    compensation,
    confidentiality,
    owner_id,
    status,
  } = brief;
  assert.equal(
    (
      await request("recruiter", "/search/mandates/" + m, "PATCH", {
        version,
        client_id,
        title,
        search_type,
        business_objectives,
        success_criteria,
        compensation,
        confidentiality,
        owner_id,
        status,
        competencies: [
          { ...competencies[0], title: "Changed rubric" },
          competencies[1],
        ],
      })
    ).status,
    409,
  );
});
test("reviewed shortlist snapshots exclude private details; feedback does not change candidate stage; revoked membership blocks access", async () => {
  const m = await mandate(),
    p = await person(),
    a = await application(m, p);
  await request("recruiter", "/search/mandates/" + m + "/members", "POST", {
    user_id: "client-a",
    action: "grant",
  });
  await move(m, a, "longlist");
  await move(m, a, "screening");
  await request(
    "recruiter",
    "/search/applications/" + a + "/assessments",
    "POST",
    scorecard,
  );
  await move(m, a, "shortlist");
  const body = {
    kind: "shortlist",
    application_id: a,
    summary:
      "Reviewed client summary: documented leadership experience; financial accountability remains to be clarified.",
  };
  assert.equal(
    (
      await request(
        "recruiter",
        "/search/mandates/" + m + "/publications",
        "POST",
        body,
      )
    ).status,
    409,
  );
  await move(m, a, "shortlist", {
    share_consent: true,
    share_consent_notes:
      "Candidate explicitly permitted this client presentation.",
  });
  const pub = await request(
    "recruiter",
    "/search/mandates/" + m + "/publications",
    "POST",
    body,
  );
  assert.equal(pub.status, 201);
  const portal = (await request("client-a", "/search/portal/" + m)).data;
  const serialized = JSON.stringify(portal);
  assert.ok(!serialized.includes("test-person@example.invalid"));
  assert.ok(!serialized.includes("criterion_results"));
  assert.ok(!serialized.includes("source_notes"));
  assert.equal(portal.publications[0].snapshot.summary, body.summary);
  assert.equal(
    (
      await request(
        "client-a",
        "/search/publications/" + pub.data.id + "/feedback",
        "POST",
        {
          recommendation: "not_progressing",
          notes: "Please clarify the documented financial scope.",
        },
      )
    ).status,
    201,
  );
  assert.equal(
    (await request("recruiter", "/search/mandates/" + m)).data.applications[0]
      .stage,
    "shortlist",
  );
  await assert.rejects(
    db.query("DELETE FROM search_publications WHERE id=$1", [pub.data.id]),
    /append-only/,
  );
  assert.equal(
    (await request("client-a", "/search/applications/" + a, "PATCH", {}))
      .status,
    403,
  );
  await request("recruiter", "/search/mandates/" + m + "/members", "POST", {
    user_id: "client-a",
    action: "revoke",
  });
  assert.equal((await request("client-a", "/search/portal/" + m)).status, 404);
});
test("mandate worker persists review subtasks, pauses for internal approval and does not publish to clients", async () => {
  const m = await mandate();
  const queued = await request(
    "recruiter",
    "/search/mandates/" + m + "/tasks",
    "POST",
    { title: "Review research coverage and prepare progress draft" },
  );
  assert.equal(queued.status, 201);
  for (let i = 0; i < 6; i++) await tick(db);
  const t = (
    await db.query("SELECT * FROM tasks WHERE id=$1", [queued.data.id])
  ).rows[0];
  assert.equal(t.status, "waiting_for_approval");
  assert.equal(t.model_calls, 0);
  const approval = (
    await db.query("SELECT * FROM approvals WHERE task_id=$1", [t.id])
  ).rows[0];
  const outsider = (await request("other", "/workspace")).data;
  assert.ok(!outsider.tasks.some((r: any) => r.id === t.id));
  assert.ok(!outsider.approvals.some((r: any) => r.id === approval.id));
  assert.ok(!outsider.activity.some((r: any) => r.entity_id === m));
  assert.equal(
    (
      await request("other", "/tasks/" + t.id + "/action", "POST", {
        action: "cancel",
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request("other", "/approvals/" + approval.id + "/review", "POST", {
        decision: "approved",
        draft: approval.draft,
        notes: "Unassigned reviewer",
      })
    ).status,
    404,
  );
  await approve(
    db,
    approval.id,
    "recruiter",
    "approved",
    approval.draft,
    "Internal progress draft reviewed",
  );
  await tick(db);
  assert.equal(
    (await db.query("SELECT status FROM tasks WHERE id=$1", [t.id])).rows[0]
      .status,
    "completed",
  );
  assert.equal(
    (
      await db.query("SELECT id FROM search_publications WHERE mandate_id=$1", [
        m,
      ])
    ).rows.length,
    0,
  );
});
test("stale brief updates and reassignment by unassigned users are denied; client account creation requires organisation", async () => {
  const m = await mandate();
  const brief = (await request("recruiter", "/search/mandates/" + m)).data
    .mandate;
  const {
      version,
      client_id,
      title,
      search_type,
      business_objectives,
      success_criteria,
      compensation,
      confidentiality,
      owner_id,
      status,
    } = brief,
    body = {
      version,
      client_id,
      title,
      search_type,
      business_objectives,
      success_criteria,
      compensation,
      confidentiality,
      owner_id,
      status,
      competencies,
    };
  assert.equal(
    (await request("recruiter", "/search/mandates/" + m, "PATCH", body)).status,
    200,
  );
  assert.equal(
    (await request("recruiter", "/search/mandates/" + m, "PATCH", body)).status,
    409,
  );
  assert.equal(
    (
      await request("other", "/search/mandates/" + m + "/members", "POST", {
        user_id: "other",
        action: "grant",
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request("admin", "/users", "POST", {
        name: "Unbound client",
        email: "unbound@example.invalid",
        password,
        role: "client",
      })
    ).status,
    400,
  );
  await assert.rejects(
    db.query("DELETE FROM search_events WHERE mandate_id=$1", [m]),
    /append-only/,
  );
});
