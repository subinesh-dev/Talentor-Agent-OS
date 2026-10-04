-- Operational records are accessed through the authenticated backend, never the public Data API.
-- The trusted backend connects as the table owner / privileged migration role.
DO $$
DECLARE table_name text; client_role text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['migrations','users','sessions','records','agents','tasks','approvals','activity','usage','retired_demo_entities','sheet_imports','record_versions','private_resumes','search_mandates','search_members','search_milestones','search_companies','search_people','search_applications','search_assessments','search_publications','search_feedback','search_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);
    FOREACH client_role IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=client_role) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I',table_name,client_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;
