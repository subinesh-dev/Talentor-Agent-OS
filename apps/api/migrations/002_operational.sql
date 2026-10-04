CREATE TABLE IF NOT EXISTS retired_demo_entities(id text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS sheet_imports(id text PRIMARY KEY, actor text NOT NULL, source text NOT NULL, counts jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS record_versions(id text PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE, version integer NOT NULL DEFAULT 1, sheet_hash text);
