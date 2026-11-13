ALTER TABLE discovery_sources ADD COLUMN IF NOT EXISTS search_mode text NOT NULL DEFAULT 'broad_jobs' CHECK(search_mode IN ('company_jobs','broad_jobs','exact_verification'));
ALTER TABLE discovery_sources ADD COLUMN IF NOT EXISTS company_domain text;
ALTER TABLE discovery_sources ADD COLUMN IF NOT EXISTS search_keyword text;
ALTER TABLE discovery_sources ADD COLUMN IF NOT EXISTS publication_window_days integer NOT NULL DEFAULT 30;
ALTER TABLE discovery_sources ADD COLUMN IF NOT EXISTS target_job_url text;
ALTER TABLE discovery_sources ADD COLUMN IF NOT EXISTS provider_config jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE discovery_proposals ADD COLUMN IF NOT EXISTS provider_job_id text;
ALTER TABLE discovery_proposals ADD COLUMN IF NOT EXISTS company_domain text;
ALTER TABLE discovery_proposals ADD COLUMN IF NOT EXISTS is_reposted boolean NOT NULL DEFAULT false;
ALTER TABLE discovery_proposals ADD COLUMN IF NOT EXISTS repost_group_id text;
ALTER TABLE discovery_proposals ADD COLUMN IF NOT EXISTS agency_restriction_status text NOT NULL DEFAULT 'no_restriction_detected' CHECK(agency_restriction_status IN ('no_restriction_detected','agency_restricted','requires_manual_review'));
ALTER TABLE discovery_proposals ADD COLUMN IF NOT EXISTS agency_restriction_evidence text;
ALTER TABLE discovery_proposals ADD COLUMN IF NOT EXISTS contact_evidence jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS discovery_proposals_repost_idx ON discovery_proposals(repost_group_id);
CREATE INDEX IF NOT EXISTS discovery_proposals_company_domain_idx ON discovery_proposals(company_domain);
CREATE INDEX IF NOT EXISTS discovery_proposals_agency_res_idx ON discovery_proposals(agency_restriction_status);
