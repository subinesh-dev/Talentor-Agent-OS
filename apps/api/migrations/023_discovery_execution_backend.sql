ALTER TABLE discovery_chat_runs ADD COLUMN execution_backend text NOT NULL DEFAULT 'local_worker' CHECK(execution_backend IN ('local_worker','vercel_queue'));
UPDATE discovery_chat_runs SET execution_backend='vercel_queue' WHERE status IN ('queued','planning','running','waiting') AND id IN (SELECT run_id FROM discovery_queue_outbox);
