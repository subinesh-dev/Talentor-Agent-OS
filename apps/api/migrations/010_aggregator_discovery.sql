ALTER TABLE discovery_sources DROP CONSTRAINT IF EXISTS discovery_sources_provider_check;
ALTER TABLE discovery_sources ADD CONSTRAINT discovery_sources_provider_check CHECK(provider IN ('greenhouse','lever','ashby','jsearch'));
