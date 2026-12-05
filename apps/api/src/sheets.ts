import { createHash, createSign, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { audit, type Database } from "./db.js";
import { fingerprint, jobSchema } from "./recruitment.js";
import { root } from "./config.js";
import path from "node:path";
export const spreadsheetId =
  process.env.GOOGLE_SHEETS_ID ||
  "14HXWJ_rN1bDG24V72xz24XeNImvc9910YAbeWu2BPpk";
export const schema: Record<string, string[]> = {
  Clients: [
    "id",
    "name",
    "category",
    "companyWebsite",
    "companyType",
    "contactName",
    "contactRole",
    "contactEmail",
    "contactPhone",
    "contactProfileUrl",
    "contactEvidenceUrl",
    "contactVerification",
    "status",
    "notes",
  ],
  Jobs: [
    "id",
    "clientId",
    "title",
    "company",
    "category",
    "location",
    "description",
    "requirements",
    "salary",
    "employmentType",
    "sourceUrl",
    "sourceStatus",
    "companyWebsite",
    "companyType",
    "contactName",
    "contactRole",
    "contactEmail",
    "contactPhone",
    "contactProfileUrl",
    "contactEvidenceUrl",
    "retrievedAt",
    "contactVerification",
    "vacancyConfirmed",
    "serviceAgreed",
    "confirmationNotes",
  ],
  Candidates: [
    "id",
    "name",
    "email",
    "phone",
    "jobId",
    "status",
    "skills",
    "experience",
    "resumeId",
    "consent",
    "notes",
  ],
  Placements: [
    "id",
    "candidateId",
    "jobId",
    "clientId",
    "status",
    "startDate",
    "salary",
    "fee",
    "notes",
  ],
};
const kinds: Record<string, string> = {
  Clients: "client",
  Jobs: "job",
  Candidates: "candidate",
  Placements: "placement",
};
const fail = (message: string, status = 400): never => {
  throw Object.assign(new Error(message), { status });
};
const idSchema = z
  .string()
  .regex(
    /^[a-zA-Z0-9_:-]{1,120}$/,
    "IDs must contain only letters, numbers, colons, underscores or hyphens",
  );
const url = z
  .url()
  .refine((v) => v.startsWith("https://"), "URLs must use HTTPS");
function bool(value: unknown) {
  if (value === true || value === "TRUE" || value === "true") return true;
  if (
    value === false ||
    value === "" ||
    value === undefined ||
    value === "FALSE" ||
    value === "false"
  )
    return false;
  return fail("Boolean fields must be TRUE or FALSE");
}
function list(value: unknown) {
  return Array.isArray(value)
    ? value
    : String(value || "")
        .split("|")
        .map((v) => v.trim())
        .filter(Boolean);
}
export function validateRecord(
  kind: string,
  input: Record<string, unknown>,
  mode: "import" | "edit" = "import",
) {
  const isEdit = mode === "edit";
  const d: Record<string, any> = {};
  const tab =
    Object.keys(kinds).find((t) => kinds[t] === kind) ||
    fail("Unsupported record type");
  for (const key of schema[tab]) {
    const v = input[key];
    if (v !== undefined && v !== null && String(v).trim() !== "")
      d[key] = typeof v === "string" ? v.trim() : v;
  }
  idSchema.parse(d.id);
  for (const key of ["clientId", "jobId", "candidateId", "resumeId"])
    if (d[key]) idSchema.parse(d[key]);
  for (const value of Object.values(d))
    if (typeof value === "string" && value.length > 30000)
      fail("Field exceeds size limit");
  for (const key of [
    "sourceUrl",
    "companyWebsite",
    "contactProfileUrl",
    "contactEvidenceUrl",
  ])
    if (d[key]) url.parse(d[key]);
  for (const key of ["email", "contactEmail"])
    if (d[key]) z.email().parse(d[key]);
  if (kind === "job") {
    d.requirements = list(d.requirements);
    if (!isEdit) Object.assign(d, jobSchema.parse(d));
    d.vacancyConfirmed = bool(d.vacancyConfirmed);
    d.serviceAgreed = bool(d.serviceAgreed);
    if (
      !isEdit &&
      (d.vacancyConfirmed || d.serviceAgreed) &&
      String(d.confirmationNotes || "").length < 10
    )
      fail("Confirmation notes required");
    d.sourceStatus = d.sourceStatus || "Sheet import";
    if (d.retrievedAt) z.iso.datetime().parse(d.retrievedAt);
  }
  if (kind === "client" || kind === "candidate")
    z.string().min(2).max(200).parse(d.name);
  if (kind === "candidate") {
    if (d.email) z.email().parse(d.email);
    d.consent = bool(d.consent);
    if (!isEdit && !d.consent) fail("Candidate consent must be recorded before import");
    d.skills = list(d.skills);
    d.classification = "confidential";
    d.status = d.status || "Needs recruiter review";
  }
  if (kind === "placement" && (!d.candidateId || !d.jobId || !d.status))
    fail("Placements require candidateId, jobId and status");
  if (d.startDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.startDate))
    fail("startDate must be YYYY-MM-DD");
  if (kind === "client" || kind === "job") {
    d.companyType = d.companyType || "Unverified";
    d.contactVerification = d.contactEvidenceUrl
      ? "Published evidence — recruiter review required"
      : "Missing evidence";
    if (
      !isEdit &&
      (d.contactEmail ||
        d.contactPhone ||
        d.contactName ||
        d.contactProfileUrl) &&
      !d.contactEvidenceUrl
    )
      fail("Contact fields require a public contactEvidenceUrl");
  }
  d.synthetic = false;
  return d;
}
export async function saveRecords(
  db: Database,
  entries: { kind: string; data: Record<string, any> }[],
  actor: string,
  source: string,
  expectedVersion?: number,
) {
  if (entries.length > 2000) fail("Maximum 2,000 records per import");
  const mode = expectedVersion !== undefined && source === "dashboard" ? "edit" : "import";
  const rows = entries.map((e) => ({
    kind: e.kind,
    data: validateRecord(e.kind, e.data, mode),
  }));
  const ids = new Set<string>();
  for (const r of rows) {
    if (ids.has(r.data.id)) fail("Duplicate record ID in import");
    ids.add(r.data.id);
  }
  return db.transaction(async (tx) => {
    if (db.mode === "postgres")
      await tx.query("SELECT pg_advisory_xact_lock(724021)");
    const existing = (
      await tx.query(
        "SELECT r.*,v.version,v.sheet_hash FROM records r LEFT JOIN record_versions v ON v.id=r.id",
      )
    ).rows;
    const byId = new Map(existing.map((r) => [r.id, r]));
    const lookup = new Map(
      existing.map((r) => [r.id, { kind: r.kind, data: r.data }]),
    );
    for (const r of rows) lookup.set(r.data.id, r);
    for (const r of rows) {
      const old = byId.get(r.data.id);
      if (old && old.kind !== r.kind)
        fail("ID already belongs to a different record type", 409);
      if (
        expectedVersion !== undefined &&
        (old?.version || 1) !== expectedVersion
      )
        fail("Record changed; refresh before saving", 409);
      for (const [key, kind] of [
        ["clientId", "client"],
        ["jobId", "job"],
        ["candidateId", "candidate"],
        ["resumeId", "resume"],
      ]) {
        if (
          r.data[key] &&
          lookup.get(r.data[key])?.kind !== kind &&
          !(
            r.kind === "placement" &&
            key === "candidateId" &&
            old?.data?.source === "agent_match"
          )
        )
          fail("Unknown " + key + " reference");
      }
      if (
        r.kind === "placement" &&
        lookup.get(r.data.candidateId)?.data.jobId &&
        lookup.get(r.data.candidateId)?.data.jobId !== r.data.jobId
      )
        fail("Placement candidate application belongs to another job");
      if (r.kind === "job") {
        const fp = fingerprint(r.data as any);
        if (
          existing.some((e) => e.id !== r.data.id && e.fingerprint === fp) ||
          rows.some(
            (e) =>
              e.kind === "job" &&
              e.data.id !== r.data.id &&
              fingerprint(e.data as any) === fp,
          )
        )
          fail("Duplicate job source URL", 409);
      }
      // A Sheet row may update only the version it last imported. Dashboard changes require explicit reconciliation.
      if (
        source === "google-sheets" &&
        old &&
        old.sheet_hash &&
        old.sheet_hash !== recordHash(old.data)
      )
        fail(
          "Dashboard and Sheet conflict for record " +
            r.data.id +
            "; reconcile before import",
          409,
        );
    }
    let inserted = 0,
      updated = 0,
      unchanged = 0;
    for (const r of rows) {
      const old = byId.get(r.data.id);
      const data = { ...old?.data, ...r.data };
      if (r.kind === "job" && !data.retrievedAt)
        data.retrievedAt = new Date().toISOString();
      if (old && recordHash(old.data) === recordHash(data)) {
        unchanged++;
        continue;
      }
      await tx.query(
        "INSERT INTO records(id,kind,data,fingerprint) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET data=EXCLUDED.data,fingerprint=EXCLUDED.fingerprint",
        [
          r.data.id,
          r.kind,
          JSON.stringify(data),
          r.kind === "job" ? fingerprint(data as any) : null,
        ],
      );
      await tx.query(
        "INSERT INTO record_versions(id,version,sheet_hash) VALUES($1,1,$2) ON CONFLICT(id) DO UPDATE SET sheet_hash=$2",
        [
          r.data.id,
          source === "google-sheets"
            ? recordHash(data)
            : old?.sheet_hash || null,
        ],
      );
      old ? updated++ : inserted++;
      await audit(
        tx,
        actor,
        "record.saved",
        r.data.id,
        "Validated " +
          r.kind +
          " record saved from " +
          source +
          "; personal details excluded from activity.",
      );
    }
    const counts = { inserted, updated, unchanged, total: rows.length };
    if (source === "google-sheets")
      await tx.query(
        "INSERT INTO sheet_imports(id,actor,source,counts) VALUES($1,$2,$3,$4)",
        [randomUUID(), actor, spreadsheetId, JSON.stringify(counts)],
      );
    return counts;
  });
}
export function recordHash(d: Record<string, any>) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        Object.fromEntries(
          Object.entries(d).sort(([a], [b]) => a.localeCompare(b)),
        ),
      ),
    )
    .digest("hex");
}
const tokenCache = new Map<string, { token: string; expires: number }>();
export async function sheetsToken(access: "read" | "write" = "read") {
  const cached = tokenCache.get(access);
  if (cached && cached.expires > Date.now() + 60000) return cached.token;
  const file = process.env.GOOGLE_SERVICE_ACCOUNT_FILE;
  if (!file)
    fail(
      "Google Sheets connection required. Configure GOOGLE_SERVICE_ACCOUNT_FILE on the backend.",
      503,
    );
  let credentials: any;
  try {
    credentials = JSON.parse(await readFile(path.resolve(root, file!), "utf8"));
  } catch {
    return fail("Google service-account file could not be read", 503);
  }
  if (!credentials.client_email || !credentials.private_key)
    fail("Invalid Google service-account configuration", 503);
  const enc = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const input =
    enc({ alg: "RS256", typ: "JWT" }) +
    "." +
    enc({
      iss: credentials.client_email,
      scope: access === "write" ? "https://www.googleapis.com/auth/spreadsheets" : "https://www.googleapis.com/auth/spreadsheets.readonly",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    });
  const signature = createSign("RSA-SHA256")
    .update(input)
    .sign(credentials.private_key, "base64url");
  let response: Response;
  try {
    response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: input + "." + signature,
      }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    return fail("Google authentication temporarily unavailable", 503);
  }
  if (!response.ok)
    fail("Google credentials rejected; check service-account setup", 503);
  const result = (await response.json()) as any;
  const entry = {
    token: result.access_token,
    expires: Date.now() + (result.expires_in || 3600) * 1000,
  };
  tokenCache.set(access, entry);
  return entry.token;
}
export async function readWorkbook() {
  const token = await sheetsToken();
  const params = new URLSearchParams({
    valueRenderOption: "UNFORMATTED_VALUE",
  });
  for (const tab of Object.keys(schema))
    params.append("ranges", "'" + tab + "'!A1:Z1001");
  let response: Response;
  try {
    response = await fetch(
      "https://sheets.googleapis.com/v4/spreadsheets/" +
        encodeURIComponent(spreadsheetId) +
        "/values:batchGet?" +
        params,
      {
        headers: { Authorization: "Bearer " + token },
        signal: AbortSignal.timeout(20000),
      },
    );
  } catch {
    return fail(
      "Google Sheets temporarily unavailable. No records changed.",
      503,
    );
  }
  if (!response.ok)
    fail(
      response.status === 429
        ? "Google Sheets quota exhausted. Try again later."
        : "Cannot read workbook. Enable Sheets API and share the workbook with the service account.",
      503,
    );
  return parseWorkbook(((await response.json()) as any).valueRanges);
}
export function parseWorkbook(
  ranges: { range: string; values?: unknown[][] }[],
) {
  const entries: { kind: string; data: Record<string, unknown> }[] = [];
  for (const tab of Object.keys(schema)) {
    const block = ranges.find((r) =>
      r.range.replaceAll("'", "").startsWith(tab + "!"),
    );
    if (!block?.values?.length) fail("Missing " + tab + " headers");
    const [headers, ...rows] = block!.values!;
    const names = headers.map(String);
    if (
      new Set(names).size !== names.length ||
      !schema[tab].every((h) => names.includes(h))
    )
      fail("Unexpected " + tab + " headers; use the configured template");
    if (rows.length > 1000)
      fail("More than 999 data rows in " + tab + "; import in smaller batches");
    rows.forEach((row, i) => {
      if (!row.some((v) => v !== "" && v !== null)) return;
      const data = Object.fromEntries(names.map((h, j) => [h, row[j] ?? ""]));
      try {
        entries.push({
          kind: kinds[tab],
          data: validateRecord(kinds[tab], data),
        });
      } catch (e) {
        fail(
          tab +
            " row " +
            (i + 2) +
            ": " +
            (e instanceof z.ZodError
              ? "Invalid or missing required fields"
              : (e as Error).message),
        );
      }
    });
  }
  return entries;
}
export function csv(headers: string[], rows: Record<string, any>[]) {
  const cell = (v: any) =>
    '"' +
    String(Array.isArray(v) ? v.join(" | ") : (v ?? "")).replaceAll('"', '""') +
    '"';
  return [headers, ...rows.map((r) => headers.map((h) => r[h]))]
    .map((r) =>
      r
        .map((v) =>
          cell(typeof v === "string" && /^[=+@-]/.test(v) ? "\t" + v : v),
        )
        .join(","),
    )
    .join("\r\n");
}
