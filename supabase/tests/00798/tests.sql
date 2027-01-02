-- Checks of 00798. rehearsal.eq runs one query in its own subtransaction, as the role and the account
-- it is given, undoes whatever the query wrote and compares its result (or its error, as
-- 'SQLSTATE constraint|detail|message') with what is expected.
CREATE OR REPLACE FUNCTION rehearsal.eq(p_name text, p_sql text, p_want text, p_role text DEFAULT NULL, p_as text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_got text; v_detail text; v_constraint text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', COALESCE(zz.id(p_as)::text, ''), true);
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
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
-- The same, but what the query wrote stays for the checks after it.
CREATE OR REPLACE FUNCTION rehearsal.step(p_name text, p_sql text, p_role text, p_as text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', COALESCE(zz.id(p_as)::text, ''), true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  EXECUTE p_sql;
  RESET ROLE;
EXCEPTION WHEN OTHERS THEN
  INSERT INTO rehearsal._t_fail VALUES (p_name, SQLSTATE || ' ' || SQLERRM);
END
$$;

-- P. The province of each person ------------------------------------------------------------------
SELECT rehearsal.eq('P1 the province of the newest request, whatever its status',
  $q$ SELECT string_agg(u.full_name || '=' || p.province, ' ' ORDER BY u.full_name COLLATE "C")
        FROM public._last_pickup_provinces(ARRAY(SELECT id FROM public.users WHERE full_name IN
             ('HAV', 'MOV', 'BACK', 'NONE', 'OUT', 'LINE', 'NOCODE', 'TOWN', 'EAST'))) p
        JOIN public.users u ON u.id = p.user_id $q$,
  'BACK=CU-03 EAST=CU-16 HAV=CU-03 LINE=CU-03 MOV=CU-15 NOCODE=unknown NONE=unknown OUT=unknown TOWN=CU-03');
SELECT rehearsal.eq('P2 one row per person, also when an id is repeated or belongs to nobody',
  $q$ SELECT string_agg(p.province, ',' ORDER BY p.province COLLATE "C")
        FROM public._last_pickup_provinces(ARRAY[zz.id('HAV'), zz.id('HAV'), '7f000000-0000-4000-8000-000000000001'::uuid]) p $q$,
  'CU-03,unknown');
SELECT rehearsal.eq('P3 the function gives the province and never the point',
  $q$ SELECT pg_get_function_result(to_regprocedure('public._last_pickup_provinces(uuid[])')) $q$,
  'TABLE(user_id uuid, province text)');

-- A. Who each province reaches ----------------------------------------------------------------------
SELECT rehearsal.eq('A1 ' || code, format($q$ SELECT zz.names(public._campaign_audience_ids('by_province', 'customer', NULL, %L)) $q$, code), want)
  FROM (VALUES ('CU-03', 'BACK,HAV,LINE,TOWN'), ('CU-15', 'MOV'), ('CU-16', 'EAST'), ('CU-01', '-'),
               ('unknown', 'NOCODE,NONE,OUT')) v(code, want);
SELECT rehearsal.eq('A2 every passenger is in exactly one of them',
  $q$ WITH x AS (SELECT unnest(public._campaign_audience_ids('by_province', 'customer', NULL, c)) AS id
                   FROM unnest(ARRAY['CU-01', 'CU-03', 'CU-15', 'CU-16', 'unknown']) c)
      SELECT count(*) || '|' || count(DISTINCT id) || '|' || cardinality(public._campaign_segment_user_ids('all', 'customer', NULL)) FROM x $q$,
  '9|9|9');
SELECT rehearsal.eq('A3 a province with nobody and the driver audience are an empty list, not NULL',
  $q$ SELECT (public._campaign_audience_ids('by_province', 'customer', NULL, 'CU-01') = '{}'::uuid[]) || '|'
          || (public._campaign_audience_ids('by_province', 'driver', NULL, 'CU-03') = '{}'::uuid[]) $q$, 'true|true');
SELECT rehearsal.eq('A4 a code that is not a province is an error: ' || COALESCE(code, 'NULL'),
         format($q$ SELECT cardinality(public._campaign_audience_ids('by_province', 'customer', NULL, %L))::text $q$, code), '22023 province_unknown')
  FROM (VALUES ('CU-02'), ('la_habana'), (''), (NULL)) v(code);
SELECT rehearsal.eq('A5 the other segments are the ones of 00787: ' || s || ' ' || a,
         format($q$ SELECT (public._campaign_audience_ids(%1$L, %2$L, %3$L, 'CU-15') = public._campaign_segment_user_ids(%1$L, %2$L, %3$L))::text $q$,
                s, a, 'c1000000-0000-4000-8000-000000000001'), 'true')
  FROM unnest(ARRAY['all', 'new_users', 'power_users', 'inactive', 'by_city', 'never_rode', 'missed_ride', 'lapsed']) s,
       unnest(ARRAY['customer', 'driver']) a;

-- C. The count and the list of the panel ------------------------------------------------------------
SELECT rehearsal.eq('C1 marketing counts a province',
  $q$ SELECT public.admin_campaign_audience_count('by_province', 'customer', NULL, 'CU-03')::text $q$, '4', 'authenticated', 'MARKETING');
SELECT rehearsal.eq('C2 a panel tab opened before the deploy: count with the old arguments',
  $q$ SELECT public.admin_campaign_audience_count(p_segment => 'all', p_audience => 'customer', p_city_id => NULL)::text $q$, '9', 'authenticated', 'ADMIN');
SELECT rehearsal.eq('C3 the list of a province: order, columns, total and proven e-mail',
  $q$ SELECT string_agg(concat_ws('/', full_name, COALESCE(email, 'sin correo'), rides_count, COALESCE(city_name, 'sin ciudad'), total_count, last_pickup_province), ' ' ORDER BY n)
        FROM public.admin_segment_users(p_segment => 'by_province', p_province => 'CU-03') WITH ORDINALITY
             AS t(id, full_name, phone, email, rides_count, last_ride_at, city_name, marketing_opt_in, total_count, last_pickup_province, n) $q$,
  'HAV/hav@example.test/1/sin ciudad/4/CU-03 BACK/sin correo/2/sin ciudad/4/CU-03 LINE/sin correo/1/sin ciudad/4/CU-03 TOWN/sin correo/1/La Habana/4/CU-03',
  'authenticated', 'MARKETING');
SELECT rehearsal.eq('C4 the second page keeps the order and the total',
  $q$ SELECT string_agg(full_name || '/' || total_count, ' ' ORDER BY n)
        FROM public.admin_segment_users('by_province', NULL, 2, 2, 'CU-03') WITH ORDINALITY
             AS t(id, full_name, phone, email, rides_count, last_ride_at, city_name, marketing_opt_in, total_count, last_pickup_province, n) $q$,
  'LINE/4 TOWN/4', 'authenticated', 'ADMIN');
SELECT rehearsal.eq('C5 a tab opened before the deploy: list with the old arguments, each person with their province',
  $q$ SELECT string_agg(full_name || '=' || last_pickup_province, ' ' ORDER BY full_name COLLATE "C")
        FROM public.admin_segment_users(p_segment => 'all', p_city_id => NULL, p_limit => 1000, p_offset => 0) $q$,
  'BACK=CU-03 EAST=CU-16 HAV=CU-03 LINE=CU-03 MOV=CU-15 NOCODE=unknown NONE=unknown OUT=unknown TOWN=CU-03',
  'authenticated', 'ADMIN');
SELECT rehearsal.eq('C6 ' || who || ' is refused: ' || q, format('SELECT 1::text FROM %s', q), '42501 segments_forbidden', 'authenticated', who)
  FROM unnest(ARRAY['OPERATOR', 'HAV', 'DRIVER']) who,
       unnest(ARRAY[$f$public.admin_campaign_audience_count('by_province', 'customer', NULL, 'CU-02')$f$,
                    $f$public.admin_segment_users('by_province', NULL, 20, 0, 'CU-02')$f$]) q;
SELECT rehearsal.eq('C7 anon cannot run ' || f, format('SELECT 1::text FROM public.%s', c), '42501 permission denied for function ' || f, 'anon')
  FROM (VALUES ('admin_campaign_audience_count', $f$admin_campaign_audience_count('all', 'customer')$f$),
               ('admin_segment_users', $f$admin_segment_users('all')$f$)) v(f, c);
SELECT rehearsal.eq('C8 a wrong province or segment is an error for the panel too',
  $q$ SELECT public.admin_campaign_audience_count('by_province', 'customer')::text $q$, '22023 province_unknown', 'authenticated', 'ADMIN');
SELECT rehearsal.eq('C9 an unknown segment', $q$ SELECT public.admin_campaign_audience_count('by_moon', 'customer')::text $q$,
  '22023 segment_unknown', 'authenticated', 'ADMIN');

-- S. Saving and sending -----------------------------------------------------------------------------
SELECT rehearsal.step('S1 marketing saves a campaign for a province',
  $q$ INSERT INTO public.campaigns (id, name, segment_type, segment_province, message_title, message_body, audience_role)
      VALUES ('99000000-0000-4000-8000-0000000000d1', 'Artemisa', 'by_province', 'CU-15', 't', 'b', 'customer') $q$, 'authenticated', 'MARKETING');
SELECT rehearsal.eq('S2 send-campaign gets the people of that province',
  $q$ SELECT zz.names(public.campaign_recipient_ids('99000000-0000-4000-8000-0000000000d1')) $q$, 'MOV', 'service_role');
SELECT rehearsal.eq('S3 the audience is the one of the moment of sending',
  $q$ WITH r AS (INSERT INTO public.rides (customer_id, status, created_at, pickup_location)
                 VALUES (zz.id('MOV'), 'searching', now(), 'SRID=4326;POINT(-81.9 22.9)') RETURNING 1)
      SELECT count(*)::text FROM r $q$, '1');
SELECT rehearsal.step('S3 MOV asks for a ride in Mayabeque', $q$ INSERT INTO public.rides (customer_id, status, created_at, pickup_location)
      VALUES (zz.id('MOV'), 'searching', now(), 'SRID=4326;POINT(-81.9 22.9)') $q$, 'postgres', NULL);
SELECT rehearsal.eq('S4 and the saved campaign no longer reaches them',
  $q$ SELECT zz.names(public.campaign_recipient_ids('99000000-0000-4000-8000-0000000000d1')) $q$, '-', 'service_role');
SELECT rehearsal.eq('S5 a campaign saved with the old city keeps its people',
  $q$ SELECT zz.names(public.campaign_recipient_ids('99000000-0000-4000-8000-0000000000c1')) $q$, 'TOWN', 'service_role');
SELECT rehearsal.eq('S6 claiming returns the new column',
  $q$ SELECT string_agg(name || '=' || COALESCE(segment_province, '-'), ',' ORDER BY name COLLATE "C") FROM public.claim_campaigns(NULL, 5) $q$,
  'Artemisa=CU-15', 'service_role');
SELECT rehearsal.eq('S7 refused: ' || what,
         format($q$ INSERT INTO public.campaigns (name, segment_type, segment_province, message_title, message_body, audience_role)
                    VALUES ('x', %L, %L, 't', 'b', %L) RETURNING 'saved' $q$, segment, province, audience), want, 'authenticated', 'ADMIN')
  FROM (VALUES ('a province segment without a province', 'by_province', NULL, 'customer', '23514 campaigns_segment_province_chk'),
               ('a code that is not a province', 'by_province', 'CU-02', 'customer', '23514 campaigns_segment_province_chk'),
               ('drivers by province', 'by_province', 'CU-03', 'driver', '23514 campaigns_segment_province_chk'),
               ('a province on another segment', 'all', 'CU-03', 'customer', '23514 campaigns_segment_province_chk'),
               ('an unknown segment', 'by_moon', NULL, 'customer', '23514 campaigns_segment_type_chk')) v(what, segment, province, audience, want);
SELECT rehearsal.eq('S8 every province of the panel and unknown can be saved',
  $q$ WITH n AS (INSERT INTO public.campaigns (name, segment_type, segment_province, message_title, message_body)
                 SELECT c, 'by_province', c, 't', 'b' FROM unnest(ARRAY['CU-01', 'CU-03', 'CU-04', 'CU-05', 'CU-06', 'CU-07', 'CU-08', 'CU-09',
                   'CU-10', 'CU-11', 'CU-12', 'CU-13', 'CU-14', 'CU-15', 'CU-16', 'CU-99', 'unknown']) c RETURNING 1)
      SELECT count(*)::text FROM n $q$, '17', 'authenticated', 'ADMIN');
SELECT rehearsal.eq('S9 the segments of before can still be saved: ' || s,
         format($q$ INSERT INTO public.campaigns (name, segment_type, message_title, message_body) VALUES ('x', %L, 't', 'b') RETURNING 'saved' $q$, s),
         'saved', 'authenticated', 'ADMIN')
  FROM unnest(ARRAY['all', 'new_users', 'power_users', 'inactive', 'by_city', 'never_rode', 'missed_ride', 'lapsed']) s;

-- D. Deleting a code ----------------------------------------------------------------------------------
SELECT rehearsal.eq('D1 the code of a ' || what || ' campaign, as ' || role,
         format($q$ DELETE FROM public.promotions WHERE code = %L RETURNING code $q$, code), want, role)
  FROM (VALUES ('scheduled', 'PENDIENTE', 'P0001 promotion_in_pending_campaign'),
               ('sending', 'ENVIANDO', 'P0001 promotion_in_pending_campaign'),
               ('sent or cancelled', 'ENVIADA', 'ENVIADA'), ('missing', 'SUELTA', 'SUELTA')) v(what, code, want),
       unnest(ARRAY['postgres', 'service_role']) role;
DO $t$
DECLARE v_message text;
BEGIN
  BEGIN
    DELETE FROM public.promotions WHERE code = 'PENDIENTE';
    RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = '(deleted)';
  EXCEPTION WHEN OTHERS THEN v_message := SQLERRM;
  END;
  IF v_message <> 'La campaña «Fin de semana» usa este código y todavía no salió. Cancela la campaña o desactiva el código.' THEN
    INSERT INTO rehearsal._t_fail VALUES ('D2 the message names the campaign and says what to do', v_message);
  END IF;
END
$t$;
SELECT rehearsal.eq('D3 turning the code off is allowed: send-campaign then stops the campaign',
  $q$ UPDATE public.promotions SET is_active = false WHERE code = 'PENDIENTE' RETURNING code $q$, 'PENDIENTE', 'postgres');
SELECT rehearsal.eq('D4 once the campaign is cancelled the code can go',
  $q$ WITH c AS (UPDATE public.campaigns SET status = 'cancelled' WHERE name = 'Fin de semana' RETURNING 1) SELECT count(*)::text FROM c $q$, '1', 'postgres');

-- G. Who runs what ------------------------------------------------------------------------------------
SELECT rehearsal.eq('G1 who runs ' || sig,
         format($q$ SELECT COALESCE(string_agg(r, ',' ORDER BY r), 'nobody') FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r
                     WHERE has_function_privilege(r, %L, 'EXECUTE') $q$, 'public.' || sig), want)
  FROM (VALUES ('_last_pickup_provinces(uuid[])', 'nobody'), ('_campaign_audience_ids(text,text,uuid,text)', 'nobody'),
               ('tg_promotions_keep_campaign_code()', 'nobody'), ('campaign_recipient_ids(uuid)', 'service_role'),
               ('admin_campaign_audience_count(text,text,uuid,text)', 'authenticated'),
               ('admin_segment_users(text,uuid,integer,integer,text)', 'authenticated')) v(sig, want);
SELECT rehearsal.eq('G2 one version of each panel function: two make PostgREST refuse the call',
  $q$ SELECT string_agg(proname || '=' || n, ' ' ORDER BY proname) FROM (SELECT proname, count(*) AS n FROM pg_proc
        WHERE pronamespace = 'public'::regnamespace AND proname IN ('admin_campaign_audience_count', 'admin_segment_users') GROUP BY 1) x $q$,
  'admin_campaign_audience_count=1 admin_segment_users=1');
SELECT rehearsal.eq('G3 the segment function of 00787 did not change',
  $q$ SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public._campaign_segment_user_ids(text,text,uuid)'::regprocedure $q$, '821c7d4b5e460fe11b1f3b81e35789cb');
