import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, lstat } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite/vector";
import { agentServerEnabled, root } from "./config.js";
import type { Database } from "./db.js";
type VectorStore = Pick<Database, "query" | "transaction">;
import { createDriveResumeIntake, localResumeName } from "./drive-resume-intake.js";
import { recordDriveIntake, recordMatchEvidence } from "./mindcase-telemetry.js";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";

export const talentRoot = path.join(root, ".data", "talent");
export const inbox = path.join(talentRoot, "inbox");
export const syntheticResumesDir = path.join(root, "synthetic-resumes");
const model = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";
const limit = 3 * 1024 * 1024;

export function resumeChunks(pages: { num: number; text: string }[]) {
  const chunks: { page: number; text: string }[] = [];
  for (const page of pages) {
    const text = page.text.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/gu, " ").trim();
    const characters = Array.from(text);
    for (let start = 0; start < characters.length; start += 280) {
      chunks.push({
        page: page.num,
        text: characters.slice(start, start + 350).join(""),
      });
      if (start + 350 >= characters.length) break;
    }
    if (chunks.length > 200)
      throw new Error("Resume exceeds the indexing size limit.");
  }
  return chunks;
}

export function extractMetadata(fileName: string, text: string) {
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  let candidateName = "";
  for (const line of lines.slice(0, 5)) {
    const clean = line.replace(/[*#_]/g, "").trim();
    if (
      clean &&
      !clean.includes("@") &&
      !clean.includes("http") &&
      !clean.includes("|") &&
      clean.length < 60
    ) {
      candidateName = clean;
      break;
    }
  }
  if (!candidateName) {
    candidateName = fileName.replace(/\.(txt|pdf)$/i, "").replace(/[-_]/g, " ");
  }

  const emailMatch = text.match(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/,
  );
  const email = emailMatch ? emailMatch[0] : "";

  let title = "";
  const roleMatch = fileName.match(/synthetic_(.*?)_[0-9]+/i);
  if (roleMatch) {
    title = roleMatch[1].replace(/_/g, " ");
  } else {
    const summaryMatch = text.match(
      /(?:experience in|role as|working as an?|motivated and results-oriented)\s+([A-Za-z\s]{3,40}?)(?:with|\.|,|\bfor\b)/i,
    );
    if (summaryMatch) title = summaryMatch[1].trim();
  }

  const skillsMatch = text.match(
    /\*\*Skills\*\*([\s\S]*?)(?=\*\*Experience\*\*|$)/i,
  );
  const skills = skillsMatch
    ? skillsMatch[1]
        .replace(/[*•-]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 500)
    : "";

  return { candidateName, title, email, skills };
}

export type Embed = (texts: string[]) => Promise<number[][]>;
let embedder: Promise<Embed> | undefined;
export function loadEmbedder(): Promise<Embed> {
  return (embedder ??= (async () => {
    const { pipeline, env } = await import("@huggingface/transformers");
    if (agentServerEnabled()) {
      env.localModelPath = root + path.sep;
      env.allowRemoteModels = false;
    } else {
      env.cacheDir = path.join(talentRoot, "models");
    }
    const extractor = await pipeline("feature-extraction", model, {
      dtype: "q8",
      device: "cpu",
    });
    return async (texts: string[]) =>
      (
        await extractor(texts, { pooling: "mean", normalize: true })
      ).tolist() as number[][];
  })().catch((error) => {
    embedder = undefined;
    throw error;
  }));
}

export async function openResumeIndex(
  location = path.join(talentRoot, "vectors"),
) {
  const db = new PGlite(location, { extensions: { vector } });
  try {
    await db.exec(
    [
      "CREATE EXTENSION IF NOT EXISTS vector;",
      "CREATE TABLE IF NOT EXISTS indexed_resume (",
      " hash text PRIMARY KEY, file_name text NOT NULL, model text NOT NULL,",
      " candidate_name text, title text, email text, skills text,",
      " indexed_at timestamptz NOT NULL DEFAULT now() );",
      "ALTER TABLE indexed_resume ADD COLUMN IF NOT EXISTS candidate_name text;",
      "ALTER TABLE indexed_resume ADD COLUMN IF NOT EXISTS title text;",
      "ALTER TABLE indexed_resume ADD COLUMN IF NOT EXISTS email text;",
      "ALTER TABLE indexed_resume ADD COLUMN IF NOT EXISTS skills text;",
      "CREATE TABLE IF NOT EXISTS resume_chunk (",
      " resume_hash text NOT NULL REFERENCES indexed_resume(hash) ON DELETE CASCADE,",
      " ordinal int NOT NULL, page int NOT NULL, body text NOT NULL, embedding vector(384) NOT NULL,",
      " PRIMARY KEY (resume_hash, ordinal) );",
      "CREATE INDEX IF NOT EXISTS resume_chunk_text_idx ON resume_chunk USING gin (to_tsvector('english', body));",
      "CREATE TABLE IF NOT EXISTS resume_failure (",
      " file_name text PRIMARY KEY, version text NOT NULL, failed_at timestamptz NOT NULL DEFAULT now() );",
    ].join("\n"),
    );
    return db;
  } catch (error) {
    await db.close().catch(() => {});
    throw error;
  }
}

export async function saveResumeVectors(
  db: VectorStore,
  hash: string,
  fileName: string,
  chunks: ReturnType<typeof resumeChunks>,
  embed: Embed,
  meta?: {
    candidateName?: string;
    title?: string;
    email?: string;
    skills?: string;
  },
) {
  const embeddings: number[][] = [];
  for (let i = 0; i < chunks.length; i += 12) {
    embeddings.push(
      ...(await embed(chunks.slice(i, i + 12).map((chunk) => chunk.text))),
    );
  }
  if (
    embeddings.length !== chunks.length ||
    embeddings.some((v) => v.length !== 384 || !v.every(Number.isFinite))
  ) {
    throw new Error("Unexpected embedding output.");
  }
  await db.transaction(async (tx) => {
    await tx.query(
      [
        "INSERT INTO indexed_resume(hash,file_name,model,candidate_name,title,email,skills)",
        "VALUES($1,$2,$3,$4,$5,$6,$7)",
        "ON CONFLICT(hash) DO UPDATE SET",
        "  candidate_name=COALESCE(EXCLUDED.candidate_name,indexed_resume.candidate_name),",
        "  title=COALESCE(EXCLUDED.title,indexed_resume.title),",
        "  email=COALESCE(EXCLUDED.email,indexed_resume.email),",
        "  skills=COALESCE(EXCLUDED.skills,indexed_resume.skills)",
      ].join(" "),
      [
        hash,
        fileName,
        model,
        meta?.candidateName || null,
        meta?.title || null,
        meta?.email || null,
        meta?.skills || null,
      ],
    );
    for (const [ordinal, chunk] of chunks.entries()) {
      await tx.query(
        "INSERT INTO resume_chunk VALUES($1,$2,$3,$4,$5::vector) ON CONFLICT (resume_hash, ordinal) DO NOTHING",
        [
          hash,
          ordinal,
          chunk.page,
          chunk.text,
          JSON.stringify(embeddings[ordinal]),
        ],
      );
    }
  });
}

export async function extractPdf(bytes: Buffer) {
  // Vercel must load the bundled worker and canvas runtime before PDF.js.
  const worker = process.env.VERCEL === "1" ? await import("pdf-parse/worker") : undefined;
  const { PDFParse } = await import("pdf-parse");
  if (worker) PDFParse.setWorker(worker.getData());
  const parser = new PDFParse({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
  });
  try {
    const info = await parser.getInfo();
    if (info.total > 15) throw new Error("Resume exceeds 15 pages.");
    const { pages } = await parser.getText();
    return { chunks: resumeChunks(pages), header: pages[0]?.text ?? "" };
  } finally {
    await parser.destroy();
  }
}

export interface ResumeExcerpt {
  page: number;
  text: string;
}

export interface CandidateMatchResult {
  resumeHash: string;
  fileName: string;
  candidateName: string;
  score: number;
  excerpts: ResumeExcerpt[];
  criteria: {
    criterion: string;
    priority: "must" | "nice" | "focus";
    status: "supported" | "partial" | "missing";
    evidence: ResumeExcerpt | null;
  }[];
}

export type MatchJob = {
  id: string;
  title: string;
  requirements: string[];
  niceToHaves?: string[];
  description?: string;
  instruction?: string;
};

/** Merge lexical and semantic retrieval, then rank by evidence for the hiring criteria. */
export async function matchJobToResumes(
  db: VectorStore,
  job: MatchJob,
  topK = 10,
  customEmbed?: Embed,
  includeUnverified = false,
  eligibleHashes?: string[],
): Promise<CandidateMatchResult[]> {
  const hasResumes = (
    await db.query<{ present: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM resume_chunk WHERE $1::text[] IS NULL OR resume_hash=ANY($1::text[])) AS present",
      [eligibleHashes ?? null],
    )
  ).rows[0].present;
  if (!hasResumes) return [];

  const embed = customEmbed ?? (await loadEmbedder());
  const criteria = [
    ...job.requirements.map((criterion) => ({ criterion, priority: "must" as const })),
    ...(job.niceToHaves ?? []).map((criterion) => ({ criterion, priority: "nice" as const })),
  ].slice(0, 12);
  const focus = (job.instruction ?? "").split(/\n+|[;.!?](?:\s+|$)/u)
    .map((line) => line.trim().replace(
      /^(?:please\s+)?(?:prioriti[sz]e|prefer|look for|focus on|find|only consider)\s+(?:(?:candidates|people|resumes)\s+with\s+)?/i,
      "",
    ))
    .filter((line) => /\p{L}/u.test(line))
    .slice(0, 4);
  const existing = new Set(criteria.map(({ criterion }) => criterion.toLowerCase()));
  const allCriteria: (typeof criteria[number] | { criterion: string; priority: "focus" })[] = [...criteria];
  for (const criterion of focus) {
    if (existing.has(criterion.toLowerCase())) continue;
    existing.add(criterion.toLowerCase());
    allCriteria.push({ criterion, priority: "focus" });
  }
  const requirements = allCriteria.map(({ criterion }) => criterion);
  const lexicalRequirements = requirements.map((criterion) => {
    if (!/^Experience relevant to\s/i.test(criterion)) return criterion;
    return criterion.replace(/^Experience relevant to\s+/i, "")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\b(?:VP|SVP|AVP|senior|junior)\b/gi, " ")
      .replace(/\s+/g, " ").trim();
  });
  const description = (job.description ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const summary = [job.title, ...focus, ...criteria.map(({ criterion }) => criterion), description]
    .filter(Boolean)
    .join(". ")
    .slice(0, 900);
  const [query, ...requirementVectors] = (
    await embed([summary, ...requirements])
  ).map((embedding) => JSON.stringify(embedding));
  const poolSize = Number.isFinite(topK) ? Math.max(30, topK * 5) : null;
  const candidates = (
    await db.query<{
      resume_hash: string;
      file_name: string;
      candidate_name: string | null;
      distance: number;
      retrieval: number;
      excerpts: ResumeExcerpt[];
    }>(
      `
    WITH semantic AS (
      SELECT resume_hash, row_number() OVER (ORDER BY min(embedding <=> $1::vector), resume_hash) AS rank
      FROM resume_chunk WHERE $5::text[] IS NULL OR resume_hash=ANY($5::text[])
      GROUP BY resume_hash ORDER BY rank LIMIT $2
    ), terms AS (
      SELECT CASE WHEN $4 THEN websearch_to_tsquery('english', term) ELSE plainto_tsquery('english', term) END AS query FROM unnest($3::text[]) AS term
    ), lexical AS (
      SELECT c.resume_hash,
        row_number() OVER (ORDER BY max(ts_rank_cd(to_tsvector('english', c.body), t.query)) DESC, c.resume_hash) AS rank
      FROM terms t JOIN resume_chunk c ON to_tsvector('english', c.body) @@ t.query
      WHERE $5::text[] IS NULL OR c.resume_hash=ANY($5::text[])
      GROUP BY c.resume_hash ORDER BY rank LIMIT $2
    ), pool AS (
      SELECT COALESCE(s.resume_hash, l.resume_hash) AS resume_hash,
        COALESCE(1.0 / (60 + s.rank), 0) + COALESCE(1.0 / (60 + l.rank), 0) AS retrieval
      FROM semantic s FULL JOIN lexical l USING (resume_hash)
    ), ranked AS (
      SELECT c.resume_hash, c.page, c.body, c.ordinal,
        c.embedding <=> $1::vector AS distance,
        row_number() OVER (PARTITION BY c.resume_hash ORDER BY c.embedding <=> $1::vector, c.ordinal) AS rn
      FROM pool JOIN resume_chunk c USING (resume_hash)
    ), closest AS (
      SELECT resume_hash, min(distance) AS distance,
        jsonb_agg(jsonb_build_object('page',page,'text',body) ORDER BY rn) AS excerpts
      FROM ranked WHERE rn <= 2 GROUP BY resume_hash
    )
    SELECT c.*, p.retrieval::float8, r.file_name, r.candidate_name
    FROM closest c JOIN indexed_resume r ON c.resume_hash = r.hash JOIN pool p ON c.resume_hash = p.resume_hash
  `,
      [query, poolSize, includeUnverified ? [job.title, ...lexicalRequirements.map((criterion) =>
        (criterion.match(/[\p{L}][\p{L}\d]*/gu) ?? []).filter((word) => word.length >= 3 &&
          !/^(?:experience|with|such|related|hands|modern|years|work|using|skills|programming|development)$/i.test(word)).join(" OR "),
      )] : [job.title, ...lexicalRequirements], includeUnverified, eligibleHashes ?? null],
    )
  ).rows;
  if (!candidates.length) return [];

  const evidence = requirementVectors.length
    ? (
        await db.query<{
          resume_hash: string;
          ordinal: number;
          page: number;
          body: string;
          distance: number;
          lexical: boolean;
        }>(
          `
        WITH requirements AS (
          SELECT value::vector AS embedding, ordinality::int AS ordinal,
            plainto_tsquery('english', term) AS query
          FROM unnest($2::text[], $3::text[]) WITH ORDINALITY AS items(value, term, ordinality)
        )
        SELECT DISTINCT ON (c.resume_hash, r.ordinal)
          c.resume_hash, r.ordinal, c.page, c.body, c.embedding <=> r.embedding AS distance,
          to_tsvector('english', c.body) @@ r.query AS lexical
        FROM resume_chunk c CROSS JOIN requirements r
        WHERE c.resume_hash = ANY($1::text[])
        ORDER BY c.resume_hash, r.ordinal, lexical DESC, distance, c.ordinal
      `,
          [candidates.map((item) => item.resume_hash), requirementVectors, lexicalRequirements],
        )
      ).rows
    : [];
  const byCriterion = new Map(
    evidence.map((row) => [row.resume_hash + ":" + row.ordinal, row]),
  );
  const ranked = candidates.map((candidate) => {
    const evaluated: CandidateMatchResult["criteria"] = allCriteria.map((item, index) => {
      const hit = byCriterion.get(candidate.resume_hash + ":" + (index + 1));
      const status = hit?.lexical ? "supported" : hit && 1 - hit.distance >= 0.52 ? "partial" : "missing";
      return { ...item, status, evidence: hit && status !== "missing" ? { page: hit.page, text: hit.body } : null };
    });
    const must = evaluated.filter(({ priority }) => priority === "must");
    const weight = (item: (typeof evaluated)[number]) => item.priority === "nice" ? 1 : 2;
    const earned = evaluated.reduce((total, item) => total + weight(item) *
      (item.status === "supported" ? 1 : item.status === "partial" ? 0.35 : 0), 0);
    return {
      mustSupported: must.filter(({ status }) => status === "supported").length,
      mustPartial: must.filter(({ status }) => status === "partial").length,
      instructionScore: evaluated.filter(({ priority }) => priority === "focus")
        .reduce((total, { status }) => total + (status === "supported" ? 2 : status === "partial" ? 1 : 0), 0),
      retrieval: candidate.retrieval,
      result: {
    resumeHash: candidate.resume_hash,
    fileName: localResumeName(candidate.file_name),
    candidateName: candidate.candidate_name || candidate.file_name,
    score: evaluated.length && job.niceToHaves !== undefined ? Math.round(100 * earned / evaluated.reduce((total, item) => total + weight(item), 0)) : Math.max(
      0,
      Math.min(100, Math.round((1 - candidate.distance) * 100)),
    ),
    excerpts: candidate.excerpts,
    criteria: evaluated,
      },
    };
  });
  ranked.sort((a, b) => b.mustSupported - a.mustSupported || b.mustPartial - a.mustPartial ||
    b.instructionScore - a.instructionScore ||
    b.result.score - a.result.score || b.retrieval - a.retrieval ||
    a.result.resumeHash.localeCompare(b.result.resumeHash));
  return ranked
    .filter(({ result }) => includeUnverified || job.niceToHaves === undefined || result.score > 0)
    .slice(0, topK)
    .map(({ result }) => result);
}

export function resumePhone(text: string) {
  const labeled = text.match(/\b(?:mobile(?: number)?|phone(?: number)?|tel)\s*[:.]?\s*([+(]?\d[\d ().-]{5,25}\d)(?!\d)/i)?.[1];
  const nextToEmail = text.match(/(?:^|\s)([+(]?\d[\d ().-]{5,25}\d)\s*[|•·]\s*[\w.%+-]+@[\w.-]+\.[a-z]{2,}/i)?.[1];
  for (const value of [labeled, nextToEmail]) {
    if (!value) continue;
    const phone = value.replace(/[ ().-]/g, "");
    if (/^\+?\d{7,15}$/.test(phone)) return phone;
  }
  return "";
}

export async function listIndexedCandidates(db: PGlite, query: string, offset: number, limit: number) {
  const filter = `WHERE strpos(lower(concat_ws(' ', candidate_name, file_name, email)), lower($1)) > 0 OR $1 = ''`;
  return db.transaction(async (tx) => {
    const count = await tx.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM indexed_resume ${filter}`, [query],
    );
    const page = await tx.query<{
      id: string;
      filename: string;
      name: string | null;
      email: string | null;
      header: string | null;
    }>(
      `WITH selected AS (
        SELECT hash, file_name, candidate_name, email FROM indexed_resume
        ${filter}
        ORDER BY lower(COALESCE(NULLIF(candidate_name, ''), file_name)), hash
        LIMIT $2 OFFSET $3
      )
      SELECT hash AS id, file_name AS filename, candidate_name AS name, email,
        (SELECT c.body FROM resume_chunk c WHERE c.resume_hash = selected.hash AND c.ordinal = 0) AS header
      FROM selected
      ORDER BY lower(COALESCE(NULLIF(candidate_name, ''), file_name)), hash`,
      [query, limit, offset],
    );
    return {
      total: count.rows[0].total,
      items: page.rows.map(({ header, ...item }) => ({
        ...item,
        filename: localResumeName(item.filename),
        phone: resumePhone(header ?? ""),
        excerpt: (header ?? "").replace(/\s+/g, " ").trim().slice(0, 1400),
      })),
    };
  });
}

const MatchAgentState = Annotation.Root({ matchesReturned: Annotation<number>() });

export async function runMatchEvidenceAgent(db: VectorStore, job: MatchJob, topK: number, eligibleHashes?: string[]) {
  const started = Date.now();
  let candidates: CandidateMatchResult[] = [];
  const titleOnly = job.requirements.length === 1 &&
    /^Experience relevant to\s/i.test(job.requirements[0]) &&
    !job.niceToHaves?.length && !job.instruction?.trim();
  try {
    const graph = new StateGraph(MatchAgentState)
      .addNode("search_resume_index", async () => {
        candidates = await matchJobToResumes(db, job, topK, undefined, false, eligibleHashes);
        return { matchesReturned: candidates.length };
      })
      .addNode("check_role_evidence", () => {
        if (titleOnly) {
          candidates = candidates.filter(({ criteria }) =>
            criteria.some(({ status }) => status === "supported"));
        }
        return { matchesReturned: candidates.length };
      })
      .addEdge(START, "search_resume_index")
      .addEdge("search_resume_index", "check_role_evidence")
      .addEdge("check_role_evidence", END)
      .compile();
    // Only aggregate counts are in graph state. Résumé text stays in the local search.
    const outcome = await graph.invoke({});
    recordMatchEvidence(started, outcome.matchesReturned);
    return candidates;
  } catch (error) {
    recordMatchEvidence(started);
    throw error;
  }
}

export function startResumeIndex() {
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let db: PGlite | undefined;
  let scanning: Promise<void> | undefined;
  let opening: Promise<PGlite> | undefined;
  const useDrive = process.env.TALENTOR_DEV_DRIVE_RESUMES === "true";
  const folderId = process.env.TALENTOR_DEV_DRIVE_FOLDER_ID?.trim();
  if (useDrive && folderId && !/^[A-Za-z0-9_-]{10,128}$/.test(folderId)) {
    throw new Error("Invalid TALENTOR_DEV_DRIVE_FOLDER_ID.");
  }
  const driveSource = useDrive && folderId ? path.join(talentRoot, "drive-sources", folderId) : undefined;
  const driveResumes = driveSource ? path.join(driveSource, "files") : path.join(talentRoot, "drive");
  const indexPath = driveSource ? path.join(driveSource, "vectors")
    : useDrive ? path.join(talentRoot, "drive-vectors-v1") : undefined;
  const getDb = () => (opening ??= openResumeIndex(indexPath).then((index) => (db = index)).catch((error) => {
    opening = undefined;
    throw error;
  }));
  const status = {
    indexed: 0,
    chunks: 0,
    failed: 0,
    pending: 0,
    state: "Starting",
    source: useDrive ? "drive" : "local",
    sourceFiles: undefined as number | undefined,
  };

  async function getSourceFiles(): Promise<
    Array<{ dir: string; name: string; isPdf: boolean }>
  > {
    const list: Array<{ dir: string; name: string; isPdf: boolean }> = [];

    if (useDrive) {
      const files = await readdir(driveResumes, { withFileTypes: true }).catch(() => []);
      return files
        .filter((file) => file.isFile() && /^drive-[a-f0-9]{16}--.*\.(txt|pdf)$/i.test(file.name))
        .map((file) => ({ dir: driveResumes, name: file.name, isPdf: /\.pdf$/i.test(file.name) }));
    }

    // 1. Check inbox for PDFs
    try {
      await mkdir(inbox, { recursive: true });
      const inboxFiles = (await readdir(inbox, { withFileTypes: true }))
        .filter((file) => file.isFile() && /\.pdf$/i.test(file.name))
        .map((f) => ({ dir: inbox, name: f.name, isPdf: true }));
      list.push(...inboxFiles);
    } catch {}

    // 2. Check synthetic-resumes directory for .txt and .pdf resumes
    try {
      const synFiles = (
        await readdir(syntheticResumesDir, { withFileTypes: true })
      )
        .filter((file) => file.isFile() && /\.(txt|pdf)$/i.test(file.name))
        .map((f) => ({
          dir: syntheticResumesDir,
          name: f.name,
          isPdf: /\.pdf$/i.test(f.name),
        }));
      list.push(...synFiles);
    } catch {}

    return list;
  }

  async function scan(batchLimit = 30) {
    let step = "opening the vector database";
    try {
      db = await getDb();
      step = "reading the resume inventory";
      const files = await getSourceFiles();
      const failures = new Map(
        (
          await db.query<{ file_name: string; version: string }>(
            "SELECT file_name,version FROM resume_failure",
          )
        ).rows.map((row) => [row.file_name, row.version]),
      );
      const indexed = new Set(
        (
          await db.query<{ hash: string }>("SELECT hash FROM indexed_resume")
        ).rows.map((row) => row.hash),
      );
      const counts = (
        await db.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM resume_chunk",
        )
      ).rows[0];

      status.indexed = indexed.size;
      status.chunks = counts.count;
      status.failed = 0;
      status.pending = files.length - indexed.size;
      status.state = "Indexing";

      let embed: Embed | undefined;
      let processedInThisBatch = 0;

      for (const item of files) {
        if (!active) break;
        if (processedInThisBatch >= batchLimit) break;

        try {
          const location = path.join(item.dir, item.name);
          const stat = await lstat(location);
          const stamp = String(stat.size) + ":" + String(stat.mtimeMs);
          if (failures.get(item.name) === stamp) {
            status.failed++;
            continue;
          }

          let chunks: ReturnType<typeof resumeChunks> = [];
          let hash: string | undefined;
          let meta: ReturnType<typeof extractMetadata> | undefined;

          try {
            if (!stat.isFile() || stat.size > limit)
              throw new Error("Invalid file.");
            const bytes = await readFile(location);

            if (item.isPdf) {
              if (
                bytes.length > limit ||
                bytes.subarray(0, 5).toString() !== "%PDF-"
              )
                throw new Error("Invalid PDF.");
              hash = createHash("sha256").update(bytes).digest("hex");
              if (!indexed.has(hash)) {
                const extracted = await extractPdf(bytes);
                chunks = extracted.chunks;
                if (!chunks.length) throw new Error("No text layer.");
                meta = extractMetadata(localResumeName(item.name), extracted.header);
              }
            } else {
              // .txt resume
              const textContent = bytes.toString("utf8");
              if (!textContent.trim()) throw new Error("Empty text resume.");
              hash = createHash("sha256").update(bytes).digest("hex");
              if (!indexed.has(hash)) {
                chunks = resumeChunks([{ num: 1, text: textContent }]);
                meta = extractMetadata(localResumeName(item.name), textContent);
              }
            }
          } catch {
            await db.query(
              "INSERT INTO resume_failure(file_name,version) VALUES($1,$2) ON CONFLICT(file_name) DO UPDATE SET version=EXCLUDED.version",
              [item.name, stamp],
            );
            status.failed++;
            continue;
          }

          if (hash && !indexed.has(hash)) {
            step = "generating local embeddings";
            embed ??= await loadEmbedder();
            await saveResumeVectors(db, hash, item.name, chunks, embed, meta);
            indexed.add(hash);
            status.indexed++;
            status.chunks += chunks.length;
            processedInThisBatch++;
          }

          if (failures.has(item.name))
            await db.query("DELETE FROM resume_failure WHERE file_name=$1", [
              item.name,
            ]);
        } finally {
          status.pending = Math.max(0, files.length - indexed.size);
        }
      }

      status.state = status.pending === 0 ? "Ready" : "Indexing";
    } catch (error) {
      if (!status.state.startsWith("Index temporarily unavailable")) {
        const reason = step === "opening the vector database" && error instanceof Error
          ? " " + error.message.split("\n")[0].slice(0, 150) : "";
        console.warn(`Resume index could not finish ${step}.${reason}`);
      }
      status.state = "Index temporarily unavailable. Retrying.";
    }
  }

  const scanOnce = (batchLimit: number) => (scanning ??= scan(batchLimit).finally(() => { scanning = undefined; }));
  const runIntake = useDrive ? createDriveResumeIntake(driveResumes, () => scanOnce(30)) : undefined;
  async function tick() {
    if (runIntake) {
      const started = Date.now();
      const previous = status.indexed;
      const result = await runIntake().catch(() => null);
      if (!result) await scanOnce(30);
      else {
        status.sourceFiles = result.total;
        if (result.total === undefined && status.state === "Ready") status.state = "Drive file list unavailable";
        if (result.pending > 0 && status.state === "Ready") status.state = "Importing from Drive";
        if (result.downloaded || result.unavailable || status.indexed > previous) {
          recordDriveIntake(started, { ...result, indexed: Math.max(0, status.indexed - previous) });
        }
      }
    } else await scanOnce(30);
    if (active)
      timer = setTimeout(() => {
        running = tick();
      }, 15000);
  }

  let running = tick();

  return {
    status: () => ({ ...status }),
    listResumeFiles: async (query: string, offset: number, limit: number) => {
      const phrase = query.toLowerCase();
      const files = (await getSourceFiles())
        .filter(({ name }) => name.toLowerCase().includes(phrase))
        .sort((a, b) => a.name.localeCompare(b.name));
      return {
        total: files.length,
        items: files.slice(offset, offset + limit).map(({ dir, name, isPdf }) => ({
          id: `${dir === driveResumes ? "drive" : dir === inbox ? "inbox" : "sample"}:${name}`,
          filename: localResumeName(name),
          type: isPdf ? "PDF" : "Text",
        })),
      };
    },
    listCandidates: async (query: string, offset: number, limit: number) => {
      const index = await getDb().catch(() => {
        throw Object.assign(new Error("The local resume index could not open. Retry shortly."), { status: 503 });
      });
      return listIndexedCandidates(index, query, offset, limit);
    },
    openResume: async (id: string) => {
      const row = (await db?.query<{ file_name: string }>(
        "SELECT file_name FROM indexed_resume WHERE hash = $1", [id],
      ))?.rows[0];
      const filename = row?.file_name;
      if (!filename || /[\\/:]/.test(filename) || !/\.(pdf|txt)$/i.test(filename)) return null;
      for (const dir of [driveResumes, inbox, syntheticResumesDir]) {
        const location = path.join(dir, filename);
        const stat = await lstat(location).catch(() => null);
        if (!stat?.isFile() || stat.size > limit) continue;
        const bytes = await readFile(location).catch(() => null);
        if (bytes && bytes.length <= limit && createHash("sha256").update(bytes).digest("hex") === id) {
          return { bytes, pdf: /\.pdf$/i.test(filename) };
        }
      }
      return null;
    },
    matchJob: async (
      job: MatchJob,
      topK = 10,
    ) => {
      return runMatchEvidenceAgent(await getDb(), job, topK);
    },
    triggerScan: async (batchLimit = 50) => {
      await scanOnce(batchLimit);
      return { ...status };
    },
    stop: async () => {
      active = false;
      clearTimeout(timer);
      await running;
      await db?.close();
    },
  };
}
