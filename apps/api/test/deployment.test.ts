import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { openDb, migrate } from "../src/db.js";
import { seed } from "../src/seed.js";
import { importPublicBoard } from "../src/sources.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import proxy from "../../../api/proxy.js";
const originalFetch = globalThis.fetch;
async function serve(handler: any, fn: (url: string) => Promise<void>) {
  const server = createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn("http://127.0.0.1:" + (server.address() as any).port);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}
test("Vercel proxy returns actionable JSON for missing backend and invalid routes", async () => {
  const old = process.env.TALENTOR_BACKEND_ORIGIN;
  delete process.env.TALENTOR_BACKEND_ORIGIN;
  try {
    await serve(proxy, async (url) => {
      const r = await originalFetch(url + "?route=health");
      assert.equal(r.status, 503);
      assert.match((await r.json()).error, /TALENTOR_BACKEND_ORIGIN/);
    });
    process.env.TALENTOR_BACKEND_ORIGIN = "https://backend.example";
    await serve(proxy, async (url) => {
      const r = await originalFetch(url + "?route=..%2Fsecret");
      assert.equal(r.status, 400);
    });
  } finally {
    if (old === undefined) delete process.env.TALENTOR_BACKEND_ORIGIN;
    else process.env.TALENTOR_BACKEND_ORIGIN = old;
  }
});
test("proxy preserves login cookies, JSON body, query, origin and private CSV downloads; does not retry", async () => {
  process.env.TALENTOR_BACKEND_ORIGIN = "https://backend.example";
  let calls = 0;
  globalThis.fetch = (async (input: any, init: any) => {
    calls++;
    const u = new URL(input);
    assert.equal(u.origin, "https://backend.example");
    assert.equal(u.pathname, "/api/login");
    assert.equal(u.search, "?a=1");
    assert.equal(
      init.headers.get("origin"),
      "https://talentor-agent-os.vercel.app",
    );
    assert.equal(
      JSON.parse(Buffer.from(init.body).toString()).email,
      "synthetic@example.test",
    );
    return new Response('{"ok":true}', {
      headers: {
        "Content-Type": "application/json",
        "Set-Cookie":
          "talentor_session=synthetic; HttpOnly; Secure; SameSite=Strict",
      },
    });
  }) as any;
  try {
    await serve(proxy, async (url) => {
      const r = await originalFetch(url + "?route=login&a=1", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://talentor-agent-os.vercel.app",
        },
        body: JSON.stringify({ email: "synthetic@example.test" }),
      });
      assert.equal(r.status, 200);
      assert.match(r.headers.get("set-cookie")!, /HttpOnly/);
      assert.deepEqual(await r.json(), { ok: true });
    });
    assert.equal(calls, 1);
    globalThis.fetch = (async () => {
      calls++;
      throw Error("uncertain");
    }) as any;
    await serve(proxy, async (url) => {
      const r = await originalFetch(url + "?route=login", {
        method: "POST",
        body: "{}",
      });
      assert.equal(r.status, 502);
      assert.match((await r.json()).error, /may have reached/);
    });
    assert.equal(calls, 2);
    globalThis.fetch = (async (_input: any, init: any) => {
      assert.equal(init.headers.get("cookie"), "talentor_session=synthetic");
      return new Response("id,name\r\na,Example", {
        headers: {
          "Content-Type": "text/csv",
          "Content-Disposition": 'attachment; filename="Clients.csv"',
        },
      });
    }) as any;
    await serve(proxy, async (url) => {
      const r = await originalFetch(url + "?route=records/export/Clients", {
        headers: { Cookie: "talentor_session=synthetic" },
      });
      assert.match(r.headers.get("content-type")!, /csv/);
      assert.match(r.headers.get("content-disposition")!, /Clients/);
      assert.match(await r.text(), /Example/);
    });
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.TALENTOR_BACKEND_ORIGIN;
  }
});
test("direct imports from retired boards return 410 before a fetch or database write", async () => {
  const db = await openDb(true);
  await migrate(db);
  let fetches = 0;
  globalThis.fetch = async () => {
    fetches++;
    throw Error("Retired board fetch");
  };
  try {
    for (const provider of ["greenhouse", "lever", "ashby"] as const) {
      await assert.rejects(
        () => importPublicBoard(db, { provider, board: "example", companyName: "Example" }, "admin"),
        { status: 410 },
      );
    }
    assert.equal(fetches, 0);
    assert.equal((await db.query("SELECT id FROM records WHERE kind='job'")).rows.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await db.close();
  }
});
test("API denies untrusted origins and unauthenticated source imports; production cookie is secure", async () => {
  const db = await openDb(true);
  await migrate(db);
  await db.query(
    "INSERT INTO users(id,name,email,password_hash,role) VALUES('test-admin','Synthetic Admin','test@example.test',$1,'admin')",
    [hashPassword("Synthetic-password-123")],
  );
  const old = process.env.COOKIE_SECURE;
  process.env.COOKIE_SECURE = "true";
  try {
    await serve(createApp(db), async (url) => {
      assert.equal(
        (
          await originalFetch(url + "/api/sources/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
          })
        ).status,
        401,
      );
      assert.equal(
        (
          await originalFetch(url + "/api/login", {
            method: "POST",
            headers: {
              Origin: "https://untrusted.example",
              "Content-Type": "application/json",
            },
            body: "{}",
          })
        ).status,
        403,
      );
      const r = await originalFetch(url + "/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "test@example.test",
          password: "Synthetic-password-123",
        }),
      });
      assert.equal(r.status, 200);
      assert.match(r.headers.get("set-cookie")!, /Secure/);
      assert.match(r.headers.get("set-cookie")!, /SameSite=Strict/);
    });
  } finally {
    if (old === undefined) delete process.env.COOKIE_SECURE;
    else process.env.COOKIE_SECURE = old;
    await db.close();
  }
});
