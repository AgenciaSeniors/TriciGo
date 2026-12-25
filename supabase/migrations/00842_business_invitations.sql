-- ============================================================
-- 00842 (TG-444, slice S2 of TG-5) — people come into a pilot business with an invitation
--
-- WHY
--   In a company of the pilot nobody adds a person directly any more (00840). They are invited, and
--   they say yes. The rules are the ones the plan took from the review
--   (docs/superpowers/specs/2026-12-23-tg5-plan-review.md, P2-12).
--
-- WHAT
--   business_invitations            a lock table (RLS, no policy, nothing for anon or authenticated).
--   create_business_invitation()    a company admin invites a number.
--   get_business_invitations()      what a company admin sees of them.
--   revoke_business_invitation()    a company admin takes one back.
--   get_my_business_invitations()   the ones a signed-in person can answer.
--   answer_business_invitation()    that person says yes or no. A yes is what makes them staff.
--
-- RULES
--   * It is stored by number and belongs to whoever confirmed that number with a code when they
--     answer (_user_id_by_verified_phone, 00598), never to users.phone.
--   * The admin gets the same answer whether or not the number has an account. The one thing they
--     are told is that the person already works there, which their own list says.
--   * It lasts 7 days, and only while the admin who sent it still is one, with an account that
--     works: somebody who loses the role, is blocked or deletes their account cannot leave a door
--     open behind them.
--   * 50 invitations per company a day, and 3 per number and company in 30 days. The rows stay 31
--     days, so taking one back resets no limit. Those of a deleted account go with it.
--   * No SMS, so nobody pays for one: the admin tells the person, and the page gives them the text.
--     Somebody with an account also gets a push. It carries nothing the company typed.
--   * Saying yes makes them staff and nothing else: the permission to ask for shipments is another
--     decision of the admin (00843).
--   * Errors carry a Spanish sentence, and a DETAIL that starts with corporate_ (see 00840).
--
-- An ordinary company goes on adding its staff as today. Needs 00840 applied, and the functions of
-- 00598, 00635 and 00717: it checks them at the end.
-- Rehearsal: supabase/tests/00842/run.sh.
-- ============================================================

-- Half of production's deadlock_timeout (1 s): if this migration and the app wait for each other, the
-- migration is the one that gives up, whole. On 55P03 or 40P01, run it again.
SET lock_timeout = '500ms';

CREATE TABLE IF NOT EXISTS public.business_invitations (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  corporate_account_id uuid NOT NULL REFERENCES public.corporate_accounts(id) ON DELETE CASCADE,
  phone                text NOT NULL CHECK (phone ~ '^[+][1-9][0-9]{7,14}$'),
  role                 text NOT NULL CHECK (role IN ('employee', 'admin')),
  status               text NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'accepted', 'declined', 'revoked', 'expired')),
  -- They go with the account, on purpose: moved to the account of the deleted people (00496, which
  -- leaves a CASCADE alone), an invitation would have it as its admin, and the number would stay.
  invited_by           uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  answered_by          uuid REFERENCES public.users(id) ON DELETE CASCADE,
  created_at           timestamptz NOT NULL DEFAULT now(),
  expires_at           timestamptz NOT NULL DEFAULT now() + interval '7 days'
);
COMMENT ON TABLE public.business_invitations IS
  '00842: invitations of a pilot business, by phone number. A pending one may be over: _business_invitation_state() says. Written only by the functions of 00842. The cron job prune-business-invitations deletes them after 31 days.';
-- One open invitation per number and company. By number first: a person looks for theirs.
CREATE UNIQUE INDEX IF NOT EXISTS business_invitations_open_key
  ON public.business_invitations (phone, corporate_account_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS business_invitations_account_idx
  ON public.business_invitations (corporate_account_id, created_at);
ALTER TABLE public.business_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_invitations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.business_invitations TO service_role;

-- What an invitation is worth now.
CREATE OR REPLACE FUNCTION public._business_invitation_state(p_invitation public.business_invitations)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN p_invitation.status <> 'pending' THEN p_invitation.status
    WHEN p_invitation.expires_at > now() AND EXISTS (
           SELECT 1 FROM public.corporate_employees e
           JOIN public.users u ON u.id = e.user_id AND u.is_active
           WHERE e.corporate_account_id = p_invitation.corporate_account_id
             AND e.user_id = p_invitation.invited_by AND e.role = 'admin' AND e.is_active) THEN 'pending'
    ELSE 'expired'
  END;
$function$;

-- A push that never fails who asked for it.
CREATE OR REPLACE FUNCTION public._business_invitation_push(p_invitation_id uuid, p_user_id uuid, p_title text, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_key text;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;
  v_key := public.get_service_role_key();
  IF v_key IS NULL OR v_key = '' THEN
    RAISE EXCEPTION 'no service role key';
  END IF;
  PERFORM public.cron_http_post('business-invitation',
    url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
    body    := jsonb_build_object('user_ids', jsonb_build_array(p_user_id), 'title', p_title, 'body', p_body,
                                  'data', jsonb_build_object('type', 'business_invitation')));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '_business_invitation_push(%): % %', p_invitation_id, SQLSTATE, SQLERRM;
  PERFORM public.log_rpc_attempt('_business_invitation_push', auth.uid(), p_invitation_id, 'push_failed',
    jsonb_build_object('user_id', p_user_id, 'error', SQLERRM));
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_business_invitation(p_account_id uuid, p_phone text, p_role text DEFAULT 'employee')
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  c_per_day   CONSTANT integer := 50;
  c_per_phone CONSTANT integer := 3;
  v_uid    uuid := auth.uid();
  v_phone  text := public._normalize_recipient_phone(p_phone);
  v_status text;
  v_person uuid;
  v_row    public.business_invitations;
BEGIN
  -- A blocked account keeps its last session for up to an hour.
  IF v_uid IS NULL OR NOT public.is_corp_admin(p_account_id)
     OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.is_active) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Solo un administrador del negocio puede invitar personas.', DETAIL = 'corporate_not_admin';
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('employee', 'admin') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Elige si la persona será empleada o administradora.', DETAIL = 'corporate_invitation_role';
  END IF;
  -- A code reaches a Cuban mobile, or a number of another country. The account is looked up with
  -- _normalize_cuban_phone: a number that it reads as another one would reach another person.
  IF v_phone IS NULL OR v_phone !~ '^[+][1-9][0-9]{7,14}$'
     OR (v_phone LIKE '+53%' AND v_phone !~ '^[+]53[56][0-9]{7}$')
     OR v_phone <> public._normalize_cuban_phone(v_phone) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Escribe un móvil de Cuba, o un número de otro país con + y su código.', DETAIL = 'corporate_invitation_phone';
  END IF;

  -- One invitation at a time per company: the limits below see the others. It does not stop a ride
  -- being inserted, which takes the KEY SHARE of the foreign key.
  SELECT ca.status INTO v_status FROM public.corporate_accounts ca WHERE ca.id = p_account_id FOR NO KEY UPDATE;
  IF NOT public._business_pilot_enrolled(p_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Esta empresa agrega a sus empleados directamente, sin invitación.', DETAIL = 'corporate_not_pilot';
  END IF;
  IF v_status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El negocio tiene que estar aprobado para invitar personas.', DETAIL = 'corporate_not_approved';
  END IF;

  v_person := public._user_id_by_verified_phone(v_phone);
  IF EXISTS (SELECT 1 FROM public.corporate_employees e
             WHERE e.corporate_account_id = p_account_id AND e.user_id = v_person AND e.is_active) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Esa persona ya es parte del negocio.', DETAIL = 'corporate_already_member';
  END IF;

  SELECT * INTO v_row FROM public.business_invitations i
  WHERE i.corporate_account_id = p_account_id AND i.phone = v_phone AND i.status = 'pending';
  IF FOUND THEN
    IF public._business_invitation_state(v_row) = 'pending' THEN
      IF v_row.role <> p_role THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001',
          MESSAGE = 'Ese número ya tiene una invitación con otro rol. Retírala para mandar otra.',
          DETAIL = 'corporate_invitation_pending';
      END IF;
      -- Asked twice, or the first answer was lost: the same invitation, and no other push.
      RETURN jsonb_build_object('id', v_row.id, 'phone', v_row.phone, 'role', v_row.role, 'status', 'pending',
                                'created_at', v_row.created_at, 'expires_at', v_row.expires_at);
    END IF;
    UPDATE public.business_invitations SET status = 'expired' WHERE id = v_row.id AND status = 'pending';
  END IF;

  IF (SELECT count(*) FROM public.business_invitations i
      WHERE i.corporate_account_id = p_account_id AND i.created_at > now() - interval '1 day') >= c_per_day THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Este negocio ya mandó muchas invitaciones hoy. Sigue mañana.', DETAIL = 'corporate_invitation_day_limit';
  END IF;
  IF (SELECT count(*) FROM public.business_invitations i
      WHERE i.corporate_account_id = p_account_id AND i.phone = v_phone
        AND i.created_at > now() - interval '30 days') >= c_per_phone THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ya invitaste varias veces a ese número. Habla con la persona antes de volver a intentarlo.',
      DETAIL = 'corporate_invitation_phone_limit';
  END IF;

  INSERT INTO public.business_invitations (corporate_account_id, phone, role, invited_by)
  VALUES (p_account_id, v_phone, p_role, v_uid)
  RETURNING * INTO v_row;

  IF v_person IS NOT NULL THEN
    PERFORM public._business_invitation_push(v_row.id, v_person, 'Te invitaron a un negocio',
      COALESCE((SELECT public._third_party_person_name(u.full_name) FROM public.users u WHERE u.id = v_uid), 'Una persona')
        || ' te invitó a su negocio en TriciGo. Para responder, entra a tricigo.com y abre Perfil, Cuentas corporativas.');
  END IF;
  RETURN jsonb_build_object('id', v_row.id, 'phone', v_row.phone, 'role', v_row.role, 'status', 'pending',
                            'created_at', v_row.created_at, 'expires_at', v_row.expires_at);
END;
$function$;

-- The last invitation of each number in two weeks, while it says something: open, turned down or
-- over. An accepted person is in the staff, and one taken back is gone. With 50 a day it is never
-- more than 700 rows, under the 1,000 of the API.
CREATE OR REPLACE FUNCTION public.get_business_invitations(p_account_id uuid)
 RETURNS TABLE(id uuid, phone text, role text, status text, created_at timestamptz, expires_at timestamptz)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
#variable_conflict use_column
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_corp_admin(p_account_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Solo un administrador del negocio puede ver las invitaciones.', DETAIL = 'corporate_not_admin';
  END IF;
  RETURN QUERY
    SELECT l.id, l.phone, l.role, l.state, l.created_at, l.expires_at
    FROM (SELECT DISTINCT ON (i.phone) i.id, i.phone, i.role, i.created_at, i.expires_at,
                 public._business_invitation_state(i) AS state
          FROM public.business_invitations i
          WHERE i.corporate_account_id = p_account_id AND i.created_at > now() - interval '14 days'
          ORDER BY i.phone, i.created_at DESC, i.id) l
    WHERE l.state IN ('pending', 'declined', 'expired')
    ORDER BY l.created_at DESC, l.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.revoke_business_invitation(p_invitation_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_status text;
BEGIN
  SELECT i.status INTO v_status FROM public.business_invitations i
  WHERE i.id = p_invitation_id AND auth.uid() IS NOT NULL AND public.is_corp_admin(i.corporate_account_id)
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Esa invitación ya no existe.', DETAIL = 'corporate_invitation_not_found';
  END IF;
  IF v_status = 'accepted' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Esa persona ya aceptó: quítala de la lista del negocio.', DETAIL = 'corporate_invitation_accepted';
  END IF;
  -- One turned down or over too: it leaves the list.
  UPDATE public.business_invitations SET status = 'revoked' WHERE id = p_invitation_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_business_invitations()
 RETURNS TABLE(id uuid, business_name text, invited_by text, role text, expires_at timestamptz)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- The name is free text of the company: cut, so it cannot carry a message.
  SELECT i.id, left(ca.name, 80), public._third_party_person_name(u.full_name), i.role, i.expires_at
  FROM auth.users me
  JOIN public.business_invitations i ON i.phone = '+' || ltrim(me.phone, '+') AND i.status = 'pending'
  JOIN public.corporate_accounts ca ON ca.id = i.corporate_account_id AND ca.status = 'approved'
  LEFT JOIN public.users u ON u.id = i.invited_by
  WHERE me.id = auth.uid()
    AND public._user_id_by_verified_phone(i.phone) = me.id
    AND public._business_invitation_state(i) = 'pending'
    AND public._business_pilot_enrolled(i.corporate_account_id)
  ORDER BY i.created_at DESC, i.id;
$function$;

CREATE OR REPLACE FUNCTION public.answer_business_invitation(p_invitation_id uuid, p_accept boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_answer text := CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END;
  v_row    public.business_invitations;
  v_state  text;
BEGIN
  IF p_accept IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Indica si aceptas la invitación.', DETAIL = 'corporate_invitation_answer';
  END IF;
  -- The sender's row first: if their account is being deleted, a yes waits, and finds it over.
  PERFORM 1 FROM public.users u JOIN public.business_invitations i ON i.invited_by = u.id
  WHERE i.id = p_invitation_id FOR KEY SHARE OF u;
  -- The same answer for one that does not exist and one for somebody else.
  SELECT * INTO v_row FROM public.business_invitations i
  WHERE i.id = p_invitation_id AND public._user_id_by_verified_phone(i.phone) = v_uid
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Esa invitación no es para este número.', DETAIL = 'corporate_invitation_not_found';
  END IF;
  v_state := public._business_invitation_state(v_row);
  IF v_state = v_answer AND v_row.answered_by = v_uid THEN
    RETURN jsonb_build_object('status', v_answer, 'corporate_account_id', v_row.corporate_account_id);  -- the first answer was lost
  END IF;
  IF v_state <> 'pending' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = CASE v_state WHEN 'revoked' THEN 'El negocio retiró esta invitación.'
                             WHEN 'expired' THEN 'Esta invitación ya venció. Pide que te manden otra.'
                             ELSE 'Ya respondiste esta invitación.' END,
      DETAIL = 'corporate_invitation_' || CASE v_state WHEN 'revoked' THEN 'canceled' WHEN 'expired' THEN 'expired' ELSE 'answered' END;
  END IF;

  IF p_accept THEN
    IF NOT public._business_pilot_enrolled(v_row.corporate_account_id)
       OR NOT EXISTS (SELECT 1 FROM public.corporate_accounts ca
                      WHERE ca.id = v_row.corporate_account_id AND ca.status = 'approved') THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Este negocio no está sumando personas en este momento.', DETAIL = 'corporate_invitation_closed';
    END IF;
    -- A former employee keeps their row (00675): it comes back. Whoever is in already keeps their role.
    INSERT INTO public.corporate_employees (corporate_account_id, user_id, role, added_by)
    VALUES (v_row.corporate_account_id, v_uid, v_row.role, v_row.invited_by)
    ON CONFLICT (corporate_account_id, user_id) WHERE user_id <> '00000000-0000-0000-0000-000000000099'::uuid
    DO UPDATE SET is_active = true, role = EXCLUDED.role, added_by = EXCLUDED.added_by
    WHERE NOT corporate_employees.is_active;
  END IF;

  UPDATE public.business_invitations SET status = v_answer, answered_by = v_uid WHERE id = v_row.id;
  IF p_accept THEN
    PERFORM public._business_invitation_push(v_row.id, v_row.invited_by, 'Aceptaron tu invitación',
      COALESCE((SELECT public._third_party_person_name(u.full_name) FROM public.users u WHERE u.id = v_uid), 'Una persona')
        || ' ya es parte de tu negocio en TriciGo.');
  END IF;
  RETURN jsonb_build_object('status', v_answer, 'corporate_account_id', v_row.corporate_account_id);
END;
$function$;

-- 31 days: more than the 30 the limit per number looks back. No handler: a failure has to show in the
-- run, for check_cron_sql_failures.
SELECT cron.schedule('prune-business-invitations', '41 7 * * *',
  $$DELETE FROM public.business_invitations WHERE created_at < now() - interval '31 days'$$);

-- Who may call what. --------------------------------------------------------
REVOKE ALL ON FUNCTION public._business_invitation_state(public.business_invitations) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public._business_invitation_push(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.create_business_invitation(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_business_invitations(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_business_invitation(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_business_invitations() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.answer_business_invitation(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_business_invitation(uuid, text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_business_invitations(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_business_invitation(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_business_invitations() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.answer_business_invitation(uuid, boolean) TO authenticated, service_role;

-- Pasted from Windows (CRLF), a body carries carriage returns: rewrite it without them.
DO $crlf$
DECLARE
  v_fn  regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public._business_invitation_state(public.business_invitations)',
    'public._business_invitation_push(uuid,uuid,text,text)', 'public.create_business_invitation(uuid,text,text)',
    'public.get_business_invitations(uuid)', 'public.revoke_business_invitation(uuid)',
    'public.get_my_business_invitations()', 'public.answer_business_invitation(uuid,boolean)']::regprocedure[] LOOP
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
  v_role text;
  v_priv text;
  v_fn   record;
  v_need text;
BEGIN
  -- plpgsql does not look for what a body calls when it is created.
  FOREACH v_need IN ARRAY ARRAY['public._business_pilot_enrolled(uuid)', 'public._user_id_by_verified_phone(text)',
    'public._third_party_person_name(text)', 'public._normalize_recipient_phone(text)', 'public._normalize_cuban_phone(text)',
    'public.is_corp_admin(uuid)', 'public.get_service_role_key()', 'public.cron_http_post(text,text,jsonb,jsonb,integer)',
    'public.log_rpc_attempt(text,uuid,uuid,text,jsonb)'] LOOP
    IF to_regprocedure(v_need) IS NULL THEN
      RAISE EXCEPTION '00842: % does not exist', v_need;
    END IF;
  END LOOP;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF has_table_privilege(v_role, 'public.business_invitations', v_priv) THEN
        RAISE EXCEPTION '00842: % has % on business_invitations', v_role, v_priv;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.business_invitations'::regclass)
     OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.business_invitations'::regclass) THEN
    RAISE EXCEPTION '00842: business_invitations must have RLS and no policy';
  END IF;
  FOR v_fn IN SELECT p.oid::regprocedure AS sig, left(p.proname, 1) = '_' AS inner_one FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace AND position('business_invitation' IN p.proname) > 0 LOOP
    IF has_function_privilege('anon', v_fn.sig, 'EXECUTE')
       OR has_function_privilege('authenticated', v_fn.sig, 'EXECUTE') = v_fn.inner_one THEN
      RAISE EXCEPTION '00842: a client can call % and must not, or the other way round', v_fn.sig;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'prune-business-invitations' AND active) <> 1 THEN
    RAISE EXCEPTION '00842: the job prune-business-invitations is not scheduled once';
  END IF;
END
$check$;

RESET lock_timeout;
