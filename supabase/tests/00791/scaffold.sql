-- Scaffold of the rehearsal of migration 00791 (submit_corporate_client_request).
-- 00791 calls register_corporate_account (00601) and then updates the new
-- corporate_accounts row, so the scaffold is:
--   1. supabase/tests/00601/scaffold.sql: the live objects 00601 needs (users,
--      wallets, corporate tables, their INSERT/SELECT policies and triggers),
--      captured from production on 2026-09-27, with Alice, Bob (customers),
--      Carol (admin) and Dave (driver);
--   2. migration 00601 itself, as production has it;
--   3. scaffold-update.sql: the UPDATE side of corporate_accounts that 00791
--      fires (the protect trigger and the corp admin UPDATE policy).
-- Everything is owned by postgres, who applies the migration without
-- superuser, as in production.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
-- The 00601 scaffold runs CREATE SCHEMA IF NOT EXISTS, which needs CREATE on the database.
DO $db$ BEGIN EXECUTE format('GRANT CREATE ON DATABASE %I TO postgres', current_database()); END $db$;

SET ROLE postgres;
\ir ../00601/scaffold.sql
\ir ../../migrations/00601_register_corporate_account.sql
\ir scaffold-update.sql
RESET ROLE;
