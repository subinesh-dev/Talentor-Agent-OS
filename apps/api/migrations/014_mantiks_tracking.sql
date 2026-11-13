CREATE TABLE IF NOT EXISTS mantiks_seen_jobs (
  job_id text PRIMARY KEY,
  state text NOT NULL CHECK(state IN ('attempted','received','legacy_match')),
  source_url text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mantiks_contact_actions (
  proposal_id text NOT NULL REFERENCES discovery_proposals(id) ON DELETE CASCADE,
  action text NOT NULL CHECK(action IN ('find','email','phone')),
  status text NOT NULL CHECK(status IN ('pending','completed','uncertain')),
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(proposal_id,action)
);

ALTER TABLE mantiks_seen_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE mantiks_contact_actions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON mantiks_seen_jobs, mantiks_contact_actions FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON mantiks_seen_jobs, mantiks_contact_actions FROM %I', r);
    END IF;
  END LOOP;
END $$;
