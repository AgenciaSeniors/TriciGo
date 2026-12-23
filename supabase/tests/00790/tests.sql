-- Checks of the rehearsal of 00790. Without the migration the dead rows are there and the D/Z/C
-- checks fail; the K checks (rows that must stay) pass with or without it.
DO $t$
DECLARE
  v_dead_flags text[] := ARRAY['sos_enabled', 'cash_payment_enabled', 'tricicoin_payment_enabled',
    'driver_registration_open', 'promotions_enabled', 'surge_pricing_enabled'];
  v_dead_keys text[] := ARRAY['auto_approve_drivers_face_threshold', 'auto_approve_redemptions_enabled',
    'auto_approve_redemptions_max_trc', 'cash_enabled', 'default_per_km_rate_cup',
    'max_driver_rate_multiplier', 'netopia_fee_type', 'netopia_fee_usd', 'netopia_max_recharge_cup',
    'netopia_min_recharge_cup', 'search_timeout_seconds', 'wallet_enabled'];
  v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM public.feature_flags WHERE key = ANY (v_dead_flags);
  IF v_n > 0 THEN INSERT INTO rehearsal._t_fail VALUES ('D1 the six dead feature flags are deleted', v_n || ' left'); END IF;

  SELECT count(*) INTO v_n FROM public.platform_config WHERE key = ANY (v_dead_keys);
  IF v_n > 0 THEN INSERT INTO rehearsal._t_fail VALUES ('D2 the twelve dead platform_config rows are deleted', v_n || ' left'); END IF;

  -- One audit row per deleted key (the second pass deletes nothing, so no duplicates).
  SELECT count(*) INTO v_n FROM public.admin_actions
  WHERE action = 'delete_platform_config' AND target_id = ANY (v_dead_keys);
  IF v_n <> 12 THEN INSERT INTO rehearsal._t_fail VALUES ('D3 each delete is audited once', v_n || ' audit rows'); END IF;

  SELECT count(*) INTO v_n FROM public.zones WHERE type = 'surge';
  IF v_n > 0 THEN INSERT INTO rehearsal._t_fail VALUES ('Z1 no zone keeps the surge type', v_n || ' left'); END IF;
  IF (SELECT type::text FROM public.zones WHERE name = 'Centro (viejo surge)') IS DISTINCT FROM 'operational' THEN
    INSERT INTO rehearsal._t_fail VALUES ('Z2 the surge zone becomes operational', NULL);
  END IF;

  IF EXISTS (SELECT 1 FROM public.cms_content WHERE slug = 'faq') THEN
    INSERT INTO rehearsal._t_fail VALUES ('C1 the cms faq row is deleted', NULL);
  END IF;

  -- What must stay.
  SELECT count(*) INTO v_n FROM public.feature_flags WHERE key IN
    ('scheduled_rides_enabled', 'formal_disputes_enabled', 'lost_and_found_enabled', 'referral_program_enabled');
  IF v_n <> 4 THEN INSERT INTO rehearsal._t_fail VALUES ('K1 the live flags stay', v_n || ' of 4'); END IF;
  SELECT count(*) INTO v_n FROM public.platform_config WHERE key IN
    ('competitor_tracking_enabled', 'tropipay_client_id', 'tropipay_client_secret', 'tropipay_server_mode',
     'stripe_enabled', 'auto_approve_drivers_enabled', 'commission_rate', 'team_digest_enabled');
  IF v_n <> 8 THEN INSERT INTO rehearsal._t_fail VALUES ('K2 the live platform_config rows stay', v_n || ' of 8'); END IF;
  SELECT count(*) INTO v_n FROM public.zones WHERE type = 'restricted';
  IF v_n <> 1 THEN INSERT INTO rehearsal._t_fail VALUES ('K3 restricted zones are untouched', NULL); END IF;
  SELECT count(*) INTO v_n FROM public.cms_content WHERE slug IN ('terms', 'privacy');
  IF v_n <> 2 THEN INSERT INTO rehearsal._t_fail VALUES ('K4 terms and privacy stay', v_n || ' of 2'); END IF;
  SELECT count(*) INTO v_n FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
  WHERE t.typname = 'zone_type' AND e.enumlabel = 'surge';
  IF v_n <> 1 THEN INSERT INTO rehearsal._t_fail VALUES ('K5 the surge enum value stays', NULL); END IF;
END
$t$;
