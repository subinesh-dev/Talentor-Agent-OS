import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  resumeChunks,
  extractMetadata,
  openResumeIndex,
  saveResumeVectors,
  matchJobToResumes,
  listIndexedCandidates,
} from "../src/resume-index.js";

test("extractMetadata parses candidate information accurately", () => {
  const sample = `**Aisha Rodriguez-Chen**
(555) 123-4567 | aisha.rodriguez.chen@email.com | linkedin.com/in/aisharodriguezchen

**Summary**
Experienced AI Engineer with 3+ years developing ML models using Python, Kubernetes and TensorFlow.

**Skills**
* Languages: Python, SQL
* Frameworks: TensorFlow, PyTorch, Kubernetes

**Experience**
Developed fraud detection ML model reducing churn.`;

  const meta = extractMetadata(
    "synthetic_ai_engineer_junior_000032.txt",
    sample,
  );
  assert.equal(meta.candidateName, "Aisha Rodriguez-Chen");
  assert.equal(meta.email, "aisha.rodriguez.chen@email.com");
  assert.equal(meta.title, "ai engineer junior");
  assert.ok(meta.skills.includes("TensorFlow"));
});

test("vector resume index stores and matches candidate vectors with evidence", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "talentor-vec-test-"));
  const db = await openResumeIndex(tmpDir);
  try {
    const mockEmbed = async (texts: string[]) => {
      return texts.map((t) => {
        const v = new Array(384).fill(0.01);
        if (/python|machine learning|ai|tensorflow/i.test(t)) v[0] = 0.9;
        if (/accounting|finance|audit|tax/i.test(t)) v[1] = 0.9;
        return v;
      });
    };

    const mlResume = `**Alex Tech**
(555) 123-4567 | alex@example.com
**Summary**
Machine Learning Engineer specializing in Python and TensorFlow model deployment.
**Skills**
Python, TensorFlow, PyTorch, Kubernetes
**Experience**
Trained computer vision and NLP models on AWS.`;

    const finResume = `**Bob Ledger**
bob@example.com
**Summary**
Certified Public Accountant with 5 years audit and tax preparation experience.
**Skills**
Financial Auditing, GAAP, Tax Filing
**Experience**
Managed corporate accounts and led audits.`;

    const mlChunks = resumeChunks([{ num: 1, text: mlResume }]);
    const finChunks = resumeChunks([{ num: 1, text: finResume }]);

    await saveResumeVectors(
      db,
      "hash-alex",
      "alex.txt",
      mlChunks,
      mockEmbed,
      extractMetadata("synthetic_ml_engineer_001.txt", mlResume),
    );

    await saveResumeVectors(
      db,
      "hash-bob",
      "bob.txt",
      finChunks,
      mockEmbed,
      extractMetadata("synthetic_accountant_002.txt", finResume),
    );

    const firstPage = await listIndexedCandidates(db, "", 0, 1);
    assert.equal(firstPage.total, 2);
    assert.deepEqual(firstPage.items, [
      {
        id: "hash-alex",
        name: "Alex Tech",
        filename: "alex.txt",
        phone: "5551234567",
        email: "alex@example.com",
        excerpt: mlResume.replace(/\s+/g, " ").trim(),
      },
    ]);
    const filtered = await listIndexedCandidates(db, "BOB.TXT", 0, 25);
    assert.equal(filtered.total, 1);
    assert.equal(filtered.items[0].phone, "");
    assert.deepEqual((await listIndexedCandidates(db, "", 2, 1)).items, []);

    const mlJob = {
      id: "job-ml",
      title: "Senior Machine Learning Engineer",
      requirements: [
        "Proficiency in Python and deep learning frameworks",
        "Experience training ML models",
      ],
    };

    const matches = await matchJobToResumes(db, mlJob, 5, mockEmbed);
    assert.ok(matches.length >= 1);
    assert.equal(matches[0].candidateName, "Alex Tech");
    assert.ok(matches[0].score > 50);
    assert.equal(matches[0].criteria.length, 2);
    assert.equal(matches[0].criteria[0].evidence?.page, 1);
    assert.match(matches[0].excerpts[0].text, /Python/);
    assert.equal(matches[0].excerpts[0].page, 1);
    assert.equal(matches[0].criteria[0].status, "partial");

    const reviewed = await matchJobToResumes(
      db,
      {
        ...mlJob,
        requirements: ["Certified Public Accountant"],
        niceToHaves: ["Kubernetes"],
      },
      5,
      mockEmbed,
    );
    assert.equal(reviewed[0].candidateName, "Bob Ledger");
    assert.deepEqual(
      reviewed[0].criteria.map(({ priority, status, evidence }) => [
        priority,
        status,
        evidence?.page,
      ]),
      [
        ["must", "supported", 1],
        ["nice", "missing", undefined],
      ],
    );
    assert.equal(reviewed[0].score, 67);
    assert.equal(reviewed[1].candidateName, "Alex Tech");
    assert.equal(reviewed[1].criteria[1].status, "supported");

    const focused = await matchJobToResumes(
      db,
      {
        ...mlJob,
        requirements: [],
        niceToHaves: [],
        instruction: "Prioritize candidates with Certified Public Accountant.",
      },
      1,
      mockEmbed,
    );
    assert.equal(focused.length, 1);
    assert.equal(focused[0].candidateName, "Bob Ledger");
    assert.deepEqual(
      focused[0].criteria.map(({ priority, status, evidence }) => [
        priority,
        status,
        evidence?.page,
      ]),
      [["focus", "supported", 1]],
    );

    // Exclude Bob from the semantic pool and confirm full-text search still
    // retrieves his documented must-have.
    await db.query(
      `INSERT INTO indexed_resume(hash, file_name, model)
       SELECT 'decoy-' || n, 'resume-' || n || '.pdf', 'test' FROM generate_series(1, 31) AS n`,
    );
    await db.query(
      `INSERT INTO resume_chunk(resume_hash, ordinal, page, body, embedding)
       SELECT hash, 0, 1, 'Python development', $1::vector
       FROM indexed_resume WHERE model = 'test'`,
      [JSON.stringify((await mockEmbed(["Python"]))[0])],
    );
    const lexicalRescue = await matchJobToResumes(
      db,
      {
        ...mlJob,
        requirements: ["Certified Public Accountant"],
        niceToHaves: [],
      },
      1,
      mockEmbed,
    );
    assert.equal(lexicalRescue[0].candidateName, "Bob Ledger");
  } finally {
    await db.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
