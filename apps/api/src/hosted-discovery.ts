export function hostedDiscoveryEnabled() {
  return process.argv.includes("--local-dev") && !process.env.VERCEL &&
    process.env.NODE_ENV !== "production" && process.env.DISCOVERY_EXECUTION === "langsmith";
}

export function hostedDiscoveryConfigured() {
  return hostedDiscoveryEnabled() && !!process.env.DISCOVERY_LANGSMITH_URL?.trim() &&
    !!process.env.LANGSMITH_API_KEY?.trim();
}

export async function runHostedDiscovery(input: Record<string, unknown>, graph: "job_discovery" | "job_post_drafting" = "job_discovery") {
  const key = process.env.LANGSMITH_API_KEY?.trim();
  const value = process.env.DISCOVERY_LANGSMITH_URL?.trim();
  if (!hostedDiscoveryConfigured() || !value || !key)
    throw Error("LangSmith Job Discovery needs a server URL and API key in the local backend.");

  const origin = URL.parse(value);
  if (!origin || origin.protocol !== "https:" || origin.username || origin.password ||
      origin.pathname !== "/" || origin.search || origin.hash ||
      !origin.hostname.endsWith(".langgraph.app"))
    throw Error("Set DISCOVERY_LANGSMITH_URL to the HTTPS LangSmith Agent Server origin.");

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
        config: { metadata: { talentor_environment: "development" } },
        on_completion: "delete",
        on_disconnect: "continue",
      }),
    });
  } catch {
    throw Error("The LangSmith Job Discovery server could not be reached.");
  }
  if (!response.ok) throw Error(`LangSmith Job Discovery returned HTTP ${response.status}.`);
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== "object" || !("result" in body))
    throw Error("LangSmith Job Discovery returned an invalid response.");
  return body.result;
}
