CREATE TABLE discovery_chat_runs (
 id text PRIMARY KEY, actor text NOT NULL, client_key text NOT NULL, parent_id text REFERENCES discovery_chat_runs(id),
 message text NOT NULL, reply text, status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','planning','running','waiting','completed','partial','failed','clarification','cancelled')),
 plan jsonb, model_calls integer NOT NULL DEFAULT 0, lease_token text, lease_until timestamptz,
 next_run_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(actor,client_key)
);
CREATE UNIQUE INDEX discovery_chat_one_active ON discovery_chat_runs(actor) WHERE status IN ('queued','planning','running','waiting');
CREATE INDEX discovery_chat_due ON discovery_chat_runs(next_run_at) WHERE status IN ('queued','planning','running','waiting');
CREATE TABLE discovery_chat_requests (
 id text PRIMARY KEY, run_id text NOT NULL REFERENCES discovery_chat_runs(id), position integer NOT NULL,
 provider text NOT NULL, source_id text REFERENCES discovery_sources(id),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','waiting','completed','failed','cancelled')),
 attempts integer NOT NULL DEFAULT 0, summary jsonb, UNIQUE(run_id,position)
);
CREATE TABLE discovery_chat_events (
 id bigserial PRIMARY KEY, run_id text NOT NULL REFERENCES discovery_chat_runs(id), request_id text REFERENCES discovery_chat_requests(id),
 provider text NOT NULL, kind text NOT NULL, payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX discovery_chat_event_run ON discovery_chat_events(run_id,id);
CREATE TRIGGER discovery_chat_events_immutable BEFORE UPDATE OR DELETE ON discovery_chat_events FOR EACH ROW EXECUTE FUNCTION protect_activity();
DO $$ DECLARE t text; r text; BEGIN
 FOREACH t IN ARRAY ARRAY['discovery_chat_runs','discovery_chat_requests','discovery_chat_events'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC',t);
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON TABLE %I FROM %I',t,r); END IF;
 END LOOP; END LOOP;
END $$;
