-- Scaffold of the 00840 rehearsal: the one of 00675 (users and the corporate tables with every live
-- policy, grant and helper), brought up to date with the migrations that came after it: 00675 (staff
-- policies and the creator's guard) and 00722 (the ride gate). run.sh compares the md5 of the two
-- live functions 00840 touches or leans on. Added here: what 00722 reads of rides and
-- corporate_accounts, and admin_actions.
\ir ../00675/scaffold.sql
SET SESSION AUTHORIZATION tricigo_owner;
ALTER TABLE public.corporate_accounts ADD COLUMN allowed_service_types text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.rides ADD COLUMN service_type text NOT NULL DEFAULT 'moto_standard',
  ADD COLUMN ride_mode text NOT NULL DEFAULT 'passenger';
GRANT UPDATE ON public.rides TO authenticated;
GRANT ALL ON public.rides TO service_role;
INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES ('d0000000-0000-4000-8000-000000000004', 'corporate_cash', 100000);
CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), admin_id uuid NOT NULL REFERENCES public.users(id),
  action text NOT NULL, target_type text NOT NULL, target_id text NOT NULL,
  old_values jsonb, new_values jsonb, reason text, created_at timestamptz NOT NULL DEFAULT now());
\ir ../../migrations/00675_corporate_employee_write_policies.sql
\ir ../../migrations/00722_corporate_allowed_ride_kinds.sql
-- As the project has been since before 2026-10-30: a new table is born open to every client role, so
-- the REVOKE of the migration is what closes it.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
RESET SESSION AUTHORIZATION;
