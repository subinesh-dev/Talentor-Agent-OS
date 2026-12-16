import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { migrate, openDb } from "../src/db.js";
import { setRankJobEnabled } from "../src/hosted-job-outputs.js";

test("Rank saves job stages and adds only explicitly moved jobs to Pitch", async (t) => {
  const db = await openDb(true);
  await migrate(db);
  const server = createApp(db).listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}/api`;
  await db.query(
    "INSERT INTO users(id,name,email,password_hash,role) VALUES($1,$2,$3,$4,'recruiter')",
    ["rank-tester", "Rank Tester", "rank@example.test", hashPassword("rank-stage-test-password")],
  );
  await db.query("INSERT INTO records(id,kind,data) VALUES('rank-job','job',$1)", [
    JSON.stringify({ vacancyConfirmed: true, contactEmail: "recruiter@example.test" }),
  ]);
  await db.query("INSERT INTO records(id,kind,data) VALUES('legacy-pitch','job',$1)", [
    JSON.stringify({ vacancyConfirmed: true, workflowStage: "pitch" }),
  ]);
  const login = await fetch(origin + "/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "rank@example.test", password: "rank-stage-test-password" }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  const readStages = async () => {
    const response = await fetch(origin + "/rank/stages", { headers: { cookie } });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.deepEqual(await readStages(), { inProgressJobIds: [] });
  await setRankJobEnabled(db, "rank-job", true);
  assert.deepEqual(await readStages(), { inProgressJobIds: ["rank-job"] });
  assert.deepEqual(await readStages(), { inProgressJobIds: ["rank-job"] });
  const pitchJobs = origin + "/pitch/jobs";
  const readPitch = async () => {
    const response = await fetch(pitchJobs, { headers: { cookie } });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.deepEqual(await readPitch(), { jobIds: [] });
  assert.equal((await fetch(pitchJobs)).status, 401);
  const moveToPitch = (id: string) =>
    fetch(pitchJobs + "/" + id, { method: "PUT", headers: { cookie } });
  assert.equal((await moveToPitch("missing-job")).status, 404);
  assert.equal((await moveToPitch("rank-job")).status, 200);
  assert.equal((await moveToPitch("rank-job")).status, 200);
  assert.deepEqual(await readPitch(), { jobIds: ["rank-job"] });
  assert.deepEqual(await readStages(), { inProgressJobIds: ["rank-job"] });
  const paused = await fetch(origin + "/jobs/rank-job/agent-match/enabled", {
    method: "PUT",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(paused.status, 200);
  assert.deepEqual(await readStages(), { inProgressJobIds: [] });
  assert.deepEqual(await readPitch(), { jobIds: ["rank-job"] });
});

test("admin can replace a login and all prior sessions are revoked", async (t) => {
  const db = await openDb(true);
  await migrate(db);
  await db.query(
    "INSERT INTO users(id,name,email,password_hash,role) VALUES($1,$2,$3,$4,$5),($6,$7,$8,$9,$10)",
    [
      "admin-test",
      "Test Admin",
      "old-admin@example.test",
      hashPassword("initial-admin-password"),
      "admin",
      "recruiter-test",
      "Test Recruiter",
      "recruiter@example.test",
      hashPassword("initial-recruiter-password"),
      "recruiter",
    ],
  );
  const server = createApp(db).listen(0);
  t.after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await db.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const signIn = (email: string, password: string) =>
    fetch(`${origin}/api/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });

  const adminLogin = await signIn("old-admin@example.test", "initial-admin-password");
  assert.equal(adminLogin.status, 200);
  const adminCookie = adminLogin.headers.get("set-cookie")?.split(";")[0];
  assert.ok(adminCookie);

  const recruiterLogin = await signIn(
    "recruiter@example.test",
    "initial-recruiter-password",
  );
  const recruiterCookie = recruiterLogin.headers.get("set-cookie")?.split(";")[0];
  assert.ok(recruiterCookie);
  const forbidden = await fetch(`${origin}/api/users/admin-test/login`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      cookie: recruiterCookie,
    },
    body: JSON.stringify({
      email: "new-admin@example.test",
      password: "replacement-admin-password",
    }),
  });
  assert.equal(forbidden.status, 403);

  const duplicate = await fetch(`${origin}/api/users/admin-test/login`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      cookie: adminCookie,
    },
    body: JSON.stringify({
      email: "recruiter@example.test",
      password: "replacement-admin-password",
    }),
  });
  assert.equal(duplicate.status, 409);

  const updated = await fetch(`${origin}/api/users/admin-test/login`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      cookie: adminCookie,
    },
    body: JSON.stringify({
      email: "new-admin@example.test",
      password: "replacement-admin-password",
    }),
  });
  assert.equal(updated.status, 200);

  const oldSession = await fetch(`${origin}/api/me`, {
    headers: { cookie: adminCookie },
  });
  assert.equal(oldSession.status, 401);
  assert.equal(
    (await signIn("old-admin@example.test", "initial-admin-password")).status,
    401,
  );
  const newLogin = await signIn(
    "new-admin@example.test",
    "replacement-admin-password",
  );
  assert.equal(newLogin.status, 200);
  assert.deepEqual(await newLogin.json(), {
    id: "admin-test",
    name: "Test Admin",
    role: "admin",
  });
});
