CREATE OR REPLACE FUNCTION bump_record_version() RETURNS trigger AS $$
BEGIN
  INSERT INTO record_versions(id,version) VALUES(NEW.id,1)
  ON CONFLICT(id) DO UPDATE SET version=record_versions.version+1;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS record_version_changed ON records;
CREATE TRIGGER record_version_changed AFTER INSERT OR UPDATE ON records FOR EACH ROW EXECUTE FUNCTION bump_record_version();
INSERT INTO record_versions(id,version) SELECT id,1 FROM records ON CONFLICT DO NOTHING;
