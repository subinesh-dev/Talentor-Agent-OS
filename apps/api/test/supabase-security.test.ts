import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, migrate } from "../src/db.js";
test("backend tables have RLS and public Supabase roles cannot read or mutate private records", async () => {
  const db = await openDb(true);
  try {
    await db.query("CREATE ROLE anon");
    await db.query("CREATE ROLE authenticated");
    await db.query(
      "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated",
    );
    await migrate(db);
    const tables = (
      await db.query(
        "SELECT relname,relrowsecurity FROM pg_class JOIN pg_namespace ON pg_namespace.oid=pg_class.relnamespace WHERE nspname='public' AND relkind='r'",
      )
    ).rows;
    assert.ok(tables.length >= 23);
    assert.ok(tables.every((t) => t.relrowsecurity));
    for (const role of ["anon", "authenticated"]) {
      for (const table of [
        "users",
        "sessions",
        "records",
        "private_resumes",
        "search_people",
        "discovery_sources",
        "discovery_monitor",
        "discovery_proposals",
        "source_request_metrics",
        "source_request_tracking",
      ]) {
        const p = (
          await db.query(
            "SELECT has_table_privilege($1,$2,'SELECT') AS allowed",
            [role, "public." + table],
          )
        ).rows[0];
        assert.equal(p.allowed, false);
        await assert.rejects(
          db.transaction(async (tx) => {
            await tx.query("SET LOCAL ROLE " + role);
            await tx.query("SELECT * FROM public." + table);
          }),
          /permission denied/,
        );
      }
      await assert.rejects(
        db.transaction(async (tx) => {
          await tx.query("SET LOCAL ROLE " + role);
          await tx.query(
            "INSERT INTO records(id,kind,data) VALUES('unauthorized','client','{}')",
          );
        }),
        /permission denied/,
      );
    }
    await db.query(
      "INSERT INTO records(id,kind,data) VALUES('trusted-backend','client','{}')",
    );
    assert.equal(
      (await db.query("SELECT id FROM records WHERE id='trusted-backend'")).rows
        .length,
      1,
    );
  } finally {
    await db.close();
  }
});
