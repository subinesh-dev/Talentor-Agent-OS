import assert from "node:assert/strict";
import { test } from "node:test";
import { migrate, openDb } from "../src/db.js";
import {
  moveJobToVerification,
  readJobStageSnapshot,
} from "../src/discovery-jobs.js";
import { mirrorRequests, stageTables } from "../src/sheets-job-mirror.js";

test("job stage snapshot moves a job between tabs and omits private contact data", async () => {
  const db = await openDb(true);
  try {
    await migrate(db);
    await db.query(
      "INSERT INTO records(id,kind,data) VALUES($1,'job',$2::jsonb)",
      [
        "job-1",
        JSON.stringify({
          title: "=Untrusted formula",
          contactEmail: "private@example.com",
        }),
      ],
    );
    await db.query(
      "INSERT INTO records(id,kind,data) VALUES($1,'job',$2::jsonb)",
      [
        "removed",
        JSON.stringify({ vacancyConfirmed: true, removedByRecruiter: true }),
      ],
    );
    const snapshot = () => readJobStageSnapshot(db).then(stageTables);
    let tables = await snapshot();
    assert.deepEqual(
      [tables.Results.length, tables.Review.length, tables.Confirmed.length],
      [2, 1, 1],
    );
    assert.ok(!JSON.stringify(tables).includes("private@example.com"));
    assert.match(
      JSON.stringify(mirrorRequests([], tables)),
      /"stringValue":"=Untrusted formula"/,
    );
    await moveJobToVerification(db, "job-1", { id: "test", role: "recruiter" });
    tables = await snapshot();
    assert.deepEqual(
      [tables.Results.length, tables.Review.length, tables.Confirmed.length],
      [1, 2, 1],
    );
    await db.query("UPDATE records SET data=data||$1::jsonb WHERE id=$2", [
      JSON.stringify({ vacancyConfirmed: true }),
      "job-1",
    ]);
    tables = await snapshot();
    assert.deepEqual(
      [tables.Results.length, tables.Review.length, tables.Confirmed.length],
      [1, 1, 2],
    );
  } finally {
    await db.close();
  }
});

test("sync refuses unmanaged tabs and clears old rows in managed columns", () => {
  const tables = stageTables([]);
  const properties = {
    sheetId: 42,
    title: "Results",
    gridProperties: { rowCount: 100, columnCount: 20 },
  };
  assert.throws(
    () => mirrorRequests([{ properties }], tables),
    /already exists/,
  );
  const requests = mirrorRequests(
    [
      {
        properties,
        developerMetadata: [
          {
            metadataKey: "talentor_dev_job_mirror_v1",
            metadataValue: "Results",
          },
        ],
      },
    ],
    tables,
  ) as any[];
  assert.equal(requests[0].updateCells.range.endRowIndex, 100);
  assert.equal(requests[0].updateCells.rows.length, 1);
  assert.equal(requests[0].updateCells.fields, "userEnteredValue");
});
