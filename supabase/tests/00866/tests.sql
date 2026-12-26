-- Who changes the dollar rate by hand. Each case runs as the role PostgREST uses and is undone.
CREATE FUNCTION rehearsal.set_rate(p_role text, p_user text, p_rate numeric) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text; v_detail text; v_now numeric;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', p_user, true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    PERFORM public.upsert_exchange_rate('manual', p_rate, now());
    RESET ROLE;
    SELECT string_agg(usd_cup_rate::text, ',') INTO v_now FROM public.exchange_rates WHERE is_current;
    RAISE EXCEPTION USING ERRCODE = 'P0099', MESSAGE = 'rate ' || v_now;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
    RETURN v || CASE WHEN v_detail <> '' THEN ' [' || v_detail || ']' ELSE '' END;
  END;
END $$;
CREATE FUNCTION rehearsal.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE sql AS
$$ INSERT INTO rehearsal._t_fail SELECT p_name, coalesce(p_got, 'NULL') WHERE p_got IS NULL OR p_got NOT LIKE p_want $$;

SELECT rehearsal.expect('a super admin sets it', rehearsal.set_rate('authenticated', '00000000-0000-0000-0000-0000000000a1', 1500), 'rate 1500');
SELECT rehearsal.expect('an admin does not', rehearsal.set_rate('authenticated', '00000000-0000-0000-0000-0000000000a2', 980), 'Solo un superadministrador%[exchange_rate_super_admin_only]');
SELECT rehearsal.expect('an operator does not', rehearsal.set_rate('authenticated', '00000000-0000-0000-0000-0000000000a3', 980), '%[exchange_rate_super_admin_only]');
SELECT rehearsal.expect('marketing does not', rehearsal.set_rate('authenticated', '00000000-0000-0000-0000-0000000000a4', 980), '%[exchange_rate_super_admin_only]');
SELECT rehearsal.expect('a passenger does not', rehearsal.set_rate('authenticated', '00000000-0000-0000-0000-0000000000a5', 980), '%[exchange_rate_super_admin_only]');
SELECT rehearsal.expect('without a session it cannot be called', rehearsal.set_rate('anon', '', 980), 'permission denied for function%');
-- The automatic source: the service key, without a user.
SELECT rehearsal.expect('the automatic source still sets it', rehearsal.set_rate('service_role', '', 980), 'rate 980');
SELECT rehearsal.expect('the automatic source keeps its limit', rehearsal.set_rate('service_role', '', 1500), 'exchange rate jump too large%');
SELECT rehearsal.expect('nobody leaves the range', rehearsal.set_rate('authenticated', '00000000-0000-0000-0000-0000000000a1', 9000), '%out of sane range%');
SELECT rehearsal.expect('the rate did not move', (SELECT string_agg(usd_cup_rate::text, ',') FROM public.exchange_rates WHERE is_current), '970');
