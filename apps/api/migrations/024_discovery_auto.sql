CREATE TABLE discovery_auto(actor text PRIMARY KEY, enabled boolean NOT NULL DEFAULT false, next_run_at timestamptz NOT NULL DEFAULT now(), last_error text);
ALTER TABLE discovery_auto ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON discovery_auto FROM PUBLIC;
UPDATE records SET data=data || '{"removedByRecruiter":true}'::jsonb WHERE kind='client' AND lower(trim(data->>'name'))='tap growth ai';

