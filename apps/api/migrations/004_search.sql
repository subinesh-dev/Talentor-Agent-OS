ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK(role IN ('admin','recruiter','client'));
ALTER TABLE users ADD COLUMN client_record_id text REFERENCES records(id);
CREATE TABLE search_mandates (
 id text PRIMARY KEY, client_id text NOT NULL REFERENCES records(id), title text NOT NULL,
 search_type text NOT NULL CHECK(search_type IN ('executive','professional','standard')),
 business_objectives text NOT NULL, success_criteria text NOT NULL, competencies jsonb NOT NULL DEFAULT '[]',
 compensation text NOT NULL DEFAULT '', confidentiality text NOT NULL CHECK(confidentiality IN ('standard','confidential')),
 owner_id text NOT NULL REFERENCES users(id), status text NOT NULL DEFAULT 'briefing' CHECK(status IN ('briefing','active','on_hold','completed','cancelled')),
 version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE search_members (
 mandate_id text REFERENCES search_mandates(id), user_id text REFERENCES users(id), PRIMARY KEY(mandate_id,user_id)
);
CREATE TABLE search_milestones (
 id text PRIMARY KEY, mandate_id text NOT NULL REFERENCES search_mandates(id), title text NOT NULL, due_date date,
 status text NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','in_progress','completed')), version integer NOT NULL DEFAULT 1
);
CREATE TABLE search_companies (
 id text PRIMARY KEY, mandate_id text NOT NULL REFERENCES search_mandates(id), name text NOT NULL, name_key text NOT NULL,
 disposition text NOT NULL CHECK(disposition IN ('target','excluded')), reason text NOT NULL DEFAULT '',
 research_status text NOT NULL DEFAULT 'not_started' CHECK(research_status IN ('not_started','in_progress','reviewed')),
 source_url text NOT NULL DEFAULT '', evidence_notes text NOT NULL DEFAULT '', retrieved_at timestamptz, version integer NOT NULL DEFAULT 1,
 UNIQUE(mandate_id,name_key)
);
CREATE TABLE search_people (
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users(id), name text NOT NULL, email text NOT NULL DEFAULT '',
 phone text NOT NULL DEFAULT '', current_company text NOT NULL DEFAULT '', headline text NOT NULL DEFAULT '',
 profile_url text NOT NULL DEFAULT '', source_url text NOT NULL DEFAULT '', source_notes text NOT NULL DEFAULT '',
 contact_permission text NOT NULL DEFAULT 'unknown' CHECK(contact_permission IN ('unknown','permitted','do_not_contact')),
 permission_notes text NOT NULL DEFAULT '', version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE search_applications (
 id text PRIMARY KEY, mandate_id text NOT NULL REFERENCES search_mandates(id), person_id text NOT NULL REFERENCES search_people(id),
 stage text NOT NULL DEFAULT 'prospect' CHECK(stage IN ('prospect','longlist','screening','shortlist','interview','offer','placed','withdrawn','not_progressing')),
 evidence_summary text NOT NULL DEFAULT '', missing_information text NOT NULL DEFAULT '', decision_notes text NOT NULL DEFAULT '',
 share_consent boolean NOT NULL DEFAULT false, share_consent_notes text NOT NULL DEFAULT '',
 version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(mandate_id,person_id)
);
CREATE TABLE search_assessments (
 id text PRIMARY KEY, application_id text NOT NULL REFERENCES search_applications(id),
 assessor_id text NOT NULL REFERENCES users(id), kind text NOT NULL CHECK(kind IN ('interview','reference')),
 criterion_results jsonb NOT NULL, feedback text NOT NULL, reference_consent_notes text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE search_publications (
 id text PRIMARY KEY, mandate_id text NOT NULL REFERENCES search_mandates(id), application_id text REFERENCES search_applications(id),
 kind text NOT NULL CHECK(kind IN ('shortlist','progress')), snapshot jsonb NOT NULL, created_by text NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE search_feedback (
 id text PRIMARY KEY, publication_id text NOT NULL REFERENCES search_publications(id), author_id text NOT NULL REFERENCES users(id),
 recommendation text NOT NULL CHECK(recommendation IN ('interested','interview_requested','needs_information','not_progressing','acknowledged')),
 notes text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE search_events (
 id bigserial PRIMARY KEY, mandate_id text NOT NULL REFERENCES search_mandates(id), actor_id text NOT NULL REFERENCES users(id),
 action text NOT NULL, entity_id text NOT NULL, detail text NOT NULL, client_visible boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER search_events_immutable BEFORE UPDATE OR DELETE ON search_events FOR EACH ROW EXECUTE FUNCTION protect_activity();
CREATE TRIGGER search_assessments_immutable BEFORE UPDATE OR DELETE ON search_assessments FOR EACH ROW EXECUTE FUNCTION protect_activity();
CREATE TRIGGER search_publications_immutable BEFORE UPDATE OR DELETE ON search_publications FOR EACH ROW EXECUTE FUNCTION protect_activity();
CREATE TRIGGER search_feedback_immutable BEFORE UPDATE OR DELETE ON search_feedback FOR EACH ROW EXECUTE FUNCTION protect_activity();
ALTER TABLE tasks ADD COLUMN mandate_id text REFERENCES search_mandates(id);
CREATE INDEX search_application_mandate_idx ON search_applications(mandate_id,stage);
CREATE INDEX search_member_user_idx ON search_members(user_id,mandate_id);
CREATE INDEX search_task_mandate_idx ON tasks(mandate_id);
