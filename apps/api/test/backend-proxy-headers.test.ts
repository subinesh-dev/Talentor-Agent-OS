import assert from "node:assert/strict";
import { test } from "node:test";
import { backendProxyHeaders } from "../../../api/proxy.js";

test("Vercel forwards browser session headers and adds its server-only backend token", () => {
  const headers = backendProxyHeaders({
    accept: "application/json",
    cookie: "talentor_session=synthetic-session",
    origin: "https://talentor-agent-os.vercel.app",
    "content-type": "application/json",
    "sec-fetch-site": "same-origin",
  }, "synthetic-proxy-token");
  assert.equal(headers.get("cookie"), "talentor_session=synthetic-session");
  assert.equal(headers.get("origin"), "https://talentor-agent-os.vercel.app");
  assert.equal(headers.get("x-talentor-backend-token"), "synthetic-proxy-token");
  assert.equal(headers.has("authorization"), false);
});
