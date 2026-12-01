import { agentServerEnabled, persistentBackendEnabled } from "./config.js";
import type { Database } from "./db.js";

function localDevelopmentEnabled() {
  return process.argv.includes("--local-dev") && !process.env.VERCEL &&
    process.env.NODE_ENV !== "production";
}

function discoveryServerOrigin() {
  const value = process.env.DISCOVERY_LANGSMITH_URL?.trim();
  const origin = value ? URL.parse(value) : null;
  if (!origin || origin.protocol !== "https:" || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash ||
      (!agentServerEnabled() && !origin.hostname.endsWith(".langgraph.app"))) {
    return null;
  }
  return origin;
}

export function hostedDiscoveryEnabled() {
  return !persistentBackendEnabled() && process.env.DISCOVERY_EXECUTION === "langsmith" &&
    (localDevelopmentEnabled() || agentServerEnabled());
}

export function hostedDiscoveryConfigured() {
  return hostedDiscoveryEnabled() && discoveryServerOrigin() !== null &&
    !!process.env.LANGSMITH_API_KEY?.trim();
}

export async function runHostedDiscovery(
  input: Record<string, unknown>,
  graph: "job_discovery" | "job_post_drafting" = "job_discovery",
  db?: Database,
) {
  if (persistentBackendEnabled()) {
    if (graph === "job_discovery") {
      const { buildJobDiscoveryGraph } = await import("./job-discovery-graph.js");
      return (await buildJobDiscoveryGraph(db).invoke({ request: input })).result;
    }
    const { buildJobPostDraftingGraph } = await import("./job-post-drafting-graph.js");
    if (!db) throw Error("The local job-post drafting graph requires the persistent database connection.");
    return (await buildJobPostDraftingGraph(db).invoke({ request: input })).result;
  }
  const key = process.env.LANGSMITH_API_KEY?.trim();
  const origin = discoveryServerOrigin();
  if (!hostedDiscoveryEnabled())
    throw Error("Agent Server Job Discovery is not enabled for this runtime.");
  if (!origin || !key)
    throw Error("Agent Server Job Discovery needs an HTTPS server URL and API key.");

  let response: Response;
  try {
    response = await fetch(new URL("/runs/wait", origin), {
      method: "POST",
      headers: { "x-api-key": key, "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(65000),
      body: JSON.stringify({
        assistant_id: graph,
        input: { request: input },
        config: { metadata: { talentor_environment: agentServerEnabled() ? "production" : "development" } },
        on_completion: "delete",
        on_disconnect: "continue",
      }),
    });
  } catch {
    throw Error("The configured Agent Server could not be reached.");
  }
  if (!response.ok) throw Error(`Agent Server Job Discovery returned HTTP ${response.status}.`);
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== "object" || !("result" in body))
    throw Error("The Agent Server returned an invalid discovery response.");
  return body.result;
}
