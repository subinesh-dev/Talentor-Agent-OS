import { initializeRecruiterWorkflowActions } from "./recruiter-workflow-actions.js";
import { initializeCandidateSourcing } from "./candidate-sourcing.js";
import { openDb, migrate, type Database } from "./db.js";
import { bootstrap } from "./bootstrap.js";
import { initializeHostedResumeIndex } from "./hosted-resumes.js";
import { initializeMatchScorecards } from "./job-match-scorecard.js";
import { initializeHostedJobOutputs } from "./hosted-job-outputs.js";
import { initializeHostedDriveIntake } from "./hosted-drive.js";
import { initializeRecruiterWorkspace } from "./recruiter-workspace.js";
import { initializeJobShortlist } from "./job-shortlist.js";

let connection: Promise<Database> | undefined;

export function agentDatabase() {
  if (process.env.TALENTOR_AGENT_SERVER !== "true" || process.env.DATABASE_MODE !== "postgres") {
    throw new Error("The hosted Talentor runtime requires its isolated PostgreSQL database.");
  }
  const endpoint = URL.parse(process.env.DATABASE_URL ?? "");
  const ref = process.env.TALENTOR_AGENT_DATABASE_PROJECT;
  if (!ref || !/^[a-z]{20}$/.test(ref) || !endpoint || !["postgres:", "postgresql:"].includes(endpoint.protocol) ||
      endpoint.searchParams.get("sslmode") !== "verify-full" ||
      !(endpoint.hostname === "db." + ref + ".supabase.co" ||
        (endpoint.hostname.endsWith(".pooler.supabase.com") && endpoint.username.endsWith("." + ref)))) {
    throw new Error("The hosted database must match the selected private Supabase project.");
  }
  return connection ??= (async () => {
    const db = await openDb();
    try {
      await migrate(db);
      await bootstrap(db);
      await initializeHostedResumeIndex(db);
      await initializeHostedJobOutputs(db);
      await initializeJobShortlist(db);
      await initializeRecruiterWorkspace(db);
      await initializeRecruiterWorkflowActions(db);
      await initializeMatchScorecards(db);
      await initializeHostedDriveIntake(db);
      await initializeCandidateSourcing(db);
      return db;
    } catch (error) {
      await db.close();
      throw error;
    }
  })().catch((error) => {
    connection = undefined;
    throw error;
  });
}
