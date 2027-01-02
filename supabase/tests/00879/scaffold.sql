-- Scaffold of the rehearsal of 00879. The SMS watchdogs as the scaffold of 00810 leaves them; and the notice of a parcel, the
-- claim of a business and the answer of a repeated money operation, each one cut out of the migration that made it, with what
-- they call. The bodies are the ones production has on 2027-01-01, by md5; the claim is the one 00875 leaves. run.sh stands in
-- this folder, so awk finds the migrations.
\ir ../00810/scaffold.sql
CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION postgres;
SET SESSION AUTHORIZATION postgres;
INSERT INTO public.platform_config (key, value) VALUES ('sms_digits_balance_usd', '42.5');

GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text NOT NULL DEFAULT '', role text NOT NULL DEFAULT 'customer',
  is_active boolean NOT NULL DEFAULT true, is_test boolean NOT NULL DEFAULT false);
CREATE TABLE public.rides (id uuid PRIMARY KEY, customer_id uuid, dropoff_address text, corporate_account_id uuid, pickup_at timestamptz);
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
$$ SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.role IN ('admin', 'super_admin')) $$;
CREATE FUNCTION public.log_rpc_attempt(p_rpc text, p_caller uuid, p_target uuid, p_outcome text, p_metadata jsonb) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;

-- cut FUNCTION FILE: the definition, until the line that closes its body.
\set f `awk '/FUNCTION public._third_party_person_name\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00635_*.sql`
:f
\set f `awk '/^CREATE TABLE IF NOT EXISTS public.admin_money_receipts/ { on = 1 } on { print } on && /^\);/ { exit }' ../../migrations/00864_*.sql`
:f
\set f `awk '/FUNCTION public._admin_money_claim\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00864_*.sql`
:f
REVOKE ALL ON FUNCTION public._admin_money_claim(uuid, text, jsonb) FROM PUBLIC, anon, authenticated, service_role;
\set f `awk '/FUNCTION public._support_send\(/ { on = 1 } on { print } on && /^;/ { exit }' ../00873/live-bodies.sql`
:f
\set f `awk '/FUNCTION public._business_parcel_tell_team\(/ { on = 1 } on { print } on && /^\$[a-z]*\$;/ { exit }' ../../migrations/00873_*.sql`
:f
REVOKE ALL ON FUNCTION public._business_parcel_tell_team(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._business_parcel_tell_team(uuid, text) TO service_role;
\ir from-00875.sql
RESET SESSION AUTHORIZATION;

DO $check$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('public._business_parcel_tell_team(uuid,text)', '595cb6f32523a243a347a05df8585eda'),
    ('public.open_business_claim(uuid,text,text,uuid)', '9fbd25abd9a9fe583515edddcefd0b55'),
    ('public._admin_money_claim(uuid,text,jsonb)', '547e7440b66159ba5ca33c778428dc48'),
    ('public.check_sms_login_flow()', '9c4f124253be31679508106a9b83ff3c'),
    ('public.check_sms_delivery_health()', 'bf6f70fa0eccf6204f901585a6231ff3'),
    ('public.alert_sms_insufficient_credit(text,numeric)', 'ff4d0ef846e4d798e1cca57a1cbfc1ce')) v(fn, md5) LOOP
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure(r.fn)) IS DISTINCT FROM r.md5 THEN
      RAISE EXCEPTION 'scaffold: % is not the body of production', r.fn;
    END IF;
  END LOOP;
END
$check$;
