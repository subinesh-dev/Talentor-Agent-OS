CREATE TABLE discovery_queue_outbox (
 run_id text PRIMARY KEY REFERENCES discovery_chat_runs(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz,
 message_id text, attempts integer NOT NULL DEFAULT 0, lease_token text,lease_until timestamptz,
 last_error text
);
ALTER TABLE discovery_queue_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON discovery_queue_outbox FROM PUBLIC;
DO $$ DECLARE r text; BEGIN FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON discovery_queue_outbox FROM %I',r); END IF;
 END LOOP; END $$;
INSERT INTO discovery_queue_outbox(run_id) SELECT id FROM discovery_chat_runs
 WHERE status IN ('queued','planning','running','waiting') ON CONFLICT DO NOTHING;
