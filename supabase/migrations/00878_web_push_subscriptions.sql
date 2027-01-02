-- 00878 (TG-18): the browsers that get the notices of TriciGo, for somebody who uses tricigo.com and no app.
--
-- A person turns them on in /profile/settings of the site. The browser gives an address of its push
-- service and two keys; send-push writes there what it writes to the phones, with the same categories.
-- Until the function has its VAPID keys nobody can turn them on, so this table stays empty.
--
-- One row is one sign-in on one browser, and it lasts as long as that sign-in:
--   session_id   references auth.sessions ON DELETE CASCADE. GoTrue deletes the session when somebody signs
--                out, here or from another device, when the account is blocked (00629) or changes its
--                password. The row goes with it, whatever page asked for it and whether or not that browser
--                is still open. A notice that was already on its way is the one thing it does not stop: the
--                worker asks is_web_push_current before it shows one, and shows no text of it without a yes.
--                It is a reference to a primary key, the one thing Supabase says an app may depend on.
--   user_id      ON DELETE CASCADE: the address and the keys go with the account (00657 moves only what
--                does not cascade).
--   id           a new one each time the notices are turned on, so an old notice is never taken for a current one.
--   endpoint     unique: a browser that registers again, or for another account, keeps one row.
--
-- The address and the keys are personal data, and whoever has them can write to that browser:
--   * no client reads or writes the table. Three functions do, for the session that calls and nobody else.
--     A fourth one answers yes or no to an id, which only the server and that browser know;
--   * they are never in a URL: a filter of PostgREST would put them there, a function takes them in the body;
--   * no error has them: the functions check the values before the table does, because the detail of a
--     failed CHECK or of a duplicate is the row.
--
-- register_web_push and unregister_web_push can arrive twice (TG-499): the second time leaves the same.
--
-- It locks auth.sessions and users to add the references, for an instant: lock_timeout makes it give way to
-- the sign-ins. If it fails with 55P03, run it again.
--
-- Rehearsal: supabase/tests/00878/run.sh.

SET lock_timeout = '500ms';

-- The push services of Chrome, Firefox, Safari and Edge: our server writes to this address, so nothing
-- else is taken. The same rule as isPushServiceUrl (supabase/functions/_shared/web-push.ts), and the same
-- cases: supabase/tests/00878/endpoints.psv. p256dh is a point of P-256 and auth 16 bytes, in base64url.
CREATE OR REPLACE FUNCTION public._web_push_ok(p_endpoint text, p_p256dh text, p_auth text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $f$
  SELECT COALESCE(
    length(p_endpoint) <= 1500
    AND p_endpoint ~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*(push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com))/[!-~]+$'
    AND p_p256dh ~ '^B[A-Za-z0-9_-]{86}$'
    AND p_auth ~ '^[A-Za-z0-9_-]{22}$', false)
$f$;

CREATE TABLE IF NOT EXISTS public.web_push_subscriptions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL UNIQUE REFERENCES auth.sessions(id) ON DELETE CASCADE,
  endpoint   text NOT NULL UNIQUE,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT web_push_subscriptions_ok CHECK (public._web_push_ok(endpoint, p256dh, auth))
);
CREATE INDEX IF NOT EXISTS idx_web_push_subscriptions_user_id ON public.web_push_subscriptions USING btree (user_id);

COMMENT ON TABLE public.web_push_subscriptions IS
  '00878: browsers that get the notices of TriciGo. One per sign-in, deleted with it. Written by register_web_push, read by send-push.';

-- RLS with no policy, and no privilege: clients only have the functions below.
ALTER TABLE public.web_push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.web_push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.web_push_subscriptions TO service_role;

-- This browser gets the notices of whoever is signed in on it.
CREATE OR REPLACE FUNCTION public.register_web_push(p_endpoint text, p_p256dh text, p_auth text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $f$
DECLARE
  v_user    uuid := auth.uid();
  v_session uuid := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
BEGIN
  IF NOT public._web_push_ok(p_endpoint, p_p256dh, p_auth) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Este navegador no puede recibir avisos de TriciGo.',
      DETAIL = 'web_push_not_supported';
  END IF;
  -- One at a time: two that arrive together would both find the place free.
  PERFORM pg_catalog.pg_advisory_xact_lock(878);
  DELETE FROM public.web_push_subscriptions WHERE endpoint = p_endpoint OR session_id = v_session;
  INSERT INTO public.web_push_subscriptions (user_id, session_id, endpoint, p256dh, auth)
  VALUES (v_user, v_session, p_endpoint, p_p256dh, p_auth);
EXCEPTION WHEN foreign_key_violation OR not_null_violation THEN
  -- An access token outlives its session for up to an hour: somebody who signed out gets nothing.
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Tu sesión terminó. Vuelve a entrar para activar los avisos.',
    DETAIL = 'web_push_no_session';
END
$f$;

-- This browser gets no more notices at this address. Which one, because the request can arrive after another
-- tab of the same session turned them on again, with another address.
CREATE OR REPLACE FUNCTION public.unregister_web_push(p_endpoint text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $f$
  DELETE FROM public.web_push_subscriptions
   WHERE endpoint = p_endpoint AND user_id = auth.uid() AND session_id = NULLIF(auth.jwt() ->> 'session_id', '')::uuid
$f$;

-- Whether this browser, signed in as it is now, gets them.
CREATE OR REPLACE FUNCTION public.is_web_push_on(p_endpoint text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $f$
  SELECT EXISTS (
    SELECT 1 FROM public.web_push_subscriptions
     WHERE endpoint = p_endpoint AND user_id = auth.uid() AND session_id = NULLIF(auth.jwt() ->> 'session_id', '')::uuid)
$f$;

-- Whether a notice sent to this subscription may still be shown. Without a session on purpose: the worker of
-- the site asks, which has none. The id is random and travels only inside the encrypted notice, and a yes or
-- a no about it tells nothing of anybody.
CREATE OR REPLACE FUNCTION public.is_web_push_current(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $f$
  SELECT EXISTS (SELECT 1 FROM public.web_push_subscriptions WHERE id = p_id)
$f$;

REVOKE ALL ON FUNCTION public._web_push_ok(text, text, text), public.register_web_push(text, text, text),
  public.unregister_web_push(text), public.is_web_push_on(text), public.is_web_push_current(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_web_push(text, text, text), public.unregister_web_push(text),
  public.is_web_push_on(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_web_push_current(uuid) TO anon, authenticated;
-- service_role writes the table too, and a CHECK runs its function as whoever writes.
GRANT EXECUTE ON FUNCTION public._web_push_ok(text, text, text) TO service_role;

RESET lock_timeout;

DO $check$
DECLARE
  v_role text;
  v_fn   regprocedure;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.web_push_subscriptions'::regclass)
     OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.web_push_subscriptions'::regclass) THEN
    RAISE EXCEPTION '00878: web_push_subscriptions has to have RLS and no policy';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_table_privilege(v_role, 'public.web_push_subscriptions', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
       OR has_any_column_privilege(v_role, 'public.web_push_subscriptions', 'SELECT, INSERT, UPDATE, REFERENCES') THEN
      RAISE EXCEPTION '00878: % has a privilege on web_push_subscriptions', v_role;
    END IF;
  END LOOP;
  FOREACH v_fn IN ARRAY ARRAY['public.register_web_push(text, text, text)', 'public.unregister_web_push(text)', 'public.is_web_push_on(text)']::regprocedure[] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00878: % has to be for signed-in people only', v_fn;
    END IF;
  END LOOP;
  -- Without it every notice would be shown with no text, and nothing would say why.
  IF NOT has_function_privilege('anon', 'public.is_web_push_current(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '00878: the worker of the site has to be able to call is_web_push_current';
  END IF;
  -- What makes a sign-out and the deletion of an account take the address with them.
  IF (SELECT count(*) FROM pg_constraint
       WHERE conrelid = 'public.web_push_subscriptions'::regclass AND contype = 'f' AND confdeltype = 'c'
         AND confrelid IN ('auth.sessions'::regclass, 'public.users'::regclass)) <> 2 THEN
    RAISE EXCEPTION '00878: the row has to go with its session and with its account';
  END IF;
END
$check$;
