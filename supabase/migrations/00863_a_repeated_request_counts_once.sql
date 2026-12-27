-- ============================================================
-- 00863: a request that arrives again counts once (TG-499)
-- ============================================================
--
-- WHY
--   On Android one request can reach the server two, three or more times. When the connection drops
--   after the request left, OkHttp sends it again by itself: once more over a new connection, and
--   once per address of the server. The app sees one call. It was seen on a device with add_tip
--   (three in the same second, closed by 00818) and reproduced with the version React Native 0.83.4
--   carries: docs/REPEATED_REQUESTS.md, with the list of everything the two apps write.
--   A person who gets no answer and taps again sends the same thing too.
--
-- WHAT: the writes that were left double and did harm. The rule is here so the installed apps have it.
--   1. A safety report or an SOS, a support ticket, a message on a ticket and a dispute: the same row
--      again, from the same person, while nobody touched the first one, is that first row. The answer is
--      the row, with its id and its time, so the app sees that it worked. An SOS is never refused, and
--      its alerts go out as they did.
--   2. The same stop of a ride, in the same position or right after itself, is the stop that is there.
--      Nothing is worked out again: the fare, the distance and the minutes stay as they are. A repeat of
--      one that is not the last (the stops of a booking of the 1.8.1, sent together) is refused by the
--      guard since 00852, and all of it is undone: the stops stay as they were. The 1.8.1 does not read
--      that answer.
--   3. register_corporate_account (the fleet form, and the company form of the 1.8.1): the same company
--      from the same person within ten minutes is the account that is already waiting.
--
-- HOW 1 AND 2 WORK: a BEFORE INSERT trigger cannot answer with another row, so it takes the first row out
--   and lets it in again in the place of the new one. In 1 it fires last, when the other triggers have
--   written what they write, it takes nothing out if another table points to that row, and any error in
--   it lets the insert go on as before.
--
-- ORDER: after 00793. In any order with 00834 and 00852, and with the app and the Edge Functions of this
-- change.
-- LOCKS: CREATE TRIGGER takes SHARE ROW EXCLUSIVE on five tables for a moment. lock_timeout is below
--   prod's deadlock_timeout: if it cannot, the migration fails whole (55P03) and is run again.
-- IDEMPOTENT. ROLLBACK: drop the five triggers created here, create trg_recalc_fare_on_waypoint_change
--   without its WHEN, and take the lines marked 00863 out of register_corporate_account.
-- Rehearsal: supabase/tests/00863/run.sh
-- ============================================================

SET lock_timeout = '500ms';

-- ── 1. The same row again ──
-- Arguments: the column of who writes, how long a repeat can take, and the columns that differ in a
-- repeat besides id, created_at and updated_at.
CREATE OR REPLACE FUNCTION public.tg_same_row_again()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET lock_timeout TO '2s'
AS $function$
DECLARE
  v_uid    uuid := auth.uid();
  v_ignore text[] := ARRAY['id', 'created_at', 'updated_at'] || TG_ARGV[2:];
  v_first  record;
  v_ref    record;
  v_used   boolean;
BEGIN
  IF v_uid IS NULL OR (to_jsonb(NEW) ->> TG_ARGV[0]) IS DISTINCT FROM v_uid::text THEN
    RETURN NEW;
  END IF;

  BEGIN
    -- One at a time per person and table: a repeat that arrives while the first is still being written
    -- waits for it, and then sees it.
    PERFORM pg_advisory_xact_lock(hashtextextended('same_row_again:' || TG_TABLE_NAME || ':' || v_uid, 0));
    -- FOR UPDATE: whoever is answering the first one right now ends before it is compared, and then it is
    -- not the same row any more.
    EXECUTE format('SELECT t.* FROM public.%I t
                     WHERE t.%I = $1 AND t.id <> $2 AND t.created_at > now() - $3 AND to_jsonb(t) - $4 = $5
                     ORDER BY t.created_at DESC LIMIT 1 FOR UPDATE', TG_TABLE_NAME, TG_ARGV[0])
      INTO v_first
      USING v_uid, NEW.id, TG_ARGV[1]::interval, v_ignore, to_jsonb(NEW) - v_ignore;
    IF v_first.id IS NULL THEN
      RETURN NEW;
    END IF;
    -- A word said again after somebody else's is an answer ("Sí").
    IF TG_TABLE_NAME = 'ticket_messages' THEN
      IF EXISTS (SELECT 1 FROM public.ticket_messages m WHERE m.ticket_id = v_first.ticket_id AND m.id <> v_first.id AND m.created_at >= v_first.created_at) THEN
        RETURN NEW;
      END IF;
    END IF;

    FOR v_ref IN
      SELECT c.conrelid::regclass AS tab, a.attname AS col
        FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.contype = 'f' AND c.confrelid = TG_RELID
    LOOP
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', v_ref.tab, v_ref.col) INTO v_used USING v_first.id;
      IF v_used THEN
        RETURN NEW;
      END IF;
    END LOOP;

    EXECUTE format('DELETE FROM public.%I WHERE id = $1', TG_TABLE_NAME) USING v_first.id;
    PERFORM public.log_rpc_attempt('same_row_again', v_uid, v_first.id, 'joined', jsonb_build_object('table', TG_TABLE_NAME));
    NEW := v_first;
  EXCEPTION WHEN OTHERS THEN
    -- What the person wrote matters more than writing it once.
    PERFORM public.log_rpc_attempt('same_row_again', v_uid, NEW.id, 'failed',
      jsonb_build_object('table', TG_TABLE_NAME, 'sqlstate', SQLSTATE, 'error', SQLERRM));
  END;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_same_row_again() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.tg_same_row_again() IS
  '00863 (TG-499): the same row again from the same person is the row that is already there. Must be the last BEFORE INSERT trigger of its table.';

CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('user_id', '10 minutes');
CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.ticket_messages
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('sender_id', '1 minute');
CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.incident_reports
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('reported_by', '1 minute');
-- A ride has one dispute: later than this, the same one again is refused as before, so nobody can keep the
-- team out of it by sending it all day. Its deadlines are counted by another trigger from the moment it is
-- written, so they are not compared.
CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.ride_disputes
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('opened_by', '2 minutes', 'sla_first_response_at', 'sla_resolution_deadline');

-- ── 2. The same stop again ──
CREATE OR REPLACE FUNCTION public.tg_ride_waypoints_repeated()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_uid   uuid := auth.uid();
  v_first record;
BEGIN
  PERFORM set_config('app.same_stop_again', '', true);
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  -- The ride first, as the stops' own guard locks it, so the stops read below are the ones that stay.
  PERFORM 1 FROM public.rides r WHERE r.id = NEW.ride_id AND r.customer_id = v_uid FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  -- The same place in the same position is a repeat. Right after itself too: that is where the 1.8.1
  -- puts it when the person tries again. created_at leaves out the stops of this same booking, which
  -- have exactly now(); a copy that began before and wrote after has a later one. A stop
  -- where the driver is or was is not touched: marking it locks the stop and then the ride, the other way
  -- round, so this does not wait for it.
  SELECT w.* INTO v_first FROM public.ride_waypoints w
   WHERE w.ride_id = NEW.ride_id AND w.id <> NEW.id AND w.created_at <> now()
     AND w.sort_order IN (NEW.sort_order, NEW.sort_order - 1)
     AND w.location::text = NEW.location::text AND w.address IS NOT DISTINCT FROM NEW.address
     AND w.arrived_at IS NULL AND w.departed_at IS NULL
   ORDER BY w.sort_order DESC LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF v_first.id IS NOT NULL THEN
    -- As in 1. If the guard refuses the stop, all of this is undone.
    PERFORM set_config('app.same_stop_again', '1', true);
    DELETE FROM public.ride_waypoints WHERE id = v_first.id;
    PERFORM public.log_rpc_attempt('same_row_again', v_uid, v_first.id, 'joined', jsonb_build_object('table', TG_TABLE_NAME));
    NEW := v_first;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_ride_waypoints_repeated() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.tg_ride_waypoints_repeated() IS
  '00863 (TG-499): a stop that is already in the ride is that stop. Fires before trg_ride_waypoints_client_guard, which would answer that the ride is full.';

CREATE OR REPLACE TRIGGER ride_waypoints_repeated BEFORE INSERT ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_waypoints_repeated();

-- Taking the stop out and in is not a change of the stops. Worked out twice, the ride of a company whose
-- balance no longer reaches would keep the stop and lose its price. Same trigger as 00341, plus the WHEN.
DO $recalc$
BEGIN
  -- tgtype: 1 row, 4 insert, 8 delete, 16 update.
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = 'public.ride_waypoints'::regclass
                    AND t.tgname = 'trg_recalc_fare_on_waypoint_change' AND t.tgtype = 1 + 4 + 8 + 16 AND t.tgenabled IN ('O', 'A')
                    AND t.tgfoid = to_regprocedure('public.tg_recalc_fare_on_waypoint_change()') AND t.tgattr::text = ''
                    AND (t.tgqual IS NULL OR pg_get_triggerdef(t.oid) LIKE '%app.same_stop_again%')) THEN
    RAISE EXCEPTION '00863: trg_recalc_fare_on_waypoint_change is not the trigger of 00341';
  END IF;
END
$recalc$;
CREATE OR REPLACE TRIGGER trg_recalc_fare_on_waypoint_change AFTER INSERT OR UPDATE OR DELETE ON public.ride_waypoints
  FOR EACH ROW WHEN (current_setting('app.same_stop_again', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.tg_recalc_fare_on_waypoint_change();

-- ── 3. The same company again ──
DO $patch$
DECLARE
  v_proc constant regprocedure := to_regprocedure('public.register_corporate_account(uuid,text,text,text,text)');
  c_live constant text := 'dac5cd9b7280d8940a1df670c2949460';  -- 00601
  c_own  constant text := '0a8345a5ee1fc100d67ee7c3ccd65c79';
  v_md5  text;
  v_def  text;
  v_edit text[] := ARRAY[
    $o1$  v_account public.corporate_accounts;
$o1$,
    $n1$  v_account public.corporate_accounts;
  v_ctx     text;  -- 00863
$n1$,
    $o2$  INSERT INTO public.corporate_accounts (name, contact_phone, contact_email, tax_id, created_by)
$o2$,
    $n2$  -- 00863 (TG-499): the same company again, called by an app and not by another function, is the account
  -- that is already waiting. The keyed request of 00793 has its own rule, and its account is not this one.
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  IF position(E'\n' IN v_ctx) = 0 THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('register_corporate_account:' || v_uid, 0));
    SELECT * INTO v_account FROM public.corporate_accounts ca
     WHERE ca.created_by = v_uid AND ca.status::text = 'pending' AND ca.created_at > now() - interval '10 minutes'
       AND ca.name IS NOT DISTINCT FROM p_name AND ca.contact_phone IS NOT DISTINCT FROM p_contact_phone
       AND ca.contact_email IS NOT DISTINCT FROM p_contact_email AND ca.tax_id IS NOT DISTINCT FROM p_tax_id
       AND NOT EXISTS (SELECT 1 FROM public.corporate_request_receipts r WHERE r.account_id = ca.id)
     ORDER BY ca.created_at DESC LIMIT 1;
    IF FOUND THEN
      RETURN to_jsonb(v_account);
    END IF;
  END IF;

  INSERT INTO public.corporate_accounts (name, contact_phone, contact_email, tax_id, created_by)
$n2$];
BEGIN
  IF v_proc IS NULL THEN
    RAISE EXCEPTION '00863: register_corporate_account (00601) is missing';
  END IF;
  IF to_regclass('public.corporate_request_receipts') IS NULL THEN
    RAISE EXCEPTION '00863: corporate_request_receipts (00793) is missing';
  END IF;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_proc;
  IF v_md5 = c_own THEN
    RETURN;
  ELSIF v_md5 IS DISTINCT FROM c_live THEN
    RAISE EXCEPTION '00863: register_corporate_account is not the one this was written on (md5 %)', v_md5;
  END IF;
  v_def := pg_get_functiondef(v_proc);
  FOR i IN 1 .. array_length(v_edit, 1) BY 2 LOOP
    v_edit[i] := replace(v_edit[i], chr(13), '');
    IF (length(v_def) - length(replace(v_def, v_edit[i], ''))) / length(v_edit[i]) <> 1 THEN
      RAISE EXCEPTION '00863: patched text % is not exactly once in register_corporate_account', (i + 1) / 2;
    END IF;
    v_def := replace(v_def, v_edit[i], replace(v_edit[i + 1], chr(13), ''));
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_proc;
  IF v_md5 IS DISTINCT FROM c_own THEN
    RAISE EXCEPTION '00863: register_corporate_account came out with md5 %, expected %', v_md5, c_own;
  END IF;
END
$patch$;

-- ── What has to be true at the end ──
DO $check$
DECLARE
  v record;
BEGIN
  -- "C" is the order in which Postgres fires them. tgtype: 1 row, 2 before, 4 insert.
  FOR v IN SELECT * FROM (VALUES
      ('support_tickets', 'zz_same_row_again', 'last'), ('ticket_messages', 'zz_same_row_again', 'last'),
      ('incident_reports', 'zz_same_row_again', 'last'), ('ride_disputes', 'zz_same_row_again', 'last'),
      ('ride_waypoints', 'ride_waypoints_repeated', 'first')) AS x(tab, trg, place)
  LOOP
    IF v.trg IS DISTINCT FROM (
         SELECT CASE v.place WHEN 'first' THEN min(t.tgname::text COLLATE "C") ELSE max(t.tgname::text COLLATE "C") END
           FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || v.tab) AND NOT t.tgisinternal
            AND t.tgtype & 7 = 7 AND t.tgenabled IN ('O', 'A')) THEN
      RAISE EXCEPTION '00863 check: % has to be the % BEFORE INSERT trigger of %', v.trg, v.place, v.tab;
    END IF;
  END LOOP;
  FOR v IN SELECT p.oid::regprocedure AS fn, p.prosecdef, p.proacl FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND p.proname IN ('tg_same_row_again', 'tg_ride_waypoints_repeated', 'register_corporate_account')
  LOOP
    IF NOT v.prosecdef OR has_function_privilege('anon', v.fn, 'EXECUTE')
       OR has_function_privilege('authenticated', v.fn, 'EXECUTE') IS DISTINCT FROM (v.fn::text LIKE '%register_corporate_account%') THEN
      RAISE EXCEPTION '00863 check: % is not SECURITY DEFINER or has the wrong grants', v.fn;
    END IF;
  END LOOP;
END
$check$;

RESET lock_timeout;
