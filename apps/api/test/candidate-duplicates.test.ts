import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { openDb } from "../src/db.js";
import { recruiterWorkspaceRoutes } from "../src/recruiter-workspace.js";

test("duplicate suggestions use exact matches inside the active résumé library", async () => {
  const options = {
    TALENTOR_AGENT_SERVER: "true",
    TALENTOR_IMMEDIATE_MATCH_DEV: "true",
    TALENTOR_HOSTED_DRIVE_SCOPE_ACTIVE_FOLDER: "true",
    TALENTOR_HOSTED_DRIVE_FOLDER_ID: "sample-library",
  };
  const previous = Object.fromEntries(Object.keys(options).map(key => [key, process.env[key]]));
  Object.assign(process.env, options);
  const db = await openDb(true);
  const app = express();
  app.use((req, res, next) => {
    res.locals.user = { role: req.headers["x-role"] ?? "recruiter" };
    next();
  });
  recruiterWorkspaceRoutes(app, db);
  app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status ?? 500).json({ error: err.message });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await db.query("CREATE TABLE records(id text PRIMARY KEY,kind text,data jsonb,created_at timestamptz DEFAULT now())");
    await db.query("CREATE TABLE hosted_resume_ingest(resume_id text PRIMARY KEY,resume_hash text,state text)");
    await db.query("CREATE TABLE indexed_resume(hash text PRIMARY KEY,indexed_at timestamptz DEFAULT now())");
    await db.query("CREATE TABLE private_resumes(id text PRIMARY KEY,bytes bytea NOT NULL)");
    for (const [id, email, folder, state, bytes] of [
      ["original", " Alex@example.com ", "sample-library", "indexed", "identical PDF bytes"],
      ["same-email", "ALEX@example.com", "sample-library", "indexed", "different bytes"],
      ["same-pdf", "", "sample-library", "indexed", "identical PDF bytes"],
      ["other-folder", "alex@example.com", "private-other-library", "indexed", "identical PDF bytes"],
      ["same-name", "", "sample-library", "pending", "identical PDF bytes"],
    ]) {
      await db.query("INSERT INTO records(id,kind,data) VALUES($1,'candidate',$2),($3,'resume',$4)", [
        id, JSON.stringify({ email, name: "Alex", source: "private_drive", resumeId: id + "-pdf" }),
        id + "-pdf", JSON.stringify({ sourceDriveFolderId: folder }),
      ]);
      const resumeId = id + "-pdf";
      const indexHash = id + "-index";
      await db.query("INSERT INTO private_resumes VALUES($1,$2)", [resumeId, Buffer.from(bytes)]);
      if (state === "indexed") await db.query("INSERT INTO indexed_resume(hash) VALUES($1)", [indexHash]);
      await db.query("INSERT INTO hosted_resume_ingest VALUES($1,$2,$3)", [resumeId, indexHash, state]);
    }
    const address = server.address();
    assert(address && typeof address === "object");
    const get = (id: string, role = "recruiter") => fetch(
      "http://127.0.0.1:" + address.port + "/api/candidates/" + id + "/potential-duplicates",
      { headers: { "x-role": role } },
    );

    const result = await get("original");
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), {
      candidates: [
        { id: "same-pdf", name: "Alex", reasons: ["same_resume"] },
        { id: "same-email", name: "Alex", reasons: ["same_email"] },
      ],
      hasMore: false,
    });
    assert.equal((await get("original", "client")).status, 403);
    assert.equal((await get("other-folder")).status, 404);
    assert.deepEqual(await (await get("same-name")).json(), { candidates: [], hasMore: false });
    process.env.TALENTOR_IMMEDIATE_MATCH_DEV = "false";
    assert.equal((await get("original")).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
