-- 00824 (TG-472): a phone gets the pushes of one account: the last one that signed in on it.
--
-- user_devices is unique per (user_id, push_token), so a phone where a second account signs in keeps the
-- row of the first one, and receives the pushes of both: ride offers, chat messages with the name of the
-- other person, support answers. The apps delete the row when somebody signs out (TG-73), but not when a
-- session ends any other way (blocked, closed from another device, a sign-out without a connection), and
-- not the rows from before. Read in production on 2026-12-24: 42 phones with 2 to 6 accounts, and 46
-- accounts whose pushes reach a phone where another one signed in later.
--
-- An Expo token belongs to one app on one phone, and an app has one session: whoever registers the token
-- is who is signed in. So registering it takes it from the other accounts. The apps register it every
-- time they open, so this needs no new version of them, and each phone with two accounts heals the next
-- time its app opens. That is why the migration deletes nothing: created_at says when each account
-- registered the phone first, not which one is using it.
--
--   tg_user_devices_one_account   BEFORE INSERT, which also fires for the upsert of the apps when the row
--                                 already exists. SECURITY DEFINER: a person only sees their own rows. A
--                                 registration that RLS refuses undoes it: the check runs after this trigger.
--                                 The lock on the token makes two accounts that register the same phone at
--                                 once go one after the other, and is taken before any row, so they do not
--                                 deadlock.
--
-- A cleanup that fails never costs the registration (a driver without a token gets no offers): it leaves a
-- row in rpc_attempt_log, without the token.
--
-- Rehearsal: supabase/tests/00824/run.sh.

CREATE INDEX IF NOT EXISTS idx_user_devices_push_token ON public.user_devices USING btree (push_token);

CREATE OR REPLACE FUNCTION public.tg_user_devices_one_account()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET lock_timeout = '2s'
AS $f$
BEGIN
  BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('user_devices:' || NEW.push_token, 0));
    DELETE FROM public.user_devices WHERE push_token = NEW.push_token AND user_id <> NEW.user_id;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.log_rpc_attempt('user_devices_one_account', auth.uid(), NEW.user_id, 'cleanup_failed',
      pg_catalog.jsonb_build_object('sqlstate', SQLSTATE, 'error', SQLERRM));
  END;
  RETURN NEW;
END
$f$;

COMMENT ON FUNCTION public.tg_user_devices_one_account() IS
  '00824: whoever registers a push token takes it from the other accounts, so a phone gets the pushes of one account only.';

-- Pasted from Windows, the SQL Editor puts carriage returns inside the new body: write it again without them.
DO $crlf$
DECLARE
  v_def text := pg_get_functiondef('public.tg_user_devices_one_account()'::regprocedure);
BEGIN
  IF position(chr(13) IN v_def) > 0 THEN
    EXECUTE replace(v_def, chr(13), '');
  END IF;
END
$crlf$;

REVOKE ALL ON FUNCTION public.tg_user_devices_one_account() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER user_devices_one_account
  BEFORE INSERT ON public.user_devices
  FOR EACH ROW WHEN (NEW.push_token IS NOT NULL)
  EXECUTE FUNCTION public.tg_user_devices_one_account();

DO $check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.user_devices'::regclass
                    AND tgname = 'user_devices_one_account' AND tgenabled = 'O'
                    AND tgfoid = 'public.tg_user_devices_one_account()'::regprocedure) THEN
    RAISE EXCEPTION '00824: the trigger is not active on user_devices';
  END IF;
  IF (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'public.user_devices'::regclass)
     OR (SELECT relowner FROM pg_class WHERE oid = 'public.user_devices'::regclass)
        <> (SELECT proowner FROM pg_proc WHERE oid = 'public.tg_user_devices_one_account()'::regprocedure) THEN
    RAISE EXCEPTION '00824: the function has to run as the owner of user_devices, or RLS hides the rows of the other accounts from it';
  END IF;
  IF has_function_privilege('anon', 'public.tg_user_devices_one_account()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.tg_user_devices_one_account()', 'EXECUTE') THEN
    RAISE EXCEPTION '00824: a client can run tg_user_devices_one_account';
  END IF;
END
$check$;
