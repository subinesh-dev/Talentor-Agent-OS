export type DiscoveryTrace = (kind: string, payload: unknown) => Promise<void>;
// Logs deliberately omit credentials and truncate public response previews.
export function redactDiscovery(value: unknown, depth = 0): any {
  if (depth > 7) return "[nested content omitted]";
  if (typeof value === "string") {
    let text = value;
    for (const [name, secret] of Object.entries(process.env))
      if (
        /KEY|TOKEN|SECRET|PASSWORD|DATABASE_URL/i.test(name) &&
        secret &&
        secret.length >= 8
      )
        text = text.split(secret).join("[redacted]");
    return text
      .replace(/(?:AIza[\w-]{20,}|mk_live_[\w-]+)/g, "[redacted]")
      .slice(0, 1600);
  }
  if (Array.isArray(value))
    return value.slice(0, 3).map((x) => redactDiscovery(x, depth + 1));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 45)
        .map(([key, v]) => [
          key,
          /authorization|cookie|password|secret|api.?key|access.?token/i.test(
            key,
          )
            ? "[redacted]"
            : redactDiscovery(v, depth + 1),
        ]),
    );
  return value;
}
export function tracedDiscoveryFetch(trace?: DiscoveryTrace): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    for (const key of [...url.searchParams.keys()])
      if (/key|token|secret/i.test(key))
        url.searchParams.set(key, "[redacted]");
    if (url.hostname === "jooble.org") url.pathname = "/api/[redacted]";
    let body: unknown;
    try {
      body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    } catch {
      body = "[non-JSON body omitted]";
    }
    await trace?.("request", {
      method: init?.method || "GET",
      url: url.toString(),
      body: redactDiscovery(body),
    });
    const started = Date.now();
    let response: Response;
    try {
      response = await globalThis.fetch(input, init);
    } catch {
      await trace?.("error", {
        message: "Connection interrupted or timed out",
        durationMs: Date.now() - started,
      });
      throw new Error("Provider connection interrupted");
    }
    // Never log a raw error page: providers can reflect keys in diagnostics.
    let preview: unknown = response.ok
      ? "[response preview unavailable]"
      : "[error body omitted]";
    if (response.ok && trace) {
      try {
        preview = redactDiscovery(await response.clone().json());
      } catch {}
    }
    await trace?.("response", {
      httpStatus: response.status,
      durationMs: Date.now() - started,
      preview,
      previewOnly: true,
    });
    return response;
  };
}
