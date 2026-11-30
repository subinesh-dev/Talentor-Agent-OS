import express, { type ErrorRequestHandler } from "express";
import { readFileSync } from "node:fs";
import { ZodError } from "zod";
import { pitchMailRoutes } from "./pitch-mail.js";

export function createLocalPitchMail(hosted: URL, credentialFile: string, mailboxOwner: string, allowSend: boolean) {
  const credentials = readFileSync(credentialFile, "utf8");
  process.env.TALENTOR_GMAIL_OAUTH_JSON = credentials;
  process.env.TALENTOR_GMAIL_OWNER_EMAIL = mailboxOwner;
  process.env.TALENTOR_GMAIL_SEND_ENABLED = String(allowSend);

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));
  function hostedRequest(path: string, cookie: string) {
    return fetch(new URL(path, hosted), {
      headers: { cookie },
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
  }

  app.use(async (req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    const usesGemini = /\/mail\/(subjects|draft)$/.test(req.path);
    if (req.method !== "GET" && !(req.method === "POST" && (allowSend || usesGemini))) {
      return res.status(405).json({ error: "This request is unavailable for Pitch mail." });
    }
    const host = req.headers.host;
    if (!host || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
      return res.status(403).json({ error: "Gmail is available only on this localhost dev page." });
    }
    if (req.method === "POST" && (req.headers.origin !== `http://${host}` || !req.is("application/json"))) {
      return res.status(403).json({ error: "Use the signed-in localhost Pitch page." });
    }
    const cookie = req.headers.cookie?.split(";").map((part) => part.trim())
      .find((part) => part.startsWith("talentor_session="));
    if (!cookie) return res.status(401).json({ error: "Please sign in to view Gmail history." });
    const account = await hostedRequest("/api/me", cookie);
    if (account.status === 401 || account.status === 403) {
      return res.status(401).json({ error: "Please sign in to view Gmail history." });
    }
    if (!account.ok) throw Object.assign(new Error("The dev backend could not verify this session."), { status: 502 });
    const user = await account.json();
    if (typeof user?.id !== "string" || typeof user?.email !== "string") {
      throw Object.assign(new Error("The dev backend returned an invalid session."), { status: 502 });
    }
    res.locals.user = user;
    res.locals.sessionCookie = cookie;
    next();
  });

  pitchMailRoutes(app, async (id, res) => {
    const response = await hostedRequest("/api/records/" + encodeURIComponent(id), res.locals.sessionCookie);
    if (response.status === 404) return undefined;
    if (!response.ok) throw Object.assign(new Error("The dev backend could not load this Pitch contact."), { status: 502 });
    const record = await response.json();
    return ["job", "candidate"].includes(record?.kind) && record.data ? record : undefined;
  });

  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof ZodError) {
      res.status(400).json({ error: "Invalid Pitch mail request." });
      return;
    }
    const status = Number(error.status);
    if ([400, 403, 404, 409, 422, 429, 502, 503].includes(status)) {
      res.status(status).json({ error: error.message });
      return;
    }
    res.status(502).json({ error: "Could not reach the Talentor dev backend. Try refreshing mail." });
  };
  app.use(handleError);
  return app;
}
