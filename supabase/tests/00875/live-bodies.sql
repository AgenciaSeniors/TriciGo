-- Production's bodies, read on 2027-01-01: what 00875 patches (get_business_statement comes from 00845) and what the
-- refund of a dispute goes through. scaffold.sql compares their md5.
CREATE OR REPLACE FUNCTION public._panel_real_rides()
RETURNS SETOF public.rides
LANGUAGE sql
STABLE
AS $function$
  SELECT r.* FROM public.rides r
  WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = r.customer_id AND u.is_test)
$function$;

CREATE OR REPLACE FUNCTION public._ops_notice_push(p_rpc text, p_target uuid, p_user_ids uuid[],
                                                   p_title text, p_body text, p_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_ids jsonb;
  v_key text;
BEGIN
  SELECT jsonb_agg(DISTINCT u.id::text) INTO v_ids
  FROM unnest(p_user_ids) AS u(id) WHERE u.id IS NOT NULL;
  IF v_ids IS NULL THEN
    RETURN;
  END IF;
  BEGIN
    v_key := public.get_service_role_key();
    IF v_key IS NULL OR v_key = '' THEN
      PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_target, 'push_failed',
        jsonb_build_object('user_ids', v_ids, 'error', 'no service role key'));
    ELSE
      PERFORM public.cron_http_post('ops-case-notice',
        url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object('Content-Type', 'application/json',
                                      'Authorization', 'Bearer ' || v_key, 'apikey', v_key),
        body    := jsonb_build_object('user_ids', v_ids, 'title', p_title, 'body', p_body,
                                      'data', COALESCE(p_data, '{}'::jsonb)));
    END IF;
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.log_rpc_attempt(p_rpc, auth.uid(), p_target, 'push_failed',
      jsonb_build_object('user_ids', v_ids, 'error', SQLERRM));
  END;
END
$function$;

CREATE OR REPLACE FUNCTION public._ops_is_ride_party(p_ride_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  SELECT p_ride_id IS NOT NULL AND auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.rides r
    LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
    WHERE r.id = p_ride_id AND (r.customer_id = auth.uid() OR dp.user_id = auth.uid()));
$function$;

CREATE OR REPLACE FUNCTION public.tg_ride_disputes_close_escalations()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
BEGIN
  IF NEW.status IN ('resolved_rider', 'resolved_driver', 'closed') AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE public.ride_dispute_escalations
       SET status = 'closed', resolved_by = auth.uid(), resolved_at = now()
     WHERE dispute_id = NEW.id AND status = 'pending';
  END IF;
  RETURN NULL;
END
$function$;

CREATE OR REPLACE FUNCTION public.process_dispute_refund(p_dispute_id uuid, p_admin_id uuid, p_refund_amount_trc integer, p_resolution text, p_resolution_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_dispute RECORD;
  v_ride RECORD;
  v_customer_account_id UUID;
  v_platform_account_id UUID;
  v_customer_balance INTEGER;
  v_platform_balance INTEGER;
  v_txn_id UUID;
  v_platform_user_id UUID := '00000000-0000-0000-0000-000000000001';
  v_new_status TEXT;
  v_caller_is_admin BOOLEAN;
BEGIN
  -- BUG-130 fix: caller must be platform admin/super_admin. We trust
  -- auth.uid() (set by Supabase from the JWT), NOT the p_admin_id
  -- argument which a malicious caller controls. p_admin_id stays as
  -- the ledger created_by for traceability when admin tools intend
  -- to attribute the action to a specific admin.
  SELECT (role IN ('admin','super_admin'))
    INTO v_caller_is_admin
  FROM users WHERE id = auth.uid();

  IF NOT COALESCE(v_caller_is_admin, false) THEN
    RAISE EXCEPTION 'Forbidden: admin role required to process dispute refunds';
  END IF;

  SELECT * INTO v_dispute FROM ride_disputes WHERE id = p_dispute_id FOR UPDATE;
  IF v_dispute IS NULL THEN
    RAISE EXCEPTION 'Dispute not found: %', p_dispute_id;
  END IF;

  IF v_dispute.status IN ('resolved_rider', 'resolved_driver', 'closed') THEN
    RAISE EXCEPTION 'Dispute % is already resolved (status: %)', p_dispute_id, v_dispute.status;
  END IF;

  SELECT * INTO v_ride FROM rides WHERE id = v_dispute.ride_id FOR UPDATE;
  IF v_ride IS NULL THEN
    RAISE EXCEPTION 'Ride not found for dispute: %', v_dispute.ride_id;
  END IF;

  IF p_refund_amount_trc < 0 THEN
    RAISE EXCEPTION 'Refund amount cannot be negative';
  END IF;

  IF p_refund_amount_trc > COALESCE(v_ride.final_fare_trc, 0) THEN
    RAISE EXCEPTION 'Refund (%) exceeds ride fare (%)',
      p_refund_amount_trc, COALESCE(v_ride.final_fare_trc, 0);
  END IF;

  IF p_refund_amount_trc > 0 THEN
    v_customer_account_id := ensure_wallet_account(v_ride.customer_id, 'customer_cash');
    v_platform_account_id := ensure_wallet_account(v_platform_user_id, 'platform_revenue');

    SELECT balance INTO v_customer_balance FROM wallet_accounts WHERE id = v_customer_account_id FOR UPDATE;
    SELECT balance INTO v_platform_balance FROM wallet_accounts WHERE id = v_platform_account_id FOR UPDATE;

    INSERT INTO ledger_transactions (id, idempotency_key, type, status, reference_type, reference_id, description, created_by)
    VALUES (gen_random_uuid(), 'dispute_refund:' || p_dispute_id::TEXT,
            'adjustment', 'posted', 'ride', v_ride.id,
            'Reembolso disputa viaje #' || LEFT(v_ride.id::TEXT, 8), p_admin_id)
    RETURNING id INTO v_txn_id;

    INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_customer_account_id, p_refund_amount_trc, v_customer_balance + p_refund_amount_trc);

    INSERT INTO ledger_entries (transaction_id, account_id, amount, balance_after)
    VALUES (v_txn_id, v_platform_account_id, -p_refund_amount_trc, v_platform_balance - p_refund_amount_trc);

    UPDATE wallet_accounts SET balance = balance + p_refund_amount_trc WHERE id = v_customer_account_id;
    UPDATE wallet_accounts SET balance = balance - p_refund_amount_trc WHERE id = v_platform_account_id;
  END IF;

  v_new_status := CASE p_resolution
    WHEN 'full_refund'    THEN 'resolved_rider'
    WHEN 'partial_refund' THEN 'resolved_rider'
    WHEN 'credit'         THEN 'resolved_rider'
    WHEN 'no_action'      THEN 'resolved_driver'
    WHEN 'warning_issued' THEN 'resolved_driver'
    ELSE 'closed'
  END;

  UPDATE ride_disputes SET
    status = v_new_status,
    resolution = p_resolution,
    resolution_notes = p_resolution_notes,
    refund_amount_trc = p_refund_amount_trc,
    refund_transaction_id = v_txn_id,
    resolved_at = NOW(),
    updated_at = NOW()
  WHERE id = p_dispute_id;

  IF v_ride.status = 'disputed' THEN
    UPDATE rides SET status = 'completed', updated_at = NOW() WHERE id = v_ride.id;
  END IF;

  RETURN COALESCE(v_txn_id, '00000000-0000-0000-0000-000000000000'::UUID);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_refund_escalated_dispute(p_escalation_id uuid, p_expected_trc integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_me  uuid := auth.uid();
  v_e   public.ride_dispute_escalations%ROWTYPE;
  v_d   public.ride_disputes%ROWTYPE;
  v_txn uuid;
BEGIN
  IF v_me IS NULL OR NOT public.is_admin() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  SELECT * INTO v_e FROM public.ride_dispute_escalations WHERE id = p_escalation_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'escalation_not_found');
  END IF;
  IF v_e.status <> 'pending' THEN
    RETURN jsonb_build_object('error', 'escalation_closed', 'status', v_e.status);
  END IF;
  IF v_e.suggested_trc IS DISTINCT FROM p_expected_trc THEN
    RETURN jsonb_build_object('error', 'amount_changed', 'suggested_trc', v_e.suggested_trc);
  END IF;
  SELECT * INTO v_d FROM public.ride_disputes WHERE id = v_e.dispute_id;
  IF v_d.opened_by = v_me OR v_d.respondent_id = v_me OR public._ops_is_ride_party(v_d.ride_id) THEN
    RETURN jsonb_build_object('error', 'self_action');
  END IF;

  -- Marked first, so the closing trigger does not take it for an unpaid proposal.
  UPDATE public.ride_dispute_escalations SET status = 'refunded', resolved_by = v_me, resolved_at = now()
   WHERE id = v_e.id;
  v_txn := public.process_dispute_refund(v_e.dispute_id, v_me, v_e.suggested_trc, v_e.resolution, v_e.reason);
  UPDATE public.ride_dispute_escalations SET refund_transaction_id = v_txn WHERE id = v_e.id;

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, new_values, reason)
  VALUES (v_me, 'dispute_escalation_refunded', 'ride_dispute', v_e.dispute_id::text,
          jsonb_build_object('escalation_id', v_e.id, 'refund_amount_trc', v_e.suggested_trc,
                             'resolution', v_e.resolution, 'refund_transaction_id', v_txn,
                             'escalated_by', v_e.escalated_by), v_e.reason);

  PERFORM public._ops_notice_push('admin_refund_escalated_dispute', v_e.dispute_id,
    ARRAY[v_d.opened_by, v_d.respondent_id],
    'Disputa resuelta', 'Tu disputa ha sido resuelta. Revisa el resultado.', '{}'::jsonb);

  RETURN jsonb_build_object('success', true, 'refund_transaction_id', v_txn);
END
$function$;

CREATE OR REPLACE FUNCTION public.get_platform_earnings()
 RETURNS TABLE(platform_balance bigint, earnings_today bigint, earnings_this_week bigint, earnings_this_month bigint, commission_rate numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE public.cuba_tz())::date;
  v_day_start timestamptz := (v_today::timestamp AT TIME ZONE public.cuba_tz());
  v_week_start timestamptz := ((v_today - 7)::timestamp AT TIME ZONE public.cuba_tz());
  v_month_start timestamptz := (date_trunc('month', v_today::timestamp) AT TIME ZONE public.cuba_tz());
BEGIN
  IF NOT is_admin() THEN
    RAISE EXCEPTION 'Forbidden: admin role required';
  END IF;

  RETURN QUERY
  SELECT
    COALESCE((
      SELECT wa.balance FROM wallet_accounts wa
      WHERE wa.user_id = '00000000-0000-0000-0000-000000000001'
      AND wa.account_type = 'platform_revenue'
    ), 0)::BIGINT AS platform_balance,

    COALESCE((
      SELECT SUM(rps.commission_amount)
      FROM ride_pricing_snapshots rps
      JOIN public._panel_real_rides() r ON r.id = rps.ride_id
      WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_day_start
    ), 0)::BIGINT AS earnings_today,

    COALESCE((
      SELECT SUM(rps.commission_amount)
      FROM ride_pricing_snapshots rps
      JOIN public._panel_real_rides() r ON r.id = rps.ride_id
      WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_week_start
    ), 0)::BIGINT AS earnings_this_week,

    COALESCE((
      SELECT SUM(rps.commission_amount)
      FROM ride_pricing_snapshots rps
      JOIN public._panel_real_rides() r ON r.id = rps.ride_id
      WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_month_start
    ), 0)::BIGINT AS earnings_this_month,

    COALESCE((
      SELECT (pc.value #>> '{}')::NUMERIC FROM platform_config pc WHERE pc.key = 'commission_rate'
    ), 0.15) AS commission_rate;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_admin_dashboard_metrics()
 RETURNS TABLE(active_rides bigint, total_rides_today bigint, online_drivers bigint, total_revenue_today bigint, pending_verifications bigint, open_incidents bigint, searching_rides bigint, completed_today bigint, canceled_today bigint, online_with_signal bigint, commission_today bigint, drivers_to_review bigint, unfinished_signups bigint, pending_businesses bigint, open_tickets bigint, pending_poi_submissions bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE public.cuba_tz())::date;
  v_day_start timestamptz := (v_today::timestamp AT TIME ZONE public.cuba_tz());
  v_online bigint;
  v_to_review bigint;
  v_unfinished bigint;
  v_commission bigint;
BEGIN
  IF NOT (public.is_admin() OR public.is_marketing() OR public.is_operator()) THEN
    RAISE EXCEPTION 'forbidden: admin only' USING ERRCODE = '42501';
  END IF;

  -- 00777: drivers online is a business number, without test accounts.
  SELECT COUNT(*) INTO v_online
  FROM public.driver_profiles dp
  WHERE dp.is_online AND dp.last_heartbeat_at >= now() - interval '3 minutes'
    AND NOT EXISTS (SELECT 1 FROM public.users tu WHERE tu.id = dp.user_id AND tu.is_test);

  -- Work queues: test accounts included.
  SELECT COUNT(*) FILTER (WHERE dp.status = 'under_review'),
         COUNT(*) FILTER (WHERE dp.status = 'pending_verification')
    INTO v_to_review, v_unfinished
  FROM public.driver_profiles dp;

  IF public.is_admin() THEN
    SELECT COALESCE(SUM(rps.commission_amount), 0)::bigint INTO v_commission
    FROM public.ride_pricing_snapshots rps
    JOIN public._panel_real_rides() r ON r.id = rps.ride_id
    WHERE r.status = 'completed'
      AND rps.snapshot_type = 'final'
      AND r.completed_at >= v_day_start;
  END IF;

  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM public.rides r
      WHERE r.status IN ('searching', 'accepted', 'driver_en_route', 'arrived_at_pickup',
                         'in_progress', 'arrived_at_destination')),
    t.requested,
    v_online,
    COALESCE(v_commission, 0),
    v_to_review,
    (SELECT COUNT(*) FROM public.incident_reports i WHERE i.status = 'open'),
    (SELECT COUNT(*) FROM public.rides r WHERE r.status = 'searching'),
    t.completed,
    t.canceled,
    v_online,
    v_commission,
    v_to_review,
    v_unfinished,
    (SELECT COUNT(*) FROM public.corporate_accounts c WHERE c.status = 'pending'),
    (SELECT COUNT(*) FROM public.support_tickets s WHERE s.status = 'open'),
    (SELECT COUNT(*) FROM public.cuba_pois_submissions p WHERE p.status = 'pending')
  FROM (
    SELECT COUNT(*) AS requested,
           COUNT(*) FILTER (WHERE r.status = 'completed') AS completed,
           COUNT(*) FILTER (WHERE r.status = 'canceled') AS canceled
    FROM public._panel_real_rides() r
    WHERE r.created_at >= v_day_start
  ) t;
END;
$function$;

CREATE OR REPLACE FUNCTION public._team_digest_totals(p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  c_platform CONSTANT uuid := '00000000-0000-0000-0000-000000000001';
  v_start timestamptz := (p_day::timestamp AT TIME ZONE public.cuba_tz());
  v_end   timestamptz := ((p_day + 1)::timestamp AT TIME ZONE public.cuba_tz());
  v_hours integer;
  v_rides jsonb;
  v_drivers_with_ride integer;
  v_charged bigint;
  v_commission bigint;
  v_first_rides integer;
  v_signups jsonb;
  v_money jsonb;
  v_marketing jsonb;
  v_online integer;
  v_covered integer;
BEGIN
  IF p_day IS NULL THEN
    RAISE EXCEPTION '_team_digest_totals: p_day is required' USING DETAIL = 'team_digest_bad_day';
  END IF;
  -- Havana falls back from 01:00 to 00:00 on the first Sunday of November, so that day's local
  -- midnight happens twice and Postgres reads p_day::timestamp as the later one. The day starts
  -- at the first: step back an hour when the hour before is still the same Havana date.
  IF ((v_start - interval '1 hour') AT TIME ZONE public.cuba_tz())::date = p_day THEN
    v_start := v_start - interval '1 hour';
  END IF;
  IF ((v_end - interval '1 hour') AT TIME ZONE public.cuba_tz())::date = p_day + 1 THEN
    v_end := v_end - interval '1 hour';
  END IF;

  -- 23, 24 or 25: the daylight-saving days are shorter or longer.
  v_hours := round(extract(epoch FROM (v_end - v_start)) / 3600)::integer;

  -- Every ride number reads this one set of real rides requested or completed that day.
  WITH real_rides AS (
    SELECT r.id, r.status, r.driver_id, r.canceled_by, r.customer_id, r.created_at, r.completed_at,
           r.final_fare_cup, dp.user_id AS driver_user_id, coalesce(du.is_test, false) AS driver_is_test
    FROM public.rides r
    JOIN public.users cu ON cu.id = r.customer_id
    LEFT JOIN public.driver_profiles dp ON dp.id = r.driver_id
    LEFT JOIN public.users du ON du.id = dp.user_id
    WHERE NOT cu.is_test AND cu.id <> c_platform
      AND ((r.created_at >= v_start AND r.created_at < v_end)
           OR (r.completed_at >= v_start AND r.completed_at < v_end))
  ),
  requested AS (
    SELECT rr.* FROM real_rides rr WHERE rr.created_at >= v_start AND rr.created_at < v_end
  ),
  completed AS (
    SELECT rr.* FROM real_rides rr
    WHERE rr.status = 'completed' AND rr.completed_at >= v_start AND rr.completed_at < v_end
  )
  SELECT
    (SELECT jsonb_build_object(
       'requested', count(*),
       'completed', count(*) FILTER (WHERE q.status = 'completed'),
       'canceled_by_rider', count(*) FILTER (WHERE q.status = 'canceled' AND q.driver_id IS NOT NULL
                                               AND q.canceled_by = q.customer_id),
       'canceled_by_driver', count(*) FILTER (WHERE q.status = 'canceled' AND q.driver_id IS NOT NULL
                                                AND q.canceled_by = q.driver_user_id),
       'no_driver', count(*) FILTER (WHERE q.status = 'canceled' AND q.driver_id IS NULL),
       'no_driver_with_offer', count(*) FILTER (WHERE q.status = 'canceled' AND q.driver_id IS NULL
                                                  AND EXISTS (SELECT 1 FROM public.ride_offers o WHERE o.ride_id = q.id)),
       'no_driver_without_offer', count(*) FILTER (WHERE q.status = 'canceled' AND q.driver_id IS NULL
                                                     AND NOT EXISTS (SELECT 1 FROM public.ride_offers o WHERE o.ride_id = q.id)))
     FROM requested q),
    (SELECT count(DISTINCT c.driver_id) FROM completed c WHERE NOT c.driver_is_test),
    (SELECT coalesce(sum(c.final_fare_cup), 0) FROM completed c),
    (SELECT coalesce(sum(s.commission_amount), 0) FROM public.ride_pricing_snapshots s
     JOIN completed c ON c.id = s.ride_id WHERE s.snapshot_type = 'final'),
    -- A first ride: no earlier ride of that customer finished before the day, whatever its status
    -- is now (a ride disputed later still happened).
    (SELECT count(DISTINCT c.customer_id) FROM completed c
     WHERE NOT EXISTS (SELECT 1 FROM public.rides p
                       WHERE p.customer_id = c.customer_id AND p.completed_at < v_start))
  INTO v_rides, v_drivers_with_ride, v_charged, v_commission, v_first_rides;

  -- Hour buckets in UTC (the three-argument date_trunc), so the count does not depend on the
  -- session time zone. Havana's offsets are whole hours, so a UTC hour is a Havana hour.
  SELECT count(DISTINCT h.driver_profile_id), count(DISTINCT date_trunc('hour', h.beat_at, 'UTC'))
    INTO v_online, v_covered
  FROM public.driver_heartbeat_log h
  JOIN public.driver_profiles dp ON dp.id = h.driver_profile_id
  JOIN public.users hu ON hu.id = dp.user_id AND NOT hu.is_test
  WHERE h.is_online AND h.beat_at >= v_start AND h.beat_at < v_end;
  v_rides := v_rides || jsonb_build_object('hours_without_coverage', v_hours - v_covered);

  SELECT jsonb_build_object(
    'new_riders', (SELECT count(*) FROM public.users u
                   WHERE u.created_at >= v_start AND u.created_at < v_end AND NOT u.is_test AND u.id <> c_platform
                     AND NOT EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.user_id = u.id)),
    'drivers_registered', (SELECT count(*) FROM public.driver_profiles dp
                           JOIN public.users ru ON ru.id = dp.user_id AND NOT ru.is_test
                           WHERE dp.created_at >= v_start AND dp.created_at < v_end),
    'drivers_approved', (SELECT count(*) FROM public.driver_profiles dp
                         JOIN public.users au ON au.id = dp.user_id AND NOT au.is_test
                         WHERE dp.approved_at >= v_start AND dp.approved_at < v_end),
    'drivers_online', v_online,
    'drivers_with_ride', v_drivers_with_ride
  ) INTO v_signups;

  v_money := jsonb_build_object(
    'charged', v_charged,
    'commission', v_commission,
    'recharged', coalesce((SELECT sum(pi.amount_cup) FROM public.payment_intents pi
                           LEFT JOIN public.users u ON u.id = pi.user_id
                           WHERE pi.status = 'completed' AND pi.paid_at >= v_start AND pi.paid_at < v_end
                             AND NOT coalesce(u.is_test, false)), 0)::bigint);

  SELECT jsonb_build_object(
    'signups_with_code', (SELECT count(*) FROM public.users u
                          WHERE u.created_at >= v_start AND u.created_at < v_end AND NOT u.is_test
                            AND u.signup_code IS NOT NULL),
    'referrals', (SELECT count(*) FROM public.referrals rf
                  WHERE rf.created_at >= v_start AND rf.created_at < v_end
                    AND NOT EXISTS (SELECT 1 FROM public.users tu
                                    WHERE tu.id IN (rf.referee_id, rf.referrer_id) AND tu.is_test)),
    'first_rides', v_first_rides,
    'campaigns_sent', (SELECT count(*) FROM public.campaigns c
                       WHERE c.status = 'sent' AND c.sent_at >= v_start AND c.sent_at < v_end),
    'promotion_uses', (SELECT count(*) FROM public.promotion_uses pu
                       WHERE pu.created_at >= v_start AND pu.created_at < v_end
                         AND NOT EXISTS (SELECT 1 FROM public.users pu_u WHERE pu_u.id = pu.user_id AND pu_u.is_test))
  ) INTO v_marketing;

  RETURN jsonb_build_object('rides', v_rides, 'signups', v_signups, 'money', v_money, 'marketing', v_marketing);
END;
$function$;
