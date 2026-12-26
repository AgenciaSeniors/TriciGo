-- ============================================================
-- 00843 (TG-444, slice S3 of TG-5) — where a pilot business hands its parcels over, who may ask for a
-- shipment, and what an employee can read of the business
--
-- WHY
--   The page of the pilot needs three answers that the database does not have: from which places a
--   driver can pick up, which of its people may ask for a shipment, and the name and the state of the
--   business for somebody who must not see its money. Today every active employee reads the whole row
--   of corporate_accounts, with the budget and what was spent (00027;
--   docs/superpowers/specs/2026-12-23-tg5-plan-review.md, P2-9).
--
-- WHAT
--   1. business_pickups: the places of a business. One place is a branch and the point where a driver
--      picks up there; two doors of one branch are two places. Its admins keep them, its people read
--      the ones in use. A place is never deleted: a shipment will point to it.
--   2. corporate_employees.can_book: the permission to ask for shipments. It starts as no for
--      everybody, admins and the creator too, and only an admin of that company gives it, while it is
--      in the pilot. It goes when the person goes: somebody who comes back asks again.
--   3. A person who works in a pilot business, and does not manage it, no longer reads their row of
--      corporate_employees. The policy that let them read the company looked for that row, so that
--      closes too, and an installed app does not list the business among the ones that pay a ride (it
--      would refuse every one, 00840). An admin and an ordinary company read as always.
--   4. get_my_businesses(): what such a person can read: the name, the state, their role and whether
--      they may ask for shipments. No money.
--   5. is_corp_admin() asks for an account that works. A blocked admin keeps their last session for up
--      to an hour, and could still add a place, give the permission or make somebody an admin. It
--      closes that for every company, and changes nothing else.
--
-- FOR THE BOOKING (S7)
--   Read both rows FOR SHARE, in this order, before the money: the membership (is_active and can_book)
--   and the place (corporate_account_id and is_active). A removal, a permission taken away or a place
--   out of use then waits for the booking or is seen by it. business_quote_check() (00846) asks only
--   whether the person belongs: it needs can_book too.
--
-- The places of partner_places are of the public and give nothing here: nothing reads them.
-- Needs 00840 and 00842 applied. Rehearsal: supabase/tests/00843/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

-- 0. Who manages a company. ----------------------------------------------------
DO $guard$
BEGIN
  -- The body of 00179, or the one below. pg_get_functiondef keeps a carriage return of a paste.
  IF md5(replace((SELECT prosrc FROM pg_proc WHERE oid = 'public.is_corp_admin(uuid)'::regprocedure), chr(13), ''))
     NOT IN ('18fddc29b4046e10ff1c2a8030c58ab0', '0ea8240dc0da8b0e2f4f7e8a0063c10f') THEN
    RAISE EXCEPTION '00843: is_corp_admin(uuid) is not the function this migration knows: read it again from prod';
  END IF;
END
$guard$;
CREATE OR REPLACE FUNCTION public.is_corp_admin(p_account_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM corporate_employees e
    JOIN users u ON u.id = e.user_id AND u.is_active
    WHERE e.corporate_account_id = p_account_id
      AND e.user_id = auth.uid()
      AND e.role = 'admin'
      AND e.is_active = true
  );
$function$;

-- 1. The places. -------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_pickups (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id) ON DELETE CASCADE,
  -- A letter or a number at least, and no tab or new line: a driver reads them.
  name                 text NOT NULL CHECK (name = btrim(name) AND length(name) <= 60 AND name ~ '[[:alnum:]]' AND name !~ '[[:cntrl:]]'),
  address              text NOT NULL CHECK (address = btrim(address) AND length(address) <= 500 AND address ~ '[[:alnum:]]' AND address !~ '[[:cntrl:]]'),
  -- The box of Cuba of the search and of the dispatch (00526).
  lat                  double precision NOT NULL CHECK (lat BETWEEN 19.3 AND 23.7),
  lng                  double precision NOT NULL CHECK (lng BETWEEN -85.2 AND -73.8),
  instructions         text CHECK (instructions = btrim(instructions) AND length(instructions) <= 200 AND instructions ~ '[[:alnum:]]' AND instructions !~ '[[:cntrl:]]'),
  is_active            boolean NOT NULL DEFAULT true,
  created_by           uuid NOT NULL DEFAULT auth.uid() REFERENCES public.users(id),
  created_at           timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.business_pickups IS
  '00843: the places of a pilot business where a driver picks up. address and instructions are what the driver reads. Its admins write it through RLS, only the columns they are granted; a place out of use keeps its row.';
-- Two places in use with one name could not be told apart when asking for a shipment.
CREATE UNIQUE INDEX IF NOT EXISTS business_pickups_name_key
  ON public.business_pickups (corporate_account_id, lower(name)) WHERE is_active;
-- All of a company: the limit below, and the end of the company.
CREATE INDEX IF NOT EXISTS business_pickups_account_idx ON public.business_pickups (corporate_account_id);
ALTER TABLE public.business_pickups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_pickups FROM PUBLIC, anon, authenticated;
-- By column: who made it and when are not for a client to read or to say, nor to move it to another
-- company.
GRANT SELECT (id, corporate_account_id, name, address, lat, lng, instructions, is_active) ON public.business_pickups TO authenticated;
GRANT INSERT (corporate_account_id, name, address, lat, lng, instructions) ON public.business_pickups TO authenticated;
GRANT UPDATE (name, address, lat, lng, instructions, is_active) ON public.business_pickups TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_pickups TO service_role;

-- is_pilot_business() (00840) is true only for who belongs to it now, and for a platform admin.
DO $policies$
BEGIN
  DROP POLICY IF EXISTS business_pickups_select ON public.business_pickups;
  CREATE POLICY business_pickups_select ON public.business_pickups FOR SELECT TO authenticated
    USING (public.is_pilot_business(corporate_account_id)
           AND (is_active OR public.is_corp_admin(corporate_account_id) OR (SELECT public.is_admin())));
  DROP POLICY IF EXISTS business_pickups_select_operator ON public.business_pickups;
  CREATE POLICY business_pickups_select_operator ON public.business_pickups FOR SELECT TO authenticated
    USING ((SELECT public.is_operator()));
  DROP POLICY IF EXISTS business_pickups_insert ON public.business_pickups;
  CREATE POLICY business_pickups_insert ON public.business_pickups FOR INSERT TO authenticated
    WITH CHECK (public.is_pilot_business(corporate_account_id) AND public.is_corp_admin(corporate_account_id));
  DROP POLICY IF EXISTS business_pickups_update ON public.business_pickups;
  CREATE POLICY business_pickups_update ON public.business_pickups FOR UPDATE TO authenticated
    USING (public.is_pilot_business(corporate_account_id) AND public.is_corp_admin(corporate_account_id))
    WITH CHECK (public.is_pilot_business(corporate_account_id) AND public.is_corp_admin(corporate_account_id));
END
$policies$;

-- 200 rows per company, in use or not: a stop for a loop, not a rule of the business. The lock lines up
-- two at once; it does not stop a ride being inserted, which takes the KEY SHARE of the foreign key.
CREATE OR REPLACE FUNCTION public.tg_business_pickups_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM 1 FROM public.corporate_accounts ca WHERE ca.id = NEW.corporate_account_id FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM public.business_pickups p WHERE p.corporate_account_id = NEW.corporate_account_id) >= 200 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este negocio ya tiene demasiados locales. Escríbele a soporte.', DETAIL = 'corporate_pickup_limit';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE TRIGGER trg_business_pickups_limit
  BEFORE INSERT ON public.business_pickups
  FOR EACH ROW EXECUTE FUNCTION public.tg_business_pickups_limit();

-- 2. The permission to ask for shipments. --------------------------------------
ALTER TABLE public.corporate_employees ADD COLUMN IF NOT EXISTS can_book boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.corporate_employees.can_book IS
  '00843: may ask for shipments of a pilot business. A company admin gives it, apart from the membership; it goes when the person leaves. An ordinary company does not use it.';

-- Whoever writes the row, a server function too: an active membership comes first, and what was given
-- to it does not pass to the next one. From a client, only an admin of that company gives it, and only
-- while it is in the pilot: not the staff of TriciGo, and nobody ahead of time. It is not SECURITY
-- DEFINER on purpose: there, current_user would always be the owner.
CREATE OR REPLACE FUNCTION public.tg_corporate_employees_booking_permission()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT' OR NOT NEW.is_active OR NOT OLD.is_active
     OR NEW.user_id <> OLD.user_id OR NEW.corporate_account_id <> OLD.corporate_account_id THEN
    NEW.can_book := false;
  ELSIF NEW.can_book AND NOT OLD.can_book AND current_user IN ('anon', 'authenticated')
        AND NOT (public.is_corp_admin(NEW.corporate_account_id) AND public.is_pilot_business(NEW.corporate_account_id)) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Solo un administrador del negocio puede dar este permiso.', DETAIL = 'corporate_not_admin';
  END IF;
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE TRIGGER trg_corporate_employees_booking_permission
  BEFORE INSERT OR UPDATE ON public.corporate_employees
  FOR EACH ROW EXECUTE FUNCTION public.tg_corporate_employees_booking_permission();

-- 3. An employee does not read the money of a pilot business. -------------------
DO $policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE schemaname = 'public' AND tablename = 'corporate_employees' AND policyname = 'corporate_employees_self_read'
                   AND qual IN ('(user_id = auth.uid())', '((user_id = auth.uid()) AND (NOT is_pilot_business(corporate_account_id)))')) THEN
    RAISE EXCEPTION '00843: corporate_employees_self_read is not the policy this migration knows: read it again from prod';
  END IF;
  ALTER POLICY corporate_employees_self_read ON public.corporate_employees
    USING (user_id = auth.uid() AND NOT public.is_pilot_business(corporate_account_id));
END
$policy$;

CREATE OR REPLACE FUNCTION public.get_my_businesses()
 RETURNS TABLE(id uuid, name text, status text, role text, can_book boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT ca.id, ca.name, ca.status, e.role, e.can_book
  FROM public.corporate_employees e
  JOIN public.corporate_accounts ca ON ca.id = e.corporate_account_id
  WHERE e.user_id = auth.uid() AND e.is_active AND public._business_pilot_enrolled(ca.id)
  ORDER BY ca.name, ca.id;
$function$;

-- Who may call what. --------------------------------------------------------
REVOKE ALL ON FUNCTION public.tg_business_pickups_limit() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_corporate_employees_booking_permission() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_my_businesses() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_businesses() TO authenticated, service_role;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.tg_business_pickups_limit()', 'public.tg_corporate_employees_booking_permission()',
    'public.get_my_businesses()', 'public.is_corp_admin(uuid)']::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- Assert the end state. ------------------------------------------------------
DO $check$
DECLARE
  v_priv text;
  v_col  text;
  v_open text;
BEGIN
  -- Another way to read the row of the company, or the staff row that opens it, would leave the money in
  -- sight of an employee.
  SELECT string_agg(tablename || '.' || policyname, ', ') INTO v_open FROM pg_policies
  WHERE schemaname = 'public' AND tablename IN ('corporate_accounts', 'corporate_employees') AND cmd IN ('SELECT', 'ALL')
    AND policyname NOT IN ('corporate_accounts_admin_read', 'corporate_accounts_creator_read', 'corporate_accounts_employee_read',
      'corporate_accounts_select_operator', 'corporate_employees_corp_admin_read', 'corporate_employees_select_operator', 'corporate_employees_self_read');
  IF v_open IS NOT NULL THEN
    RAISE EXCEPTION '00843: a policy that this migration does not know reads a company: %', v_open;
  END IF;
  FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
    IF has_table_privilege('anon', 'public.business_pickups', v_priv) OR has_any_column_privilege('anon', 'public.business_pickups', CASE WHEN v_priv IN ('DELETE', 'TRUNCATE') THEN 'SELECT' ELSE v_priv END)
       OR has_table_privilege('authenticated', 'public.business_pickups', v_priv) THEN
      RAISE EXCEPTION '00843: a client role has % on business_pickups', v_priv;
    END IF;
  END LOOP;
  FOREACH v_col IN ARRAY ARRAY['id', 'corporate_account_id', 'created_by', 'created_at'] LOOP
    IF has_column_privilege('authenticated', 'public.business_pickups', v_col, 'UPDATE') THEN
      RAISE EXCEPTION '00843: a client can change business_pickups.%', v_col;
    END IF;
  END LOOP;
  IF has_column_privilege('authenticated', 'public.business_pickups', 'created_by', 'SELECT') THEN
    RAISE EXCEPTION '00843: a client reads who made a place';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.business_pickups'::regclass)
     OR (SELECT count(*) FROM pg_policy WHERE polrelid = 'public.business_pickups'::regclass) <> 4 THEN
    RAISE EXCEPTION '00843: business_pickups must have RLS and its four policies';
  END IF;
  IF has_function_privilege('anon', 'public.get_my_businesses()', 'EXECUTE') THEN
    RAISE EXCEPTION '00843: anon can call get_my_businesses';
  END IF;
  IF (SELECT count(*) FROM pg_trigger WHERE tgenabled = 'O' AND (
        (tgname = 'trg_business_pickups_limit' AND tgrelid = 'public.business_pickups'::regclass)
        OR (tgname = 'trg_corporate_employees_booking_permission' AND tgrelid = 'public.corporate_employees'::regclass))) <> 2 THEN
    RAISE EXCEPTION '00843: a trigger is missing or off';
  END IF;
  -- Nobody may ask for shipments until an admin says so.
  IF NOT EXISTS (SELECT 1 FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
                 WHERE a.attrelid = 'public.corporate_employees'::regclass AND a.attname = 'can_book' AND a.attnotnull
                   AND pg_get_expr(d.adbin, d.adrelid) = 'false') THEN
    RAISE EXCEPTION '00843: can_book does not start as no';
  END IF;
END
$check$;

RESET lock_timeout;
