-- Checks of 00880. rehearsal.eq runs one query in its own subtransaction, as the role and the account it is
-- given, and compares its result (or its error, as 'SQLSTATE detail|message') with what is expected.
CREATE OR REPLACE FUNCTION rehearsal.eq(p_name text, p_sql text, p_want text, p_as text DEFAULT 'ADMIN', p_role text DEFAULT 'authenticated')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_got text; v_detail text;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', COALESCE(zz.id(p_as)::text, ''), true);
    IF p_role IS NOT NULL THEN EXECUTE format('SET LOCAL ROLE %I', p_role); END IF;
    EXECUTE p_sql INTO v_got;
    RAISE EXCEPTION USING ERRCODE = 'ZZ001';
  EXCEPTION
    WHEN SQLSTATE 'ZZ001' THEN NULL;
    WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
      v_got := SQLSTATE || ' ' || COALESCE(NULLIF(v_detail, ''), SQLERRM);
  END;
  IF v_got IS DISTINCT FROM p_want THEN
    INSERT INTO rehearsal._t_fail VALUES (p_name, format('expected [%s], got [%s]', p_want, v_got));
  END IF;
END
$$;

-- P. The province of a ride ------------------------------------------------------------------------
SELECT rehearsal.eq('P1 the province of each pickup, with a border, the sea and a polygon without a code: ' || v.view,
  format($q$ SELECT string_agg(pickup_address || '=' || pickup_province, ' ' ORDER BY pickup_address COLLATE "C") FROM public.%I $q$, v.view),
  'AFTER=CU-04 BEFORE=CU-04 FIRST=CU-03 H1=CU-03 H2=CU-03 H3=CU-03 H4=CU-03 LINE=CU-03 M1=CU-04 M2=CU-04 NOCODE=unknown SEA=unknown TEST=CU-04')
  FROM (VALUES ('panel_rides'), ('panel_ride_search')) v(view);
SELECT rehearsal.eq('P2 it is the province that the campaigns use (00798), ride by ride',
  $q$ SELECT count(*) || '|' || count(*) FILTER (WHERE p.province = r.pickup_province)
        FROM public._last_pickup_provinces(ARRAY(SELECT customer_id FROM public.rides)) p
        JOIN public.panel_rides r ON r.customer_id = p.user_id $q$, '13|13', 'ADMIN', NULL);
SELECT rehearsal.eq('P3 the rides of one province, as the list filters them: ' || v.view || ' ' || v.code,
  format($q$ SELECT string_agg(pickup_address, ',' ORDER BY pickup_address COLLATE "C") FROM public.%I WHERE pickup_province = %L $q$, v.view, v.code), v.want)
  FROM (SELECT x.view, y.code, y.want FROM (VALUES ('panel_rides'), ('panel_ride_search')) x(view),
         (VALUES ('CU-04', 'AFTER,BEFORE,M1,M2,TEST'), ('unknown', 'NOCODE,SEA'), ('CU-15', NULL)) y(code, want)) v;

-- T. The table of /reports --------------------------------------------------------------------------
CREATE FUNCTION rehearsal.report(p_from text, p_to text) RETURNS text LANGUAGE sql AS
$$ SELECT format($q$ SELECT
     (SELECT coalesce(string_agg(concat_ws(':', x->>'province', x->>'requested', x->>'completed', x->>'without_driver'), ' ' ORDER BY n), '-')
        FROM jsonb_array_elements(j->'rides') WITH ORDINALITY e(x, n))
     || ' / ' ||
     CASE WHEN jsonb_typeof(j->'drivers') = 'null' THEN 'not known' ELSE
       (SELECT coalesce(string_agg(coalesce(x->>'province', 'NULL') || ':' || (x->>'active'), ' ' ORDER BY n), '-')
          FROM jsonb_array_elements(j->'drivers') WITH ORDINALITY e(x, n)) END
     FROM public.admin_rides_by_province(%L, %L) j $q$, p_from, p_to) $$;
SELECT rehearsal.eq('T1 the month, as ' || who, rehearsal.report('2026-12-01 05:00Z', '2026-12-31 05:00Z'),
  'CU-03:6:2:2 CU-04:2:1:1 unknown:2:0:1 / matanzas:2 la_habana:1 NULL:1', who)
  FROM unnest(ARRAY['ADMIN', 'SUPER', 'MARKETING', 'OPERATOR']) who;
SELECT rehearsal.eq('T2 its rides are the ones of a direct query to the base',
  $q$ SELECT (SELECT sum((x->>'requested')::int) FROM jsonb_array_elements(j->'rides') x) || '|' ||
             (SELECT count(*) FROM public.rides r JOIN public.users u ON u.id = r.customer_id AND NOT u.is_test
               WHERE r.created_at >= '2026-12-01 05:00Z' AND r.created_at < '2026-12-31 05:00Z')
        FROM public.admin_rides_by_province('2026-12-01 05:00Z', '2026-12-31 05:00Z') j $q$, '10|10', 'ADMIN', NULL);
SELECT rehearsal.eq('T3 a period without rides nor drivers is empty, and that is known',
  rehearsal.report('2026-11-20 05:00Z', '2026-11-21 05:00Z'), '- / -');
SELECT rehearsal.eq('T4 a period that starts before the hourly record does not know its drivers',
  rehearsal.report('2026-11-01 05:00Z', '2026-12-31 05:00Z'), 'CU-03:6:2:2 CU-04:3:2:1 unknown:2:0:1 / not known');
SELECT rehearsal.eq('T5 a period that is not one: ' || v.what,
  format('SELECT public.admin_rides_by_province(%L, %L)::text', v.a, v.b), '22023 province_report_period')
  FROM (VALUES ('no start', NULL, '2026-12-31'), ('no end', '2026-12-01', NULL), ('empty', '2026-12-01', '2026-12-01'),
               ('backwards', '2026-12-31', '2026-12-01')) v(what, a, b);

-- G. Who sees it ------------------------------------------------------------------------------------
SELECT rehearsal.eq('G1 somebody outside the team gets nothing: ' || who,
  rehearsal.report('2026-12-01 05:00Z', '2026-12-31 05:00Z'), '42501 province_report_forbidden', who)
  FROM unnest(ARRAY['CUSTOMER', 'DRIVER', 'nobody']) who;
SELECT rehearsal.eq('G2 ' || r || ' cannot run it', rehearsal.report('2026-12-01 05:00Z', '2026-12-31 05:00Z'),
  '42501 permission denied for function admin_rides_by_province', 'ADMIN', r) FROM unnest(ARRAY['anon', 'service_role']) r;
SELECT rehearsal.eq('G3 the views keep their gate: ' || who || ' ' || v, format('SELECT count(pickup_province)::text FROM public.%I', v), n, who)
  FROM (VALUES ('MARKETING', '13'), ('OPERATOR', '13'), ('CUSTOMER', '0'), ('DRIVER', '0')) w(who, n),
       unnest(ARRAY['panel_rides', 'panel_ride_search']) v;
SELECT rehearsal.eq('G4 anon does not read ' || v, format('SELECT count(pickup_province)::text FROM public.%I', v),
  '42501 permission denied for view ' || v, NULL, 'anon') FROM unnest(ARRAY['panel_rides', 'panel_ride_search']) v;
SELECT rehearsal.eq('G5 who was online is still closed to the panel',
  'SELECT count(*)::text FROM public.driver_online_hourly', '42501 permission denied for table driver_online_hourly');

-- S. What stays as it was ------------------------------------------------------------------------------
SELECT rehearsal.eq('S1 ' || b.name || ': the same columns and one more, last, with the same grants and options',
  format($q$ SELECT (array_agg(a.attname::text ORDER BY a.attnum) = %L::text[] || 'pickup_province'::text)
                 AND min(c.relacl::text) = %L AND min(c.reloptions::text) = %L
               FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
              WHERE c.oid = 'public.%s'::regclass $q$, b.cols, b.acl, b.options, b.name), 'true', 'ADMIN', NULL)
  FROM zz.before b WHERE b.name <> 'rides';
-- Requesting a ride cannot get slower nor fail: nothing new runs when one is written.
SELECT rehearsal.eq('S2 rides has no new column and no trigger, and the view is there',
  $q$ SELECT (SELECT array_agg(a.attname::text ORDER BY a.attnum) = (SELECT cols FROM zz.before WHERE name = 'rides')
                FROM pg_attribute a WHERE a.attrelid = 'public.rides'::regclass AND a.attnum > 0 AND NOT a.attisdropped) || '|' ||
             (SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND NOT tgisinternal) || '|' ||
             (to_regprocedure('public.admin_rides_by_province(timestamptz, timestamptz)') IS NOT NULL) $q$, 'true|0|true', 'ADMIN', NULL);
