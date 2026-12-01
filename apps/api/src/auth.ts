import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import type { Database } from "./db.js";
import { agentServerEnabled, persistentBackendEnabled } from "./config.js";
export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + scryptSync(password, salt, 64).toString("hex");
}
export function verifyPassword(password: string, hash: string) {
  if (!hash.includes(":")) return false;
  const [salt, digest] = hash.split(":");
  return timingSafeEqual(
    Buffer.from(digest, "hex"),
    scryptSync(password, salt, 64),
  );
}
export const tokenHash = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export function requireRole(role: string, allowed: string[]) {
  if (!allowed.includes(role))
    throw Object.assign(new Error("Permission denied"), { status: 403 });
}
export function workspaceSignInRequired() {
  if (agentServerEnabled() || persistentBackendEnabled() || process.env.VERCEL_ENV === "production") return true;
  return process.env.NODE_ENV !== "production" && process.env.TALENTOR_LOCAL_REQUIRE_SIGN_IN === "true";
}
export function auth(db: Database) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const token = req.headers.cookie
      ?.split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith("talentor_session="))
      ?.slice(17);
    if (!token) return res.status(401).json({ error: "Please sign in" });
    const { rows } = await db.query(
      "SELECT u.id,u.name,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND (NOT $2::boolean OR (u.password_hash <> 'disabled' AND u.id NOT LIKE 'guest-%'))",
      [tokenHash(token), workspaceSignInRequired()],
    );
    if (!rows.length) return res.status(401).json({ error: "Session expired" });
    res.locals.user = rows[0];
    next();
  };
}
