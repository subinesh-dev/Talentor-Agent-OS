import assert from "node:assert/strict";
import { test } from "node:test";
import { generateMatchCriteria } from "../src/match-criteria.js";

test("automatic scorecards use only job context and treat title-only suggestions as preferred", async (t) => {
  const key = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "fixture-test-key";
  t.after(() => {
    if (key === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = key;
  });
  let modelInput: Record<string, unknown> = {};
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    modelInput = JSON.parse(JSON.parse(String(init.body)).contents[0].parts[0].text);
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({
      criteria: { mustHaves: ["Kubernetes"], niceToHaves: ["Terraform"] },
      focus: "",
      message: "Drafted the scorecard.",
    }) }] } }] });
  });
  const generated = await generateMatchCriteria({
    title: "Platform Engineer",
    description: "Kubernetes is required. Send questions to recruiter@example.test.",
    requirements: ["Kubernetes"],
    candidateName: "Do not include this field",
  });
  assert.deepEqual(generated.mustHaves, ["Kubernetes"]);
  assert.deepEqual(modelInput, {
    jobTitle: "Platform Engineer",
    description: "Kubernetes is required.",
    requirements: ["Kubernetes"],
  });
  const titleOnly = await generateMatchCriteria({ title: "Platform Engineer" });
  assert.deepEqual(titleOnly, { mustHaves: [], niceToHaves: ["Kubernetes", "Terraform"] });
});
