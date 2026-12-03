BEGIN;
CREATE TABLE IF NOT EXISTS phonekeep.pending_cards(uid TEXT PRIMARY KEY CHECK(uid ~ '^([0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$'), first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, device_id TEXT NOT NULL, scan_count INTEGER NOT NULL DEFAULT 1 CHECK(scan_count>0));
ALTER TABLE phonekeep.pending_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON phonekeep.pending_cards FROM PUBLIC;
DO $roles$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON phonekeep.pending_cards FROM %I',role_name);
    END IF;
  END LOOP;
END;
$roles$;
COMMIT;
