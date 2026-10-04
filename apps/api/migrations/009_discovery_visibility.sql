ALTER TABLE discovery_sources ADD COLUMN scan_phase text NOT NULL DEFAULT 'idle' CHECK(scan_phase IN ('idle','fetching','validating'));
ALTER TABLE discovery_sources ADD COLUMN scan_started_at timestamptz;
