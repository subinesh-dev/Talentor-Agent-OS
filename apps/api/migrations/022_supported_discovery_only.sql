-- Retain recovery data and audit history, remove retired-provider jobs from active views.
UPDATE discovery_sources SET enabled=false,lease_token=NULL,lease_until=NULL
 WHERE provider NOT IN ('mindcase','greenhouse','lever','ashby');
UPDATE records r SET data=data || '{"retiredDiscoveryProvider":true}'::jsonb
 WHERE kind='job' AND (data->>'provider' IN ('mantiks','jsearch','serpapi','jooble','enrichlayer','linkup')
 OR EXISTS(SELECT 1 FROM discovery_proposals p JOIN discovery_sources s ON s.id=p.source_id
 WHERE (p.record_id=r.id OR p.fingerprint=r.fingerprint OR p.id=r.data->>'discoveryProposalId')
 AND s.provider NOT IN ('mindcase','greenhouse','lever','ashby')));
UPDATE discovery_proposals SET status='rejected',reviewed_at=now(),review_note='Retired provider removed from active job lists by user request'
 WHERE status='pending' AND source_id IN(SELECT id FROM discovery_sources WHERE provider NOT IN ('mindcase','greenhouse','lever','ashby'));
UPDATE discovery_chat_runs r SET status='cancelled',lease_token=NULL,lease_until=NULL,
 reply='This search used a removed provider. Start a new search with Mindcase or a public board.',updated_at=now()
 WHERE status IN ('queued','planning','running','waiting') AND EXISTS(
 SELECT 1 FROM jsonb_array_elements(COALESCE(r.plan->'searches','[]'::jsonb)) s WHERE s->>'provider' NOT IN ('mindcase','greenhouse','lever','ashby'));
INSERT INTO activity(actor,action,entity_id,detail) VALUES('system','discovery.providers_retired','discovery','Retired provider sources disabled and imported jobs removed from active lists; recovery data retained');
