import { createServer } from "node:http";
import { Hono } from "hono";
import { createApp } from "./app.js";
import { agentDatabase } from "./agent-server-db.js";
import { hostedResumeIndex } from "./hosted-resumes.js";

let listener: Promise<URL> | undefined;

function backendOrigin() {
  return listener ??= (async () => {
    const database = await agentDatabase();
    const server = createServer(createApp(database, hostedResumeIndex(database)));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    server.unref();
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("API listener unavailable");
    return new URL("http://127.0.0.1:" + address.port);
  })().catch((error) => {
    listener = undefined;
    throw error;
  });
}

export const app = new Hono();
app.all("/api/*", async (context) => {
  const request = context.req.raw;
  const source = new URL(request.url);
  if (!source.pathname.startsWith("/api/") || source.pathname === "/api/cron/discovery") {
    return context.json({ error: "Route unavailable" }, 404);
  }
  const headers = new Headers();
  for (const name of ["accept", "content-type", "cookie", "origin", "sec-fetch-site"]) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  try {
    const target = await backendOrigin();
    target.pathname = source.pathname;
    target.search = source.search;
    const response = await fetch(target, {
      method: request.method,
      headers,
      ...(request.body ? { body: request.body, duplex: "half" as const } : {}),
      redirect: "manual",
      signal: request.signal,
    });
    const resultHeaders = new Headers(response.headers);
    for (const name of ["connection", "keep-alive", "transfer-encoding", "content-length"]) resultHeaders.delete(name);
    resultHeaders.set("Cache-Control", "no-store");
    return new Response(response.body, { status: response.status, headers: resultHeaders });
  } catch {
    return context.json({ error: "Talentor dev backend is unavailable" }, 503, { "Cache-Control": "no-store" });
  }
});
