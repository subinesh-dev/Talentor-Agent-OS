ALTER TABLE discovery_sources DROP CONSTRAINT IF EXISTS discovery_sources_provider_check;
ALTER TABLE discovery_sources ADD CONSTRAINT discovery_sources_provider_check CHECK(provider IN ('greenhouse','lever','ashby','jsearch','serpapi','jooble','mantiks','enrichlayer'));
ALTER TABLE source_request_metrics DROP CONSTRAINT IF EXISTS source_request_metrics_provider_check;
ALTER TABLE source_request_metrics ADD CONSTRAINT source_request_metrics_provider_check CHECK(provider IN ('greenhouse','lever','ashby','jsearch','serpapi','jooble','mantiks','enrichlayer'));
