import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openDb, migrate } from "../src/db.js";
import { seed } from "../src/seed.js";
import {
  claim,
  createTask,
  tick,
  assertTransition,
  checkTool,
} from "../src/workflow.js";
import { ProviderError } from "../src/provider.js";
test("expired work recovers after disk close and reopen; live leases prevent duplicate claims", async () => {
  process.env.DEMO_PASSWORD = "Isolated-foundation-password";
  const dir = await mkdtemp(path.join(os.tmpdir(), "talentor-recovery-"));
  let db = await openDb(false, dir);
  try {
    await migrate(db);
    await seed(db);
    const id = await createTask(db, "Synthetic recovery check", "admin");
    const first = await claim(db);
    assert.equal(first.id, id);
    assert.equal(await claim(db), null);
    await db.query(
      "UPDATE tasks SET lease_until=now()-interval '1 second',model_calls=1 WHERE id=$1",
      [id],
    );
    await db.close();
    db = await openDb(false, dir);
    const second = await claim(db);
    assert.equal(second.id, id);
    assert.notEqual(second.lease_token, first.lease_token);
    assert.equal(second.model_calls, 1);
    assert.equal(second.attempts, 2);
    assert.equal(await claim(db), null);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
test("quota pauses tasks; temporary failures back off and stop at three attempts without fallback", async () => {
  const db = await openDb(true);
  await migrate(db);
  await seed(db);
  try {
    for (const code of ["quota", "temporary"] as const) {
      const id = await createTask(db, "Synthetic provider failure", "admin");
      await db.query(
        "UPDATE tasks SET agent_id='coordination',step=1 WHERE id=$1",
        [id],
      );
      let calls = 0;
      const provider = {
        name: "test",
        model: "synthetic",
        draftSynthetic: async () => {
          calls++;
          throw new ProviderError(code, "Simulated provider failure");
        },
      };
      await tick(db, provider);
      let t = (await db.query("SELECT * FROM tasks WHERE id=$1", [id])).rows[0];
      assert.equal(t.status, code === "quota" ? "blocked" : "queued");
      if (code === "temporary") {
        assert.ok(new Date(t.available_at) > new Date());
        for (let i = 0; i < 2; i++) {
          await db.query("UPDATE tasks SET available_at=now() WHERE id=$1", [
            id,
          ]);
          await tick(db, provider);
        }
        t = (await db.query("SELECT * FROM tasks WHERE id=$1", [id])).rows[0];
        assert.equal(t.status, "failed");
        assert.equal(calls, 3);
      } else assert.equal(calls, 1);
    }
  } finally {
    await db.close();
  }
});
test("task guards and agent tools deny unauthorized transitions and capabilities", () => {
  assert.throws(() => assertTransition("queued", "completed"));
  assert.throws(() => assertTransition("completed", "running"));
  assert.throws(() =>
    checkTool({ paused: false, tools: ["review_records"] }, "send_email"),
  );
  assert.throws(() =>
    checkTool({ paused: true, tools: ["review_records"] }, "review_records"),
  );
});
