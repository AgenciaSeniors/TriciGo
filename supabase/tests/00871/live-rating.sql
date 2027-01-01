-- The rating of production, byte for byte (read-only query of 2026-12-31).
CREATE FUNCTION public.recompute_user_rating(p_user_id uuid) RETURNS numeric LANGUAGE plpgsql STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog' AS $function$
DECLARE
  v_window_days numeric := get_platform_config_numeric('cancel_rating_event_window_days', 90);
  v_sum numeric;
  v_cnt numeric;
BEGIN
  SELECT COALESCE(SUM(s.val), 0), COUNT(s.val)
    INTO v_sum, v_cnt
  FROM (
    SELECT r.rating::numeric AS val
    FROM reviews r
    WHERE r.reviewee_id = p_user_id
      AND r.is_visible = true
    UNION ALL
    SELECT ce.rating_value AS val
    FROM cancellation_rating_events ce
    WHERE ce.user_id = p_user_id
      AND ce.rating_value IS NOT NULL
      AND (v_window_days <= 0
           OR ce.created_at > now() - (v_window_days || ' days')::interval)
  ) s;

  IF v_cnt = 0 THEN
    RETURN 5.00;
  END IF;
  RETURN GREATEST(1.00, LEAST(5.00, ROUND(v_sum / v_cnt, 2)));
END;
$function$;
CREATE FUNCTION public.apply_user_rating(p_user_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog' AS $function$
DECLARE
  v_role text;
  v_avg  numeric;
BEGIN
  PERFORM set_config('app.trusted_driver_update', '1', true);
  SELECT role::text INTO v_role FROM users WHERE id = p_user_id;
  v_avg := recompute_user_rating(p_user_id);
  IF v_role = 'driver' THEN
    UPDATE driver_profiles SET rating_avg = v_avg WHERE user_id = p_user_id;
  ELSIF v_role IN ('customer', 'super_admin', 'admin', 'marketing', 'operator') THEN
    UPDATE customer_profiles SET rating_avg = v_avg WHERE user_id = p_user_id;
  END IF;
END;
$function$;
CREATE FUNCTION public.tg_cancellation_rating_event_apply() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog' AS $function$
BEGIN
  PERFORM apply_user_rating(COALESCE(NEW.user_id, OLD.user_id));
  RETURN COALESCE(NEW, OLD);
END;
$function$;
DO $md5$
BEGIN
  IF (SELECT array_agg(md5(prosrc) ORDER BY proname) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
        AND proname IN ('apply_user_rating','recompute_user_rating','tg_cancellation_rating_event_apply'))
     IS DISTINCT FROM ARRAY['855ff6a7587434d60c8e45c2112cf7a3','c08c5943ee150586e38db4ceea0d34cb','dd2dbb93354e5c8aa7a281bace92a2c6'] THEN
    RAISE EXCEPTION 'a rating function is not the production body';
  END IF;
END
$md5$;
