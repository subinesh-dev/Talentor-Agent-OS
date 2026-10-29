import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, migrate } from "../src/db.js";
import { seed } from "../src/seed.js";
import { bootstrap } from "../src/bootstrap.js";
import {
  saveRecords,
  parseWorkbook,
  schema,
  validateRecord,
  csv,
} from "../src/sheets.js";
import { createTask, tick, approve } from "../src/workflow.js";
import { createApp } from "../src/app.js";
import { boardFromJobUrl } from "../src/sources.js";
import { manualOutreach } from "../src/manual-outreach.js";
import { GeminiProvider } from "../src/provider.js";
const job = {
  id: "operational-test-job",
  title: "Accountant",
  company: "Test Company",
  category: "Accounting",
  location: "Singapore",
  sourceUrl: "https://example.invalid/test-job",
  requirements: ["Excel"],
  vacancyConfirmed: false,
  serviceAgreed: false,
};
test("contact refresh only accepts known public job-board hosts", () => {
  assert.deepEqual(boardFromJobUrl("https://jobs.lever.co/example/abc"), { provider: "lever", board: "example" });
  assert.equal(boardFromJobUrl("https://jobs.lever.co.attacker.example/example/abc"), null);
  assert.equal(boardFromJobUrl("http://127.0.0.1/admin"), null);
  assert.equal(boardFromJobUrl("https://jobs.lever.co:444/example/abc"), null);
});
test("manual outreach requires approval and the same recruiter-verified contact", () => {
  const contact = {contactEmail: "hiring@example.com", contactProfileUrl: "https://www.linkedin.com/in/example-person", contactEvidenceUrl: "https://example.com/contact", contactVerification: "Verified by recruiter"};
  const approval = { status: "approved", kind: "client_email_draft", draft: "Subject: Hello\n\nApproved message", evidence: {contactVerified: true, contactSnapshot: {email: contact.contactEmail, profileUrl: contact.contactProfileUrl, evidenceUrl: contact.contactEvidenceUrl}} };
  assert.throws(() => manualOutreach({...approval, status: "pending"}, contact), /approved/);
  assert.equal(manualOutreach(approval, contact).actions.length, 2);
  assert.equal(manualOutreach(approval, {...contact, contactEmail: "changed@example.com"}).actions.length, 0);
  assert.equal(manualOutreach(approval, {...contact, contactVerification: "Published evidence recorded"}).actions.length, 0);
  const whatsapp = {...contact, contactPhone:"+6591234567", contactWhatsApp:true};
  const waApproval = {...approval, evidence:{...approval.evidence, contactSnapshot:{...approval.evidence.contactSnapshot,phone:whatsapp.contactPhone,whatsapp:true}}};
  assert.match(manualOutreach(waApproval, whatsapp).actions.find(a => a.label === "Open WhatsApp draft")!.url, /^https:\/\/wa\.me\/6591234567\?text=/);
  assert.equal(manualOutreach(waApproval, {...whatsapp,contactPhone:"+6599999999"}).actions.length, 0);
  const bad = {...contact, contactProfileUrl: "https://linkedin.com.attacker.example/in/target"};
  assert.equal(manualOutreach({...approval, evidence: {...approval.evidence, contactSnapshot: {...approval.evidence.contactSnapshot, profileUrl: bad.contactProfileUrl}}}, bad).actions.length, 1);
});
test("Gemini public job input rejects candidate data before making a request", async () => {
  const ai = new GeminiProvider();
  await assert.rejects(ai.draftPublicJob({title:"Accountant",company:"example",location:"Singapore",resume:"private"} as any));
});
async function database() {
  process.env.DEMO_PASSWORD = "Isolated-tests-only-password";
  const db = await openDb(true);
  await migrate(db);
  await seed(db);
  return db;
}
test("operational bootstrap removes explicit fixtures and dependent applications, preserves real records and audit history", async () => {
  const db = await database();
  try {
    await saveRecords(db, [{ kind: "job", data: job }], "admin", "dashboard");
    await db.query(
      "INSERT INTO records(id,kind,data) VALUES('test-native-applicant','candidate',$1)",
      [
        JSON.stringify({
          name: "Test only",
          jobId: "job-logistics",
          synthetic: false,
        }),
      ],
    );
    const before = (await db.query("SELECT count(*) AS n FROM activity"))
      .rows[0].n;
    await bootstrap(db);
    assert.equal(
      (await db.query("SELECT id FROM records WHERE data->>'synthetic'='true'"))
        .rows.length,
      0,
    );
    assert.equal(
      (
        await db.query(
          "SELECT id FROM records WHERE id='test-native-applicant'",
        )
      ).rows.length,
      0,
    );
    assert.equal(
      (await db.query("SELECT id FROM records WHERE id=$1", [job.id])).rows
        .length,
      1,
    );
    assert.ok(
      (await db.query("SELECT count(*) AS n FROM activity")).rows[0].n >=
        before,
    );
  } finally {
    await db.close();
  }
});
test("Sheet imports are idempotent, enforce references and deduplicate source URLs atomically", async () => {
  const db = await database();
  try {
    const first = await saveRecords(
      db,
      [{ kind: "job", data: job }],
      "admin",
      "google-sheets",
    );
    assert.equal(first.inserted, 1);
    const second = await saveRecords(
      db,
      [{ kind: "job", data: job }],
      "admin",
      "google-sheets",
    );
    assert.equal(second.unchanged, 1);
    await assert.rejects(
      saveRecords(
        db,
        [
          { kind: "job", data: { ...job, id: "duplicate" } },
          {
            kind: "client",
            data: { id: "would-be-inserted", name: "Test client" },
          },
        ],
        "admin",
        "google-sheets",
      ),
      /Duplicate job/,
    );
    assert.equal(
      (await db.query("SELECT id FROM records WHERE id='would-be-inserted'"))
        .rows.length,
      0,
    );
    await assert.rejects(
      saveRecords(
        db,
        [
          {
            kind: "placement",
            data: {
              id: "bad-placement",
              candidateId: "missing",
              jobId: job.id,
              status: "Placed",
            },
          },
        ],
        "admin",
        "dashboard",
      ),
      /Unknown candidateId/,
    );
  } finally {
    await db.close();
  }
});
test("candidate consent, published contacts, Singapore location and Sheet headers are validated", () => {
  assert.throws(
    () =>
      validateRecord("candidate", {
        id: "test",
        name: "Test applicant",
        email: "test@example.invalid",
        consent: false,
      }),
    /consent/,
  );
  assert.throws(
    () =>
      validateRecord("client", {
        id: "test",
        name: "Test client",
        contactEmail: "test@example.invalid",
      }),
    /EvidenceUrl/,
  );
  assert.throws(() => validateRecord("job", { ...job, location: "London" }));
  const blank = Object.keys(schema).map((tab) => ({
    range: tab + "!A1:Z1000",
    values: [schema[tab]],
  }));
  assert.equal(parseWorkbook(blank).length, 0);
  assert.throws(
    () => parseWorkbook([{ range: "Clients!A1:Z1000", values: [["name"]] }]),
    /headers/,
  );
  assert.ok(csv(["name"], [{ name: '=HYPERLINK("x")' }]).includes("\t="));
});
test("Sheet imports refuse dashboard conflicts and edits reject stale versions", async () => {
  const db = await database();
  try {
    await saveRecords(
      db,
      [{ kind: "job", data: job }],
      "admin",
      "google-sheets",
    );
    await saveRecords(
      db,
      [{ kind: "job", data: { ...job, title: "Updated by recruiter" } }],
      "admin",
      "dashboard",
      1,
    );
    await assert.rejects(
      saveRecords(db, [{ kind: "job", data: job }], "admin", "google-sheets"),
      /conflict/,
    );
    await assert.rejects(
      saveRecords(db, [{ kind: "job", data: job }], "admin", "dashboard", 1),
      /changed/,
    );
  } finally {
    await db.close();
  }
});
test("real record workflow runs without a provider, pauses for approval and completes after restart", async () => {
  const db = await database();
  try {
    await saveRecords(db, [{ kind: "job", data: job }], "admin", "dashboard");
    await db.query(
      "UPDATE agents SET tools='[\"review_records\",\"deduplicate\"]' WHERE id='discovery'",
    );
    const id = await createTask(
      db,
      "Prepare enquiry for selected vacancy",
      "admin",
      job.id,
    );
    for (let i = 0; i < 8; i++) await tick(db);
    const t = (await db.query("SELECT * FROM tasks WHERE id=$1", [id])).rows[0];
    assert.equal(t.status, "waiting_for_approval");
    assert.equal(t.model_calls, 0);
    const a = (await db.query("SELECT * FROM approvals WHERE task_id=$1", [id]))
      .rows[0];
    assert.ok(a.draft.includes(job.title));
    assert.ok(!a.draft.includes("Harbour Ledger"));
    await tick(db);
    assert.equal(
      (await db.query("SELECT status FROM tasks WHERE id=$1", [id])).rows[0]
        .status,
      "waiting_for_approval",
    );
    await approve(db, a.id, "admin", "approved", a.draft, "Reviewed");
    await tick(db);
    assert.equal(
      (await db.query("SELECT status FROM tasks WHERE id=$1", [id])).rows[0]
        .status,
      "completed",
    );
  } finally {
    await db.close();
  }
});
test("research preserves published contact evidence and matching waits for confirmation", async () => {
  const db = await database();
  try {
    await saveRecords(db, [{ kind: "job", data: { ...job, description: "Contact: hiring@example.invalid" } }], "admin", "dashboard");
    await db.query("UPDATE agents SET tools='[\"review_records\"]' WHERE id='discovery'");
    await db.query("INSERT INTO records(id,kind,data) VALUES('candidate-gate-test','candidate',$1)", [JSON.stringify({ jobId: job.id, experience: "Excel", synthetic: false })]);
    const id = await createTask(db, "Review saved vacancy", "admin", job.id);
    for (let i = 0; i < 8; i++) await tick(db);
    const subtasks = (await db.query("SELECT agent_id,result FROM tasks WHERE parent_id=$1", [id])).rows;
    const research = subtasks.find((t: any) => t.agent_id === "discovery");
    assert.equal(research.result.publishedContactSuggestion, "hiring@example.invalid");
    assert.equal(research.result.publishedContactEvidence, job.sourceUrl);
    assert.match(subtasks.find((t: any) => t.agent_id === "matcher").result.summary, /waits until/);
    assert.equal((await db.query("SELECT id FROM records WHERE kind='match' AND data->>'candidateId'='candidate-gate-test'")).rows.length, 0);
  } finally { await db.close(); }
});
test("matching uses consented applications only for a confirmed vacancy", async () => {
  const db = await database();
  try {
    await saveRecords(db, [{ kind: "job", data: { ...job, vacancyConfirmed: true, serviceAgreed: true, confirmationNotes: "Confirmed with client for this isolated test" } }], "admin", "dashboard");
    await db.query("UPDATE agents SET tools='[\"review_records\"]' WHERE id='discovery'");
    for (const [id, consent] of [["consented", true], ["not-consented", false]] as const) await db.query("INSERT INTO records(id,kind,data) VALUES($1,'candidate',$2)", [id, JSON.stringify({jobId: job.id, consent, experience: "Excel reporting.", synthetic: false})]);
    const id = await createTask(db, "Review confirmed vacancy", "admin", job.id);
    for (let i = 0; i < 10; i++) await tick(db);
    const matches = (await db.query("SELECT data FROM records WHERE kind='match'")).rows;
    assert.equal(matches.length, 1);
    assert.equal(matches[0].data.candidateId, "consented");
    assert.equal(matches[0].data.criteria[0].evidence, "Excel reporting.");
  } finally { await db.close(); }
});
test("AI drafting receives only fresh public board facts and pauses for review", async () => {
  const db = await database();
  const realFetch = globalThis.fetch;
  const publicUrl = "https://boards.greenhouse.io/example/jobs/123";
  let received: unknown;
  try {
    await saveRecords(db, [{kind:"job", data:{...job, sourceUrl:publicUrl, title:"User-edited private title", description:"Private note never send to model"}}], "admin", "dashboard");
    await db.query("UPDATE agents SET tools='[\"review_records\"]' WHERE id='discovery'");
    await db.query("INSERT INTO records(id,kind,data) VALUES('private-candidate','candidate',$1)", [JSON.stringify({jobId:job.id,consent:true,experience:"Private resume never send to model",synthetic:false})]);
    globalThis.fetch = (async () => new Response(JSON.stringify({jobs:[{title:"Public Accountant",location:{name:"Singapore"},absolute_url:publicUrl,content:"Published role description",departments:[]}]}), {status:200})) as typeof fetch;
    const ai = {name:"test", model:"public-facts", draftSynthetic: async () => {throw new Error("wrong path")}, draftPublicJob: async (facts:any) => {received=facts;return {result:{draft:"Dear hiring team, please confirm the vacancy remains open.",missingInformation:[]}}}};
    const id = await createTask(db,"Review public vacancy","admin",job.id);
    for (let i=0;i<10;i++) await tick(db,ai);
    assert.deepEqual(received,{title:"Public Accountant",company:"example",location:"Singapore"});
    const task = (await db.query("SELECT * FROM tasks WHERE id=$1",[id])).rows[0];
    assert.equal(task.status,"waiting_for_approval");
    assert.equal(task.model_calls,1);
    assert.equal((await db.query("SELECT outcome FROM usage WHERE task_id=$1",[id])).rows[0].outcome,"success");
  } finally { globalThis.fetch = realFetch; await db.close(); }
});
test("Sheet import requires admin and missing runtime credentials do not mutate records", async () => {
  const db = await database();
  const server = createApp(db).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = "http://127.0.0.1:" + (server.address() as any).port + "/api";
  try {
    const login = await fetch(base + "/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "recruiter@talentor.local",
        password: process.env.DEMO_PASSWORD,
      }),
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    assert.equal(
      (
        await fetch(base + "/sheets/import", {
          method: "POST",
          headers: { Cookie: cookie },
        })
      ).status,
      403,
    );
    const admin = await fetch(base + "/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@talentor.local",
        password: process.env.DEMO_PASSWORD,
      }),
    });
    const before = (await db.query("SELECT count(*) AS n FROM records")).rows[0]
      .n;
    assert.equal(
      (
        await fetch(base + "/sheets/import", {
          method: "POST",
          headers: { Cookie: admin.headers.get("set-cookie")!.split(";")[0] },
        })
      ).status,
      503,
    );
    assert.equal(
      (await db.query("SELECT count(*) AS n FROM records")).rows[0].n,
      before,
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    await db.close();
  }
});
