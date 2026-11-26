import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { agentServerEnabled, config } from "./config.js";
import type { Database } from "./db.js";
export interface ResumeStorage {
  put(id: string, bytes: Buffer): Promise<void>;
  get(id: string): Promise<Buffer>;
}
export class LocalResumeStorage implements ResumeStorage {
  private folder = path.join(config.dataDir, "private-resumes");
  async put(id: string, bytes: Buffer) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid storage key");
    await mkdir(this.folder, { recursive: true });
    await writeFile(path.join(this.folder, id), bytes, {
      flag: "wx",
      mode: 0o600,
    });
  }
  async get(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid storage key");
    return readFile(path.join(this.folder, id));
  }
}
// Future Supabase adapter must implement the same contract using a PRIVATE bucket and service-side authorization. No public URLs.
export function validateUpload(file: { mimetype: string; buffer: Buffer }) {
  if (file.buffer.length > 3 * 1024 * 1024)
    throw Object.assign(new Error("Resume exceeds 3 MB"), { status: 400 });
  if (
    file.mimetype === "application/pdf" &&
    file.buffer.subarray(0, 5).toString() === "%PDF-"
  )
    return "pdf";
  if (
    file.mimetype === "text/plain" &&
    !file.buffer.includes(0) &&
    !file.buffer.toString("utf8").includes("\uFFFD")
  )
    return "txt";
  throw Object.assign(new Error("Upload a valid PDF or UTF-8 text resume"), {
    status: 400,
  });
}

export class PostgresResumeStorage implements ResumeStorage {
  constructor(private db: Database) {}
  async put(id: string, bytes: Buffer) {
    if (!/^[a-f0-9-]{36}$/.test(id) || bytes.length > 3 * 1024 * 1024)
      throw new Error("Invalid private resume");
    await this.db.query("INSERT INTO private_resumes(id,bytes) VALUES($1,$2)", [
      id,
      bytes,
    ]);
  }
  async get(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid storage key");
    const row = (
      await this.db.query("SELECT bytes FROM private_resumes WHERE id=$1", [id])
    ).rows[0];
    if (!row)
      throw Object.assign(new Error("Resume not found"), { status: 404 });
    return Buffer.from(row.bytes);
  }
}
export function resumeStorage(db: Database): ResumeStorage {
  if (process.env.RESUME_STORAGE === "postgres" || process.env.VERCEL === "1" || agentServerEnabled()) {
    if (db.mode !== "postgres" && (process.env.VERCEL === "1" || agentServerEnabled()))
      throw new Error("Hosted storage requires PostgreSQL");
    return new PostgresResumeStorage(db);
  }
  return new LocalResumeStorage();
}
