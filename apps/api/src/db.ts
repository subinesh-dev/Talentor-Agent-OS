import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { readFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { agentServerEnabled, config, root } from "./config.js";
export interface Sql {
  query<T = any>(sql: string, params?: any[]): Promise<{ rows: T[] }>;
}
export interface Database extends Sql {
  mode: "postgres" | "embedded";
  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
export async function openDb(
  memory = false,
  dataDir = config.dataDir,
): Promise<Database> {
  if (config.mode === "postgres" && !memory && dataDir === config.dataDir) {
    const secured = agentServerEnabled() ? new URL(process.env.DATABASE_URL ?? "") : undefined;
    const trustedCa = secured && process.env.TALENTOR_DATABASE_CA_BASE64;
    if (secured && !trustedCa) throw new Error("The hosted database needs its trusted CA certificate.");
    secured?.searchParams.delete("sslmode");
    const pool = new pg.Pool({
      connectionString: secured?.href ?? process.env.DATABASE_URL,
      ...(trustedCa ? { ssl: { ca: Buffer.from(trustedCa, "base64").toString("utf8"), rejectUnauthorized: true } } : {}),
      max: 3,
      connectionTimeoutMillis: 10000,
      idleTimeoutMillis: 10000,
    });
    pool.on("error", (error: NodeJS.ErrnoException) => {
      console.warn("An idle database connection closed.", error.code ?? "");
    });
    return {
      mode: "postgres",
      query: async (s, p) => (await pool.query(s, p)) as any,
      transaction: async (fn) => {
        const c = await pool.connect();
        let connectionError: Error | undefined;
        const onConnectionError = (error: Error) => {
          connectionError = error;
        };
        c.on("error", onConnectionError);
        try {
          await c.query("BEGIN");
          const r = await fn(c);
          await c.query("COMMIT");
          return r;
        } catch (e) {
          if (!connectionError) {
            try {
              await c.query("ROLLBACK");
            } catch {
              connectionError = new Error("Database rollback failed.");
            }
          }
          throw e;
        } finally {
          c.removeListener("error", onConnectionError);
          c.release(connectionError);
        }
      },
      close: () => pool.end(),
    };
  }
  await mkdir(dataDir, { recursive: true });
  const p = new PGlite(memory ? "memory://" : path.join(dataDir, "postgres"));
  return {
    mode: "embedded",
    query: async (s, v) => p.query(s, v),
    transaction: async (fn) => p.transaction((tx) => fn(tx)),
    close: () => p.close(),
  };
}
export async function migrate(db: Database) {
  await db.transaction(async (tx) => {
    if (db.mode === "postgres")
      await tx.query("SELECT pg_advisory_xact_lock(724020)");
    await tx.query(
      "CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY)",
    );
    for (const name of [
      "001_foundation",
      "002_operational",
      "003_record_versions",
      "004_search",
      "005_search_intake",
      "006_private_storage",
      "007_backend_only_access",
      "008_discovery",
      "009_discovery_visibility",
      "010_aggregator_discovery",
      "011_source_request_metrics",
      "012_contact_research",
      "013_discovery_providers",
      "014_mantiks_tracking",
      "015_discovery_intelligence",
      "016_mindcase",
      "017_discovery_chat",
      "018_remove_enrich",
      "019_mantiks_scan_budget",
      "020_discovered_job_stages",
      "021_discovery_queue",
      "022_supported_discovery_only",
      "023_discovery_execution_backend",
      "024_discovery_auto",
      "025_mindcase_only",
      "026_discovery_auto_roles",
      "033_job_drive_scan",
      "034_workspace_indexes",
    ]) {
      if (
        !(await tx.query("SELECT name FROM migrations WHERE name=$1", [name]))
          .rows.length
      ) {
        const sql = await readFile(
          path.join(root, `apps/api/migrations/${name}.sql`),
          "utf8",
        ); // migration contains function bodies; execute through backend adapter
        if ("exec" in tx) await (tx as any).exec(sql);
        else await tx.query(sql);
        await tx.query("INSERT INTO migrations(name) VALUES($1)", [name]);
      }
    }
  });
}
export async function audit(
  tx: Sql,
  actor: string,
  action: string,
  id: string,
  detail: string,
) {
  await tx.query(
    "INSERT INTO activity(actor,action,entity_id,detail) VALUES($1,$2,$3,$4)",
    [actor, action, id, detail],
  );
}
