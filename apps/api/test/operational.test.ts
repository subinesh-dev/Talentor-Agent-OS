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
