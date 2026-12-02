import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
export const root =
  process.env.VERCEL === "1"
    ? process.cwd()
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
dotenv.config({ path: path.join(root, ".env"), quiet: true });
export function persistentBackendEnabled() {
  if (process.env.TALENTOR_PERSISTENT_BACKEND !== "true") return false;
  if (
    process.env.VERCEL === "1" &&
    process.env.TALENTOR_VERCEL_DAEMON_RUNTIME !== "true"
  )
    throw new Error(
      "The persistent Talentor backend cannot run in Vercel Functions; use the configured Vercel Daemon runtime.",
    );
  if (process.env.DATABASE_MODE !== "postgres")
    throw new Error("The persistent Talentor backend requires DATABASE_MODE=postgres.");
  if (Buffer.byteLength(process.env.TALENTOR_BACKEND_PROXY_TOKEN?.trim() ?? "") < 32)
    throw new Error("The persistent Talentor backend requires a proxy token of at least 32 characters.");
  return true;
}
export const agentServerEnabled = () =>
  process.env.TALENTOR_AGENT_SERVER === "true" && !persistentBackendEnabled();
export const config = {
  port: Number(process.env.PORT || 4100),
  mode: process.env.DATABASE_MODE || "embedded",
  dataDir: path.resolve(root, process.env.DATA_DIR || ".data"),
  provider: process.env.AI_PROVIDER || "disabled",
  model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
  maxCalls: Math.max(1, Math.min(3, Number(process.env.MAX_MODEL_CALLS) || 3)),
};
