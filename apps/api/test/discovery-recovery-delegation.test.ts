import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { test } from "node:test";
import recovery from "../../../api/discovery-recovery.js";

function responseCapture() {
  let body = "";
  const headers: Record<string, string> = {};
  const response = {
    statusCode: 0,
    setHeader(name: string, value: string) {
      headers[name] = value;
      return this;
    },
    end(value = "") {
      body = value;
      return this;
    },
  };
  return {
    response: response as unknown as ServerResponse,
    status: () => response.statusCode,
    body: () => JSON.parse(body) as Record<string, unknown>,
  };
}

test("Vercel recovery delegates to the persistent backend and rejects non-GET requests", async (t) => {
  const previous = {
    backendOrigin: process.env.TALENTOR_BACKEND_ORIGIN,
    hostedApi: process.env.TALENTOR_HOSTED_API,
    backendMode: process.env.TALENTOR_BACKEND_MODE,
  };
  t.after(() => {
    if (previous.backendOrigin === undefined) delete process.env.TALENTOR_BACKEND_ORIGIN;
    else process.env.TALENTOR_BACKEND_ORIGIN = previous.backendOrigin;
    if (previous.hostedApi === undefined) delete process.env.TALENTOR_HOSTED_API;
    else process.env.TALENTOR_HOSTED_API = previous.hostedApi;
    if (previous.backendMode === undefined) delete process.env.TALENTOR_BACKEND_MODE;
    else process.env.TALENTOR_BACKEND_MODE = previous.backendMode;
  });
  process.env.TALENTOR_BACKEND_ORIGIN = "https://agents.example.com";
  delete process.env.TALENTOR_HOSTED_API;
  delete process.env.TALENTOR_BACKEND_MODE;

  const getResponse = responseCapture();
  await recovery({ method: "GET", headers: {} } as IncomingMessage, getResponse.response);
  assert.equal(getResponse.status(), 200);
  assert.deepEqual(getResponse.body(), { delegated: "persistent_backend" });

  const postResponse = responseCapture();
  await recovery({ method: "POST", headers: {} } as IncomingMessage, postResponse.response);
  assert.equal(postResponse.status(), 405);
  assert.deepEqual(postResponse.body(), { error: "Method not allowed" });
});
