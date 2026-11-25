import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { tokenHash } from "../src/auth.js";
import { migrate, openDb } from "../src/db.js";

test("confirmed job preview is read-only and edited drafts require a signed agreement", async () => {
  const db = await openDb(true);
  await migrate(db);
  await db.query(
    "INSERT INTO users(id,name,email,password_hash,role) VALUES('r','Recruiter','r@example.test','unused','recruiter')",
  );
  await db.query(
    "INSERT INTO sessions VALUES($1,'r',now() + interval '1 hour')",
    [tokenHash("post-test")],
  );
  await db.query(
    "INSERT INTO agents(id,name,role,tools,instructions) VALUES('coordination','Coordinator','Recruitment','[]','Draft posts')",
  );
  const job = {
    title: "Credit Analyst",
    location: "Singapore",
    vacancyConfirmed: true,
    serviceAgreed: false,
    requirements: ["Portfolio monitoring"],
    contactEmail: "private@example.test",
  };
  await db.query(
    "INSERT INTO records(id,kind,data) VALUES('confirmed','job',$1),('unconfirmed','job',$2)",
    [JSON.stringify(job), JSON.stringify({ ...job, vacancyConfirmed: false })],
  );

  const server = createApp(db).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const request = (path: string, method = "GET", body?: object) =>
    fetch(base + path, {
      method,
      headers: {
        cookie: "talentor_session=post-test",
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
  try {
    assert.equal(
      (await request("/api/jobs/unconfirmed/post-preview")).status,
      409,
    );
    assert.equal(
      (await fetch(base + "/api/jobs/confirmed/post-preview")).status,
      401,
    );
    const response = await request("/api/jobs/confirmed/post-preview");
    assert.equal(response.status, 200);
    const preview = await response.json();
    assert.match(preview.body, /Talentor is searching.*Credit Analyst/);
    assert.match(preview.body, /Portfolio monitoring/);
    assert.doesNotMatch(preview.body, /private@example/);
    assert.equal(
      new URL(preview.applicationUrl).searchParams.get("job"),
      "confirmed",
    );
    assert.equal((await db.query("SELECT id FROM approvals")).rows.length, 0);

    const edited = {
      kind: "recruitment_post",
      body: "Reviewed Talentor draft for Credit Analyst.",
    };
    assert.equal(
      (await request("/api/jobs/confirmed/draft", "POST", edited)).status,
      409,
    );
    assert.equal(
      (
        await request("/api/jobs/confirmed/confirmation", "PATCH", {
          vacancyConfirmed: true,
          serviceAgreed: true,
          confirmationNotes: "Signed agreement recorded in the client file.",
        })
      ).status,
      200,
    );
    assert.equal((await request("/api/public/jobs/confirmed")).status, 200);
    assert.equal(
      (await request("/api/jobs/confirmed/draft", "POST", edited)).status,
      201,
    );
    const saved = (await db.query("SELECT kind, status, draft FROM approvals"))
      .rows;
    assert.deepEqual(saved, [
      {
        kind: "recruitment_post",
        status: "pending",
        draft: `${edited.body}\n\nApply: ${preview.applicationUrl}`,
      },
    ]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
  }
});
