-- Checks of 00831. Each failed one leaves a row in rehearsal._t_fail.
CREATE FUNCTION rehearsal.t(p_name text, p_ok boolean, p_detail text DEFAULT NULL) RETURNS void
LANGUAGE sql AS $$ INSERT INTO rehearsal._t_fail SELECT p_name, p_detail WHERE p_ok IS NOT TRUE $$;

CREATE FUNCTION rehearsal.id(p_n text) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT ('b0000000-0000-4000-8000-0000000000' || p_n)::uuid $$;
CREATE FUNCTION rehearsal.ride(p_n text) RETURNS public.rides LANGUAGE sql AS
$$ SELECT r FROM public.rides r WHERE id = rehearsal.id(p_n) $$;

-- Runs one statement as a signed-in user, through the role the API uses. An error comes back as {err}.
CREATE FUNCTION rehearsal.as_user(p_user text, p_sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE j jsonb; v_msg text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-00000000000' || p_user, true);
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    EXECUTE p_sql INTO j;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    j := jsonb_build_object('err', v_msg);
  END;
  PERFORM set_config('role', 'none', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN j;
END $$;

-- The rider (user 2) asks for ride <p_n>, 2240 CUP, and the driver (user 1) accepts it with production's function.
CREATE FUNCTION rehearsal.request(p_n text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.rides (id, customer_id, service_type, pickup_location, dropoff_location,
    estimated_fare_cup, estimated_fare_trc, estimated_distance_m, estimated_duration_s)
  VALUES (rehearsal.id(p_n), 'a0000000-0000-4000-8000-000000000002', 'moto_standard', 'POINT(-82.3597 23.1352)', 'POINT(-82.3830 23.1415)',
    2240, 2240, 3200, 700) $$;
CREATE FUNCTION rehearsal.accept(p_n text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE j jsonb;
BEGIN
  INSERT INTO public.ride_offers (ride_id, driver_profile_id, expires_at)
  VALUES (rehearsal.id(p_n), 'd0000000-0000-4000-8000-000000000001', now() + interval '1 minute');
  j := rehearsal.as_user('1', format('SELECT public.accept_ride_v2(%L, ''d0000000-0000-4000-8000-000000000001'')', rehearsal.id(p_n)));
  IF j ->> 'success' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'ride % was not accepted: %', p_n, j; END IF;
  UPDATE public.rides SET status = 'in_progress', accepted_at = now() - interval '20 minutes', pickup_at = now() - interval '10 minutes'
  WHERE id = rehearsal.id(p_n);
END $$;
CREATE FUNCTION rehearsal.start(p_n text) RETURNS void LANGUAGE sql AS $$ SELECT rehearsal.request(p_n); SELECT rehearsal.accept(p_n) $$;
CREATE FUNCTION rehearsal.complete(p_n text, p_schema text DEFAULT 'public') RETURNS jsonb LANGUAGE sql AS $$
  SELECT rehearsal.as_user('1', format('SELECT %I.complete_ride_and_pay(%L, ''d0000000-0000-4000-8000-000000000001'', 3200, 600)',
    p_schema, rehearsal.id(p_n))) $$;
-- The two writes of the apps: "Dejar de compartir" (revokeShareToken) and a new link (generateShareToken).
CREATE FUNCTION rehearsal.stop_sharing(p_n text) RETURNS void LANGUAGE sql AS $$
  SELECT rehearsal.as_user('2', format('WITH u AS (UPDATE public.rides SET share_token = NULL, share_token_expires_at = NULL WHERE id = %L RETURNING id)
    SELECT to_jsonb(u) FROM u', rehearsal.id(p_n))) $$;
CREATE FUNCTION rehearsal.share(p_n text, p_token text) RETURNS void LANGUAGE sql AS $$
  SELECT rehearsal.as_user('2', format('WITH u AS (UPDATE public.rides SET share_token = %L WHERE id = %L AND share_token IS NULL RETURNING id)
    SELECT to_jsonb(u) FROM u', p_token, rehearsal.id(p_n))) $$;
-- What somebody with the link sees.
CREATE FUNCTION rehearsal.opens(p_token text) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce((SELECT status FROM public.get_shared_trip_state(p_token)), 'nothing') $$;
CREATE FUNCTION rehearsal.link(p_n text) RETURNS text LANGUAGE sql AS $$
  SELECT concat_ws(' ', r.status, coalesce(r.share_token, 'no link'), coalesce(r.share_token_expires_at::text, 'no end')) FROM rehearsal.ride(p_n) r $$;

CREATE TABLE rehearsal.r (k text PRIMARY KEY, j jsonb, link text);

-- ── L. The link of a ride when it ends ──────────────────────
SELECT rehearsal.start('01');
INSERT INTO rehearsal.r SELECT 'L0', NULL, (rehearsal.ride('01')).share_token;
SELECT rehearsal.t('L0 control: an accepted ride has a link, and it opens', rehearsal.opens((SELECT link FROM rehearsal.r WHERE k = 'L0')) = 'in_progress');
INSERT INTO rehearsal.r SELECT 'L1', rehearsal.complete('01');
SELECT rehearsal.t('L1 the ride ends with the link it had', (rehearsal.ride('01')).status::text = 'completed'
  AND (rehearsal.ride('01')).share_token = (SELECT link FROM rehearsal.r WHERE k = 'L0'), rehearsal.link('01'));
SELECT rehearsal.t('L2 for 48 hours more', (rehearsal.ride('01')).share_token_expires_at = now() + interval '48 hours', rehearsal.link('01'));
SELECT rehearsal.t('L3 who had it sees that the ride ended', rehearsal.opens((SELECT link FROM rehearsal.r WHERE k = 'L0')) = 'completed');
SELECT rehearsal.t('L4 the answer to the driver carries the same one',
  (SELECT j ->> 'share_token' FROM rehearsal.r WHERE k = 'L1') = (SELECT link FROM rehearsal.r WHERE k = 'L0'), (SELECT j::text FROM rehearsal.r WHERE k = 'L1'));
UPDATE public.rides SET share_token_expires_at = now() - interval '1 second' WHERE id = rehearsal.id('01');
SELECT rehearsal.t('L5 after the 48 hours it opens nothing', rehearsal.opens((SELECT link FROM rehearsal.r WHERE k = 'L0')) = 'nothing');

-- A link closed by the rider stays closed.
SELECT rehearsal.start('02'); INSERT INTO rehearsal.r SELECT 'C', NULL, (rehearsal.ride('02')).share_token;
SELECT rehearsal.stop_sharing('02');
SELECT rehearsal.t('C0 control: the rider closed it', (rehearsal.ride('02')).share_token IS NULL, rehearsal.link('02'));
INSERT INTO rehearsal.r SELECT 'C1', rehearsal.complete('02');
SELECT rehearsal.t('C1 the end does not open another one', (rehearsal.ride('02')).status::text = 'completed'
  AND (rehearsal.ride('02')).share_token IS NULL AND (rehearsal.ride('02')).share_token_expires_at IS NULL, rehearsal.link('02'));
SELECT rehearsal.t('C2 and the answer says there is none', (SELECT j ? 'share_token' AND j ->> 'share_token' IS NULL FROM rehearsal.r WHERE k = 'C1'),
  (SELECT j::text FROM rehearsal.r WHERE k = 'C1'));
SELECT rehearsal.t('C3 the one that was closed opens nothing', rehearsal.opens((SELECT link FROM rehearsal.r WHERE k = 'C')) = 'nothing');

-- Closed, and shared again before the end: the second one is the one that lasts.
SELECT rehearsal.start('03'); SELECT rehearsal.stop_sharing('03'); SELECT rehearsal.share('03', repeat('ab', 12));
SELECT rehearsal.complete('03');
SELECT rehearsal.t('A1 a link made during the ride is kept, for 48 hours', rehearsal.opens(repeat('ab', 12)) = 'completed'
  AND (rehearsal.ride('03')).share_token_expires_at = now() + interval '48 hours', rehearsal.link('03'));
-- Shared while searching: the acceptance keeps it, and so does the end.
SELECT rehearsal.request('04'); SELECT rehearsal.share('04', repeat('cd', 12)); SELECT rehearsal.accept('04');
SELECT rehearsal.complete('04');
SELECT rehearsal.t('A2 and one shared before the driver took the ride', rehearsal.opens(repeat('cd', 12)) = 'completed', rehearsal.link('04'));

-- ── E. A link made after the end ────────────────────────────
SELECT rehearsal.share('02', repeat('ef', 12));
SELECT rehearsal.t('E1 a link made after the end lasts 48 hours', (rehearsal.ride('02')).share_token = repeat('ef', 12)
  AND (rehearsal.ride('02')).share_token_expires_at = now() + interval '48 hours', rehearsal.link('02'));
SELECT rehearsal.stop_sharing('02');
SELECT rehearsal.t('E2 closed after the end, it has neither', (rehearsal.ride('02')).share_token IS NULL AND (rehearsal.ride('02')).share_token_expires_at IS NULL,
  rehearsal.link('02'));
-- The 48 hours are counted once.
UPDATE public.rides SET share_token_expires_at = now() + interval '1 hour' WHERE id = rehearsal.id('03');
UPDATE public.rides SET status = 'disputed' WHERE id = rehearsal.id('03');
UPDATE public.rides SET status = 'completed' WHERE id = rehearsal.id('03');
SELECT rehearsal.t('E3 a dispute does not start them again', (rehearsal.ride('03')).share_token_expires_at = now() + interval '1 hour', rehearsal.link('03'));
SELECT rehearsal.request('05'); SELECT rehearsal.share('05', repeat('12', 12));
SELECT rehearsal.t('E4 a ride that goes on has no end for its link', (rehearsal.ride('05')).share_token_expires_at IS NULL, rehearsal.link('05'));
UPDATE public.rides SET status = 'canceled' WHERE id = rehearsal.id('05');
SELECT rehearsal.t('E5 a canceled ride, as before', (rehearsal.ride('05')).share_token_expires_at = now() + interval '48 hours', rehearsal.link('05'));

-- The rides of before the migration (scaffold.sql): only the two links with no end change.
SELECT rehearsal.t('B1 a link that was open for ever ends 48 hours after its ride',
  (SELECT string_agg(coalesce(to_char(share_token_expires_at AT TIME ZONE 'UTC', 'MM-DD HH24'), '-'), ', ' ORDER BY id)
   FROM public.rides WHERE id::text LIKE 'b1%') = '11-03 12, 11-04 12, 11-04 00, -, -',
  (SELECT string_agg(coalesce(share_token_expires_at::text, '-'), ', ' ORDER BY id) FROM public.rides WHERE id::text LIKE 'b1%'));
SELECT rehearsal.t('B2 and nothing opens it now', rehearsal.opens(repeat('0a', 12)) = 'nothing' AND rehearsal.opens(repeat('0b', 12)) = 'nothing');

-- ── M. The money: the same ride charged by the body before and by this one ──
-- Everything the charge writes, without the link and the ids that are made on the way.
CREATE FUNCTION rehearsal.outcome(p_n text, p_schema text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE a jsonb;
BEGIN
  a := rehearsal.complete(p_n, p_schema) - 'share_token';
  RETURN jsonb_build_object('answer', a,
    'ride', (SELECT to_jsonb(r) - 'share_token' - 'share_token_expires_at' FROM public.rides r WHERE r.id = rehearsal.id(p_n)),
    'snapshots', (SELECT jsonb_agg(to_jsonb(s) - 'id' ORDER BY s.snapshot_type) FROM public.ride_pricing_snapshots s WHERE s.ride_id = rehearsal.id(p_n)),
    'ledger', (SELECT coalesce(jsonb_agg(jsonb_build_array(to_jsonb(t) - 'id',
                 (SELECT jsonb_agg(jsonb_build_array(w.user_id, w.account_type, e.amount, e.balance_after) ORDER BY w.user_id, w.account_type, e.amount, e.balance_after)
                  FROM public.ledger_entries e JOIN public.wallet_accounts w ON w.id = e.account_id WHERE e.transaction_id = t.id))
               ORDER BY t.idempotency_key COLLATE "C"), '[]') FROM public.ledger_transactions t WHERE t.reference_id = rehearsal.id(p_n)),
    'wallets', (SELECT jsonb_agg(jsonb_build_array(user_id, account_type, balance, held_balance) ORDER BY user_id, account_type) FROM public.wallet_accounts),
    'splits', (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM public.ride_splits s WHERE s.ride_id = rehearsal.id(p_n)),
    'driver', (SELECT to_jsonb(d) FROM public.driver_profiles d WHERE d.id = 'd0000000-0000-4000-8000-000000000001'),
    'events', (SELECT jsonb_agg(to_jsonb(v)) FROM public.validation_events v WHERE v.ride_id = rehearsal.id(p_n)));
END $$;
-- p_set: how this ride is paid. p_ledger: how many movements it leaves, so two failures are never "equal".
CREATE FUNCTION rehearsal.same_money(p_n text, p_name text, p_set text, p_ledger integer, p_before text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a jsonb; b jsonb;
BEGIN
  PERFORM rehearsal.start(p_n);
  EXECUTE format('UPDATE public.rides SET %s WHERE id = %L', p_set, rehearsal.id(p_n));
  IF p_before IS NOT NULL THEN EXECUTE p_before; END IF;
  BEGIN
    a := rehearsal.outcome(p_n, 'charged_before');
    RAISE EXCEPTION USING ERRCODE = 'P0099';
  EXCEPTION WHEN SQLSTATE 'P0099' THEN NULL;  -- undone: the second charge starts from the same place
  END;
  b := rehearsal.outcome(p_n, 'public');
  PERFORM rehearsal.t('M control: ' || p_name || ' is charged',
    b -> 'ride' ->> 'status' = 'completed' AND b -> 'answer' ? 'final_fare_cup' AND jsonb_array_length(b -> 'ledger') = p_ledger,
    concat_ws(' ', b -> 'answer', jsonb_array_length(b -> 'ledger')));
  PERFORM rehearsal.t('M ' || p_name || ' moves the same money', a = b,
    (SELECT string_agg(k.key || ' ' || (a -> k.key)::text || ' -> ' || (b -> k.key)::text, ' | ') FROM jsonb_object_keys(b) k(key) WHERE a -> k.key IS DISTINCT FROM b -> k.key));
END $$;

INSERT INTO public.users (id) VALUES ('a0000000-0000-4000-8000-000000000003'), ('a0000000-0000-4000-8000-000000000004');
INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES
  ('a0000000-0000-4000-8000-000000000002', 'customer_cash', 30000),
  ('a0000000-0000-4000-8000-000000000003', 'customer_cash', 100),
  ('a0000000-0000-4000-8000-000000000004', 'corporate_cash', 50000);
-- Two companies of user 4: one with a lower commission than everybody's 15 %, one with a higher one.
INSERT INTO public.corporate_accounts (id, commission_percent, is_fleet_owner, created_by) VALUES
  ('c0000000-0000-4000-8000-000000000001', 8,  false, 'a0000000-0000-4000-8000-000000000004'),
  ('c0000000-0000-4000-8000-000000000002', 20, false, 'a0000000-0000-4000-8000-000000000004');
CREATE FUNCTION rehearsal.rider_has(p_cup integer) RETURNS void LANGUAGE sql AS $$
  UPDATE public.wallet_accounts SET balance = p_cup WHERE user_id = 'a0000000-0000-4000-8000-000000000002' AND account_type = 'customer_cash' $$;
CREATE FUNCTION rehearsal.split(p_n text, p_pct numeric) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.ride_splits (id, ride_id, user_id, share_pct, accepted_at)
  VALUES (rehearsal.id(p_n), rehearsal.id(p_n), 'a0000000-0000-4000-8000-000000000003', p_pct, now()) $$;
CREATE FUNCTION rehearsal.no_estimate(p_n text) RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.ride_pricing_snapshots WHERE ride_id = rehearsal.id(p_n) $$;

SELECT rehearsal.same_money('11', 'cash',                              'payment_method = ''cash''', 1);
SELECT rehearsal.same_money('12', 'the wallet',                        'payment_method = ''tricicoin''', 1);
SELECT rehearsal.same_money('13', 'a wallet that falls short',         'payment_method = ''tricicoin''', 2, 'SELECT rehearsal.rider_has(500)');
SELECT rehearsal.same_money('21', 'an empty wallet',                   'payment_method = ''tricicoin''', 1, 'SELECT rehearsal.rider_has(0)');
SELECT rehearsal.same_money('15', 'half and half',                     'payment_method = ''mixed'', wallet_ratio = 0.5', 2, 'SELECT rehearsal.rider_has(30000)');
SELECT rehearsal.same_money('16', 'a ride split with somebody short',  'payment_method = ''tricicoin'', is_split = true', 3, $q$SELECT rehearsal.split('16', 33.33)$q$);
-- Insurance, in each way of paying, and the waiting time.
SELECT rehearsal.same_money('17', 'waiting time and insurance',        'payment_method = ''tricicoin'', wait_time_charge_cup = 300, insurance_selected = true, insurance_premium_cup = 100', 2);
SELECT rehearsal.same_money('18', 'insurance in cash',                 'payment_method = ''cash'', insurance_selected = true, insurance_premium_cup = 100', 2);
SELECT rehearsal.same_money('19', 'insurance half and half',           'payment_method = ''mixed'', wallet_ratio = 0.4, insurance_selected = true, insurance_premium_cup = 100', 3);
SELECT rehearsal.same_money('20', 'insurance on a split ride',         'payment_method = ''tricicoin'', is_split = true, insurance_selected = true, insurance_premium_cup = 100', 4,
  $q$SELECT rehearsal.split('20', 2)$q$);
-- Discounts: the platform pays the driver what a promotion or a partner takes off, never the shared ride.
SELECT rehearsal.same_money('31', 'a promotion',                       'promo_code_id = gen_random_uuid(), discount_amount_cup = 560', 2);
SELECT rehearsal.same_money('32', 'a partner discount',                'partner_discount_cup = 560, discount_amount_cup = 560', 2);
SELECT rehearsal.same_money('33', 'a promotion on a shared ride',      'promo_code_id = gen_random_uuid(), discount_amount_cup = 1000, shared_ride_discount_cup = 400', 2);
SELECT rehearsal.same_money('35', 'a ride for free',                   'promo_code_id = gen_random_uuid(), discount_amount_cup = 2240', 2);
-- Companies: the trigger charges them from the final snapshot.
SELECT rehearsal.same_money('41', 'a company with its own commission', 'payment_method = ''corporate'', corporate_account_id = ''c0000000-0000-4000-8000-000000000001''', 1);
SELECT rehearsal.same_money('42', 'a company at the usual one',        'payment_method = ''corporate'', corporate_account_id = ''c0000000-0000-4000-8000-000000000002''', 1);
SELECT rehearsal.t('M control: a company pays its lower commission', (SELECT string_agg(e.amount::text, ' ' ORDER BY e.amount)
  FROM public.ledger_entries e JOIN public.ledger_transactions t ON t.id = e.transaction_id WHERE t.reference_id = rehearsal.id('41')) = '-2083 179 1904');
-- With no estimate the fare comes from the distance: up to 1.3 times the one announced, or the one of the trail.
SELECT rehearsal.same_money('51', 'a ride with no estimate',           'surge_multiplier = 1.7, estimated_distance_m = 1000', 1, $q$SELECT rehearsal.no_estimate('51')$q$);
SELECT rehearsal.same_money('54', 'a ride measured by its trail',      'estimated_distance_m = 9000', 1, $q$SELECT rehearsal.no_estimate('54')$q$);
SELECT rehearsal.same_money('52', 'a rate of the driver',              'driver_custom_rate_cup = 400', 1, $q$SELECT rehearsal.no_estimate('52')$q$);
SELECT rehearsal.same_money('53', 'TropiPay, that charges by itself',  'payment_method = ''tropipay''', 0);
SELECT rehearsal.same_money('55', 'a link the rider closed',           'share_token = NULL', 1);
-- A second tap.
SELECT rehearsal.t('M a ride is charged once', rehearsal.complete('55') ->> 'err' LIKE '%cannot be completed%'
  AND (SELECT count(*) FROM public.ledger_transactions WHERE reference_id = rehearsal.id('55')) = 1);
