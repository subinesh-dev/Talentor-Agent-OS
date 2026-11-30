import { createHash, randomUUID } from "node:crypto";
import type { Database } from "./db.js";
import type { RunnableConfig } from "@langchain/core/runnables";
import { discoveryOfficePhase } from "./discovery-spans.js";
import { activeHostedDriveFolder, activeHostedResumeHashes, hostedResumeInScope } from "./hosted-drive-scope.js";
import type { ResumeIndexController } from "./app.js";
import { extractPdf, loadEmbedder, resumeChunks, runMatchEvidenceAgent, saveResumeVectors } from "./resume-index.js";

export async function initializeHostedResumeIndex(db: Database) {
  await db.transaction(async (tx) => {
    if (db.mode === "postgres") {
      await tx.query("SELECT pg_advisory_xact_lock(724036)");
      await tx.query("CREATE EXTENSION IF NOT EXISTS vector");
    }
    await tx.query([
      "CREATE TABLE IF NOT EXISTS indexed_resume (hash text PRIMARY KEY, file_name text NOT NULL, model text NOT NULL, candidate_name text, title text, email text, skills text, indexed_at timestamptz NOT NULL DEFAULT now());",
      "CREATE TABLE IF NOT EXISTS resume_chunk (resume_hash text NOT NULL REFERENCES indexed_resume(hash) ON DELETE CASCADE, ordinal int NOT NULL, page int NOT NULL, body text NOT NULL, embedding vector(384) NOT NULL, PRIMARY KEY (resume_hash, ordinal));",
      "CREATE INDEX IF NOT EXISTS resume_chunk_text_idx ON resume_chunk USING gin (to_tsvector('english', body));",
      "CREATE TABLE IF NOT EXISTS hosted_resume_ingest (resume_id text PRIMARY KEY REFERENCES private_resumes(id), resume_hash text UNIQUE, state text NOT NULL CHECK (state IN ('processing','indexed','unreadable')), lease_token text, lease_until timestamptz);",
      ...(db.mode === "postgres" ? [
        "ALTER TABLE indexed_resume ENABLE ROW LEVEL SECURITY;",
        "ALTER TABLE resume_chunk ENABLE ROW LEVEL SECURITY;",
        "ALTER TABLE hosted_resume_ingest ENABLE ROW LEVEL SECURITY;",
        "REVOKE ALL ON TABLE indexed_resume, resume_chunk, hosted_resume_ingest FROM PUBLIC, anon, authenticated;",
      ] : []),
    ].join("\n"));
  });
}

export async function indexHostedResume(db: Database, config?: RunnableConfig) {
  const lease = randomUUID();
  const resume = await db.transaction(async (tx) => {
    const { rows } = await tx.query<{
      id: string; bytes: Buffer; filename: string | null; type: string; name: string | null;
    }>([
      "SELECT p.id, p.bytes, r.data->>'filename' AS filename, r.data->>'type' AS type, c.data->>'name' AS name",
      "FROM private_resumes p JOIN records r ON r.id=p.id AND r.kind='resume'",
      "JOIN records c ON c.id=r.data->>'candidateId' AND c.kind='candidate' AND (c.data->>'consent'='true' OR EXISTS (SELECT 1 FROM hosted_drive_import d WHERE d.candidate_id=c.id AND d.resume_id=p.id))",
      "LEFT JOIN hosted_resume_ingest s ON s.resume_id=p.id",
      "WHERE (s.resume_id IS NULL OR (s.state='processing' AND (s.lease_until IS NULL OR s.lease_until<now()))) AND " + hostedResumeInScope("$2"),
      "ORDER BY COALESCE(r.data->>'sourceDriveFolderId'=$1::text,false) DESC, p.created_at, p.id LIMIT 1 FOR UPDATE OF p SKIP LOCKED",
    ].join(" "), [process.env.TALENTOR_HOSTED_DRIVE_PRIORITY_FOLDER_ID || null, activeHostedDriveFolder()]);
    const row = rows[0];
    if (row) {
      await tx.query([
        "INSERT INTO hosted_resume_ingest(resume_id,state,lease_token,lease_until)",
        "VALUES($1,'processing',$2,now()+interval '10 minutes')",
        "ON CONFLICT(resume_id) DO UPDATE SET lease_token=$2,lease_until=now()+interval '10 minutes'",
      ].join(" "), [row.id, lease]);
    }
    return row;
  });
  if (!resume) return "idle";
  return discoveryOfficePhase("office_intake_resume", async (): Promise<"indexed" | "unreadable"> => {
    let chunks: ReturnType<typeof resumeChunks>;
    try {
      chunks = resume.type === "pdf"
        ? (await extractPdf(Buffer.from(resume.bytes))).chunks
        : resumeChunks([{ num: 1, text: Buffer.from(resume.bytes).toString("utf8") }]);
      if (!chunks.some(({ text }) => text.trim())) throw new Error("Missing text");
    } catch {
      await db.query("UPDATE hosted_resume_ingest SET state='unreadable',lease_token=NULL,lease_until=NULL WHERE resume_id=$1 AND lease_token=$2", [resume.id, lease]);
      return "unreadable";
    }
    const hash = createHash("sha256").update(resume.id).digest("hex");
    let stage = "model loading";
    try {
      const embed = await loadEmbedder();
      stage = "vector generation or storage";
      await saveResumeVectors(db, hash, resume.filename || "Resume", chunks, embed, {
        candidateName: resume.name || undefined,
      });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      const hint = typeof code === "string" && /^[A-Z0-9_]{3,36}$/.test(code) ? " (" + code + ")" : "";
      await db.query("UPDATE hosted_resume_ingest SET lease_token=NULL,lease_until=now()+interval '1 minute' WHERE resume_id=$1 AND lease_token=$2", [resume.id, lease]);
      throw new Error("The hosted embedding step failed during " + stage + hint + ".");
    }
    await db.query("UPDATE hosted_resume_ingest SET state='indexed',resume_hash=$3,lease_token=NULL,lease_until=NULL WHERE resume_id=$1 AND lease_token=$2", [resume.id, lease, hash]);
    return "indexed";
  }, config, result => result);
}

export async function readHostedResumeStatus(db: Database) {
  const { rows } = await db.query<{ indexed: number; chunks: number; failed: number; pending: number }>([
    "WITH eligible AS (SELECT s.state,s.resume_hash FROM private_resumes p JOIN records r ON r.id=p.id AND r.kind='resume'",
    "JOIN records c ON c.id=r.data->>'candidateId' AND c.kind='candidate' AND (c.data->>'consent'='true' OR EXISTS (SELECT 1 FROM hosted_drive_import d WHERE d.candidate_id=c.id AND d.resume_id=p.id))",
    "LEFT JOIN hosted_resume_ingest s ON s.resume_id=p.id WHERE " + hostedResumeInScope("$1") + ")",
    "SELECT count(*) FILTER (WHERE state='indexed')::int AS indexed,",
    "(SELECT count(*)::int FROM resume_chunk rc WHERE $1::text IS NULL OR EXISTS (SELECT 1 FROM eligible e WHERE e.resume_hash=rc.resume_hash AND e.state='indexed')) AS chunks,",
    "count(*) FILTER (WHERE state='unreadable')::int AS failed,",
    "count(*) FILTER (WHERE state IS NULL OR state='processing')::int AS pending FROM eligible",
  ].join(" "), [activeHostedDriveFolder()]);
  const counts = rows[0];
  return { ...counts, source: "hosted", state: counts.pending ? "Indexing" : "Ready" };
}

export function hostedResumeIndex(db: Database): ResumeIndexController {
  return {
    status: () => readHostedResumeStatus(db),
    async openResume(hash) {
      const { rows } = await db.query<{ bytes: Buffer; type: string }>([
        "SELECT p.bytes, r.data->>'type' AS type FROM hosted_resume_ingest s",
        "JOIN private_resumes p ON p.id=s.resume_id JOIN records r ON r.id=p.id AND r.kind='resume'",
        "WHERE s.resume_hash=$1 AND s.state='indexed'",
      ].join(" "), [hash]);
      return rows[0] ? { bytes: Buffer.from(rows[0].bytes), pdf: rows[0].type === "pdf" } : null;
    },
    matchJob: async (job, topK = 10) => runMatchEvidenceAgent(db, job, topK, await activeHostedResumeHashes(db)),
  };
}
