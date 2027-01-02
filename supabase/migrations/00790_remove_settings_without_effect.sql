-- ============================================================
-- 00790: remove settings without effect (TG-138 part B, PR 1)
-- ============================================================
-- The admin panel showed switches and values that no code reads. Turning
-- them off changed nothing, and some looked like they did (the SOS switch).
-- The list, with the reader search of every key, is in
-- docs/superpowers/plans/2026-12-18-tg138-part-b-settings-proposal.md
-- (sections 1, 2a, 4, 5 and 7, production results in Appendix C).
--
--   A. feature_flags: six flags with no reader. scheduled_rides_enabled
--      stays (web /book reads it, TG-132).
--   B. platform_config: the twelve rows Appendix C found in production
--      with no reader. Kept on purpose:
--        - competitor_tracking_enabled: track-competitor-prices reads it,
--          and with the row missing it defaults to true.
--        - tropipay_client_id/_secret/_server_mode: create-ride-payment-link
--          reads them (open question for Eduardo).
--      search_timeout_seconds is read only by
--      auto_cancel_stale_searching_rides(), which no cron calls since
--      00269 and which falls back to 120 s without the row. The function
--      stays.
--      tg_platform_config_audit records each delete in admin_actions.
--   C. zones: the 'surge' type has had no reader since 00376. The row
--      becomes 'operational'; the enum value stays.
--   D. cms_content 'faq': no app or page reads it (the web FAQ is in
--      apps/web/src/lib/support-faq.ts).
--
-- Idempotent: every statement deletes or updates what still matches. The
-- closing block asserts the end state.
-- ============================================================

SET lock_timeout = '5s';

-- A. Feature flags without readers ----------------------------------------
DELETE FROM public.feature_flags
WHERE key IN (
  'sos_enabled',
  'cash_payment_enabled',
  'tricicoin_payment_enabled',
  'driver_registration_open',
  'promotions_enabled',
  'surge_pricing_enabled'
);

-- B. platform_config rows without readers ---------------------------------
DELETE FROM public.platform_config
WHERE key IN (
  'auto_approve_drivers_face_threshold',
  'auto_approve_redemptions_enabled',
  'auto_approve_redemptions_max_trc',
  'cash_enabled',
  'default_per_km_rate_cup',
  'max_driver_rate_multiplier',
  'netopia_fee_type',
  'netopia_fee_usd',
  'netopia_max_recharge_cup',
  'netopia_min_recharge_cup',
  'search_timeout_seconds',
  'wallet_enabled'
);

-- C. Zones of the dropped surge type --------------------------------------
UPDATE public.zones SET type = 'operational' WHERE type = 'surge';

-- D. The CMS FAQ nobody reads ---------------------------------------------
DELETE FROM public.cms_content WHERE slug = 'faq';

-- Checks -------------------------------------------------------------------
DO $check$
BEGIN
  IF EXISTS (SELECT 1 FROM public.feature_flags WHERE key IN (
       'sos_enabled', 'cash_payment_enabled', 'tricicoin_payment_enabled',
       'driver_registration_open', 'promotions_enabled', 'surge_pricing_enabled')) THEN
    RAISE EXCEPTION '00790: a dead feature flag is still there';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_config WHERE key IN (
       'auto_approve_drivers_face_threshold', 'auto_approve_redemptions_enabled',
       'auto_approve_redemptions_max_trc', 'cash_enabled', 'default_per_km_rate_cup',
       'max_driver_rate_multiplier', 'netopia_fee_type', 'netopia_fee_usd',
       'netopia_max_recharge_cup', 'netopia_min_recharge_cup', 'search_timeout_seconds',
       'wallet_enabled')) THEN
    RAISE EXCEPTION '00790: a dead platform_config row is still there';
  END IF;
  IF EXISTS (SELECT 1 FROM public.zones WHERE type = 'surge') THEN
    RAISE EXCEPTION '00790: a zone still has the surge type';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cms_content WHERE slug = 'faq') THEN
    RAISE EXCEPTION '00790: the cms_content faq row is still there';
  END IF;
END
$check$;

RESET lock_timeout;
