-- Browser research is a distinct queue consumer; existing recruitment tasks retain their semantics.
INSERT INTO agents(id,name,role,tools,instructions)
VALUES ('contact_research','Contact Research','Published job-contact evidence',
  '["browse_public_job","extract_published_contact"]'::jsonb,
  'Research permitted public pages only. Never invent people or contacts, submit forms, authenticate, bypass access controls, or send outreach.')
ON CONFLICT(id) DO NOTHING;

CREATE TABLE contact_research_findings (
  id text PRIMARY KEY,
  task_id text NOT NULL REFERENCES tasks(id),
  job_id text NOT NULL REFERENCES records(id),
  kind text NOT NULL CHECK(kind IN ('email','phone','profile')),
  value text NOT NULL CHECK(length(value) BETWEEN 3 AND 2048),
  person_name text NOT NULL DEFAULT '',
  contact_role text NOT NULL DEFAULT '',
  evidence_url text NOT NULL,
  evidence_excerpt text NOT NULL,
  found_at timestamptz NOT NULL DEFAULT now(),
  review_status text NOT NULL DEFAULT 'unverified' CHECK(review_status IN ('unverified','verified','rejected')),
  reviewed_by text REFERENCES users(id),
  reviewed_at timestamptz,
  review_notes text,
  UNIQUE(task_id,kind,value,evidence_url)
);
CREATE INDEX contact_research_job_idx ON contact_research_findings(job_id,found_at DESC);

CREATE TABLE contact_research_worker_status (
  id integer PRIMARY KEY CHECK(id=1),
  last_seen_at timestamptz,
  last_error text
);
INSERT INTO contact_research_worker_status(id) VALUES (1);

ALTER TABLE contact_research_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE contact_research_worker_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON contact_research_findings, contact_research_worker_status FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON contact_research_findings, contact_research_worker_status FROM %I',r);
    END IF;
  END LOOP;
END $$;
