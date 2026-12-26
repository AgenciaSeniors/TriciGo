-- ============================================================
-- 00840 (TG-444, slice S1 of TG-5) — the switch of the business deliveries pilot
--
-- WHY
--   A business of the pilot is an ordinary approved row of corporate_accounts. The new page
--   will ask for an invitation, a booking permission and a prepaid balance of the business, and
--   none of that stops the doors that already exist: the installed apps, /book and a direct call
--   to the API. Run on the live bodies on 2026-12-23 (docs/superpowers/specs/
--   2026-12-23-tg5-plan-review.md, P1-4): any active employee charged a passenger ride to the
--   shop with a plain INSERT, and an admin of the shop added an active employee with another.
--
-- WHAT
--   1. business_pilot_accounts: which companies are in the pilot. A lock table (RLS, no policy,
--      nothing for anon or authenticated). A company without a row, or with enrolled = false, is
--      an ordinary company and nothing here applies to it. No row is created: the pilot is off.
--   2. admin_set_business_pilot(): the only way in or out. Platform admins only, with a reason,
--      never on a company of their own. Each change leaves a row in admin_actions.
--   3. tg_rides_validate_corporate: a ride cannot start being charged, or attached, to an
--      enrolled company (DETAIL corporate_pilot_only). There is no exception yet: the pilot's own
--      booking arrives in a later migration (S7) and will be the only one. A ride the company was
--      already paying when it was enrolled goes on as before.
--   4. corporate_employees: in an enrolled company no client adds a person, brings one back or
--      puts another person on a row (DETAIL corporate_pilot_invitation_required). Removing a
--      person and changing their role work as today. The invitation (S2) writes from a SECURITY
--      DEFINER function, which this guard lets through.
--
--   The installed apps show both messages as they are: their DETAIL starts with corporate_ and
--   the message is a Spanish sentence (packages/api/src/services/_corporate-rides.ts).
--
-- Needs 00722 applied. tg_rides_validate_corporate is patched in place on the live body, md5-guarded. A later
-- redefinition of it has to keep the "-- 00840" lines, or the old doors open again without any
-- error. Rehearsal: supabase/tests/00840/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

-- 1. Which companies are in the pilot. ------------------------------------
CREATE TABLE IF NOT EXISTS public.business_pilot_accounts (
  corporate_account_id uuid PRIMARY KEY REFERENCES public.corporate_accounts(id) ON DELETE CASCADE,
  enrolled   boolean NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.business_pilot_accounts IS
  '00840: companies in the business deliveries pilot (TG-5). Written only by admin_set_business_pilot(); who and why is in admin_actions.';
ALTER TABLE public.business_pilot_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_pilot_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_pilot_accounts TO service_role;

-- For the functions of the server.
CREATE OR REPLACE FUNCTION public._business_pilot_enrolled(p_account_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.business_pilot_accounts b
                 WHERE b.corporate_account_id = p_account_id AND b.enrolled);
$function$;

-- For a signed-in person: true only about a company they belong to (or for a platform admin).
CREATE OR REPLACE FUNCTION public.is_pilot_business(p_account_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN public._business_pilot_enrolled(p_account_id)
    AND (public.is_admin()
         OR public.corp_is_creator(p_account_id)
         OR EXISTS (SELECT 1 FROM public.corporate_employees ce
                    WHERE ce.corporate_account_id = p_account_id
                      AND ce.user_id = auth.uid() AND ce.is_active));
END;
$function$;

-- 2. The switch. -----------------------------------------------------------
DO $guard$
BEGIN
  -- 00845 adds a check to this function. Running this file again after it would take it out in silence.
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('public.admin_set_business_pilot(uuid,boolean,text)')
               AND md5(prosrc) <> 'da4642215c2fedbdf82c18510060e9ae') THEN
    RAISE EXCEPTION '00840: admin_set_business_pilot was changed by a later migration: do not run this one again';
  END IF;
END
$guard$;
CREATE OR REPLACE FUNCTION public.admin_set_business_pilot(p_account_id uuid, p_enrolled boolean, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_status text;
  v_owner  uuid;
  v_was    boolean;
BEGIN
  IF v_uid IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION USING ERRCODE = '42501',
      MESSAGE = 'Solo un administrador de TriciGo puede cambiar el piloto de negocios.',
      DETAIL = 'not_admin';
  END IF;
  IF p_enrolled IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Indica si la empresa entra al piloto o sale.', DETAIL = 'enrolled_required';
  END IF;
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Escribe el motivo del cambio.', DETAIL = 'reason_required';
  END IF;

  -- One change at a time per company. It does not stop a ride being inserted: that takes the
  -- KEY SHARE of the foreign key.
  SELECT ca.status, ca.created_by INTO v_status, v_owner
  FROM public.corporate_accounts ca WHERE ca.id = p_account_id
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'La empresa no existe.', DETAIL = 'corporate_not_found';
  END IF;
  IF v_owner = v_uid OR EXISTS (SELECT 1 FROM public.corporate_employees ce
                                WHERE ce.corporate_account_id = p_account_id
                                  AND ce.user_id = v_uid AND ce.is_active) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No puedes cambiar el piloto de una empresa a la que perteneces.', DETAIL = 'self_action';
  END IF;
  IF p_enrolled AND v_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Aprueba la empresa antes de sumarla al piloto.', DETAIL = 'corporate_not_approved';
  END IF;

  v_was := public._business_pilot_enrolled(p_account_id);
  IF v_was = p_enrolled THEN
    RETURN jsonb_build_object('enrolled', p_enrolled, 'changed', false);
  END IF;

  INSERT INTO public.business_pilot_accounts (corporate_account_id, enrolled)
  VALUES (p_account_id, p_enrolled)
  ON CONFLICT (corporate_account_id) DO UPDATE SET enrolled = EXCLUDED.enrolled, changed_at = now();

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, reason, old_values, new_values)
  VALUES (v_uid, 'business_pilot_switch', 'corporate_account', p_account_id::text, v_reason,
          jsonb_build_object('enrolled', v_was), jsonb_build_object('enrolled', p_enrolled));

  RETURN jsonb_build_object('enrolled', p_enrolled, 'changed', true);
END;
$function$;

-- 3. The old ways of adding staff. -----------------------------------------
-- SECURITY INVOKER on purpose: current_user is anon or authenticated only for a write that comes
-- straight from the API. A SECURITY DEFINER function writes as its owner (pattern of 00634).
CREATE OR REPLACE FUNCTION public.tg_corporate_employees_pilot_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.user_id = OLD.user_id
     AND NEW.corporate_account_id = OLD.corporate_account_id
     AND NOT (NEW.is_active AND NOT OLD.is_active) THEN
    RETURN NEW;  -- a removal, or a change of role
  END IF;
  IF public.is_pilot_business(NEW.corporate_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este negocio suma personas con una invitación. Desde aquí no se pueden agregar.',
      DETAIL = 'corporate_pilot_invitation_required';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE TRIGGER trg_corporate_employees_pilot_guard
  BEFORE INSERT OR UPDATE ON public.corporate_employees
  FOR EACH ROW EXECUTE FUNCTION public.tg_corporate_employees_pilot_guard();

-- Who may call what. --------------------------------------------------------
REVOKE ALL ON FUNCTION public._business_pilot_enrolled(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_pilot_business(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_set_business_pilot(uuid, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.tg_corporate_employees_pilot_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._business_pilot_enrolled(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.is_pilot_business(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_business_pilot(uuid, boolean, text) TO authenticated, service_role;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._business_pilot_enrolled(uuid)', 'public.is_pilot_business(uuid)',
    'public.admin_set_business_pilot(uuid,boolean,text)', 'public.tg_corporate_employees_pilot_guard()']::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$crlf$;

-- 4. The old ways of booking. ----------------------------------------------
DO $patch$
DECLARE
  c_live CONSTANT text := '48e76f032b380bf3fbe8d1814b4adb5c';  -- the body 00722 leaves
  c_new  CONSTANT text := '93ad95e3313fd4eb17afcb2accd919f5';
  -- After the check of who belongs: a stranger gets the same answer about any company.
  c_at   CONSTANT text := $a$  -- 00722 (TG-9 point 11): the kinds of ride the company pays. A delivery
$a$;
  c_add  CONSTANT text := $b$  -- 00840 (TG-444): nobody charges or attaches a ride to a business of the deliveries pilot
  -- from outside its own page. Only when the company comes into the ride: one it was already
  -- paying goes on.
  IF (TG_OP = 'INSERT'
      OR NEW.corporate_account_id IS DISTINCT FROM OLD.corporate_account_id
      OR (NEW.payment_method = 'corporate' AND NEW.payment_method IS DISTINCT FROM OLD.payment_method))
     AND public._business_pilot_enrolled(NEW.corporate_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este negocio pide sus envíos desde su propia página de TriciGo, no desde aquí.',
      DETAIL = 'corporate_pilot_only';
  END IF;  -- 00840

$b$;
  v_md5 text;
  v_def text;
  v_at  text := replace(c_at, chr(13), '');
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.tg_rides_validate_corporate()'::regprocedure;
  IF v_md5 = c_new THEN
    RAISE NOTICE '00840: tg_rides_validate_corporate already patched';
  ELSIF v_md5 = c_live THEN
    v_def := pg_get_functiondef('public.tg_rides_validate_corporate()'::regprocedure);
    IF (length(v_def) - length(replace(v_def, v_at, ''))) / length(v_at) <> 1 THEN
      RAISE EXCEPTION '00840: the patched segment is not exactly once in the live body';
    END IF;
    EXECUTE replace(v_def, v_at, replace(c_add, chr(13), '') || v_at);
  ELSE
    RAISE EXCEPTION '00840: tg_rides_validate_corporate has an unknown body (md5 %): re-read it from prod and redo the patch', v_md5;
  END IF;

  SELECT md5(prosrc) INTO v_md5 FROM pg_proc
   WHERE oid = 'public.tg_rides_validate_corporate()'::regprocedure;
  IF v_md5 <> c_new THEN
    RAISE EXCEPTION '00840: the patched body has md5 %, expected %', v_md5, c_new;
  END IF;
END
$patch$;

-- Assert the end state. ------------------------------------------------------
DO $check$
DECLARE
  v_role text;
  v_priv text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF has_table_privilege(v_role, 'public.business_pilot_accounts', v_priv) THEN
        RAISE EXCEPTION '00840: % has % on business_pilot_accounts', v_role, v_priv;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.business_pilot_accounts'::regclass)
     OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.business_pilot_accounts'::regclass) THEN
    RAISE EXCEPTION '00840: business_pilot_accounts must have RLS and no policy';
  END IF;
  IF has_function_privilege('anon', 'public.admin_set_business_pilot(uuid,boolean,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.is_pilot_business(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._business_pilot_enrolled(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00840: a client can call a function it must not';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.tg_corporate_employees_pilot_guard()'::regprocedure) THEN
    RAISE EXCEPTION '00840: the staff guard must run as its caller, or it lets every client through';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.tg_rides_validate_corporate()'::regprocedure) THEN
    RAISE EXCEPTION '00840: tg_rides_validate_corporate is no longer SECURITY DEFINER';
  END IF;
  IF (SELECT count(*) FROM pg_trigger
      WHERE tgenabled = 'O' AND ((tgname = 'trg_corporate_employees_pilot_guard' AND tgrelid = 'public.corporate_employees'::regclass)
                              OR (tgname = 'trg_rides_validate_corporate' AND tgrelid = 'public.rides'::regclass))) <> 2 THEN
    RAISE EXCEPTION '00840: a guard is missing or off';
  END IF;
  -- Applying this enrolls nobody.
  IF public._business_pilot_enrolled(gen_random_uuid()) THEN
    RAISE EXCEPTION '00840: an unknown company counts as enrolled';
  END IF;
END
$check$;

RESET lock_timeout;
