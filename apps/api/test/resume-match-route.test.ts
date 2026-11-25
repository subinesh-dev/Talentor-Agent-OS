import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { openDb, migrate } from "../src/db.js";
import { tokenHash } from "../src/auth.js";

test("vector matching is authenticated, dev-only, and read-only for confirmed jobs", async () => {
  const db = await openDb(true);
  await migrate(db);
  await db.query(
    "INSERT INTO users VALUES('recruiter','Recruiter','recruiter@example.test','unused','recruiter')",
  );
  await db.query(
    "INSERT INTO sessions VALUES($1,'recruiter',now() + interval '1 hour')",
    [tokenHash("local-test")],
  );
  for (const [id, vacancyConfirmed] of [
    ["draft", false],
    ["confirmed", true],
  ] as const) {
    await db.query("INSERT INTO records(id,kind,data) VALUES($1,'job',$2)", [
      id,
      JSON.stringify({ title: "Engineer", vacancyConfirmed }),
    ]);
  }

  let calls = 0;
  const dev = createApp(db, {
    status: () => ({ state: "Ready" }),
    matchJob: async (job, topK) => {
      calls++;
      assert.equal(job.id, "confirmed");
      assert.equal(topK, 2);
      assert.deepEqual(job.requirements, ["Credit underwriting"]);
      assert.deepEqual(job.niceToHaves, ["Portfolio monitoring"]);
      return [
        {
          fileName: "example.pdf",
          excerpts: [{ page: 2, text: "Maintained Python services." }],
        },
      ];
    },
  }).listen(0, "127.0.0.1");
  const standard = createApp(db).listen(0, "127.0.0.1");
  try {
    await Promise.all(
      [dev, standard].map((server) =>
        server.listening
          ? Promise.resolve()
          : new Promise<void>((resolve) => server.once("listening", resolve)),
      ),
    );
    const post = (
      server: typeof dev,
      jobId: string,
      topK = 2,
      authenticated = true,
      criteria = {
        mustHaves: ["Credit underwriting"],
        niceToHaves: ["Portfolio monitoring"],
      },
    ) =>
      fetch(
        "http://127.0.0.1:" +
          (server.address() as AddressInfo).port +
          "/api/matches/vector-search",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(authenticated ? { Cookie: "talentor_session=local-test" } : {}),
          },
          body: JSON.stringify({ jobId, topK, criteria }),
        },
      );
    assert.equal((await post(dev, "confirmed", 2, false)).status, 401);
    assert.equal((await post(standard, "confirmed")).status, 404);
    assert.equal((await post(dev, "draft")).status, 409);
    assert.equal((await post(dev, "confirmed", 21)).status, 400);
    assert.equal(
      (
        await post(dev, "confirmed", 2, true, {
          mustHaves: ["Credit underwriting"],
          niceToHaves: ["credit underwriting"],
        })
      ).status,
      400,
    );
    const result = await post(dev, "confirmed");
    assert.equal(result.status, 200);
    assert.equal((await result.json()).matches[0].excerpts[0].page, 2);
    assert.equal(calls, 1);
    assert.equal(
      (await db.query("SELECT count(*)::int AS n FROM records")).rows[0].n,
      2,
    );
  } finally {
    await Promise.all(
      [dev, standard].map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
    );
    await db.close();
  }
});
