-- Reuse the pre-keyed request fixture and the unchanged keyed RPC.
\ir ../00793/scaffold.sql
SET ROLE postgres;
\ir ../../migrations/00793_submit_corporate_client_request_keyed.sql
CREATE TABLE public.driver_fleets (corporate_account_id uuid UNIQUE REFERENCES public.corporate_accounts(id));
INSERT INTO public.users (id, role, full_name) VALUES ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','super_admin','Eve');
RESET ROLE;
INSERT INTO public.users (id, role, full_name) VALUES ('00000000-0000-0000-0000-000000000099','customer','Anonymous');
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'operator';
ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'marketing';
INSERT INTO public.users (id, role, full_name) VALUES
  ('00000000-0000-0000-0000-000000000011','operator','Operator'),
  ('00000000-0000-0000-0000-000000000012','marketing','Marketing');
