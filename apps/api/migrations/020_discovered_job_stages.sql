-- Put legacy unconfirmed job records in discovery without altering confirmation or evidence.
UPDATE records SET data=data || '{"workflowStage":"discovered"}'::jsonb
WHERE kind='job' AND COALESCE(data->>'vacancyConfirmed','false')<>'true';
INSERT INTO activity(actor,action,entity_id,detail)
VALUES('system','jobs.discovery_migrated','job-stages','Existing unconfirmed jobs moved to Discovered jobs; confirmation and evidence preserved');
