CREATE TABLE private_resumes (id text PRIMARY KEY, bytes bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), CHECK(octet_length(bytes) <= 3145728));
