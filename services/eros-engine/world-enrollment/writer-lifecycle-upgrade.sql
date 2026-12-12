-- Explicit, administrator-run extension of an EXISTING GPoint Eros writer.
-- This file is not a migration and is never applied by ordinary Deploy.
-- First run the read-only base ACL and pgcrypto-in-public readiness checks.
-- It grants EXECUTE on one bounded routine; it never grants table DELETE.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
  IF current_database() <> 'eros'
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname='eros_world_writer'
      AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
      AND NOT rolinherit AND rolbypassrls AND NOT rolreplication AND rolconnlimit=6)
    OR NOT EXISTS (SELECT FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
      WHERE e.extname='pgcrypto' AND n.nspname='public')
  THEN RAISE EXCEPTION 'verified Eros writer and public pgcrypto are required'; END IF;
  IF EXISTS (SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='engine' AND p.proname='gpoint_unenroll_test_chat'
      AND pg_get_function_identity_arguments(p.oid)='p_owner_uid uuid, p_owner_user_id text, p_creator_id text, p_generation integer'
      AND (NOT p.prosecdef OR p.proowner<>(SELECT oid FROM pg_roles WHERE rolname='eros_ddl')))
  THEN RAISE EXCEPTION 'existing lifecycle routine has unexpected owner or security mode'; END IF;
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
