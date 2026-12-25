-- Checks of the rehearsal of migration 00832. A check that does not hold inserts a row into
-- rehearsal._t_fail. The numbers: 2463 CUP without surcharge is 4187 with rain (1.7) and 3202 with
-- drizzle (1.3).
SET client_min_messages = warning;
UPDATE public.platform_config SET value = '"true"' WHERE key = 'scheduled_weather_reprice_enabled';  -- text, as the panel saves it

CREATE FUNCTION rehearsal.eq(p_name text, p_got text, p_want text) RETURNS void LANGUAGE sql AS $f$
  INSERT INTO rehearsal._t_fail SELECT p_name, COALESCE(p_got, 'NULL') || ' instead of ' || COALESCE(p_want, 'NULL') WHERE p_got IS DISTINCT FROM p_want $f$;
CREATE FUNCTION rehearsal.id(p_name text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$ SELECT md5(p_name)::uuid $f$;

-- A ride that waits for its hour, booked with p_mult: the fare of the way and the stops are given without
-- surcharge. p_more overrides any column of rides.
CREATE FUNCTION rehearsal.ride(p_name text, p_mult numeric, p_more jsonb DEFAULT '{}', p_way integer DEFAULT 2463, p_stops integer DEFAULT NULL, p_in interval DEFAULT '20 hours', p_booked_ago interval DEFAULT '3 days')
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  v_way   integer := round(p_way * p_mult);
  v_total integer := v_way + COALESCE(round(p_stops * p_mult), 0);
  v_ride  public.rides%ROWTYPE;
  v_base  jsonb;
BEGIN
  v_base := jsonb_build_object('id', rehearsal.id(p_name), 'customer_id', rehearsal.id('rider'), 'status', 'searching', 'service_type', 'moto_standard',
    'ride_mode', 'passenger', 'payment_method', 'cash', 'pickup_location', 'home', 'dropoff_location', 'work', 'estimated_fare_cup', v_total, 'estimated_fare_trc', v_total,
    'surge_multiplier', p_mult, 'discount_amount_cup', 0, 'partner_discount_cup', 0, 'shared_ride', false, 'shared_ride_discount_cup', 0, 'insurance_selected', false,
    'insurance_premium_cup', 0, 'fare_raise_pct', 0, 'fare_raise_cup', 0, 'is_scheduled', true, 'scheduled_notified', false,
    'scheduled_at', now() + p_in, 'created_at', now() - p_booked_ago, 'updated_at', now()) || p_more;
  v_ride := jsonb_populate_record(NULL::public.rides, v_base);
  INSERT INTO public.rides SELECT v_ride.*;
  INSERT INTO public.ride_pricing_snapshots (ride_id, snapshot_type, surge_multiplier, subtotal, total, commission_amount, pre_waypoints_total)
  VALUES (v_ride.id, 'estimate', p_mult, v_total, v_total, round(v_total * 0.15), CASE WHEN p_stops IS NOT NULL THEN v_way END);
END
$f$;
-- The forecast of the hour of a ride (NULL: there is none).
CREATE FUNCTION rehearsal.sky(p_name text, p_mult numeric, p_condition text DEFAULT 'rain') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  DELETE FROM public.weather_forecast;
  IF p_mult IS NOT NULL THEN
    INSERT INTO public.weather_forecast SELECT r.scheduled_at + interval '1 hour', p_mult, CASE WHEN p_mult = 1 THEN 'clear' ELSE p_condition END, 80, 26, 5, now()
      FROM public.rides r WHERE r.id = rehearsal.id(p_name);
  END IF;
END
$f$;
CREATE FUNCTION rehearsal.look(p_name text, p_mult numeric) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM rehearsal.sky(p_name, p_mult);
  RETURN public._review_scheduled_price(rehearsal.id(p_name));
END
$f$;
-- fare, what the rider pays, surcharge | snapshot: total, commission, without stops | changes, oldest first
CREATE FUNCTION rehearsal.state(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT r.estimated_fare_cup || CASE WHEN r.estimated_fare_trc = r.estimated_fare_cup AND s.subtotal = s.total THEN '' ELSE '!' END || ' ' || (r.estimated_fare_cup - r.discount_amount_cup) || ' x' || r.surge_multiplier::real
         || ' | ' || s.total || ' ' || s.commission_amount || ' ' || COALESCE(s.pre_waypoints_total::text, '-') || CASE WHEN s.surge_multiplier = r.surge_multiplier THEN '' ELSE '!' END || ' | '
         || COALESCE((SELECT string_agg(c.status || ' ' || c.pays_before_cup || '>' || c.pays_after_cup, ', ' ORDER BY c.created_at) FROM public.scheduled_price_changes c WHERE c.ride_id = r.id), '')
    FROM public.rides r JOIN public.ride_pricing_snapshots s ON s.ride_id = r.id WHERE r.id = rehearsal.id(p_name) $f$;
-- The answer of p_who to the last question of the ride, as PostgREST runs it.
CREATE FUNCTION rehearsal.answer(p_name text, p_accept boolean, p_who text DEFAULT 'rider', p_change uuid DEFAULT NULL) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
  v_id  uuid := COALESCE(p_change, (SELECT c.id FROM public.scheduled_price_changes c WHERE c.ride_id = rehearsal.id(p_name) ORDER BY c.created_at DESC LIMIT 1));
  v_out jsonb;
BEGIN
  PERFORM set_config('test.uid', COALESCE(rehearsal.id(p_who)::text, ''), true);
  SET LOCAL ROLE authenticated;
  v_out := public.answer_scheduled_price_change(v_id, p_accept);
  RESET ROLE;
  PERFORM set_config('test.uid', '', true);
  RETURN COALESCE(v_out ->> 'error', (v_out ->> 'status') || ' ' || (v_out ->> 'pays_cup'));
END
$f$;
GRANT USAGE ON SCHEMA rehearsal TO authenticated;
CREATE FUNCTION rehearsal.notices(p_name text) RETURNS text LANGUAGE sql AS $f$
  SELECT string_agg(split_part(n.data ->> 'event', 'scheduled_', 2), ',' ORDER BY n.created_at) FROM public.notifications n WHERE n.data ->> 'ride_id' = rehearsal.id(p_name)::text $f$;

-- 1. A better forecast. -----------------------------------------------------------------------------
SELECT rehearsal.ride('down', 1.7);
SELECT rehearsal.eq('D01 the rain is gone', rehearsal.look('down', 1), 'lowered');
SELECT rehearsal.eq('D01 the fare is the one without surcharge, in the ride and in what is charged', rehearsal.state('down'), '2463 2463 x1 | 2463 369 - | lowered 4187>2463');
SELECT rehearsal.eq('D01 the rider is told, once', rehearsal.notices('down'), 'price_down');
SELECT rehearsal.eq('D02 the same forecast changes nothing', rehearsal.look('down', 1), 'same');
SELECT rehearsal.eq('D02 nor says anything', rehearsal.notices('down'), 'price_down');
SELECT rehearsal.ride('less', 2.2);
SELECT rehearsal.eq('D03 drizzle instead of a storm', rehearsal.look('less', 1.3) || ' ' || rehearsal.state('less'), 'lowered 3202 3202 x1.3 | 3202 480 - | lowered 5419>3202');
SELECT rehearsal.eq('D04 and then no rain: a second notice', rehearsal.look('less', 1) || ' ' || rehearsal.state('less') || ' ' || rehearsal.notices('less'),
  'lowered 2463 2463 x1 | 2463 369 - | lowered 5419>3202, lowered 3202>2463 price_down,price_down');
SELECT rehearsal.ride('stops', 1.7, p_stops => 500);
SELECT rehearsal.eq('D05 the stops lose their surcharge too, and the next stop counts on the fare without them', rehearsal.look('stops', 1) || ' ' || rehearsal.state('stops'), 'lowered 2963 2963 x1 | 2963 444 2463 | lowered 5037>2963');
SELECT rehearsal.ride('lie', 3, p_way => 200);
SELECT rehearsal.eq('D06 a surcharge that was never there does not take a ride under the minimum fare', rehearsal.look('lie', 1) || ' ' || rehearsal.state('lie'), 'lowered 580 580 x1 | 580 87 - | lowered 600>580');
SELECT rehearsal.ride('min', 1.3, p_way => 440);
SELECT rehearsal.eq('D07 one that is already at the minimum stays', rehearsal.look('min', 1) || ' ' || rehearsal.state('min'), 'same 572 572 x1.3 | 572 86 - | ');
SELECT rehearsal.ride('other', 1.7, '{"service_type": "gone"}');
SELECT rehearsal.eq('D08 a vehicle without a minimum fare goes down too', rehearsal.look('other', 1), 'lowered');

-- 2. The discounts. -----------------------------------------------------------------------------------
INSERT INTO public.promotions (id, type, discount_percent, discount_fixed_cup, first_ride_only) VALUES
  (rehearsal.id('promo25'), 'percentage_discount', 25, NULL, false), (rehearsal.id('promo500'), 'fixed_discount', NULL, 500, false),
  (rehearsal.id('ended'), 'percentage_discount', 25, NULL, false), (rehearsal.id('first'), 'percentage_discount', 25, NULL, true), (rehearsal.id('grant'), 'percentage_discount', 25, NULL, false);
SELECT rehearsal.ride('p' || x.p, 1.7, jsonb_build_object('promo_code_id', rehearsal.id(x.p))) FROM (VALUES ('promo25'), ('promo500'), ('ended'), ('first'), ('grant')) x(p);
SELECT rehearsal.eq('P01 booked with 25 % off', rehearsal.state('ppromo25'), '4187 3140 x1.7 | 4187 628 - | ');
SELECT rehearsal.eq('P01 the discount follows the price', rehearsal.look('ppromo25', 1) || ' ' || rehearsal.state('ppromo25'), 'lowered 2463 1847 x1 | 2463 369 - | lowered 3140>1847');
SELECT rehearsal.eq('P02 a fixed one stays', rehearsal.look('ppromo500', 1) || ' ' || rehearsal.state('ppromo500'), 'lowered 2463 1963 x1 | 2463 369 - | lowered 3687>1963');
UPDATE public.promotions SET is_active = false, valid_until = now() - interval '1 day' WHERE id = rehearsal.id('ended');
SELECT rehearsal.eq('P03 a promotion that ended after booking is kept', rehearsal.look('pended', 1) || ' ' || rehearsal.state('pended'), 'lowered 2463 1847 x1 | 2463 369 - | lowered 3140>1847');
INSERT INTO public.rides (customer_id, status, estimated_fare_cup) VALUES (rehearsal.id('rider'), 'completed', 1000);
SELECT rehearsal.eq('P04 and so is one of the first ride, after another ride', rehearsal.look('pfirst', 1) || ' ' || rehearsal.state('pfirst'), 'lowered 2463 1847 x1 | 2463 369 - | lowered 3140>1847');
UPDATE public.promotions SET grant_only = true WHERE id = rehearsal.id('grant');
SELECT rehearsal.eq('P05 and one that is only given', rehearsal.look('pgrant', 1) || ' ' || (SELECT promo_code_id = rehearsal.id('grant') FROM public.rides WHERE id = rehearsal.id('pgrant')), 'lowered true');
UPDATE public.rides SET discount_amount_cup = discount_amount_cup WHERE id = rehearsal.id('pended');
SELECT rehearsal.eq('P06 anywhere else an ended promotion is checked as always', (SELECT discount_amount_cup || ' ' || (promo_code_id IS NULL) FROM public.rides WHERE id = rehearsal.id('pended')), '0 true');
INSERT INTO public.partner_places (location, discount_percent) VALUES ('the bar', 50);
SELECT rehearsal.ride('partner', 1.7, '{"dropoff_location": "the bar"}');
SELECT rehearsal.eq('P07 a partner place never costs more than the commission', rehearsal.look('partner', 1) || ' ' || rehearsal.state('partner'), 'lowered 2463 2094 x1 | 2463 369 - | lowered 3559>2094');
SELECT rehearsal.ride('shared', 1.7, '{"service_type": "triciclo_basico", "shared_ride": true, "shared_ride_seats_occupied": 1}');
SELECT rehearsal.eq('P08 a shared ride keeps its 21 %', rehearsal.look('shared', 1) || ' ' || rehearsal.state('shared'), 'lowered 2463 1946 x1 | 2463 369 - | lowered 3308>1946');

-- 3. A worse forecast: the question. -----------------------------------------------------------------
SELECT rehearsal.ride('up', 1);
SELECT rehearsal.eq('U01 rain is expected', rehearsal.look('up', 1.7), 'asked');
SELECT rehearsal.eq('U01 nothing changes until there is a yes', rehearsal.state('up'), '2463 2463 x1 | 2463 369 - | asked 2463>4187');
SELECT rehearsal.eq('U01 the rider is asked', rehearsal.notices('up'), 'price_up');
SELECT rehearsal.eq('U02 the same forecast does not ask again', rehearsal.look('up', 1.7) || ' ' || rehearsal.state('up') || rehearsal.notices('up'), 'still_asked 2463 2463 x1 | 2463 369 - | asked 2463>4187price_up');
SELECT rehearsal.eq('U03 another person cannot answer', rehearsal.answer('up', true, 'stranger'), 'not_found');
SELECT rehearsal.eq('U03 nor somebody without a session', rehearsal.answer('up', true, NULL), 'not_found');
SELECT rehearsal.eq('U04 yes', rehearsal.answer('up', true), 'accepted 4187');
SELECT rehearsal.eq('U04 and it is the price, in the ride and in what is charged', rehearsal.state('up'), '4187 4187 x1.7 | 4187 628 - | accepted 2463>4187');
SELECT rehearsal.eq('U05 the yes again, because its reply was lost', rehearsal.answer('up', true) || ' ' || rehearsal.state('up'), 'accepted 4187 4187 4187 x1.7 | 4187 628 - | accepted 2463>4187');
SELECT rehearsal.eq('U05 a no after the yes does nothing', rehearsal.answer('up', false), 'question_gone');
SELECT rehearsal.eq('U06 if the rain goes away, the price goes back', rehearsal.look('up', 1) || ' ' || rehearsal.state('up'), 'lowered 2463 2463 x1 | 2463 369 - | accepted 2463>4187, lowered 4187>2463');

SELECT rehearsal.ride('no', 1);
SELECT rehearsal.look('no', 1.7);
SELECT rehearsal.eq('U07 no', rehearsal.answer('no', false) || ' ' || rehearsal.state('no'), 'declined 2463 2463 2463 x1 | 2463 369 - | declined 2463>4187');
SELECT rehearsal.eq('U07 and nobody asks again, not even for a storm', rehearsal.look('no', 2.2) || ' ' || rehearsal.notices('no'), 'declined_before price_up');
SELECT rehearsal.ride('gone', 1);
SELECT rehearsal.look('gone', 1.7);
SELECT rehearsal.eq('U08 the rain goes away before the answer: no question left', rehearsal.look('gone', 1) || ' ' || rehearsal.state('gone') || ' ' || rehearsal.notices('gone'), 'same 2463 2463 x1 | 2463 369 - | withdrawn 2463>4187 price_up');
SELECT rehearsal.eq('U08 answering it does nothing', rehearsal.answer('gone', true) || ' ' || rehearsal.state('gone'), 'question_gone 2463 2463 x1 | 2463 369 - | withdrawn 2463>4187');
SELECT rehearsal.ride('worse', 1);
SELECT rehearsal.look('worse', 1.3);
SELECT rehearsal.eq('U09 worse than what was asked: another question', rehearsal.look('worse', 1.7) || ' ' || rehearsal.state('worse') || ' ' || rehearsal.notices('worse'),
  'asked 2463 2463 x1 | 2463 369 - | withdrawn 2463>3202, asked 2463>4187 price_up,price_up');
SELECT rehearsal.ride('between', 1.7);
SELECT rehearsal.eq('U10 from rain to storm it is asked too', rehearsal.look('between', 2.2) || ' ' || rehearsal.answer('between', true) || ' ' || rehearsal.state('between'), 'asked accepted 5419 5419 5419 x2.2 | 5419 813 - | accepted 4187>5419');
SELECT rehearsal.ride('updisc', 1, jsonb_build_object('promo_code_id', rehearsal.id('promo25')), p_stops => 500);
SELECT rehearsal.eq('U11 with stops and a discount the question has what would be charged', rehearsal.look('updisc', 1.7) || ' ' || rehearsal.answer('updisc', true) || ' ' || rehearsal.state('updisc'),
  'asked accepted 3778 5037 3778 x1.7 | 5037 756 4187 | accepted 2222>3778');

-- 4. Who is not asked, and until when. ----------------------------------------------------------------
INSERT INTO public.corporate_accounts (id, status, created_by) VALUES (rehearsal.id('company'), 'approved', rehearsal.id('boss'));
INSERT INTO public.corporate_employees VALUES (rehearsal.id('company'), rehearsal.id('rider'), true);
INSERT INTO public.wallet_accounts (user_id, account_type, balance) VALUES (rehearsal.id('boss'), 'corporate_cash', 100000);
SELECT rehearsal.ride('corp', 1.3, jsonb_build_object('payment_method', 'corporate', 'corporate_account_id', rehearsal.id('company')));
SELECT rehearsal.eq('W01 a company is not asked', rehearsal.look('corp', 1.7) || ' ' || rehearsal.state('corp'), 'not_one_payer 3202 3202 x1.3 | 3202 480 - | ');
SELECT rehearsal.eq('W01 and pays less when it does not rain', rehearsal.look('corp', 1) || ' ' || rehearsal.state('corp'), 'lowered 2463 2463 x1 | 2463 369 - | lowered 3202>2463');
SELECT rehearsal.ride('split', 1.3);
INSERT INTO public.ride_splits (ride_id) VALUES (rehearsal.id('split'));
SELECT rehearsal.eq('W02 nor who shares the fare', rehearsal.look('split', 1.7) || ' ' || rehearsal.look('split', 1), 'not_one_payer lowered');
SELECT rehearsal.ride('nofc', 1.7);
SELECT rehearsal.eq('W03 without a forecast nothing happens', rehearsal.look('nofc', NULL) || ' ' || rehearsal.state('nofc'), 'no_forecast 4187 4187 x1.7 | 4187 628 - | ');
SELECT rehearsal.eq('W03 and the look stays pending', (SELECT count(*)::text FROM public.scheduled_price_checks WHERE ride_id = rehearsal.id('nofc')), '0');
UPDATE public.platform_config SET value = 'false' WHERE key = 'weather_surge_enabled';
SELECT rehearsal.eq('W04 with the weather surcharge switched off, prices already agreed stay', rehearsal.look('nofc', 1), 'no_forecast');
UPDATE public.platform_config SET value = 'true' WHERE key = 'weather_surge_enabled';
SELECT rehearsal.ride('late', 1.7, p_in => '119 minutes');
SELECT rehearsal.eq('W05 not in the last two hours', rehearsal.look('late', 1), 'closed');
SELECT rehearsal.ride('taken', 1.7, jsonb_build_object('status', 'accepted', 'driver_id', rehearsal.id('driver')));
SELECT rehearsal.eq('W06 nor when a driver has it', rehearsal.look('taken', 1), 'closed');
SELECT rehearsal.ride('open', 1.7, '{"scheduled_notified": true}');
SELECT rehearsal.eq('W07 nor when it is being offered', rehearsal.look('open', 1), 'closed');
SELECT rehearsal.ride('offered', 1.7);
INSERT INTO public.ride_offers (ride_id, status, expires_at) VALUES (rehearsal.id('offered'), 'pending', now() + interval '1 minute');
SELECT rehearsal.eq('W08 nor while a driver reads an offer of support', rehearsal.look('offered', 1), 'closed');
UPDATE public.ride_offers SET expires_at = now() - interval '1 second';
SELECT rehearsal.eq('W08 when it expires, yes', rehearsal.look('offered', 1), 'lowered');
SELECT rehearsal.ride('now', 1.7, '{"is_scheduled": false, "scheduled_at": null}');
SELECT rehearsal.eq('W09 a ride for now never changes', COALESCE((SELECT public._review_scheduled_price(rehearsal.id('now'))), 'NULL'), 'closed');

SELECT rehearsal.ride('x' || n, 1) FROM generate_series(1, 5) n;
SELECT rehearsal.look('x' || n, 1.7) FROM generate_series(1, 5) n;
UPDATE public.rides SET scheduled_notified = true WHERE id = rehearsal.id('x1');
SELECT rehearsal.eq('A01 the answer comes when the search is open', rehearsal.answer('x1', true) || ' ' || rehearsal.state('x1'), 'too_late 2463 2463 x1 | 2463 369 - | asked 2463>4187');
-- A stop added after the question: the fare of the ride moved.
UPDATE public.ride_pricing_snapshots SET pre_waypoints_total = 2463, total = 2963, subtotal = 2963, commission_amount = 444 WHERE ride_id = rehearsal.id('x2');
UPDATE public.rides SET estimated_fare_cup = 2963, estimated_fare_trc = 2963 WHERE id = rehearsal.id('x2');
SELECT rehearsal.eq('A02 the amounts are not the ones that were read: nothing is charged and it is asked with the new ones', rehearsal.answer('x2', true) || ' ' || rehearsal.state('x2'),
  'price_changed 2963 2963 x1 | 2963 444 2463 | withdrawn 2463>4187, asked 2963>5037');
SELECT rehearsal.eq('A02 which can be accepted', rehearsal.answer('x2', true) || ' ' || rehearsal.state('x2'), 'accepted 5037 5037 5037 x1.7 | 5037 756 4187 | withdrawn 2463>4187, accepted 2963>5037');
UPDATE public.rides SET payment_method = 'tricicoin' WHERE id = rehearsal.id('x3');
INSERT INTO public.wallet_accounts (user_id, account_type, balance, held_balance) VALUES (rehearsal.id('rider'), 'customer_cash', 5100, 76);
SELECT rehearsal.eq('A03 a balance that does not cover it (4187 x 1.2 = 5025)', rehearsal.answer('x3', true) || ' ' || rehearsal.state('x3'), 'rider_balance_too_low 2463 2463 x1 | 2463 369 - | asked 2463>4187');
UPDATE public.wallet_accounts SET held_balance = 75 WHERE account_type = 'customer_cash';
SELECT rehearsal.eq('A03 one that does', rehearsal.answer('x3', true), 'accepted 4187');
UPDATE public.platform_config SET value = 'false' WHERE key = 'scheduled_weather_reprice_enabled';
SELECT rehearsal.eq('A04 switched off, a yes raises nothing', rehearsal.answer('x4', true) || ' ' || rehearsal.state('x4'), 'question_gone 2463 2463 x1 | 2463 369 - | asked 2463>4187');
UPDATE public.platform_config SET value = 'true' WHERE key = 'scheduled_weather_reprice_enabled';
SELECT rehearsal.eq('A05 an answer without yes or no', rehearsal.answer('x4', NULL), 'not_found');
SELECT set_config('test.role', 'super_admin', false);
SELECT rehearsal.eq('A06 a super admin who rides gets the discounts of anybody', rehearsal.answer('x5', true) || ' ' || (SELECT count(*) FROM public.admin_promo_audit_log), 'accepted 4187 0');
SELECT set_config('test.role', '', false);

-- 5. What a client can touch. ------------------------------------------------------------------------
DO $t$
DECLARE
  v_got text := '';
  q     text;
BEGIN
  PERFORM set_config('test.uid', rehearsal.id('rider')::text, true);
  FOREACH q IN ARRAY ARRAY[
    format('UPDATE public.rides SET surge_multiplier = 1 WHERE id = %L', rehearsal.id('x2')),
    format('SELECT public._set_ride_weather_price(%L, 1)', rehearsal.id('x2')),
    format('SELECT public._review_scheduled_price(%L)', rehearsal.id('x2')),
    'SELECT public.review_scheduled_prices()', 'SELECT * FROM public.scheduled_price_changes', 'DELETE FROM public.scheduled_price_checks',
    format('SELECT public.admin_scheduled_price_changes(%L)', rehearsal.id('x2'))] LOOP
    BEGIN
      SET LOCAL ROLE authenticated;
      EXECUTE q;
      RESET ROLE;
      v_got := v_got || ' PASSED:' || left(q, 40);
    EXCEPTION WHEN OTHERS THEN
      RESET ROLE;
    END;
  END LOOP;
  PERFORM rehearsal.eq('C01 a rider cannot write a price, run the look nor read the tables', v_got, '');
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM public.get_my_scheduled_price_changes();
    RESET ROLE;
    PERFORM rehearsal.eq('C02 nothing for who has not signed in', 'answered', 'refused');
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
  END;
END
$t$;
-- Inside a function of the server, with the rider's session, the surcharge is still protected.
DO $t$
BEGIN
  PERFORM set_config('test.uid', rehearsal.id('rider')::text, true);
  UPDATE public.rides SET surge_multiplier = 1 WHERE id = rehearsal.id('x2');
  PERFORM rehearsal.eq('C03 only the yes changes the surcharge with the session of a rider', 'changed', 'refused');
EXCEPTION WHEN raise_exception THEN
  NULL;
END
$t$;

-- 6. What each one reads. -----------------------------------------------------------------------------
CREATE FUNCTION rehearsal.reads(p_who text, p_names text[]) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
  v_out text;
BEGIN
  PERFORM set_config('test.uid', rehearsal.id(p_who)::text, true);
  SELECT string_agg(n.n || ' ' || c.status || ' ' || c.pays_before_cup || '>' || c.pays_after_cup, ', ' ORDER BY n.i) INTO v_out
    FROM unnest(p_names) WITH ORDINALITY n(n, i) JOIN public.get_my_scheduled_price_changes() c ON c.ride_id = rehearsal.id(n.n);
  PERFORM set_config('test.uid', '', true);
  RETURN COALESCE(v_out, '');
END
$f$;
SELECT rehearsal.eq('R01 the last change of each ride: a question, a new price, a yes; not a no, one that is gone nor one that came too late',
  rehearsal.reads('rider', ARRAY['x4', 'down', 'x3', 'no', 'gone', 'x1', 'less']), 'x4 asked 2463>4187, down lowered 4187>2463, x3 accepted 2463>4187, less lowered 3202>2463');
SELECT rehearsal.eq('R02 nobody reads those of another person', rehearsal.reads('stranger', ARRAY['x4', 'down', 'x3']), '');
UPDATE public.platform_config SET value = 'false' WHERE key = 'scheduled_weather_reprice_enabled';
SELECT rehearsal.eq('R03 switched off there are no questions', rehearsal.reads('rider', ARRAY['x4', 'down']), 'down lowered 4187>2463');
UPDATE public.platform_config SET value = 'true' WHERE key = 'scheduled_weather_reprice_enabled';
UPDATE public.rides SET status = 'canceled' WHERE id = rehearsal.id('down');
SELECT rehearsal.eq('R04 nor anything of a canceled ride', rehearsal.reads('rider', ARRAY['down']), '');
SELECT set_config('test.role', 'operator', false);
SELECT rehearsal.eq('R05 support sees them all, oldest first', (SELECT string_agg(x ->> 'status', ',') FROM jsonb_array_elements(public.admin_scheduled_price_changes(rehearsal.id('x2'))) x), 'withdrawn,accepted');
SELECT rehearsal.eq('R05 and an empty list for a ride without them', public.admin_scheduled_price_changes(rehearsal.id('nofc'))::text, '[]');
SELECT set_config('test.role', '', false);

-- 7. The notices. --------------------------------------------------------------------------------------
CREATE FUNCTION rehearsal.text_of(p_at timestamptz, p_kind text, p_pay text DEFAULT 'cash') RETURNS text LANGUAGE plpgsql AS $f$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_out  text;
BEGIN
  SELECT * INTO v_ride FROM public.rides WHERE id = rehearsal.id('nofc');
  v_ride.scheduled_at := p_at;
  v_ride.payment_method := p_pay::public.payment_method;
  PERFORM public._scheduled_price_notice(v_ride, p_kind, 1234567, 890);
  SELECT n.title || ' / ' || n.body INTO v_out FROM public.notifications n WHERE n.data ->> 'ride_id' = v_ride.id::text ORDER BY n.created_at DESC LIMIT 1;
  RETURN v_out;
END
$f$;
SELECT rehearsal.eq('N01 the hour and the day are Cuba''s', rehearsal.text_of((date_trunc('day', now() AT TIME ZONE public.cuba_tz()) + interval '1 day 13 hours 5 minutes') AT TIME ZONE public.cuba_tz(), 'price_down'),
  'Bajó el precio de tu viaje / Tu viaje de mañana a la 1:05 p. m. ahora cuesta 890 CUP porque mejoró el pronóstico del tiempo. Antes costaba 1,234,567.');
SELECT rehearsal.eq('N02 the question says what happens without an answer', rehearsal.text_of((date_trunc('day', now() AT TIME ZONE public.cuba_tz()) + interval '2 days 30 minutes') AT TIME ZONE public.cuba_tz(), 'price_up', 'tricicoin'),
  'Se espera mal tiempo en tu viaje / Tu viaje de pasado mañana a las 12:30 a. m. pasaría de 1,234,567 a 890 TriciCoin. Dinos en Viajes si lo aceptas; si no respondes, sigue en 1,234,567.');
DELETE FROM public.scheduled_ride_notices WHERE ride_id <> rehearsal.id('x4');
TRUNCATE public.test_pushes;
SELECT public.notify_scheduled_ride_riders();
SELECT rehearsal.eq('N03 the push goes out with the ones of 00739', (SELECT string_agg(label || ' ' || (body ->> 'title') || ' ' || (body -> 'data' ->> 'event'), ',') FROM public.test_pushes),
  'scheduled-ride-notice Se espera mal tiempo en tu viaje scheduled_price_up');
INSERT INTO net._http_response SELECT request_id, 200, '{"sent":1,"failed":0}' FROM public.scheduled_ride_notices;
SELECT public.notify_scheduled_ride_riders();
SELECT rehearsal.eq('N04 once delivered it is closed', (SELECT (settled_at IS NOT NULL)::text FROM public.scheduled_ride_notices WHERE kind = 'price_up'), 'true');
SELECT public._scheduled_price_notice(r, 'price_up', 2463, 5419) FROM public.rides r WHERE r.id = rehearsal.id('x4');
SELECT public.notify_scheduled_ride_riders();
SELECT rehearsal.eq('N05 and a second one of the same kind goes out again', (SELECT count(*) || ' ' || ((array_agg(body ->> 'body' ORDER BY id DESC))[1] ~ '5,419')::text FROM public.test_pushes), '2 true');

-- 8. When a ride is looked at. ----------------------------------------------------------------------------
SELECT rehearsal.eq('L' || v.n || ' ' || v.at || ' less ' || v.lead, to_char(public._scheduled_price_look_at(v.at::timestamptz, v.lead::interval) AT TIME ZONE 'America/Santo_Domingo', 'DD HH24:MI'), v.want)
  FROM (VALUES ('01', '2026-12-30 15:00-04', '24 hours', '29 15:00'), ('02', '2026-12-30 15:00-04', '3 hours', '30 12:00'),
               ('03', '2026-12-30 06:00-04', '3 hours', '29 21:00'), ('04', '2026-12-30 06:00-04', '24 hours', '28 21:00'),
               ('05', '2026-12-30 11:00-04', '3 hours', '30 08:00'), ('06', '2026-12-30 10:59-04', '3 hours', '29 21:00'),
               ('07', '2026-12-31 00:59-04', '3 hours', '30 21:59'), ('08', '2026-12-31 01:00-04', '3 hours', '30 21:00'), ('09', '2026-12-31 03:00-04', '3 hours', '30 21:00')) v(n, at, lead, want);

-- Now it is noon in Cuba, or midnight: a zone of this very moment.
CREATE FUNCTION rehearsal.at_hour(p_hour integer) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  -- POSIX: '<X>+5' is five hours behind UTC.
  v_behind integer := (extract(hour FROM now() AT TIME ZONE 'UTC')::integer - p_hour + 36) % 24 - 12;
BEGIN
  PERFORM set_config('test.zone', '<X>' || CASE WHEN v_behind < 0 THEN '-' ELSE '+' END || abs(v_behind), false);
END
$f$;
SELECT rehearsal.at_hour(12);
SELECT rehearsal.eq('J00 it is noon', extract(hour FROM now() AT TIME ZONE public.cuba_tz())::text, '12');
SELECT rehearsal.eq('J' || v.n, public._scheduled_price_due(now() + v.at::interval, now() - v.ago::interval)::text, v.want)
  FROM (VALUES ('01 the day before', '23 hours 59 minutes', '3 days', 'true'), ('02 not yet', '24 hours 1 minute', '3 days', 'false'),
               ('03 already looked at', '20 hours', '4 hours', 'false'), ('04 booked just before that hour', '20 hours', '4 hours 1 minute', 'true'),
               ('05 three hours before', '2 hours 59 minutes', '20 hours', 'true'), ('06 four hours before, looked at the day before', '4 hours', '20 hours', 'false'),
               ('07 booked an hour ago', '2 hours 59 minutes', '1 hour', 'false'), ('08 booked today for this afternoon', '2 hours 30 minutes', '4 hours', 'true')) v(n, at, ago, want);

DELETE FROM public.rides;
UPDATE public.platform_config SET value = 'true' WHERE key = 'scheduled_weather_reprice_enabled';
SELECT rehearsal.ride('job' || n, 1.7) FROM generate_series(1, 3) n;
SELECT rehearsal.ride('job-far', 1.7, p_in => '30 hours');
SELECT rehearsal.ride('job-near', 1.7, p_in => '1 hour');
SELECT rehearsal.ride('job-done', 1.7);
INSERT INTO public.scheduled_price_checks VALUES (rehearsal.id('job-done'), now() - interval '3 hours');
DELETE FROM public.weather_forecast;
INSERT INTO public.weather_forecast SELECT now() + n * interval '3 hours', 1, 'clear', 0, 26, 5, now() FROM generate_series(1, 14) n;
CREATE FUNCTION rehearsal.job() RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer;
BEGIN
  v_n := public.review_scheduled_prices();
  RETURN v_n || ' ' || (SELECT count(*) FROM public.scheduled_price_changes);
EXCEPTION WHEN OTHERS THEN
  RETURN 'ERR ' || SQLERRM;
END
$f$;
UPDATE public.platform_config SET value = 'false' WHERE key = 'scheduled_weather_reprice_enabled';
SELECT rehearsal.eq('J10 switched off, nothing', rehearsal.job(), '0 0');
UPDATE public.platform_config SET value = 'true' WHERE key = 'scheduled_weather_reprice_enabled';
SELECT rehearsal.at_hour(7);
SELECT rehearsal.eq('J11 nor at seven in the morning', rehearsal.job(), '0 0');
SELECT rehearsal.at_hour(22);
SELECT rehearsal.eq('J11 nor at ten in the evening', rehearsal.job(), '0 0');
SELECT rehearsal.at_hour(12);
-- One without an estimate fails; the others go on.
DELETE FROM public.ride_pricing_snapshots WHERE ride_id = rehearsal.id('job1');
SELECT rehearsal.eq('J12 the ones that are due, and one that fails does not stop them', rehearsal.job(), '2 2');
SELECT rehearsal.eq('J12 it is written down', (SELECT outcome || ' ' || (metadata ->> 'error' LIKE '%has no estimate%') FROM public.rpc_attempt_log WHERE target_id = rehearsal.id('job1')), 'failed true');
SELECT rehearsal.eq('J13 when only the one that fails is left, the run fails', (rehearsal.job() LIKE 'ERR review_scheduled_prices: 1 failed and none worked, last error: ride %')::text, 'true');
DELETE FROM public.rides WHERE id = rehearsal.id('job1');
SELECT rehearsal.eq('J14 and there is nothing else to do', rehearsal.job(), '0 2');
SELECT rehearsal.ride('job-corp', 1.7, jsonb_build_object('payment_method', 'corporate', 'corporate_account_id', rehearsal.id('company')));
UPDATE public.corporate_employees SET is_active = false;
SELECT rehearsal.eq('J15 a company that no longer pays the ride is looked at once', rehearsal.job() || ' ' || rehearsal.job() || ' ' || rehearsal.state('job-corp'), '1 2 0 2 4187 4187 x1.7 | 4187 628 - | ');
SELECT rehearsal.eq('J16 the job', (SELECT schedule || ' ' || command FROM cron.job WHERE jobname = 'review-scheduled-prices'), '4,19,34,49 * * * * SELECT public.review_scheduled_prices();');
SELECT set_config('test.zone', '', false);
