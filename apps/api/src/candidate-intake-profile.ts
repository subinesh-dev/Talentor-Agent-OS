import type { Database } from "./db.js";
import { activeHostedDriveFolder } from "./hosted-drive-scope.js";
import { evidencePassages, restoreEvidencePages } from "./match-evidence-verifier.js";
import { loadEmbedder } from "./resume-index.js";

const profileVersion = "local-evidence-1";
const contact = /[^\s@]+@[^\s@]+\.[a-z]{2,}|https?:\/\/|(?:\+?\d[ ().-]*){8,}/i;
const action = /^(?:[•*-]\s*)?(?:built|led|created|managed|developed|designed|delivered|implemented|maintained|improved|supported|coordinated|analyzed|analysed|conducted|automated|published|trained|taught|reduced|increased|processed|performed|deployed|prepared|worked|responsible)\b/i;

export async function prepareCandidateIntakeProfiles(db: Database) {
  const folder = activeHostedDriveFolder();
  if (!folder) return 0;
  const { rows } = await db.query<{ candidate_id: string; resume_hash: string; data: Record<string, unknown> }>(`
    SELECT c.id AS candidate_id, s.resume_hash, c.data
    FROM hosted_drive_import d
    JOIN records c ON c.id=d.candidate_id AND c.kind='candidate'
    JOIN records r ON r.id=d.resume_id AND r.kind='resume'
    JOIN hosted_resume_ingest s ON s.resume_id=d.resume_id AND s.state='indexed'
    WHERE r.data->>'sourceDriveFolderId'=$1 AND c.data->>'intakeProfileVersion' IS DISTINCT FROM $2
    ORDER BY s.resume_id LIMIT 4`, [folder, profileVersion]);
  let prepared = 0;
  for (const row of rows) {
    const { rows: chunks } = await db.query<{ page: number; text: string }>(
      "SELECT page,body AS text FROM resume_chunk WHERE resume_hash=$1 ORDER BY ordinal", [row.resume_hash]);
    const pages = restoreEvidencePages(chunks);
    const evidence = pages.flatMap(evidencePassages).map(({text}) => text)
      .filter(text => text.length >= 38 && text.length <= 360 && action.test(text) && !contact.test(text));
    const statements = [...new Set(evidence)].slice(0, 28);
    let summary = "";
    if (statements.length) {
      const embed = await loadEmbedder();
      const [target, ...vectors] = await embed(["Professional responsibilities, technical skills and demonstrated work accomplishments", ...statements]);
      const ranked = statements.map((text, index) => ({
        text, score: vectors[index].reduce((sum, value, i) => sum + value * target[i], 0),
      })).sort((a, b) => b.score - a.score);
      summary = ranked.slice(0, 2).map(({text}) => text.replace(/^[•*\-]\s*/, "").replace(/[.;]+$/, "") + ".").join(" ");
    }
    const source = typeof row.data.experience === "string" ? row.data.experience : "";
    const skillsSection = source.match(/(?:^|\n)\s*(?:technical skills|skills|core competencies|expertise)\s*[:\n]+([\s\S]{3,500}?)(?=\n\s*(?:work experience|experience|employment|education|projects|certifications|summary|highlights)\b|$)/i)?.[1];
    const skills = typeof row.data.skills === "string" && row.data.skills.trim() ? row.data.skills : skillsSection || "";
    const skillList = [...new Set(skills.split(/[,;|•\n·]+/).map(skill => skill.trim())
      .filter(skill => skill.length >= 2 && skill.length <= 55 && !contact.test(skill)))].slice(0, 12);
    if (!summary && skillList.length) summary = "The résumé lists " + skillList.join(", ") + ".";
    const result = await db.query(`
      UPDATE records SET data=data || $2::jsonb
      WHERE id=$1 AND kind='candidate' AND data=$3::jsonb
      RETURNING id`, [row.candidate_id, JSON.stringify({
      intakeProfileVersion: profileVersion,
      ...(summary ? { summary } : {}),
      ...(skillList.length ? { skills: skillList } : {}),
    }), JSON.stringify(row.data)]);
    prepared += result.rows.length;
  }
  return prepared;
}
