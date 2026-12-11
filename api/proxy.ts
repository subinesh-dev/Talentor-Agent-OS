import { hostedApi } from "../apps/api/src/hosted.js";
import { backendMode } from "../apps/api/src/backend-mode.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";
// Same-origin API entry: either relay to a persistent backend or handle requests with external PostgreSQL.
// Persistent workers never run inside this request function.
export function backendProxyHeaders(
  requestHeaders: IncomingMessage["headers"],
  proxyToken = process.env.TALENTOR_BACKEND_PROXY_TOKEN,
) {
  const headers = new Headers();
  for (const name of ["content-type", "cookie", "origin", "sec-fetch-site", "accept"]) {
    const value = requestHeaders[name];
    if (typeof value === "string") headers.set(name, value);
  }
  if (proxyToken) headers.set("x-talentor-backend-token", proxyToken);
  return headers;
}

export default async function proxy(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  const json = (status: number, error: string) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error }));
  };
  const mode = backendMode();
  if (mode === "invalid") {
    return json(
      503,
      "Invalid backend selection. Set TALENTOR_BACKEND_MODE to instabox or vercel.",
    );
  }
  if (mode === "vercel") {
    const incoming = new URL(req.url || "", "https://proxy.invalid");
    const route = incoming.searchParams.get("route") || "";
    if (
      !/^[a-zA-Z0-9_.:/-]+$/.test(route) ||
      route.includes("//") ||
      route.split("/").some((p) => p === "." || p === "..")
    ) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Invalid API route" }));
      return;
    }
    incoming.searchParams.delete("route");
    req.url = "/api/" + route + (incoming.search ? incoming.search : "");
    await hostedApi(req, res);
    return;
  }
  let origin: URL;
  try {
    origin = new URL(process.env.TALENTOR_BACKEND_ORIGIN || "");
    if (
      origin.protocol !== "https:" ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash ||
      origin.username ||
      origin.password
    )
      throw Error();
  } catch {
    return json(
      503,
      "Instabox is selected but its backend origin is not configured. Set TALENTOR_BACKEND_ORIGIN to the persistent HTTPS backend origin in Vercel, then redeploy.",
    );
  }
  const incoming = new URL(req.url || "", "https://proxy.invalid");
  const route = incoming.searchParams.get("route") || "";
  if (
    !/^[a-zA-Z0-9_.:/-]+$/.test(route) ||
    route.includes("//") ||
    route.split("/").some((p) => p === "." || p === "..")
  )
    return json(400, "Invalid API route");
  incoming.searchParams.delete("route");
  const target = new URL("/api/" + route, origin);
  target.search = incoming.searchParams.toString();
  const proxyToken = process.env.TALENTOR_BACKEND_PROXY_TOKEN?.trim();
  if (!proxyToken || Buffer.byteLength(proxyToken) < 32)
    return json(503, "Backend proxy authentication is not configured.");
  const headers = backendProxyHeaders(req.headers, proxyToken);
  // The browser's actual origin is preserved for backend CSRF checks. Never retry a mutation.
  let body: Buffer | undefined;
  if (!["GET", "HEAD"].includes(req.method || "GET")) {
    if (req.body !== undefined)
      body = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(
            typeof req.body === "string" ? req.body : JSON.stringify(req.body),
          );
    else {
      const parts: Buffer[] = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (size > 4_000_000)
          return json(413, "Request too large. Resumes must be at most 3 MB.");
        parts.push(Buffer.from(part));
      }
      body = Buffer.concat(parts);
    }
    if (body.length > 4_000_000)
      return json(413, "Request too large. Resumes must be at most 3 MB.");
  }
  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: body as any,
      redirect: "error",
      signal: AbortSignal.timeout(25000),
    });
    // Buffer a bounded response so interruption cannot masquerade as an empty successful response.
    const acceptsGzip = String(req.headers["accept-encoding"] ?? "").split(",").some((entry) => {
      const [encoding, ...parameters] = entry.trim().toLowerCase().split(";");
      return encoding.trim() === "gzip" && !parameters.some((parameter) => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(parameter));
    });
    // Only the browser workspace bootstrap can use the higher decoded size limit.
    const compressWorkspace = route === "workspace" && acceptsGzip &&
      /^application\/json\b/i.test(upstream.headers.get("content-type") ?? "");
    const responseLimit = 4_000_000;
    const readLimit = compressWorkspace ? 12_000_000 : responseLimit;
    const tooLarge = "Response exceeds the proxy limit. Reduce the export size or use private backend access.";
    const parts: Uint8Array[] = [];
    let size = 0;
    if (upstream.body) {
      const reader = upstream.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > readLimit) {
          await reader.cancel();
          return json(413, tooLarge);
        }
        parts.push(value);
      }
    }
    // Fetch yields decoded bytes even when the upstream used Content-Encoding.
    const payload = Buffer.concat(parts);
    const compressed = compressWorkspace && payload.length > responseLimit;
    const output = compressed ? gzipSync(payload, { level: 6 }) : payload;
    if (output.length > responseLimit) return json(413, tooLarge);

    res.statusCode = upstream.status;
    for (const h of ["content-type", "content-disposition"]) {
      const value = upstream.headers.get(h);
      if (value) res.setHeader(h, value);
    }
    const cookies = upstream.headers.getSetCookie();
    if (cookies.length) res.setHeader("Set-Cookie", cookies);
    if (route === "workspace") res.setHeader("Vary", "Accept-Encoding");
    if (compressed) res.setHeader("Content-Encoding", "gzip");
    res.end(output);
  } catch {
    return json(
      502,
      "The recruitment backend is unavailable or timed out. The action may have reached the server; refresh its status before retrying.",
    );
  }
}
