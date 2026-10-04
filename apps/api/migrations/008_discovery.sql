CREATE TABLE discovery_monitor (
 id integer PRIMARY KEY CHECK(id=1), enabled boolean NOT NULL DEFAULT false,
 interval_minutes integer NOT NULL DEFAULT 60 CHECK(interval_minutes BETWEEN 15 AND 1440),
 worker_seen_at timestamptz
);
INSERT INTO discovery_monitor(id) VALUES(1);
CREATE TABLE discovery_sources (
 id text PRIMARY KEY, provider text NOT NULL CHECK(provider IN ('greenhouse','lever','ashby')),
 board text NOT NULL, company_name text NOT NULL, enabled boolean NOT NULL DEFAULT true,
 next_run_at timestamptz NOT NULL DEFAULT now(), lease_token text, lease_until timestamptz,
 failures integer NOT NULL DEFAULT 0, last_run_at timestamptz, last_error text, last_summary jsonb,
 UNIQUE(provider,board)
);
CREATE TABLE discovery_proposals (
 id text PRIMARY KEY, source_id text NOT NULL REFERENCES discovery_sources(id),
 fingerprint text NOT NULL UNIQUE, data jsonb NOT NULL, retrieved_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 reviewed_by text, reviewed_at timestamptz, record_id text, review_note text
);
CREATE INDEX discovery_due ON discovery_sources(next_run_at);
CREATE INDEX discovery_pending ON discovery_proposals(status,retrieved_at);
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['discovery_monitor','discovery_sources','discovery_proposals'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC',t);
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON TABLE %I FROM %I',t,r); END IF;
 END LOOP; END LOOP; END $$;
