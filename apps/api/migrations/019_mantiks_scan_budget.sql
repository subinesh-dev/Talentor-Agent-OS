ALTER TABLE mantiks_seen_jobs ADD COLUMN source_id text REFERENCES discovery_sources(id) ON DELETE SET NULL;
ALTER TABLE mantiks_seen_jobs ADD COLUMN scan_key text;
CREATE INDEX mantiks_scan_budget ON mantiks_seen_jobs(scan_key,state);
