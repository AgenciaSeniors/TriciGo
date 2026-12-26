-- Scaffold of the rehearsal of migration 00822: ops_set_driver_status and send_driver_status_email as
-- they are in production (read on 2026-12-24, checked by their md5 at the end), the e-mail trigger on
-- driver_profiles, the columns they use, admin_actions with its real policies, and stubs:
-- net.http_post records each request in net._calls instead of sending it, _user_mailable_email returns
-- users.email, get_service_role_key a fixed text, _ops_user_push records the push in rehearsal_push,
-- _pay_driver_approval_bonus pays nothing. auth.uid() reads request.jwt.claim.sub.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE SCHEMA net AUTHORIZATION postgres;
CREATE SCHEMA auth AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

SET ROLE postgres;

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
AS $f$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;

CREATE TYPE public.driver_status AS ENUM ('pending_verification', 'under_review', 'approved', 'rejected', 'suspended');

CREATE TABLE public.users (id uuid PRIMARY KEY, full_name text, email text, role text NOT NULL DEFAULT 'customer');

CREATE TABLE public.driver_profiles (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.users (id),
  status public.driver_status NOT NULL DEFAULT 'pending_verification',
  is_online boolean NOT NULL DEFAULT false,
  approved_at timestamptz,
  suspended_at timestamptz,
  suspended_reason text
);
CREATE TABLE public.vehicles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid, is_active boolean);
CREATE TABLE public.driver_first_approvals (driver_profile_id uuid PRIMARY KEY, first_approved_at timestamptz NOT NULL);

CREATE TABLE public.admin_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid,
  action text NOT NULL,
  target_type text,
  target_id text,
  old_values jsonb,
  new_values jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_actions_target_id_created_at_idx ON public.admin_actions (target_id, created_at DESC);

CREATE FUNCTION public.is_ops_staff() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $f$ SELECT COALESCE((SELECT u.role IN ('admin', 'super_admin', 'operator') FROM public.users u WHERE u.id = auth.uid()), false) $f$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_catalog'
AS $f$ SELECT COALESCE((SELECT u.role IN ('admin', 'super_admin') FROM public.users u WHERE u.id = auth.uid()), false) $f$;

-- As in production: only an admin reads the actions.
ALTER TABLE public.admin_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY aa_select ON public.admin_actions FOR SELECT USING ((SELECT public.is_admin()));
GRANT ALL ON public.admin_actions TO anon, authenticated, service_role;

CREATE TABLE net._calls (id bigserial PRIMARY KEY, body jsonb);
CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb) RETURNS bigint
LANGUAGE sql AS $f$ INSERT INTO net._calls (body) VALUES (body) RETURNING id $f$;
CREATE FUNCTION public.get_service_role_key() RETURNS text LANGUAGE sql AS $f$ SELECT 'rehearsal-key'::text $f$;
CREATE FUNCTION public._user_mailable_email(p_user_id uuid) RETURNS text
LANGUAGE sql STABLE AS $f$ SELECT u.email FROM public.users u WHERE u.id = p_user_id $f$;

CREATE FUNCTION public._ops_target_refusal(p_user_id uuid) RETURNS text LANGUAGE sql STABLE
AS $f$ SELECT CASE WHEN p_user_id = auth.uid() THEN 'self_action' END $f$;
CREATE FUNCTION public._ops_allow(p_ids uuid[]) RETURNS void LANGUAGE sql AS $f$ SELECT $f$;
CREATE FUNCTION public._pay_driver_approval_bonus(p_driver_profile_id uuid, p_paid_by uuid) RETURNS jsonb
LANGUAGE sql AS $f$ SELECT jsonb_build_object('status', 'disabled') $f$;
CREATE TABLE public.rehearsal_push (body text, data jsonb);
CREATE FUNCTION public._ops_user_push(p_rpc text, p_target uuid, p_user_id uuid, p_title text, p_body text, p_data jsonb) RETURNS void
LANGUAGE sql AS $f$ INSERT INTO public.rehearsal_push VALUES (p_body, p_data) $f$;

-- Production body (00672 patched by 00691).
CREATE OR REPLACE FUNCTION public.ops_set_driver_status(p_driver_id uuid, p_status text,
                                                        p_expected_status text, p_reason text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_me      uuid := auth.uid();
  v_reason  text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_dp      public.driver_profiles%ROWTYPE;
  v_refusal text;
  v_title   text;
  v_body    text;
  v_first   boolean := false;
  v_bonus   jsonb;
BEGIN
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('approved', 'rejected', 'suspended') THEN
    RETURN jsonb_build_object('error', 'invalid_status');
  END IF;
  IF p_status IN ('rejected', 'suspended') AND (v_reason IS NULL OR length(v_reason) < 3) THEN
    RETURN jsonb_build_object('error', 'reason_required');
  END IF;

  SELECT * INTO v_dp FROM public.driver_profiles WHERE id = p_driver_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'driver_not_found');
  END IF;
  v_refusal := public._ops_target_refusal(v_dp.user_id);
  IF v_refusal IS NOT NULL THEN
    RETURN jsonb_build_object('error', v_refusal);
  END IF;
  IF v_dp.status::text IS DISTINCT FROM p_expected_status THEN
    RETURN jsonb_build_object('error', 'driver_changed', 'status', v_dp.status);
  END IF;
  -- The buttons of /drivers/[id]: approve from review, rejection or suspension; reject from
  -- review; suspend an approved driver.
  IF NOT ((p_status = 'approved' AND v_dp.status::text IN ('pending_verification', 'under_review', 'rejected', 'suspended'))
          OR (p_status = 'rejected' AND v_dp.status::text IN ('pending_verification', 'under_review'))
          OR (p_status = 'suspended' AND v_dp.status::text = 'approved')) THEN
    RETURN jsonb_build_object('error', 'invalid_transition', 'status', v_dp.status);
  END IF;
  -- The trigger refuses it too (00491); this says why.
  IF p_status = 'approved' AND NOT EXISTS (
       SELECT 1 FROM public.vehicles v WHERE v.driver_id = v_dp.id AND v.is_active) THEN
    RETURN jsonb_build_object('error', 'driver_has_no_active_vehicle');
  END IF;

  PERFORM public._ops_allow(ARRAY[v_dp.id, v_dp.user_id]);
  IF p_status = 'approved' THEN
    -- 00691: only the profile's first approval pays the approval bonus. A re-approval (after a
    -- suspension, a rejection or a vehicle change, 00650) finds approved_at set or the
    -- driver_first_approvals row the update below writes on the first one.
    v_first := v_dp.approved_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM public.driver_first_approvals fa WHERE fa.driver_profile_id = v_dp.id);
    UPDATE public.driver_profiles SET status = 'approved', approved_at = now() WHERE id = v_dp.id;
    v_title := 'Cuenta aprobada';
    v_body  := '¡Tu cuenta de conductor ha sido aprobada. Ya puedes recibir viajes!';
  ELSIF p_status = 'rejected' THEN
    UPDATE public.driver_profiles SET status = 'rejected' WHERE id = v_dp.id;
    v_title := 'Solicitud rechazada';
    v_body  := 'Tu solicitud de conductor no fue aprobada. Revisa tus documentos.';
  ELSE
    UPDATE public.driver_profiles
       SET status = 'suspended', is_online = false, suspended_at = now(), suspended_reason = v_reason
     WHERE id = v_dp.id;
    v_title := 'Cuenta suspendida';
    v_body  := 'Tu cuenta ha sido suspendida. Contacta soporte para más información.';
  END IF;

  -- 00691: the bonus, after the status change, whose triggers created the tricicoin wallet. It never
  -- raises: a payment that fails leaves the approval as it is and says so in "bonus".
  IF v_first THEN
    v_bonus := public._pay_driver_approval_bonus(v_dp.id, v_me);
    IF v_bonus ->> 'status' = 'paid' THEN
      v_body := '¡Tu cuenta de conductor ha sido aprobada! Te acreditamos ' || (v_bonus ->> 'amount_cup')
                || ' CUP de bono. Ya puedes recibir viajes.';
    END IF;
  END IF;

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
  VALUES (v_me,
          CASE p_status WHEN 'approved' THEN 'approve_driver' WHEN 'rejected' THEN 'reject_driver' ELSE 'suspend_driver' END,
          'driver_profile', v_dp.id::text,
          jsonb_build_object('status', v_dp.status),
          jsonb_build_object('status', p_status)
            || CASE WHEN v_bonus IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('bonus', v_bonus) END,
          v_reason);

  PERFORM public._ops_user_push('ops_set_driver_status', v_dp.id, v_dp.user_id, v_title, v_body,
    jsonb_build_object('type', 'driver_status', 'status', p_status)
      || CASE WHEN v_reason IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reason', v_reason) END);

  RETURN jsonb_build_object('success', true, 'status', p_status, 'previous_status', v_dp.status,
                            'bonus', v_bonus);
END
$function$;
REVOKE ALL ON FUNCTION public.ops_set_driver_status(uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ops_set_driver_status(uuid, text, text, text) TO authenticated, service_role;

-- Production body (00375, 00635 and 00724).
CREATE OR REPLACE FUNCTION public.send_driver_status_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_email TEXT; v_full_name TEXT; v_template TEXT; v_subject TEXT;
  v_payload JSONB; v_service_key TEXT; v_headers JSONB; v_reason TEXT;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  SELECT public._user_mailable_email(u.id), u.full_name INTO v_email, v_full_name FROM users u WHERE u.id = NEW.user_id LIMIT 1;
  IF v_email IS NULL OR v_email = '' THEN RETURN NEW; END IF;
  IF NEW.status::text = 'approved' THEN
    -- 00724: the approval e-mail goes out when the transaction commits, from
    -- send_driver_approved_email (trg_send_driver_approved_email).
    RETURN NEW;
  ELSIF NEW.status::text = 'rejected' THEN
    v_template := 'driver_rejected'; v_subject := 'Tu solicitud TriciGo Conductor — actualización';
    v_reason := '';
  ELSIF NEW.status::text = 'suspended' THEN
    v_template := 'driver_suspended'; v_subject := 'Tu cuenta TriciGo Conductor fue suspendida';
    v_reason := COALESCE(NEW.suspended_reason, '');
  ELSE
    RETURN NEW;
  END IF;
  v_service_key := get_service_role_key();
  IF v_service_key IS NULL OR v_service_key = '' THEN RETURN NEW; END IF;
  v_payload := jsonb_build_object(
    'template', v_template, 'recipient_email', v_email, 'subject', v_subject,
    'data', jsonb_build_object('full_name', COALESCE(v_full_name, ''), 'reason', COALESCE(v_reason, ''))
  );
  v_headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || v_service_key, 'apikey', v_service_key
  );
  PERFORM net.http_post(
    url := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
    headers := v_headers, body := v_payload
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.send_driver_status_email() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.send_driver_status_email() TO service_role;

CREATE TRIGGER trg_send_driver_status_email AFTER UPDATE OF status ON public.driver_profiles
  FOR EACH ROW EXECUTE FUNCTION public.send_driver_status_email();

RESET ROLE;

DO $md5$
DECLARE v text;
BEGIN
  SELECT string_agg(md5(prosrc), ' ' ORDER BY proname) INTO v FROM pg_proc
   WHERE pronamespace = 'public'::regnamespace AND proname IN ('ops_set_driver_status', 'send_driver_status_email');
  IF v IS DISTINCT FROM '13154cbfcbcd4e63000d19aec08f07f1 cfd1cc1982fbf255c3d862dfc020e0da' THEN
    RAISE EXCEPTION 'scaffold: these are not the production bodies (md5 %)', v;
  END IF;
END
$md5$;
