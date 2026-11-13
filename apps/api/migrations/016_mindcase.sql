ALTER TABLE discovery_sources DROP CONSTRAINT IF EXISTS discovery_sources_provider_check;
ALTER TABLE discovery_sources ADD CONSTRAINT discovery_sources_provider_check CHECK(provider IN ('greenhouse','lever','ashby','jsearch','serpapi','jooble','mantiks','enrichlayer','mindcase'));
ALTER TABLE source_request_metrics DROP CONSTRAINT IF EXISTS source_request_metrics_provider_check;
ALTER TABLE source_request_metrics ADD CONSTRAINT source_request_metrics_provider_check CHECK(provider IN ('greenhouse','lever','ashby','jsearch','serpapi','jooble','mantiks','enrichlayer','mindcase'));
CREATE TABLE mindcase_runs (
 source_id text PRIMARY KEY REFERENCES discovery_sources(id) ON DELETE CASCADE,
 idempotency_key text NOT NULL, remote_job_id text, params jsonb NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','completed','failed')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE mindcase_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mindcase_runs FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON TABLE mindcase_runs FROM %I',r); END IF;
 END LOOP;
END $$;
