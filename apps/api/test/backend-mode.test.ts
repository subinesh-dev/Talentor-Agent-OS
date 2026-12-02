import assert from "node:assert/strict";
import { test } from "node:test";
import { backendMode } from "../src/backend-mode.js";

test("backend mode selector chooses a backend and overrides legacy settings", () => {
  assert.equal(backendMode({ TALENTOR_BACKEND_MODE: "instabox" }), "instabox");
  assert.equal(
    backendMode({
      TALENTOR_BACKEND_MODE: "vercel",
      TALENTOR_BACKEND_ORIGIN: "https://agents.example.com",
    }),
    "vercel",
  );
  assert.equal(backendMode({ TALENTOR_BACKEND_MODE: "other" }), "invalid");
});

test("backend mode selector preserves legacy configuration when no selector is set", () => {
  assert.equal(
    backendMode({ TALENTOR_BACKEND_ORIGIN: "https://agents.example.com" }),
    "instabox",
  );
  assert.equal(backendMode({ TALENTOR_HOSTED_API: "true" }), "vercel");
  assert.equal(
    backendMode({
      TALENTOR_HOSTED_API: "true",
      TALENTOR_BACKEND_ORIGIN: "https://agents.example.com",
    }),
    "invalid",
  );
  assert.equal(backendMode({}), "unconfigured");
});
