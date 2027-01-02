-- Checks of 00799. rehearsal.eq runs one query in its own subtransaction, as the role and the account
-- it is given, undoes whatever it wrote and compares its result (or its error, as
-- 'SQLSTATE constraint|detail|message') with what is expected. p_before runs first, as the superuser,
-- in the same transaction: now() is the same for both.
CREATE OR REPLACE FUNCTION rehearsal.eq(p_name text, p_sql text, p_want text, p_as text DEFAULT 'ADMIN',
                                        p_role text DEFAULT 'authenticated', p_before text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_got text; v_detail text; v_constraint text;
BEGIN
  BEGIN
    IF p_before IS NOT NULL THEN EXECUTE p_before; END IF;
    PERFORM set_config('request.jwt.claim.sub', COALESCE(zz.id(p_as)::text, ''), true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    EXECUTE p_sql INTO v_got;
    RAISE EXCEPTION USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN NULL;
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL, v_constraint = CONSTRAINT_NAME;
      v_got := SQLSTATE || ' ' || COALESCE(NULLIF(v_constraint, ''), NULLIF(v_detail, ''), SQLERRM);
  END;
  IF v_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('expected [%s], got [%s]', p_want, v_got));
  END IF;
END
$$;
-- The id of a referral by its code, and the same the other way round, for whoever is asking.
CREATE OR REPLACE FUNCTION rehearsal.ref(p_code text) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS
$$ SELECT r.id FROM public.referrals r WHERE r.code = p_code $$;
CREATE OR REPLACE FUNCTION rehearsal.code(p_id uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS
$$ SELECT r.code FROM public.referrals r WHERE r.id = p_id $$;
CREATE OR REPLACE FUNCTION rehearsal.stored(p_code text) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS
$$ SELECT r.bonus_amount FROM public.referrals r WHERE r.code = p_code $$;
CREATE OR REPLACE FUNCTION rehearsal.all_ids() RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS
$$ SELECT array_agg(r.id) FROM public.referrals r $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

-- X. Crossed referrals ------------------------------------------------------------------------------
SELECT rehearsal.eq('X1 both sides of a cross point to each other, and nobody else is crossed',
  $q$ SELECT string_agg(rehearsal.code(v.referral_id) || '>' || rehearsal.code(v.crossed_referral_id) || ':' || v.crossed_status, ' '
                        ORDER BY rehearsal.code(v.referral_id) COLLATE "C")
        FROM public.admin_referral_review(rehearsal.all_ids()) v WHERE v.crossed_referral_id IS NOT NULL $q$,
  'ana-beto>beto-ana:pending beto-ana>ana-beto:pending');
SELECT rehearsal.eq('X2 the other side does not have to be asked for',
  $q$ SELECT rehearsal.code(v.crossed_referral_id) FROM public.admin_referral_review(ARRAY[rehearsal.ref('ana-beto')]) v $q$, 'beto-ana');
SELECT rehearsal.eq('X3 a side that was already reviewed still marks the other one',
  $q$ SELECT v.crossed_status FROM public.admin_referral_review(ARRAY[rehearsal.ref('ana-beto')]) v $q$, 'invalidated',
  p_before => $q$ UPDATE public.referrals SET status = 'invalidated' WHERE code = 'beto-ana' $q$);
SELECT rehearsal.eq('X4 two deleted accounts are not the same person: no cross',
  $q$ SELECT count(v.crossed_referral_id)::text FROM public.admin_referral_review(ARRAY[rehearsal.ref('gone-eva'), rehearsal.ref('eva-gone')]) v $q$, '0');

-- D. Days pending -------------------------------------------------------------------------------------
SELECT rehearsal.eq('D1 complete periods of 24 hours: ' || age,
         $q$ SELECT v.pending_days::text FROM public.admin_referral_review(ARRAY[rehearsal.ref('rider')]) v $q$, want,
         p_before => format($q$ UPDATE public.referrals SET created_at = now() - interval %L WHERE code = 'rider' $q$, age))
  FROM (VALUES ('0 seconds', '0'), ('23 hours 59 minutes 59 seconds', '0'), ('24 hours', '1'), ('47 hours', '1'),
               ('47 hours 59 minutes 59 seconds', '1'), ('48 hours', '2'), ('4000 hours', '166'), ('-1 hour', '0')) v(age, want);
SELECT rehearsal.eq('D2 only a pending one waits', $q$ SELECT COALESCE(v.pending_days::text, 'none')
        FROM public.admin_referral_review(ARRAY[rehearsal.ref('rewarded')]) v $q$, 'none');

-- A. The amounts ----------------------------------------------------------------------------------------
SELECT rehearsal.eq('A1 what production has today: 500, 1000 for an approved driver, no welcome',
  $q$ SELECT string_agg(rehearsal.code(v.referral_id) || '=' || v.referrer_cup || '+' || COALESCE(v.invitee_cup::text, 'none'), ' '
                        ORDER BY rehearsal.code(v.referral_id) COLLATE "C")
        FROM public.admin_referral_review(ARRAY[rehearsal.ref('rider'), rehearsal.ref('driver'), rehearsal.ref('applicant'), rehearsal.ref('rewarded')]) v $q$,
  'applicant=500+0 driver=1000+0 rewarded=800+none rider=500+0',
  p_before => $q$ INSERT INTO public.platform_config VALUES ('referral_bonus_cup', '500'), ('referral_bonus_driver_cup', '"1000"'),
                    ('referral_welcome_bonus_cup', '0'), ('referral_welcome_bonus_driver_cup', '0') $q$);
SELECT rehearsal.eq('A2 an invalidated one pays nothing',
  $q$ SELECT COALESCE(v.referrer_cup::text, 'none') || '+' || COALESCE(v.invitee_cup::text, 'none')
        FROM public.admin_referral_review(ARRAY[rehearsal.ref('rider')]) v $q$, 'none+none',
  p_before => $q$ UPDATE public.referrals SET status = 'invalidated' WHERE code = 'rider' $q$);

-- The amount shown is the amount paid: ask, reward for real and compare with the ledger, for each kind
-- of invitee and each combination of the four settings (missing, 0, text, decimals).
DO $t$
DECLARE
  v_config jsonb;
  v_code text;
  v_quote text;
  v_paid text;
  v_review constant boolean := to_regprocedure('public.admin_referral_review(uuid[])') IS NOT NULL;
BEGIN
  FOREACH v_config IN ARRAY ARRAY[
    '{}',
    '{"referral_bonus_cup": 500, "referral_bonus_driver_cup": 1000, "referral_welcome_bonus_cup": 0, "referral_welcome_bonus_driver_cup": 0}',
    '{"referral_bonus_cup": "800", "referral_welcome_bonus_cup": 200}',
    '{"referral_bonus_cup": 500, "referral_bonus_driver_cup": 0, "referral_welcome_bonus_cup": 200, "referral_welcome_bonus_driver_cup": 300}',
    '{"referral_bonus_cup": 499.6, "referral_bonus_driver_cup": 2000, "referral_welcome_bonus_cup": 0, "referral_welcome_bonus_driver_cup": 300}',
    '{"referral_bonus_cup": "no es un número", "referral_bonus_driver_cup": -5}'
  ]::jsonb[] LOOP
    FOREACH v_code IN ARRAY ARRAY['rider', 'driver', 'applicant', 'nophone', 'ana-beto'] LOOP
      v_quote := NULL;
      v_paid := NULL;
      BEGIN
        INSERT INTO public.platform_config SELECT key, value FROM jsonb_each(v_config);
        PERFORM set_config('request.jwt.claim.sub', zz.id('ADMIN')::text, true);
        SET LOCAL ROLE authenticated;
        IF v_review THEN
          SELECT v.referrer_cup || '+' || v.invitee_cup INTO v_quote FROM public.admin_referral_review(ARRAY[rehearsal.ref(v_code)]) v;
        ELSE
          v_quote := rehearsal.stored(v_code) || '+0';  -- what the page showed before this migration
        END IF;
        PERFORM public.admin_reward_referral(rehearsal.ref(v_code));
        RESET ROLE;
        SELECT COALESCE(sum(e.amount) FILTER (WHERE a.user_id = r.referrer_id), 0) || '+' || COALESCE(sum(e.amount) FILTER (WHERE a.user_id = r.referee_id), 0)
          INTO v_paid
          FROM public.referrals r
          JOIN public.ledger_transactions l ON l.reference_id = r.id
          JOIN public.ledger_entries e ON e.transaction_id = l.id AND e.amount > 0
          JOIN public.wallet_accounts a ON a.id = e.account_id
         WHERE r.code = v_code;
        RAISE EXCEPTION USING ERRCODE = 'ZZ001';  -- undo the settings and the payment, keep the variables
      EXCEPTION
        WHEN SQLSTATE 'ZZ001' THEN NULL;
        WHEN OTHERS THEN v_paid := SQLERRM;
      END;
      IF v_quote IS NULL OR v_quote IS DISTINCT FROM v_paid THEN
        INSERT INTO rehearsal._t_fail VALUES ('A3 the amount shown is the amount paid', format('%s with %s: shown %s, paid %s', v_code, v_config, v_quote, v_paid));
      END IF;
    END LOOP;
  END LOOP;
END
$t$;
-- With the bonus in 0 there is nothing to pay, and the reward fails: the panel has to see the 0.
SELECT rehearsal.eq('A4 a bonus of 0 is shown as 0',
  $q$ SELECT v.referrer_cup::text FROM public.admin_referral_review(ARRAY[rehearsal.ref('rider')]) v $q$, '0',
  p_before => $q$ INSERT INTO public.platform_config VALUES ('referral_bonus_cup', '0') $q$);
SELECT rehearsal.eq('A5 and rewarding it fails', $q$ SELECT public.admin_reward_referral(rehearsal.ref('rider'))::text $q$, '23514 referrals_bonus_positive',
  p_before => $q$ INSERT INTO public.platform_config VALUES ('referral_bonus_cup', '0') $q$);

-- T. The phone and the rides ------------------------------------------------------------------------------
SELECT rehearsal.eq('T1 only the invitee whose phone was already paid for is marked',
  $q$ SELECT string_agg(rehearsal.code(v.referral_id), ' ' ORDER BY rehearsal.code(v.referral_id) COLLATE "C")
        FROM public.admin_referral_review(rehearsal.all_ids()) v WHERE v.phone_rewarded $q$, 'paid');
SELECT rehearsal.eq('T2 and rewarding it is what fails', $q$ SELECT public.admin_reward_referral(rehearsal.ref('paid'))::text $q$, 'P0001 referral_phone_already_rewarded');
SELECT rehearsal.eq('T3 once paid, a referral is not marked for its own reward',
  $q$ SELECT v.phone_rewarded::text FROM public.admin_referral_review(ARRAY[rehearsal.ref('rewarded')]) v $q$, 'false',
  p_before => $q$ INSERT INTO public.reward_claims (identity_hash, claim, user_id) VALUES (public._reward_identity_hash(zz.id('REWARDED')), 'referral_referee', zz.id('REWARDED')) $q$);
SELECT rehearsal.eq('T4 rides that count: with a stranger, as passenger or as driver',
  $q$ SELECT string_agg(rehearsal.code(v.referral_id) || '=' || v.invitee_rides, ' ' ORDER BY rehearsal.code(v.referral_id) COLLATE "C")
        FROM public.admin_referral_review(ARRAY[rehearsal.ref('rider'), rehearsal.ref('driver'), rehearsal.ref('applicant')]) v $q$,
  'applicant=0 driver=3 rider=2');

-- R. Who asks and for what -----------------------------------------------------------------------------------
SELECT rehearsal.eq('R1 ' || who || ' reads the review', $q$ SELECT count(*)::text FROM public.admin_referral_review(rehearsal.all_ids()) $q$, '11', who)
  FROM unnest(ARRAY['ADMIN', 'MARKETING', 'OPERATOR']) who;
SELECT rehearsal.eq('R2 ' || who || ' is refused', $q$ SELECT count(*)::text FROM public.admin_referral_review(rehearsal.all_ids()) $q$, '42501 referral_review_forbidden', who)
  FROM unnest(ARRAY['RIDER', 'REF']) who;
SELECT rehearsal.eq('R3 ' || role || ' cannot run it', $q$ SELECT count(*)::text FROM public.admin_referral_review('{}') $q$,
         '42501 permission denied for function admin_referral_review', NULL, role)
  FROM unnest(ARRAY['anon', 'service_role']) role;
SELECT rehearsal.eq('R4 100 at a time', $q$ SELECT count(*)::text FROM public.admin_referral_review(ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 101))) $q$, '22023 referral_review_too_many');
SELECT rehearsal.eq('R5 nothing asked, repeated or unknown', $q$ SELECT (SELECT count(*) FROM public.admin_referral_review('{}')) || '|'
     || (SELECT count(*) FROM public.admin_referral_review(NULL)) || '|'
     || (SELECT count(*) FROM public.admin_referral_review(ARRAY[rehearsal.ref('rider'), rehearsal.ref('rider'), '7f000000-0000-4000-8000-000000000001'::uuid])) $q$, '0|0|1');
SELECT rehearsal.eq('R6 reading changes nothing',
  $q$ SELECT string_agg(DISTINCT status::text, ',') || '|' || (SELECT count(*) FROM public.ledger_entries) || '|' || (SELECT count(*) FROM public.reward_claims)
        FROM public.referrals, public.admin_referral_review(rehearsal.all_ids()) $q$, 'pending,rewarded|2|1', 'ADMIN', 'postgres');

-- Q. Quests ----------------------------------------------------------------------------------------------------
SELECT rehearsal.eq('Q1 an admin cannot ' || what || ' from a tab opened before', sql, 'P0001 quests_frozen')
  FROM (VALUES
    ('create a quest', $q$ INSERT INTO public.driver_quests (title_es, title_en, description_es, description_en, quest_type, target_value, reward_cup, start_date, end_date)
                           VALUES ('n', 'n', 'd', 'd', 'trip_count', 5, 100, '2026-12-01', '2026-12-31') RETURNING title_es $q$),
    ('create one turned off', $q$ INSERT INTO public.driver_quests (title_es, title_en, description_es, description_en, quest_type, target_value, reward_cup, start_date, end_date, is_active)
                           VALUES ('n', 'n', 'd', 'd', 'trip_count', 5, 100, '2026-12-01', '2026-12-31', false) RETURNING title_es $q$),
    ('turn one on', $q$ UPDATE public.driver_quests SET is_active = true WHERE title_es = 'Apagada' RETURNING title_es $q$),
    ('extend an active one', $q$ UPDATE public.driver_quests SET end_date = '2027-12-31' WHERE title_es = 'Activa' RETURNING title_es $q$),
    ('change the reward while turning it off', $q$ UPDATE public.driver_quests SET is_active = false, reward_cup = 1 WHERE title_es = 'Activa' RETURNING title_es $q$),
    ('leave it without an answer', $q$ UPDATE public.driver_quests SET is_active = NULL WHERE title_es = 'Activa' RETURNING title_es $q$),
    ('delete one with its progress', $q$ DELETE FROM public.driver_quests WHERE title_es = 'Activa' RETURNING title_es $q$)) v(what, sql);
SELECT rehearsal.eq('Q2 turning one off works, as the panel does it',
  $q$ UPDATE public.driver_quests SET is_active = false WHERE id = 'b0000000-0000-4000-8000-000000000001' RETURNING title_es || '=' || is_active $q$, 'Activa=false');
SELECT rehearsal.eq('Q3 and again, if somebody was faster',
  $q$ UPDATE public.driver_quests SET is_active = false WHERE id = 'b0000000-0000-4000-8000-000000000002' RETURNING title_es || '=' || is_active $q$, 'Apagada=false');
SELECT rehearsal.eq('Q4 a driver cannot create one', $q$ INSERT INTO public.driver_quests (title_es, title_en, description_es, description_en, quest_type, target_value, reward_cup, start_date, end_date)
     VALUES ('n', 'n', 'd', 'd', 'trip_count', 5, 100, '2026-12-01', '2026-12-31') RETURNING title_es $q$, 'P0001 quests_frozen', 'DRIVER');
SELECT rehearsal.eq('Q5 ' || role || ' passes: a migration can bring quests back',
  $q$ UPDATE public.driver_quests SET is_active = true WHERE title_es = 'Apagada' RETURNING title_es $q$, 'Apagada', NULL, role)
  FROM unnest(ARRAY['service_role', 'postgres']) role;
DO $t$
DECLARE v_message text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', zz.id('ADMIN')::text, true);
    SET LOCAL ROLE authenticated;
    UPDATE public.driver_quests SET is_active = true WHERE title_es = 'Apagada';
    RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = '(turned on)';
  EXCEPTION WHEN OTHERS THEN v_message := SQLERRM;
  END;
  IF v_message <> 'Las misiones están congeladas: todavía nada paga la recompensa. Solo puedes desactivar una.' THEN
    INSERT INTO rehearsal._t_fail VALUES ('Q6 the message says why and what is left', v_message);
  END IF;
END
$t$;

-- G. The base is production's -----------------------------------------------------------------------------------
SELECT rehearsal.eq('G1 the live bodies this review has to agree with',
  $q$ SELECT string_agg(proname || '=' || left(md5(prosrc), 8), ' ' ORDER BY proname COLLATE "C") FROM pg_proc
       WHERE pronamespace = 'public'::regnamespace AND proname IN ('admin_reward_referral', '_claim_reward', '_reward_claim_status', '_reward_identity_hash',
                                                                  'get_platform_config_numeric', 'cup_to_trc_centavos', 'get_current_exchange_rate') $q$,
  '_claim_reward=d9a8726c _reward_claim_status=73d57eec _reward_identity_hash=4f1942d9 admin_reward_referral=0d9b9f8b cup_to_trc_centavos=f8db4dfd get_current_exchange_rate=7377e83a get_platform_config_numeric=13d25870');
