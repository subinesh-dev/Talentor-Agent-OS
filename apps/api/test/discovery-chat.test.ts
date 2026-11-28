import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { once } from "node:events";
import { openDb, migrate } from "../src/db.js";
import {
  discoveryChatTick,
  enqueueDiscoveryChat,
  discoveryChatRoutes,
} from "../src/discovery-chat.js";
import {
  planDiscovery,
  validateSearchMessage,
  validateSearchPlan,
  type Planner,
} from "../src/discovery-planner.js";
import {
  redactDiscovery,
  tracedDiscoveryFetch,
} from "../src/discovery-transport.js";
const user = { id: "synthetic-recruiter", role: "recruiter" };
const search = {
  provider: "mindcase",
  keyword: "accounting",
  location: "Singapore",
  maxJobs: 3,
  companyDomain: "",
  searchId: "",
  windowDays: 30,
};
const plan = {
  reply: "I’ll search for up to 3 accounting jobs in Singapore using Mindcase.",
  clarification: false,
  searches: [search],
};
const planner: Planner = async () => ({
  plan: plan as any,
  inputTokens: 20,
  outputTokens: 30,
});
const row = (id: number) => ({
  jobId: String(id),
  jobUrl: `https://www.linkedin.com/jobs/view/${id}/`,
  jobTitle: "Synthetic Accountant",
  companyName: "Synthetic Company",
  country: "Singapore",
  description: "Apply to careers@example.com",
  recruiterName: "Synthetic Recruiter",
  recruiterUrl: "https://www.linkedin.com/in/synthetic/",
});
async function setup() {
  const db = await openDb(true);
  await migrate(db);
  return db;
}
const enqueue = (db: any, message = "Find 3 accounting jobs in Singapore") =>
  enqueueDiscoveryChat(db, { message, clientKey: randomUUID() }, user);
async function mocked(fn: () => Promise<void>) {
  const original = globalThis.fetch;
  const keys = [
    "MINDCASE_API_KEY",
    "MINDCASE_JOB_SEARCH_ENABLED",
    "GEMINI_API_KEY",
    "JSEARCH_API_KEY",
  ] as const;
  const previous = keys.map((k) => process.env[k]);
  process.env.MINDCASE_API_KEY = "synthetic-mindcase-secret";
  process.env.MINDCASE_JOB_SEARCH_ENABLED = "true";
  process.env.GEMINI_API_KEY = "synthetic-gemini-secret";
  process.env.JSEARCH_API_KEY = "synthetic-jsearch-secret";
  try {
    await fn();
  } finally {
    globalThis.fetch = original;
    keys.forEach((k, i) => {
      if (previous[i] === undefined) delete process.env[k];
      else process.env[k] = previous[i];
    });
  }
}
test("search plan rejects excessive counts, unknown tools, wrong provider, unsupported locations and invented employer IDs", async () =>
  mocked(async () => {
    assert.equal(
      validateSearchPlan(plan, "Find 3 accounting jobs").searches.length,
      1,
    );
    assert.throws(
      () => validateSearchPlan(plan, "Find 1 accounting job"),
      /count/,
    );
    assert.throws(
      () => validateSearchPlan(plan, "Find 3 accounting jobs using Lever"),
      /provider you requested/,
    );
    assert.throws(
      () =>
        validateSearchPlan(
          { ...plan, searches: [{ ...search, location: "London" }] },
          "Find 3 accounting jobs",
        ),
      /Singapore/,
    );
    assert.throws(() =>
      validateSearchPlan(
        {
          ...plan,
          searches: [{ ...search, endpoint: "https://evil.invalid" }],
        },
        "Find 3 accounting jobs",
      ),
    );
    assert.throws(
      () =>
        validateSearchPlan(
          {
            ...plan,
            searches: [{ ...search, companyDomain: "invented.example" }],
          },
          "Find 3 accounting jobs",
        ),
      /supplied/,
    );
    assert.throws(
      () => validateSearchMessage("My resume contains candidate@example.com"),
      /Remove contact details|public job-search instructions/,
    );
  }));
test("Gemini structured plan drives the real provider adapter and persists jobs, usage and request/response consoles", async () =>
  mocked(async () => {
    const db = await setup();
    try {
      const { id } = await enqueue(db);
      let google = 0,
        mindcase = 0;
      globalThis.fetch = async (url, init) => {
        if (String(url).includes("googleapis.com")) {
          google++;
          const body = JSON.parse(String(init?.body));
          assert.equal(
            body.generationConfig.responseMimeType,
            "application/json",
          );
          return Response.json({
            candidates: [
              { content: { parts: [{ text: JSON.stringify(plan) }] } },
            ],
            usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 30 },
          });
        }
        mindcase++;
        const body = JSON.parse(String(init?.body));
        assert.deepEqual(body.params, {
          jobTitles: "accounting",
          locations: "Singapore",
          maxResults: 3,
          postedLimit: "month",
        });
        return Response.json({
          job_id: "remote-123",
          status: "completed",
          data: [row(1), row(2), row(3)],
        });
      };
      await discoveryChatTick(db);
      const run = (
        await db.query("SELECT * FROM discovery_chat_runs WHERE id=$1", [id])
      ).rows[0];
      assert.equal(run.status, "completed");
      assert.equal(run.model_calls, 1);
      assert.match(run.reply, /3 new jobs/);
      assert.equal(google, 1);
      assert.equal(mindcase, 1);
      assert.equal(
        (await db.query("SELECT * FROM discovery_proposals")).rows.length,
        3,
      );
      assert.equal((await db.query("SELECT * FROM records")).rows.length, 0);
      const events = (await db.query("SELECT * FROM discovery_chat_events"))
        .rows;
      assert.ok(
        events.some((e) => e.provider === "gemini" && e.kind === "request"),
      );
      assert.ok(
        events.some((e) => e.provider === "mindcase" && e.kind === "response"),
      );
      assert.ok(!JSON.stringify(events).includes("synthetic-mindcase-secret"));
      assert.ok(!JSON.stringify(events).includes("synthetic-gemini-secret"));
      assert.equal(
        (await db.query("SELECT input_tokens FROM usage")).rows[0].input_tokens,
        20,
      );
    } finally {
      await db.close();
    }
  }));
test("pending Mindcase searches survive database restart and resume without another plan or paid POST", async () =>
  mocked(async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "talentor-chat-test-"));
    let db = await openDb(false, folder);
    await migrate(db);
    let posts = 0,
      gets = 0,
      plans = 0;
    try {
      const { id } = await enqueue(db);
      globalThis.fetch = async (_url, init) => {
        if (init?.method === "POST") {
          posts++;
          return Response.json({ job_id: "pending-run", status: "running" });
        }
        gets++;
        return Response.json({
          job_id: "pending-run",
          status: "completed",
          data: [row(9)],
        });
      };
      const p: Planner = async () => {
        plans++;
        return planner("", null, async () => {});
      };
      await discoveryChatTick(db, p);
      assert.equal(
        (await db.query("SELECT status FROM discovery_chat_runs")).rows[0]
          .status,
        "waiting",
      );
      await db.close();
      db = await openDb(false, folder);
      await migrate(db);
      await db.query("UPDATE discovery_chat_runs SET next_run_at=now()");
      await discoveryChatTick(db, p);
      assert.equal(posts, 1);
      assert.equal(gets, 1);
      assert.equal(plans, 1);
      assert.equal(
        (
          await db.query("SELECT status FROM discovery_chat_runs WHERE id=$1", [
            id,
          ])
        ).rows[0].status,
        "completed",
      );
    } finally {
      await db.close();
      if (
        path.resolve(folder).startsWith(path.resolve(os.tmpdir()) + path.sep) &&
        path.basename(folder).startsWith("talentor-chat-test-")
      )
        await rm(folder, { recursive: true, force: true });
    }
  }));
test("duplicate submissions are idempotent, one active run is enforced, and live leases prevent duplicate execution", async () =>
  mocked(async () => {
    const db = await setup();
    try {
      const input = {
        message: "Find 3 accounting jobs",
        clientKey: randomUUID(),
      };
      const a = await enqueueDiscoveryChat(db, input, user);
      assert.equal((await enqueueDiscoveryChat(db, input, user)).id, a.id);
      await assert.rejects(enqueue(db), /already running/);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let planning = 0;
      const p: Planner = async () => {
        planning++;
        await gate;
        return {
          plan: {
            reply: "Which job field should I search?",
            clarification: true,
            searches: [],
          },
        };
      };
      const first = discoveryChatTick(db, p);
      while (!planning) await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(await discoveryChatTick(db, p), false);
      release();
      await first;
      assert.equal(planning, 1);
    } finally {
      await db.close();
    }
  }));
test("Gemini quota failures and malformed plans do not send job API requests", async () =>
  mocked(async () => {
    const db = await setup();
    try {
      await enqueue(db);
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        return new Response("secret reflected error body", { status: 429 });
      };
      await discoveryChatTick(db);
      assert.equal(calls, 1);
      const run = (
        await db.query("SELECT status,reply FROM discovery_chat_runs")
      ).rows[0];
      assert.equal(run.status, "failed");
      assert.match(run.reply, /quota/);
      assert.equal(
        (await db.query("SELECT * FROM discovery_sources")).rows.length,
        0,
      );
    } finally {
      await db.close();
    }
  }));
test("a recovered non-idempotent provider request is not sent twice", async () =>
  mocked(async () => {
    const db = await setup();
    try {
      const { id } = await enqueue(db);
      const source = randomUUID(),
        request = randomUUID();
      const jp = { ...plan, searches: [{ ...search, provider: "lever", board: "synthetic" }] };
      await db.query(
        "UPDATE discovery_chat_runs SET plan=$2,status='running' WHERE id=$1",
        [id, JSON.stringify(jp)],
      );
      await db.query(
        "INSERT INTO discovery_sources(id,provider,board,company_name) VALUES($1,'lever','synthetic','Synthetic')",
        [source],
      );
      await db.query(
        "INSERT INTO discovery_chat_requests(id,run_id,position,provider,source_id,status) VALUES($1,$2,0,'lever',$3,'running')",
        [request, id, source],
      );
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        throw Error("should not call");
      };
      await discoveryChatTick(db, planner);
      assert.equal(calls, 0);
      assert.equal(
        (await db.query("SELECT status FROM discovery_chat_runs")).rows[0]
          .status,
        "failed",
      );
    } finally {
      await db.close();
    }
  }));
test("API consoles redact credentials in URLs, JSON fields and reflected provider content", async () =>
  mocked(async () => {
    const logs: any[] = [];
    globalThis.fetch = async () =>
      Response.json({
        data: [{ description: "synthetic-mindcase-secret" }],
        token: "synthetic-gemini-secret",
      });
    await tracedDiscoveryFetch(async (k, v) => {
      logs.push([k, v]);
    })("https://serpapi.com/search.json?api_key=synthetic-mindcase-secret", {
      method: "POST",
      headers: { Authorization: "Bearer synthetic-mindcase-secret" },
      body: JSON.stringify({
        apiKey: "synthetic-mindcase-secret",
        query: "accounting",
      }),
    });
    const text = JSON.stringify(logs);
    assert.ok(!text.includes("synthetic-mindcase-secret"));
    assert.ok(!text.includes("synthetic-gemini-secret"));
    assert.ok(text.includes("accounting"));
    assert.equal(
      redactDiscovery({ password: "hidden" }).password,
      "[redacted]",
    );
  }));
test("chat endpoints enforce recruiter roles, owner-only logs, and cancellation", async () =>
  mocked(async () => {
    const db = await setup();
    const { id } = await enqueue(db);
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      res.locals.user = {
        id: req.headers["x-user"] || user.id,
        role: req.headers["x-role"] || "recruiter",
      };
      next();
    });
    discoveryChatRoutes(app, db);
    app.use((e: any, _q: any, res: any, _n: any) =>
      res.status(e.status || 500).json({ error: e.message }),
    );
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as any).port}/api/discovery/chat`;
    try {
      assert.equal(
        (await fetch(base, { headers: { "x-role": "client" } })).status,
        403,
      );
      assert.equal(
        (
          await fetch(`${base}/${id}/events`, {
            headers: { "x-user": "other-recruiter" },
          })
        ).status,
        404,
      );
      await db.query(
        "INSERT INTO discovery_chat_events(run_id,provider,kind,payload) VALUES($1,'system','progress','{}')",
        [id],
      );
      const eventResponse = await fetch(`${base}/${id}/events`);
      assert.equal(eventResponse.status, 200);
      assert.equal(((await eventResponse.json()) as any).events.length, 1);
      assert.equal(
        (await fetch(`${base}/${id}/cancel`, { method: "POST" })).status,
        200,
      );
      assert.equal(await discoveryChatTick(db, planner), false);
      assert.equal(
        (await db.query("SELECT status FROM discovery_chat_runs")).rows[0]
          .status,
        "cancelled",
      );
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await db.close();
    }
  }));

test("repeated employer-board searches use unique internal sources and preserve the requested board", async () => mocked(async () => {
  const db = await setup();
  try {
    const boardPlan = { ...plan, searches: [{ ...search, source: "greenhouse", board: "synthetic", keyword: "jobs", maxJobs: 1 }] };
    const boardPlanner: Planner = async () => ({ plan: boardPlan as any });
    let calls = 0;
    const fetcher = async (input: any) => {
      assert.equal(input.mindcaseRun.source, "greenhouse");
      assert.equal(input.mindcaseRun.board, "synthetic");
      calls++;
      return { proposals: [], examined: 0, skipped: 0, invalid: 0 } as any;
    };
    for (let i = 0; i < 2; i++) {
      await enqueue(db, "Find 1 job in Singapore using Mindcase on Greenhouse board synthetic");
      await discoveryChatTick(db, boardPlanner, fetcher);
    }
    assert.equal(calls, 2);
    const sources = (await db.query("SELECT board FROM discovery_sources")).rows;
    assert.equal(new Set(sources.map((s: any) => s.board)).size, 2);
    assert.ok(sources.every((s: any) => s.board.startsWith("chat-")));
    assert.ok((await db.query("SELECT status FROM discovery_chat_runs")).rows.every((r: any) => r.status === "completed"));
  } finally { await db.close(); }
}));


test("dev Job Discovery returns a clear error and leaves the queue empty when no source is ready", async t => {
  for (const [key, value] of Object.entries({
    TALENTOR_AGENT_SERVER: "true",
    TALENTOR_IMMEDIATE_MATCH_DEV: "true",
    MINDCASE_JOB_SEARCH_ENABLED: "false",
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const db = await setup();
  t.after(() => db.close());
  await assert.rejects(enqueue(db), { status: 503, message: /no ready source/ });
  assert.equal((await db.query("SELECT count(*)::int AS count FROM discovery_chat_runs")).rows[0].count, 0);
});
