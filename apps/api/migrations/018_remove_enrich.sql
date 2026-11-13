-- Retain imported jobs and historical source references; retire collection only.
UPDATE discovery_sources SET enabled=false,lease_token=NULL,lease_until=NULL WHERE provider='enrichlayer';
UPDATE discovery_chat_requests SET status='failed',summary='{"error":"Enrich Layer provider has been removed."}'::jsonb WHERE provider='enrichlayer' AND status IN ('queued','running','waiting');
