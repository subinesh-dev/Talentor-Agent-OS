ALTER TABLE search_people ADD COLUMN intake_record_id text UNIQUE REFERENCES records(id);
