-- 00724_driver_welcome_and_approval_emails.sql
--
-- The driver's two e-mails (TG-3, Eduardo's decision of 2026-12-05):
--
-- 1. A welcome when they send the application, with the notice that we are reviewing it. It goes
--    out the first time their profile reaches 'under_review', once per account. Drivers do not
--    get the rider welcome (behavioral-emails, #1345).
-- 2. The approval, when the review ends: it confirms the review and gives the next steps. It now
--    says whether that approval paid the approval bonus (00691) and differs on a re-approval.
--
-- 1. trg_send_driver_welcome_email (AFTER UPDATE OF status, to 'under_review') ->
--    send_driver_welcome_email() -> send-email, template 'driver_welcome'. It sends only to a
--    profile never approved: approved_at NULL and no driver_first_approvals row. A driver who was
--    approved and goes back to review (a vehicle change, 00650) gets nothing. Once per account:
--    the claim is a row of email_sends (user_id, 'driver_welcome'), unique by the partial index
--    below, written in the same block as the request and rolled back with it on an error. A
--    driver resubmitting after a rejection has the row already. The address follows the rule of
--    00635 (_user_mailable_email): no proven address, no e-mail and no claim, so a driver who
--    proves the address and sends the application again gets the welcome then.
--    Measured on 2026-12-05 (audit_log keeps 60 days): 469 profiles reached 'under_review',
--    191 have a proven address today; 2 came back from 'approved'; 1 resubmitted after a
--    rejection. The review took 3.8 h at the median and under a day for 88 % (p90 27 h).
--
-- 2. The approval e-mail moves from send_driver_status_email() to a deferred constraint trigger,
--    trg_send_driver_approved_email -> send_driver_approved_email(), that runs when the
--    transaction commits: ops_set_driver_status pays the bonus after the status change, in the
--    same transaction, so the e-mail can only know about it at the commit. It reads the profile
--    again (no e-mail if it is no longer approved) and sends:
--      - first_approval: the profile had never been approved before this transaction
--        (OLD.approved_at NULL and no driver_first_approvals row from an earlier one). Problem 19
--        of the TG-3 inventory: a re-approval repeated "¡Felicitaciones! ... fue aprobada".
--      - bonus_cup: the credit of the bonus ledger transaction created in this transaction
--        (idempotency key 'driver_approval_bonus:<user>'), 0 if none. The amount is
--        platform_config.driver_approval_bonus_cup when it was paid; never written by hand, and
--        never shown when no bonus was paid (no confirmed phone, already paid, disabled).
--    send_driver_status_email() keeps 'rejected' and 'suspended' as they are and returns on
--    'approved'. Patched in place from the live body, guarded by its md5.
--
-- Deploy send-email (with the 'driver_welcome' template) BEFORE applying this migration: the
-- send-email in production rejects an unregistered key with a 400, and the claim would stay.
-- The approval data (first_approval, bonus_cup) is ignored by the old template, which keeps
-- its text.
--
-- The e-mails use net.http_post directly, like every other transactional e-mail trigger
-- (send_driver_status_email, notify_driver_under_review). Re-running the migration is a no-op.

SET LOCAL lock_timeout = '5s';

-- 1a. The welcome's claim: one row per account. The anonymous user is left out: account deletion
--     moves email_sends.user_id to it (00496), and two deleted drivers must not collide (00657).
CREATE UNIQUE INDEX IF NOT EXISTS email_sends_driver_welcome_once
  ON public.email_sends (user_id)
  WHERE template = 'driver_welcome' AND user_id <> '00000000-0000-0000-0000-000000000099'::uuid;

-- 1b. The welcome.
CREATE OR REPLACE FUNCTION public.send_driver_welcome_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_email       text;
  v_full_name   text;
  v_service_key text;
BEGIN
  IF NEW.status IS DISTINCT FROM 'under_review' OR OLD.status IS NOT DISTINCT FROM 'under_review' THEN
    RETURN NEW;
  END IF;
  -- The application, not a return to review: an approved driver changing the vehicle (00650).
  IF OLD.approved_at IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.driver_first_approvals fa WHERE fa.driver_profile_id = NEW.id) THEN
    RETURN NEW;
  END IF;

  BEGIN
    SELECT public._user_mailable_email(u.id), u.full_name INTO v_email, v_full_name
      FROM public.users u WHERE u.id = NEW.user_id;
    IF v_email IS NULL OR v_email = '' THEN
      RETURN NEW;
    END IF;
    v_service_key := public.get_service_role_key();
    IF v_service_key IS NULL OR v_service_key = '' THEN
      RETURN NEW;
    END IF;

    -- Once per account: the row is the claim. A failure below rolls it back with the request.
    INSERT INTO public.email_sends (user_id, template) VALUES (NEW.user_id, 'driver_welcome')
    ON CONFLICT (user_id)
      WHERE template = 'driver_welcome' AND user_id <> '00000000-0000-0000-0000-000000000099'::uuid
      DO NOTHING;
    IF NOT FOUND THEN
      RETURN NEW;
    END IF;

    PERFORM net.http_post(
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'Authorization', 'Bearer ' || v_service_key,
        'apikey',        v_service_key
      ),
      body    := jsonb_build_object(
        'template',        'driver_welcome',
        'recipient_email', v_email,
        'data',            jsonb_build_object('full_name', COALESCE(v_full_name, ''))
      )
    );
  EXCEPTION WHEN OTHERS THEN
    -- Never blocks the application.
    RAISE WARNING 'driver welcome e-mail for driver profile % not queued: % %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION public.send_driver_welcome_email() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_driver_welcome_email() TO service_role;

CREATE OR REPLACE TRIGGER trg_send_driver_welcome_email
  AFTER UPDATE OF status ON public.driver_profiles
  FOR EACH ROW
  WHEN (NEW.status = 'under_review' AND OLD.status IS DISTINCT FROM 'under_review')
  EXECUTE FUNCTION public.send_driver_welcome_email();

-- 2a. The approval, at the commit.
CREATE OR REPLACE FUNCTION public.send_driver_approved_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_status      text;
  v_email       text;
  v_full_name   text;
  v_service_key text;
  v_first       boolean;
  v_bonus       numeric;
BEGIN
  BEGIN
    -- A deferred trigger: the profile as it ends the transaction.
    SELECT dp.status::text INTO v_status FROM public.driver_profiles dp WHERE dp.id = NEW.id;
    IF v_status IS DISTINCT FROM 'approved' THEN
      RETURN NULL;
    END IF;
    SELECT public._user_mailable_email(u.id), u.full_name INTO v_email, v_full_name
      FROM public.users u WHERE u.id = NEW.user_id;
    IF v_email IS NULL OR v_email = '' THEN
      RETURN NULL;
    END IF;
    v_service_key := public.get_service_role_key();
    IF v_service_key IS NULL OR v_service_key = '' THEN
      RETURN NULL;
    END IF;

    -- Never approved before this transaction: the row trg_driver_profiles_first_approval writes
    -- on this approval carries now() (the transaction's start), an earlier one an earlier time.
    v_first := OLD.approved_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM public.driver_first_approvals fa
                               WHERE fa.driver_profile_id = NEW.id AND fa.first_approved_at < now());

    -- The bonus this approval paid (00691): created in this transaction (created_at defaults to
    -- now()), the driver's credit of it.
    SELECT max(le.amount) INTO v_bonus
      FROM public.ledger_transactions lt
      JOIN public.ledger_entries le ON le.transaction_id = lt.id
     WHERE lt.idempotency_key = 'driver_approval_bonus:' || NEW.user_id::text
       AND lt.created_at >= now()
       AND le.amount > 0;

    PERFORM net.http_post(
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-email',
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'Authorization', 'Bearer ' || v_service_key,
        'apikey',        v_service_key
      ),
      body    := jsonb_build_object(
        'template',        'driver_approved',
        'recipient_email', v_email,
        'data',            jsonb_build_object(
          'full_name',      COALESCE(v_full_name, ''),
          'first_approval', v_first,
          'bonus_cup',      COALESCE(round(v_bonus), 0)::integer
        )
      )
    );
  EXCEPTION WHEN OTHERS THEN
    -- Never blocks the approval: an error at the commit would roll it back.
    RAISE WARNING 'driver approval e-mail for driver profile % not queued: % %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END
$function$;

REVOKE ALL ON FUNCTION public.send_driver_approved_email() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.send_driver_approved_email() TO service_role;

-- 2b. The deferred trigger. Created only if it is missing (a constraint trigger cannot be
--     replaced); the check below stops the migration if one with this name is not this one.
DO $trigger$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                 WHERE tgrelid = 'public.driver_profiles'::regclass
                   AND tgname = 'trg_send_driver_approved_email') THEN
    EXECUTE $sql$
      CREATE CONSTRAINT TRIGGER trg_send_driver_approved_email
        AFTER UPDATE OF status ON public.driver_profiles
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW
        WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'approved')
        EXECUTE FUNCTION public.send_driver_approved_email()
    $sql$;
  END IF;
END
$trigger$;

-- 2c. send_driver_status_email no longer sends the approval.
DO $patch$
DECLARE
  c_fn       constant regprocedure := 'public.send_driver_status_email()'::regprocedure;
  c_old_md5  constant text := '101caf1b160ae897f689b9a4695cc5ba';
  c_new_md5  constant text := 'cfd1cc1982fbf255c3d862dfc020e0da';
  v_from     text := replace($from$  IF NEW.status::text = 'approved' THEN
    v_template := 'driver_approved'; v_subject := '¡Tu cuenta TriciGo Conductor fue aprobada!';
  ELSIF$from$, chr(13), '');
  v_to       text := replace($to$  IF NEW.status::text = 'approved' THEN
    -- 00724: the approval e-mail goes out when the transaction commits, from
    -- send_driver_approved_email (trg_send_driver_approved_email).
    RETURN NEW;
  ELSIF$to$, chr(13), '');
  v_md5 text;
  v_src text;
  v_def text;
BEGIN
  SELECT md5(prosrc), prosrc INTO v_md5, v_src FROM pg_proc WHERE oid = c_fn;
  IF v_md5 = c_new_md5 THEN
    RAISE NOTICE '00724: send_driver_status_email already patched';
    RETURN;
  END IF;
  IF v_md5 IS DISTINCT FROM c_old_md5 THEN
    RAISE EXCEPTION '00724: send_driver_status_email has an unknown body (md5 %), expected %', v_md5, c_old_md5;
  END IF;
  v_def := pg_get_functiondef(c_fn);
  IF (length(v_src) - length(replace(v_src, v_from, ''))) / length(v_from) <> 1
     OR (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from) <> 1 THEN
    RAISE EXCEPTION '00724: send_driver_status_email does not contain the approved branch exactly once';
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = c_fn;
  IF v_md5 IS DISTINCT FROM c_new_md5 THEN
    RAISE EXCEPTION '00724: send_driver_status_email ended with md5 %, expected %', v_md5, c_new_md5;
  END IF;
END
$patch$;

-- 3. Checks: owners, SECURITY DEFINER, no client EXECUTE, the triggers as this migration wrote
--    them, and the index.
DO $check$
DECLARE
  v_fn regprocedure;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public.send_driver_welcome_email()'::regprocedure,
    'public.send_driver_approved_email()'::regprocedure,
    'public.send_driver_status_email()'::regprocedure] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = v_fn AND prosecdef
                     AND pg_get_userbyid(proowner) = 'postgres'
                     AND proconfig @> ARRAY['search_path=public, pg_catalog']) THEN
      RAISE EXCEPTION '00724: % is not SECURITY DEFINER of postgres with its search_path', v_fn;
    END IF;
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00724: a client can execute %', v_fn;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.driver_profiles'::regclass AND tgname = 'trg_send_driver_welcome_email'
      AND tgfoid = 'public.send_driver_welcome_email()'::regprocedure
      AND NOT tgdeferrable AND tgenabled = 'O'
      AND pg_get_triggerdef(oid) LIKE '%AFTER UPDATE OF status ON public.driver_profiles FOR EACH ROW '
            || 'WHEN (((new.status = ''under_review''::%') THEN
    RAISE EXCEPTION '00724: trg_send_driver_welcome_email is not the trigger of this migration';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.driver_profiles'::regclass AND tgname = 'trg_send_driver_approved_email'
      AND tgfoid = 'public.send_driver_approved_email()'::regprocedure
      AND tgconstraint <> 0 AND tgdeferrable AND tginitdeferred AND tgenabled = 'O'
      AND pg_get_triggerdef(oid) LIKE '%AFTER UPDATE OF status ON public.driver_profiles DEFERRABLE INITIALLY DEFERRED FOR EACH ROW '
            || 'WHEN (((old.status IS DISTINCT FROM new.status) AND (new.status = ''approved''::%') THEN
    RAISE EXCEPTION '00724: trg_send_driver_approved_email is not the deferred trigger of this migration';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid = 'public.driver_profiles'::regclass AND tgname = 'trg_send_driver_status_email'
      AND tgfoid = 'public.send_driver_status_email()'::regprocedure AND tgenabled = 'O') THEN
    RAISE EXCEPTION '00724: trg_send_driver_status_email is missing or disabled';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_index i
    WHERE i.indexrelid = to_regclass('public.email_sends_driver_welcome_once')
      AND i.indrelid = 'public.email_sends'::regclass AND i.indisunique AND i.indisvalid
      AND pg_get_indexdef(i.indexrelid) LIKE '%(user_id) WHERE ((template = ''driver_welcome''::text) AND (user_id <> ''00000000-0000-0000-0000-000000000099''::uuid))') THEN
    RAISE EXCEPTION '00724: email_sends_driver_welcome_once is not the index of this migration';
  END IF;
END
$check$;
