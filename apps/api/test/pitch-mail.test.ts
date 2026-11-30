import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import express from "express";
import type { Database } from "../src/db.js";
import { pitchMailRoutes, pitchRecordLookup } from "../src/pitch-mail.js";

test("Pitch mail is private to the linked account and returns only exact sent recipients", async (t) => {
  const owner = "recruiter@example.com";
  const env = {
    TALENTOR_GMAIL_OWNER_EMAIL: owner,
    TALENTOR_GMAIL_OAUTH_JSON: JSON.stringify({ client_id: "test", client_secret: "test", refresh_token: "test" }),
    TALENTOR_HOSTED_DRIVE_SCOPE_ACTIVE_FOLDER: "false",
    TALENTOR_GMAIL_SEND_ENABLED: "false",
    GEMINI_API_KEY: "test-gemini-key",
  };
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const request = globalThis.fetch;
  const provider = t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "test-access" });

    if (url.hostname === "generativelanguage.googleapis.com") {
      const { contents } = JSON.parse(String(init?.body));
      const excerpts = JSON.parse(contents[0].parts[0].text);
      if (!Array.isArray(excerpts)) {
        assert.deepEqual(excerpts, { medium: "email", text: "I am open to a call.", instruction: "Draft a short reply." });
        return Response.json({ candidates: [{ content: { parts: [{ text: "Thanks. What time works for you?" }] } }] });
      }
      assert.deepEqual(excerpts, [
        { index: 0, text: "Please schedule a call with [email]." },
        { index: 1, text: "The role is still open." },
      ]);
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify([
        { index: 1, subject: "Vacancy still open" },
        { index: 0, subject: "Scheduling a call" },
      ]) }] } }] });
    }
    const id = url.pathname.split("/").at(-1);
    if (id === "profile") return Response.json({ emailAddress: owner });
    if (id === "send") {
      assert.equal(init?.method, "POST");
      const { raw, threadId } = JSON.parse(String(init?.body));
      const message = Buffer.from(raw, "base64url").toString("utf8");
      assert.match(message, /^To: alex@example\.com\r\n/);
      if (threadId) {
        assert.equal(threadId, "reply");
        assert.ok(message.includes("In-Reply-To: <reply@example.com>"));
        assert.ok(message.includes("References: <root@example.com>\r\n <reply@example.com>"));
        assert.ok(message.includes(`Subject: =?UTF-8?B?${Buffer.from("Re: Example subject").toString("base64")}?=`));
      } else {
        assert.ok(message.includes("Subject: =?UTF-8?B?VGVzdCBzdWJqZWN0?="));
      }
      assert.equal(Buffer.from(message.split("\r\n\r\n")[1], "base64").toString("utf8"), "Test draft");
      return Response.json({ id: "sent-test" });
    }
    if (id === "messages") {
      const query = url.searchParams.get("q") ?? "";
      if (query.includes(owner)) {
        assert.match(query, /-in:sent/);
        return Response.json({ messages: [{ id: "self" }, { id: "unrelated-sent" }] });
      }
      assert.equal(url.searchParams.get("pageToken"), "page-1");
      assert.doesNotMatch(query, /-in:sent/);
      assert.match(url.searchParams.get("q") ?? "", /to:"alex@example\.com"/);
      assert.match(url.searchParams.get("q") ?? "", /from:"alex@example\.com"/);
      return Response.json({ messages: [{ id: "exact" }, { id: "similar" }, { id: "reply" }], nextPageToken: "page-2" });
    }
    const text = "Hello,\n\nYou\u2019d receive the full message & punctuation here.";
    return Response.json({
      id,
      threadId: id,
      labelIds: id === "reply" ? ["SENT", "INBOX"] : ["SENT"],
      internalDate: "1800000000000",
      snippet: "Example",
      payload: {
        ...(id === "exact" ? { mimeType: "multipart/alternative", parts: [
          { mimeType: "text/plain", filename: "attachment.txt", body: { data: Buffer.from("Attachment").toString("base64url") } },
          { mimeType: "text/html", body: { data: Buffer.from("<p>HTML alternative</p>").toString("base64url") } },
          { mimeType: "text/plain", body: { data: Buffer.from(text).toString("base64url") } },
        ] } : {}),
        headers: [
        { name: "Subject", value: "Example subject" },
        { name: "Message-ID", value: `<${id}@example.com>` },
        { name: "References", value: "<root@example.com>" },
        ...(id === "self" || id === "unrelated-sent" ? [
          { name: "From", value: owner },
          { name: "To", value: id === "self" ? owner : "unrelated@example.com" },
        ] : [
          { name: id === "reply" ? "From" : "Cc", value: id === "similar" ? "another-alex@example.com" : '"Doe, Alex" <ALEX@example.com>' },
          { name: "To", value: owner },
        ]),
      ] },
    });
  });

  const db = {
    query: async (_statement: string, [id]: [string]) => ({
      rows: ["candidate-1", "self"].includes(id) ? [{ kind: "candidate", data: { email: id === "self" ? owner : "Alex@example.com" } }] : [],
    }),
  } as unknown as Database;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.user = { role: "recruiter", id: req.header("X-User-Id") ?? "recruiter-1", email: req.header("X-User-Email") };
    next();
  });
  pitchMailRoutes(app, pitchRecordLookup(db));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/pitch/contacts`;

  assert.equal((await request(`${base}/candidate-1/mail`, { headers: { "X-User-Email": "other@example.com" } })).status, 403);
  assert.equal((await request(`${base}/candidate-1/mail`, { headers: { "X-User-Email": owner, "X-User-Id": "guest-1" } })).status, 403);
  assert.equal((await request(`${base}/missing/mail`, { headers: { "X-User-Email": owner } })).status, 404);
  assert.equal((await request(`${base}/candidate-1/mail`, { method: "POST", headers: { "X-User-Email": owner } })).status, 403);
  assert.equal(provider.mock.callCount(), 0);

  const result = await request(`${base}/candidate-1/mail?cursor=page-1`, { headers: { "X-User-Email": owner } });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), {
    recipient: "alex@example.com",
    messages: [
      { id: "exact", threadId: "exact", direction: "sent", subject: "Example subject", body: { format: "plain", content: "Hello,\n\nYou\u2019d receive the full message & punctuation here." }, snippet: "Example", sentAt: 1800000000000 },
      { id: "reply", threadId: "reply", direction: "received", subject: "Example subject", snippet: "Example", sentAt: 1800000000000 },
    ],
    cursor: "page-2",
    canSend: false,
  });

  const self = await request(`${base}/self/mail`, { headers: { "X-User-Email": owner } });
  assert.equal(self.status, 200);
  assert.deepEqual((await self.json()).messages.map(({ id, direction }: { id: string; direction: string }) =>
    ({ id, direction })), [{ id: "self", direction: "sent" }]);

  process.env.TALENTOR_GMAIL_SEND_ENABLED = "true";
  const sendDraft = (recipient: string, replyToId?: string) => request(`${base}/candidate-1/mail`, {
    method: "POST",
    headers: { "X-User-Email": owner, "Content-Type": "application/json" },
    body: JSON.stringify({ recipient, subject: "Test subject", body: "Test draft", replyToId }),
  });
  const beforeSend = provider.mock.callCount();
  assert.equal((await sendDraft("old@example.com")).status, 409);
  assert.equal(provider.mock.callCount(), beforeSend);
  const sent = await sendDraft("alex@example.com");
  assert.equal(sent.status, 201);
  assert.deepEqual(await sent.json(), { sent: true });
  assert.equal(provider.mock.callCount(), beforeSend + 2);

  const rejectedReply = await sendDraft("alex@example.com", "similar");
  assert.equal(rejectedReply.status, 404);
  assert.equal(provider.mock.callCount(), beforeSend + 4);
  const sentReply = await sendDraft("alex@example.com", "reply");
  assert.equal(sentReply.status, 201);
  assert.equal(provider.mock.callCount(), beforeSend + 7);

  const loadSubjects = (email: string) => request(`${base}/candidate-1/mail/subjects`, {
    method: "POST",
    headers: { "X-User-Email": email, "Content-Type": "application/json" },
    body: JSON.stringify({ messages: [
      { id: "reply", text: "Please schedule a call with alex@example.com." },
      { id: "exact", text: "The role is still open." },
      { id: "private", text: "A confidential update." },
    ] }),
  });
  const beforeSubjects = provider.mock.callCount();
  assert.equal((await loadSubjects("other@example.com")).status, 403);
  assert.equal(provider.mock.callCount(), beforeSubjects);
  const firstSubjects = await loadSubjects(owner);
  assert.equal(firstSubjects.status, 200);
  const expected = { subjects: { reply: "Scheduling a call", exact: "Vacancy still open" } };
  assert.deepEqual(await firstSubjects.json(), expected);
  assert.deepEqual(await (await loadSubjects(owner)).json(), expected);
  assert.equal(provider.mock.callCount(), beforeSubjects + 1);

  const candidateDraft = (email: string, text: string) => request(`${base}/candidate-1/mail/draft`, {
    method: "POST",
    headers: { "X-User-Email": email, "Content-Type": "application/json" },
    body: JSON.stringify({ medium: "email", text, instruction: "Draft a short reply." }),
  });
  assert.equal((await candidateDraft("other@example.com", "I am open to a call.")).status, 403);
  assert.equal((await candidateDraft(owner, "Send my passport.")).status, 422);
  const drafted = await candidateDraft(owner, "I am open to a call.");
  assert.equal(drafted.status, 200);
  assert.deepEqual(await drafted.json(), { text: "Thanks. What time works for you?" });
  assert.equal(provider.mock.callCount(), beforeSubjects + 2);
});
