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
--   1. A report of a lost item, a safety report or an SOS, a support ticket, a message on a ticket and
--      a dispute: the same row again, from the same person, while nobody touched the first one, is that
--      first row. The answer is the row, with its id and its time, so the app sees that it worked.
--      The driver is not told twice about a lost item. An SOS is never refused, and its alerts go out
--      as they did.
--   2. A ride. The id of a ride that this person already booked is answered as such before any other
--      rule, so the app that keeps the id (2.0.0) finds its ride instead of "you already have a ride".
--      The same scheduled ride again within two minutes is not booked twice.
--   3. The same stop of a ride, in the same position or right after itself, is the stop that is there.
--   4. register_corporate_account (the fleet form, and the company form of the 1.8.1): the same company
--      from the same person within ten minutes is the account that is already waiting.
--
-- HOW 1 AND 3 WORK: a BEFORE INSERT trigger cannot answer with another row, so it takes the first row out
--   and lets the new one in with its id and created_at. Everything else in them is equal, by
--   definition. In 1 it fires last, when the other triggers have written what they write, it takes nothing
--   out if another table points to that row, and any error in it lets the insert go on as before.
--
-- ORDER: after 00814, whose trigger fires first on rides. Before or after the app and the two Edge
--   Functions of this change (link-phone, broadcast-emergency).
-- LOCKS: CREATE TRIGGER takes SHARE ROW EXCLUSIVE on seven tables, rides included, for a moment.
--   lock_timeout is below prod's deadlock_timeout: if it cannot, the migration fails whole (55P03) and
--   is run again.
-- IDEMPOTENT. ROLLBACK: drop the seven triggers created here, create trg_lost_item_notifications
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
  v_uid     uuid := auth.uid();
  v_ignore  text[] := ARRAY['id', 'created_at', 'updated_at'] || TG_ARGV[2:];
  v_id      uuid;
  v_created timestamptz;
  v_ref     record;
  v_used    boolean;
BEGIN
  PERFORM set_config('app.same_row_again', '', true);
  IF v_uid IS NULL OR (to_jsonb(NEW) ->> TG_ARGV[0]) IS DISTINCT FROM v_uid::text THEN
    RETURN NEW;
  END IF;

  BEGIN
    -- One at a time per person and table: a repeat that arrives while the first is still being written
    -- waits for it, and then sees it.
    PERFORM pg_advisory_xact_lock(hashtextextended('same_row_again:' || TG_TABLE_NAME || ':' || v_uid, 0));
    EXECUTE format('SELECT t.id, t.created_at FROM public.%I t
                     WHERE t.%I = $1 AND t.id <> $2 AND t.created_at > now() - $3 AND to_jsonb(t) - $4 = $5
                     ORDER BY t.created_at DESC LIMIT 1', TG_TABLE_NAME, TG_ARGV[0])
      INTO v_id, v_created
      USING v_uid, NEW.id, TG_ARGV[1]::interval, v_ignore, to_jsonb(NEW) - v_ignore;
    IF v_id IS NULL THEN
      RETURN NEW;
    END IF;

    FOR v_ref IN
      SELECT c.conrelid::regclass AS tab, a.attname AS col
        FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.contype = 'f' AND c.confrelid = TG_RELID
    LOOP
      EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', v_ref.tab, v_ref.col) INTO v_used USING v_id;
      IF v_used THEN
        RETURN NEW;
      END IF;
    END LOOP;

    EXECUTE format('DELETE FROM public.%I WHERE id = $1', TG_TABLE_NAME) USING v_id;
    NEW.id := v_id;
    NEW.created_at := v_created;
    PERFORM set_config('app.same_row_again', '1', true);
    PERFORM public.log_rpc_attempt('same_row_again', v_uid, v_id, 'joined', jsonb_build_object('table', TG_TABLE_NAME));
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

CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.lost_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('reporter_id', '10 minutes');
CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('user_id', '10 minutes');
CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.ticket_messages
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('sender_id', '1 minute');
CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.incident_reports
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('reported_by', '1 minute');
-- A ride has one dispute, so the same one again is that one however late it comes. Its deadlines
-- count from the moment it is written.
CREATE OR REPLACE TRIGGER zz_same_row_again BEFORE INSERT ON public.ride_disputes
  FOR EACH ROW EXECUTE FUNCTION public.tg_same_row_again('opened_by', '1 day', 'sla_first_response_at', 'sla_resolution_deadline');

-- The push of a lost item: not for a repeat. Same trigger as 00041, plus the WHEN.
DO $push$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_triggerdef(t.oid) INTO v_def FROM pg_trigger t
   WHERE t.tgrelid = 'public.lost_items'::regclass AND t.tgname = 'trg_lost_item_notifications';
  IF v_def IS NULL OR regexp_replace(v_def, ' WHEN .* EXECUTE ', ' EXECUTE ') IS DISTINCT FROM
     'CREATE TRIGGER trg_lost_item_notifications AFTER INSERT OR UPDATE ON public.lost_items FOR EACH ROW EXECUTE FUNCTION notify_lost_item_change()' THEN
    RAISE EXCEPTION '00863: trg_lost_item_notifications is not the trigger of 00041: %', coalesce(v_def, 'missing');
  END IF;
END
$push$;
CREATE OR REPLACE TRIGGER trg_lost_item_notifications AFTER INSERT OR UPDATE ON public.lost_items
  FOR EACH ROW WHEN (current_setting('app.same_row_again', true) IS DISTINCT FROM '1')
  EXECUTE FUNCTION public.notify_lost_item_change();

-- ── 2. The same ride again ──
CREATE OR REPLACE FUNCTION public.tg_rides_client_repeated()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions', 'pg_catalog'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  -- What makes two scheduled rides the same request. Not the addresses: another trigger can write a
  -- better one over what the app sent (00546), and the two points say the same.
  c_same constant text[] := ARRAY['scheduled_at', 'service_type', 'ride_mode', 'payment_method', 'corporate_account_id',
    'pickup_location', 'dropoff_location', 'requester_rides_along', 'passenger_name', 'passenger_phone'];
  v_new jsonb;
BEGIN
  IF v_uid IS NULL OR NEW.customer_id IS DISTINCT FROM v_uid THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rides_client_repeated:' || v_uid, 0));

  IF EXISTS (SELECT 1 FROM public.rides r WHERE r.id = NEW.id AND r.customer_id = v_uid) THEN
    -- What the primary key would say, before the other triggers refuse the repeat for another reason
    -- ("you already have a ride"). The app reads its ride back by the id it chose.
    RAISE EXCEPTION USING ERRCODE = 'unique_violation',
      MESSAGE = 'duplicate key value violates unique constraint "rides_pkey"',
      DETAIL = 'ride_already_booked', CONSTRAINT = 'rides_pkey';
  END IF;

  IF NEW.scheduled_at > now() THEN
    v_new := to_jsonb(NEW);
    IF EXISTS (
      SELECT 1 FROM public.rides r
       WHERE r.customer_id = v_uid AND r.scheduled_at = NEW.scheduled_at
         AND r.status::text = 'searching' AND r.driver_id IS NULL
         AND r.created_at > now() - interval '2 minutes'
         AND NOT EXISTS (SELECT 1 FROM unnest(c_same) k
                          WHERE to_jsonb(r) -> k IS DISTINCT FROM v_new -> k)) THEN
      -- scheduled_limit is a code the installed apps know: they show the sentence as it is.
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ese viaje ya quedó programado: lo ves en Viajes. Si necesitas otro vehículo a la misma hora, pídelo en un par de minutos.',
        DETAIL = 'scheduled_limit', HINT = 'scheduled_repeated';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_rides_client_repeated() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.tg_rides_client_repeated() IS
  '00863 (TG-499): a booking that arrives again is not a second ride. Fires right after rides_client_insert_time, before anything that could refuse the repeat for another reason.';

CREATE OR REPLACE TRIGGER rides_client_repeated BEFORE INSERT ON public.rides
  FOR EACH ROW EXECUTE FUNCTION public.tg_rides_client_repeated();

-- ── 3. The same stop again ──
CREATE OR REPLACE FUNCTION public.tg_ride_waypoints_repeated()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id  uuid;
  v_order integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;
  -- The ride first, as the guard of 00814 locks it, so the stops read below are the ones that stay.
  PERFORM 1 FROM public.rides r WHERE r.id = NEW.ride_id AND r.customer_id = v_uid FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  -- The same place in the same position is a repeat. Right after itself too: that is where the 1.8.1
  -- puts it when the person tries again. created_at leaves out the stops of this same booking, and a
  -- stop where the driver already was is not touched.
  SELECT w.id, w.sort_order INTO v_id, v_order FROM public.ride_waypoints w
   WHERE w.ride_id = NEW.ride_id AND w.id <> NEW.id AND w.created_at < now()
     AND w.sort_order IN (NEW.sort_order, NEW.sort_order - 1)
     AND w.location::text = NEW.location::text AND w.address IS NOT DISTINCT FROM NEW.address
     AND w.arrived_at IS NULL AND w.departed_at IS NULL
   ORDER BY w.sort_order DESC LIMIT 1;
  IF v_id IS NOT NULL THEN
    -- As in 1: the first one goes out and this one comes in with its id and its position. The fare is
    -- worked out from all the stops each time, so it ends as it was. If the guard refuses the stop, all
    -- of this is undone.
    DELETE FROM public.ride_waypoints WHERE id = v_id;
    NEW.id := v_id;
    NEW.sort_order := v_order;
    PERFORM public.log_rpc_attempt('same_row_again', v_uid, v_id, 'joined', jsonb_build_object('table', TG_TABLE_NAME));
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.tg_ride_waypoints_repeated() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.tg_ride_waypoints_repeated() IS
  '00863 (TG-499): a stop that is already in the ride is that stop. Fires before trg_ride_waypoints_client_guard, which would answer that the ride is full.';

CREATE OR REPLACE TRIGGER ride_waypoints_repeated BEFORE INSERT ON public.ride_waypoints
  FOR EACH ROW EXECUTE FUNCTION public.tg_ride_waypoints_repeated();

-- ── 4. The same company again ──
DO $patch$
DECLARE
  v_proc constant regprocedure := to_regprocedure('public.register_corporate_account(uuid,text,text,text,text)');
  c_live constant text := 'dac5cd9b7280d8940a1df670c2949460';  -- 00601
  c_own  constant text := 'e6a681d531c6bb8e42d1052133902981';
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
    $n2$  -- 00863 (TG-499): the same company again, called by an app and not by another function (the keyed
  -- request of 00793 has its own rule), is the account that is already waiting.
  GET DIAGNOSTICS v_ctx = PG_CONTEXT;
  IF position(E'\n' IN v_ctx) = 0 THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('register_corporate_account:' || v_uid, 0));
    SELECT * INTO v_account FROM public.corporate_accounts ca
     WHERE ca.created_by = v_uid AND ca.status::text = 'pending' AND ca.created_at > now() - interval '10 minutes'
       AND ca.name IS NOT DISTINCT FROM p_name AND ca.contact_phone IS NOT DISTINCT FROM p_contact_phone
       AND ca.contact_email IS NOT DISTINCT FROM p_contact_email AND ca.tax_id IS NOT DISTINCT FROM p_tax_id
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
      ('lost_items', 'zz_same_row_again', 'last'), ('support_tickets', 'zz_same_row_again', 'last'),
      ('ticket_messages', 'zz_same_row_again', 'last'), ('incident_reports', 'zz_same_row_again', 'last'),
      ('ride_disputes', 'zz_same_row_again', 'last'), ('ride_waypoints', 'ride_waypoints_repeated', 'first')) AS x(tab, trg, place)
  LOOP
    IF v.trg IS DISTINCT FROM (
         SELECT CASE v.place WHEN 'first' THEN min(t.tgname::text COLLATE "C") ELSE max(t.tgname::text COLLATE "C") END
           FROM pg_trigger t WHERE t.tgrelid = to_regclass('public.' || v.tab) AND NOT t.tgisinternal
            AND t.tgtype & 7 = 7 AND t.tgenabled IN ('O', 'A')) THEN
      RAISE EXCEPTION '00863 check: % has to be the % BEFORE INSERT trigger of %', v.trg, v.place, v.tab;
    END IF;
  END LOOP;
  -- On rides, only the time of the server goes before.
  IF (SELECT array_agg(s.tgname) FROM (SELECT t.tgname::text FROM pg_trigger t
        WHERE t.tgrelid = 'public.rides'::regclass AND NOT t.tgisinternal AND t.tgtype & 7 = 7 AND t.tgenabled IN ('O', 'A')
        ORDER BY t.tgname::text COLLATE "C" LIMIT 2) s) IS DISTINCT FROM ARRAY['rides_client_insert_time', 'rides_client_repeated'] THEN
    RAISE EXCEPTION '00863 check: rides_client_repeated has to fire right after rides_client_insert_time';
  END IF;
  FOR v IN SELECT p.oid::regprocedure AS fn, p.prosecdef, p.proacl FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND p.proname IN ('tg_same_row_again', 'tg_rides_client_repeated', 'tg_ride_waypoints_repeated', 'register_corporate_account')
  LOOP
    IF NOT v.prosecdef OR has_function_privilege('anon', v.fn, 'EXECUTE')
       OR has_function_privilege('authenticated', v.fn, 'EXECUTE') IS DISTINCT FROM (v.fn::text LIKE '%register_corporate_account%') THEN
      RAISE EXCEPTION '00863 check: % is not SECURITY DEFINER or has the wrong grants', v.fn;
    END IF;
  END LOOP;
END
$check$;

RESET lock_timeout;
