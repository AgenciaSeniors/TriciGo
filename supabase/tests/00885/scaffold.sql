-- Scaffold of the rehearsal of migration 00885: the fleet tables with the keys, the policies, the guards
-- and the bodies of production (the scaffold of 00676), plus what registers a company: 00601, 00791, 00793
-- and 00796 as they are in master. tests.sql compares the bodies 00885 stands on with the md5 read from
-- production on 2027-01-02.
-- Not as in production: the wallet is the smallest table that lets register_corporate_account run, and that
-- function is without the part of 00863, which only acts when an app calls it directly.
\ir ../00676/scaffold.sql
SET ROLE postgres;
CREATE TYPE public.wallet_account_type AS ENUM ('customer_cash', 'corporate_cash', 'tricicoin');
CREATE TABLE public.wallet_accounts (
  user_id uuid NOT NULL REFERENCES public.users(id),
  account_type public.wallet_account_type NOT NULL,
  PRIMARY KEY (user_id, account_type)
);
CREATE FUNCTION public.ensure_wallet_account(p_user_id uuid, p_type public.wallet_account_type DEFAULT 'customer_cash')
 RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $function$
  INSERT INTO wallet_accounts VALUES (p_user_id, p_type) ON CONFLICT DO NOTHING;
  SELECT p_user_id;
$function$;
\ir ../../migrations/00601_register_corporate_account.sql
\ir ../../migrations/00791_submit_corporate_client_request.sql
\ir ../../migrations/00793_submit_corporate_client_request_keyed.sql
\ir ../../migrations/00796_corporate_request_details.sql
-- leave_fleet of 00676, the only function of production that 00885 replaces.
CREATE OR REPLACE FUNCTION public.leave_fleet(p_member_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_me      uuid := auth.uid();
  v_fleet   uuid;
  v_driver  uuid;
  v_status  text;
  v_trusted text;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  SELECT fm.fleet_id, fm.driver_id, fm.status INTO v_fleet, v_driver, v_status
  FROM public.fleet_members fm
  WHERE fm.id = p_member_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;
  IF v_driver IS DISTINCT FROM v_me THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF v_status NOT IN ('active', 'approved', 'pending_signup', 'inactive') THEN
    RETURN jsonb_build_object('error', 'not_active');
  END IF;

  v_trusted := current_setting('app.trusted_fleet_update', true);
  PERFORM set_config('app.trusted_fleet_update', '1', true);
  UPDATE public.fleet_members SET status = 'inactive'
  WHERE fleet_id = v_fleet AND driver_id = v_me AND status IN ('active', 'approved', 'pending_signup');
  PERFORM set_config('app.trusted_fleet_update', COALESCE(v_trusted, ''), true);

  RETURN jsonb_build_object('success', true);
END
$function$;
REVOKE ALL ON FUNCTION public.leave_fleet(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_fleet(uuid) TO authenticated, service_role;
RESET ROLE;

-- Four people who have nothing yet. handle_new_user makes their row in public.users.
INSERT INTO auth.users (id) VALUES
  ('a8850000-0000-4000-8000-000000000001'), ('a8850000-0000-4000-8000-000000000002'),
  ('a8850000-0000-4000-8000-000000000003'), ('a8850000-0000-4000-8000-000000000004'),
  ('a8850000-0000-4000-8000-000000000005');
UPDATE public.users SET role = 'admin' WHERE id = 'a8850000-0000-4000-8000-000000000003';
