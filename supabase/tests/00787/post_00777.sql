-- The 00777 (TG-143) patch of _campaign_segment_user_ids, copied verbatim from
-- supabase/migrations/00777_panel_numbers_without_test_accounts.sql (branch
-- claude/tg143-test-accounts-plan-j4kh4m, PR #1549; applied in production on 2026-12-18, file not on
-- master yet). It turns the 00707 body (40a0f382...) into the live one (0214761c...), which is the
-- only body 00787 accepts. run.sh applies it as postgres after the 00707 migration and checks the md5.
CREATE OR REPLACE FUNCTION pg_temp._777_n(p_src text, p_t text) RETURNS int LANGUAGE sql IMMUTABLE AS
$$ SELECT (length(p_src) - length(replace(p_src, p_t, ''))) / length(p_t) $$;

CREATE OR REPLACE FUNCTION pg_temp._777_patch(p_sig text, p_old text, p_new text, p_targets text[],
                                              p_repl text[], p_counts int[], p_keep text[] DEFAULT '{}')
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_oid oid := to_regprocedure(p_sig);
  v_md5 text;
  v_def text;
  v_keep int[] := '{}';
  i int;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION '00777: % does not exist', p_sig;
  END IF;
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 = p_new THEN
    RETURN;
  END IF;
  IF v_md5 <> p_old THEN
    RAISE EXCEPTION '00777: % has an unknown body (md5 %); start again from the live one', p_sig, v_md5;
  END IF;
  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');
  FOR i IN 1 .. coalesce(array_length(p_keep, 1), 0) LOOP
    v_keep := v_keep || pg_temp._777_n(v_def, p_keep[i]);
  END LOOP;
  FOR i IN 1 .. array_length(p_targets, 1) LOOP
    IF pg_temp._777_n(v_def, p_targets[i]) <> p_counts[i] THEN
      RAISE EXCEPTION '00777: % has % occurrences of [%], expected %', p_sig,
        pg_temp._777_n(v_def, p_targets[i]), p_targets[i], p_counts[i];
    END IF;
    v_def := replace(v_def, p_targets[i], p_repl[i]);
  END LOOP;
  FOR i IN 1 .. coalesce(array_length(p_keep, 1), 0) LOOP
    IF pg_temp._777_n(v_def, p_keep[i]) <> v_keep[i] THEN
      RAISE EXCEPTION '00777: the patch of % changed the occurrences of [%]', p_sig, p_keep[i];
    END IF;
  END LOOP;
  EXECUTE v_def;
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = v_oid;
  IF v_md5 <> p_new THEN
    RAISE EXCEPTION '00777: % patched to md5 %, expected %', p_sig, v_md5, p_new;
  END IF;
END
$$;

SELECT pg_temp._777_patch('public._campaign_segment_user_ids(text,text,uuid)',
  '40a0f3820dcfe1d42edcf151cdc1bf44', '0214761cc6e7b38c8f5bcb66c8ee97e7',
  ARRAY['u.role::text = v_audience AND u.is_active', 'WHERE u.is_active GROUP BY r.customer_id',
        'WHERE u.is_active AND COALESCE(dp.total_rides_completed'],
  ARRAY['u.role::text = v_audience AND u.is_active AND NOT u.is_test',
        'WHERE u.is_active AND NOT u.is_test GROUP BY r.customer_id',
        'WHERE u.is_active AND NOT u.is_test AND COALESCE(dp.total_rides_completed'],
  ARRAY[5, 1, 1],
  ARRAY['FROM public.rides r']);
