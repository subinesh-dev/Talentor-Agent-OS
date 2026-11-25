import { createHash, randomInt } from "node:crypto";
import type { Database } from "./db.js";
import { readJobStageSnapshot } from "./discovery-jobs.js";
import { sheetsToken, spreadsheetId } from "./sheets.js";

const stages = {
  discovered: "Results",
  verification: "Review",
  confirmed: "Confirmed",
} as const;
const columns = [
  ["Job ID", "id"],
  ["Stage", "stage"],
  ["Job title", "title"],
  ["Posting company", "company"],
  ["Location", "location"],
  ["Job category", "category"],
  ["Salary", "salary"],
  ["Employment type", "employmentType"],
  ["Original posting", "sourceUrl"],
  ["Retrieved at", "retrievedAt"],
] as const;
const marker = "talentor_dev_job_mirror_v1";

type Stage = keyof typeof stages;
type Sheet = {
  properties: {
    sheetId: number;
    title: string;
    gridProperties: { rowCount: number; columnCount: number };
  };
  developerMetadata?: { metadataKey: string; metadataValue: string }[];
};
export type JobSnapshot = Record<(typeof stages)[Stage], string[][]>;

export function stageTables(
  jobs: Awaited<ReturnType<typeof readJobStageSnapshot>>,
): JobSnapshot {
  const tables: JobSnapshot = { Results: [], Review: [], Confirmed: [] };
  for (const name of Object.values(stages))
    tables[name].push(columns.map(([header]) => header));
  for (const job of jobs) {
    const stage = stages[job.stage as Stage];
    const row: Record<string, unknown> = {
      ...job.data,
      id: job.id,
      stage,
      retrievedAt: job.retrieved_at,
    };
    tables[stage].push(
      columns.map(([, key]) => {
        const value = row[key];
        return value instanceof Date
          ? value.toISOString()
          : String(value ?? "").slice(0, 5000);
      }),
    );
  }
  return tables;
}

export function mirrorRequests(sheets: Sheet[], tables: JobSnapshot) {
  const requests: object[] = [];
  const usedIds = new Set(sheets.map((sheet) => sheet.properties.sheetId));
  for (const [title, rows] of Object.entries(tables)) {
    const sheet = sheets.find((entry) => entry.properties.title === title);
    if (
      sheet &&
      !sheet.developerMetadata?.some(
        (entry) =>
          entry.metadataKey === marker && entry.metadataValue === title,
      )
    ) {
      throw new Error(
        `A tab named ${title} already exists. Rename it to let Talentor create a sync tab.`,
      );
    }
    let sheetId = sheet?.properties.sheetId ?? randomInt(1, 2147483647);
    if (!sheet) {
      while (usedIds.has(sheetId)) sheetId = randomInt(1, 2147483647);
      usedIds.add(sheetId);
    }
    const grid = sheet?.properties.gridProperties;
    const rowCount = Math.max(2, rows.length, grid?.rowCount ?? 0);
    const columnCount = Math.max(columns.length, grid?.columnCount ?? 0);
    if (!sheet) {
      requests.push({
        addSheet: {
          properties: {
            sheetId,
            title,
            gridProperties: { rowCount, columnCount, frozenRowCount: 1 },
          },
        },
      });
      requests.push({
        createDeveloperMetadata: {
          developerMetadata: {
            metadataKey: marker,
            metadataValue: title,
            location: { sheetId },
            visibility: "DOCUMENT",
          },
        },
      });
    } else if (
      grid?.rowCount !== rowCount ||
      grid?.columnCount !== columnCount
    ) {
      requests.push({
        updateSheetProperties: {
          properties: { sheetId, gridProperties: { rowCount, columnCount } },
          fields: "gridProperties.rowCount,gridProperties.columnCount",
        },
      });
    }
    requests.push({
      updateCells: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: rowCount,
          startColumnIndex: 0,
          endColumnIndex: columns.length,
        },
        rows: rows.map((row) => ({
          values: row.map((stringValue) => ({
            userEnteredValue: { stringValue },
          })),
        })),
        fields: "userEnteredValue",
      },
    });
  }
  return requests;
}

async function writeMirror(tables: JobSnapshot) {
  const token = await sheetsToken("write");
  const url =
    "https://sheets.googleapis.com/v4/spreadsheets/" +
    encodeURIComponent(spreadsheetId);
  const headers = { Authorization: "Bearer " + token };
  const response = await fetch(
    url +
      "?" +
      new URLSearchParams({
        fields:
          "sheets(properties(sheetId,title,gridProperties),developerMetadata(metadataKey,metadataValue))",
      }),
    { headers, signal: AbortSignal.timeout(15000) },
  );
  if (!response.ok)
    throw new Error(
      `Cannot read workbook tabs (HTTP ${response.status}). Check workbook access and Sheets API setup.`,
    );
  const { sheets = [] } = (await response.json()) as { sheets?: Sheet[] };
  const result = await fetch(url + ":batchUpdate", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ requests: mirrorRequests(sheets, tables) }),
    signal: AbortSignal.timeout(20000),
  });
  if (!result.ok)
    throw new Error(
      `Cannot update job tabs (HTTP ${result.status}). Check that the service account has Editor access.`,
    );
}

const status = {
  enabled: false,
  lastSyncedAt: null as string | null,
  error: null as string | null,
};
export function jobSheetMirrorStatus() {
  return { ...status };
}

export function startDevJobSheetMirror(db: Database) {
  if (
    !process.argv.includes("--local-dev") ||
    process.env.VERCEL ||
    process.env.NODE_ENV === "production" ||
    process.env.TALENTOR_DEV_SHEETS_SYNC !== "true"
  )
    return async () => {};
  status.enabled = true;
  if (
    !process.env.GOOGLE_SERVICE_ACCOUNT_FILE ||
    !process.env.GOOGLE_SHEETS_ID
  ) {
    status.error =
      "Set GOOGLE_SHEETS_ID and GOOGLE_SERVICE_ACCOUNT_FILE to start job sync.";
    return async () => {};
  }
  let active = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void>;
  let lastDigest = "";
  let lastWrite = 0;
  let delay = 15000;
  async function tick() {
    try {
      const tables = stageTables(await readJobStageSnapshot(db));
      const digest = createHash("sha256")
        .update(JSON.stringify(tables))
        .digest("hex");
      if (
        active &&
        (digest !== lastDigest || Date.now() - lastWrite >= 300000)
      ) {
        await writeMirror(tables);
        lastDigest = digest;
        lastWrite = Date.now();
        status.lastSyncedAt = new Date(lastWrite).toISOString();
      }
      status.error = null;
      delay = 15000;
    } catch (error) {
      status.error =
        error instanceof Error ? error.message : "Job sync failed.";
      delay = Math.min(delay * 2, 300000);
    } finally {
      if (active)
        timer = setTimeout(() => {
          pending = tick();
        }, delay);
    }
  }
  pending = tick();
  return async () => {
    active = false;
    clearTimeout(timer);
    await pending;
  };
}
