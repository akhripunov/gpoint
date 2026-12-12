-- PROPOSED protected ACL contract, NOT a migration and not auto-applied.
-- Run only as authorized cluster administrator against verified dedicated Eros DB.
-- New role starts NOLOGIN; provision password/login through protected secrets
-- lifecycle only after exact ACL and isolation verification.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
  IF current_database() <> 'eros' OR EXISTS(SELECT FROM pg_roles WHERE rolname='eros_world_writer')
  THEN RAISE EXCEPTION 'Expected verified Eros database and new writer role'; END IF;
END $$;
CREATE ROLE eros_world_writer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS NOREPLICATION CONNECTION LIMIT 6;
GRANT CONNECT ON DATABASE eros TO eros_world_writer;
GRANT USAGE ON SCHEMA engine TO eros_world_writer;
GRANT SELECT(id,user_id,instance_id,channel,archived) ON engine.chat_sessions TO eros_world_writer;
GRANT SELECT(id,owner_uid,status,genome_id) ON engine.persona_instances TO eros_world_writer;
GRANT SELECT(owner_uid,stories_enabled,town_enabled), INSERT(owner_uid,stories_enabled,town_enabled), UPDATE(stories_enabled,town_enabled) ON engine.world_enrollments TO eros_world_writer;
GRANT SELECT(owner_uid,content), INSERT(owner_uid,content), UPDATE(content,updated_at) ON engine.world_worldviews TO eros_world_writer;
-- User-controlled arbitrary DELETE remains forbidden. This one routine can
-- only remove an enrollment whose UUID is the server's test-chat UUIDv5
-- derived from an owner, creator, and positive generation tuple. pgcrypto is
-- a fail-closed prerequisite because PostgreSQL text cannot carry the NUL
-- separators used by GPoint's UUIDv5 identity contract.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_extension WHERE extname='pgcrypto')
  THEN RAISE EXCEPTION 'pgcrypto extension is required for test-chat identity verification'; END IF;
END $$;
CREATE OR REPLACE FUNCTION engine.gpoint_unenroll_test_chat(
  p_owner_uid uuid, p_owner_user_id text, p_creator_id text, p_generation integer
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, engine
SET row_security = off
AS $$
DECLARE
  name_bytes bytea;
  hashed bytea;
  expected_uid uuid;
BEGIN
  IF p_owner_uid IS NULL OR p_owner_user_id IS NULL OR p_creator_id IS NULL OR p_generation IS NULL
    OR p_owner_user_id !~ '^[A-Za-z0-9_-]{1,64}$'
    OR p_creator_id !~ '^[A-Za-z0-9_-]{1,64}$'
    OR p_generation < 1
  THEN RAISE EXCEPTION 'invalid test-chat identity proof' USING ERRCODE='22023'; END IF;
  name_bytes := convert_to(p_owner_user_id, 'UTF8') || decode('00', 'hex') ||
                convert_to(p_creator_id, 'UTF8') || decode('00', 'hex') ||
                convert_to(p_generation::text, 'UTF8');
  hashed := public.digest(uuid_send('ef9d4c22-5c0c-5f37-94b9-84bdc98cc978'::uuid) || name_bytes, 'sha1');
  hashed := set_byte(hashed, 6, (get_byte(hashed, 6) & 15) | 80);
  hashed := set_byte(hashed, 8, (get_byte(hashed, 8) & 63) | 128);
  expected_uid := (substr(encode(hashed, 'hex'), 1, 8) || '-' ||
                   substr(encode(hashed, 'hex'), 9, 4) || '-' ||
                   substr(encode(hashed, 'hex'), 13, 4) || '-' ||
                   substr(encode(hashed, 'hex'), 17, 4) || '-' ||
                   substr(encode(hashed, 'hex'), 21, 12))::uuid;
  IF expected_uid <> p_owner_uid THEN
    RAISE EXCEPTION 'test-chat identity proof mismatch' USING ERRCODE='42501';
  END IF;
  DELETE FROM engine.world_enrollments WHERE owner_uid = p_owner_uid;
  RETURN FOUND;
END
$$;
ALTER FUNCTION engine.gpoint_unenroll_test_chat(uuid, text, text, integer) OWNER TO eros_ddl;
REVOKE ALL ON FUNCTION engine.gpoint_unenroll_test_chat(uuid, text, text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION engine.gpoint_unenroll_test_chat(uuid, text, text, integer) TO eros_world_writer;
COMMIT;
