CREATE TABLE source_request_metrics (
  request_day date NOT NULL,
  provider text NOT NULL CHECK(provider IN ('greenhouse','lever','ashby','jsearch')),
  request_count integer NOT NULL DEFAULT 0 CHECK(request_count >= 0),
  PRIMARY KEY (request_day, provider)
);
CREATE TABLE source_request_tracking (
  id integer PRIMARY KEY CHECK(id = 1),
  started_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO source_request_tracking(id) VALUES (1);
CREATE INDEX discovery_proposals_retrieved_at_idx ON discovery_proposals(retrieved_at);
ALTER TABLE source_request_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_request_tracking ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON source_request_metrics, source_request_tracking FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON source_request_metrics, source_request_tracking FROM %I', r);
    END IF;
  END LOOP;
END $$;
