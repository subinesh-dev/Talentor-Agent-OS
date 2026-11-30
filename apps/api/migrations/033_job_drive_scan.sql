CREATE TABLE job_drive_scan (
  folder_id text PRIMARY KEY,
  cursor text,
  lease_token text,
  leased_until timestamptz
);
ALTER TABLE job_drive_scan ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE job_drive_scan FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON TABLE job_drive_scan FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE job_drive_scan FROM authenticated;
  END IF;
END $$;
