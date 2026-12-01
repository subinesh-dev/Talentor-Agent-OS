import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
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
const devWebPrefix = "/api/talentor-dev";
const devWebRoot = resolve(process.cwd(), "apps/web/dist");
app.use("/api/*", async (context, next) => {
  if (process.env.TALENTOR_AGENT_SERVER !== "true") return next();
  const expected = process.env.TALENTOR_BACKEND_PROXY_TOKEN?.trim();
  if (!expected || Buffer.byteLength(expected) < 32) {
    return context.json({ error: "Backend proxy authentication is not configured." }, 503);
  }
  const provided = context.req.header("x-talentor-backend-token") ?? "";
  const expectedBytes = Buffer.from(expected);
  const providedBytes = Buffer.from(provided);
  if (expectedBytes.length !== providedBytes.length ||
      !timingSafeEqual(expectedBytes, providedBytes)) {
    return context.json({ error: "Unauthorized" }, 401);
  }
  await next();
});
const assetTypes: Record<string, string> = {
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
  woff: "font/woff",
  woff2: "font/woff2",
};

function devWebEnabled() {
  return process.env.TALENTOR_AGENT_SERVER === "true" &&
    process.env.TALENTOR_IMMEDIATE_MATCH_DEV === "true" &&
    Boolean(process.env.TALENTOR_DEV_WEB_ORIGIN);
}

app.get(devWebPrefix, (context) => devWebEnabled()
  ? context.redirect(devWebPrefix + "/")
  : context.notFound());

app.get(devWebPrefix + "/*", async (context) => {
  if (!devWebEnabled()) return context.notFound();
  const asset = new URL(context.req.url).pathname.slice(devWebPrefix.length + 1);
  if (asset && asset !== "favicon.png" && !/^assets\/[a-zA-Z0-9_.-]+$/.test(asset)) {
    return context.notFound();
  }
  const contentType = asset ? assetTypes[asset.split(".").at(-1) ?? ""] : "text/html; charset=utf-8";
  if (!contentType) return context.notFound();
  try {
    const bytes = await readFile(resolve(devWebRoot, asset || "index.html"));
    return context.body(new Uint8Array(bytes), 200, {
      "Content-Type": contentType,
      "Cache-Control": asset.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "SAMEORIGIN",
      "Referrer-Policy": "same-origin",
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return context.notFound();
    return context.text("Talentor dev web is unavailable", 503);
  }
});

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
  const discoveryChat = source.pathname === "/api/discovery/chat" && /^(GET|POST)$/.test(request.method);
  const deadline = discoveryChat ? AbortSignal.timeout(20000) : null;
  try {
    const origin = backendOrigin();
    const target = new URL(await (deadline
      ? Promise.race([origin, new Promise<never>((_resolve, reject) => {
          deadline.addEventListener("abort", () => reject(deadline.reason), { once: true });
        })])
      : origin));
    target.pathname = source.pathname;
    target.search = source.search;
    const response = await fetch(target, {
      method: request.method,
      headers,
      ...(request.body ? { body: request.body, duplex: "half" as const } : {}),
      redirect: "manual",
      signal: deadline ? AbortSignal.any([request.signal, deadline]) : request.signal,
    });
    const resultHeaders = new Headers(response.headers);
    for (const name of ["connection", "keep-alive", "transfer-encoding", "content-length"]) resultHeaders.delete(name);
    resultHeaders.set("Cache-Control", "no-store");
    const body = discoveryChat ? await response.text() : response.body;
    return new Response(body, { status: response.status, headers: resultHeaders });
  } catch {
    if (deadline?.aborted) {
      return context.json({ error: "Job Discovery did not respond in time. Check search history before retrying." }, 504, { "Cache-Control": "no-store" });
    }
    return context.json({ error: "Talentor backend is unavailable" }, 503, { "Cache-Control": "no-store" });
  }
});


