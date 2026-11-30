import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { openDb, migrate } from "../src/db.js";
import { listDiscoveryJobs } from "../src/discovery-jobs.js";
import { discoveryMetrics } from "../src/discovery-metrics.js";
import { scanJobDrive } from "../src/job-drive.js";

function samplePdf() {
  const stream = "BT /F1 14 Tf 50 750 Td (Job Title: Platform Engineer) Tj 0 -24 Td (Company: Example Labs) Tj 0 -24 Td (Location: Singapore) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += "xref\n0 6\n0000000000 65535 f \n";
  for (const offset of offsets) pdf += String(offset).padStart(10, "0") + " 00000 n \n";
  pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

test("Drive PDFs become reviewable Leads and are counted without duplicate imports", async (t) => {
  const db = await openDb(true);
  t.after(() => db.close());
  await migrate(db);
  process.env.TALENTOR_JOB_DRIVE_FOLDER_ID = "synthetic-folder";
  process.env.TALENTOR_JOB_DRIVE_OAUTH_JSON = JSON.stringify({
    client_id: "synthetic.apps.googleusercontent.com", client_secret: "test", refresh_token: "test",
  });
  t.after(() => {
    delete process.env.TALENTOR_JOB_DRIVE_FOLDER_ID;
    delete process.env.TALENTOR_JOB_DRIVE_OAUTH_JSON;
  });
  const pdf = samplePdf();
  const file = {
    id: "synthetic-pdf-file", name: "Vacancy.pdf", size: String(pdf.length),
    md5Checksum: createHash("md5").update(pdf).digest("hex"),
  };
  let downloads = 0;
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input);
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "test", expires_in: 3600 });
    assert.equal(url.hostname, "www.googleapis.com");
    if (url.searchParams.get("alt") === "media") {
      downloads++;
      return new Response(new Uint8Array(pdf));
    }
    assert.match(url.searchParams.get("q") ?? "", /synthetic-folder.*application\/pdf/);
    return Response.json({ files: [file, { ...file, id: "duplicate-pdf-file" }] });
  });

  assert.equal((await scanJobDrive(db)).imported, 1);
  assert.equal((await scanJobDrive(db)).imported, 0);
  assert.equal(downloads, 3);

  const results = await listDiscoveryJobs(db, { stage: "discovered", provider: "drive" });
  assert.equal(results.total, 1);
  assert.equal(results.jobs[0].data.title, "Platform Engineer");
  assert.equal(results.jobs[0].data.company, "Example Labs");
  assert.equal(results.jobs[0].data.location, "Singapore");
  assert.equal(results.jobs[0].data.vacancyConfirmed, false);
  assert.equal((await discoveryMetrics(db)).counts.discovered, 1);
  assert.deepEqual((await discoveryMetrics(db)).sources, [{ source: "Google Drive", count: 1 }]);
});
