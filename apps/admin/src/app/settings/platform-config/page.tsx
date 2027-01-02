'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminService } from '@tricigo/api/services/admin';
import { notificationService, PushBatchError } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { getErrorMessage, parseFareRaiseSteps, parseSupportPhones, SUPPORT_PHONES_CONFIG_KEY } from '@tricigo/utils';
import { useToast } from '@/components/ui/AdminToast';
import { AdminErrorBanner } from '@/components/ui/AdminErrorBanner';
import { AudienceConfirmModal } from '@/components/ui/AudienceConfirmModal';
import { useBriefly } from '@/hooks/useBriefly';
import { useIsSuperAdmin } from '@/hooks/useIsSuperAdmin';
import { SettingsHeader, SettingsSkeleton } from '@/components/panel/SettingsHeader';

// PostgREST returns the jsonb value as-is, including objects, lists and null.
type ConfigEntry = { key: string; value: unknown };

// The same rule as public.platform_config_is_secret (00517), so the panel masks exactly what the
// database keeps from anon. Change both together.
const SECRET_KEYS = new Set([
  'eltoque_api_token',
  'infobip_api_key',
  'openweather_api_key',
  'smspm_token',
  'smspm_hash',
  'netopia_live_signature',
  'netopia_sandbox_signature',
]);
const isSecretKey = (key: string) =>
  !/publishable/i.test(key) && (SECRET_KEYS.has(key) || /(_token|_secret|_signature|_hash|_api_key|_password)$/.test(key));
const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
const isScalarList = (value: unknown): value is (string | number | boolean)[] =>
  Array.isArray(value) && value.every(isScalar);
const isEditableValue = (value: unknown) => isScalar(value) || isScalarList(value);
const inputValue = (value: unknown): string =>
  isScalarList(value) ? value.join(', ') : isScalar(value) ? String(value) : '';

// D06. Keep legacy settings in storage for history, outside both editors.
const retiredKeys = new Set(['auto_close_incidents_enabled', 'auto_close_incidents_hours']);

/** Well-known config keys with input type + help text key */
type KnownKey = {
  type: 'number' | 'text' | 'select';
  helpKey: string;
  options?: { label: string; value: string }[];
};
const KNOWN_KEYS: Record<string, KnownKey> = {
  // ── La Piquera, the driver assistant (00801, TG-38) ──
  driver_assistant_mode: { type: 'select', helpKey: 'platform_config.driver_assistant_mode_help', options: ['off', 'test', 'on'].map((value) => ({ label: value, value })) },
  driver_assistant_daily_limit: { type: 'number', helpKey: 'platform_config.driver_assistant_daily_limit_help' },
  driver_assistant_monthly_usd: { type: 'number', helpKey: 'platform_config.driver_assistant_monthly_usd_help' },
  // The models the function knows (supabase/functions/driver-assistant/provider.ts); its test compares the two lists.
  driver_assistant_model: {
    type: 'select',
    helpKey: 'platform_config.driver_assistant_model_help',
    options: ['mistral-small-3.2-24b-instruct-2506', 'gemma-4-26b-a4b-it', 'qwen3.6-35b-a3b', 'deepseek-v4.1-flash-1214'].map((value) => ({ label: value, value })),
  },
  // The passengers' one (00886) has its own switch, limit and money. The model is the same for both.
  rider_assistant_mode: { type: 'select', helpKey: 'platform_config.rider_assistant_mode_help', options: ['off', 'test', 'on'].map((value) => ({ label: value, value })) },
  rider_assistant_daily_limit: { type: 'number', helpKey: 'platform_config.rider_assistant_daily_limit_help' },
  rider_assistant_monthly_usd: { type: 'number', helpKey: 'platform_config.rider_assistant_monthly_usd_help' },
  // ── Observatorio de precios de la competencia (00587-00589) ──
  competitor_tracking_enabled: { type: 'select', helpKey: 'platform_config.competitor_tracking_enabled_help', options: [{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }] },
  competitor_tracking_interval_min: { type: 'number', helpKey: 'platform_config.competitor_tracking_interval_min_help' },
  competitor_tracking_stale_hours: { type: 'number', helpKey: 'platform_config.competitor_tracking_stale_hours_help' },
  competitor_session_warn_hours: { type: 'number', helpKey: 'platform_config.competitor_session_warn_hours_help' },
  competitor_quotes_retention_days: { type: 'number', helpKey: 'platform_config.competitor_quotes_retention_days_help' },
  competitor_quotes_prune_batch: { type: 'number', helpKey: 'platform_config.competitor_quotes_prune_batch_help' },
  // ── Lugares aliados (00531) ──
  partner_places_discovery_radius_m: {
    type: 'number',
    helpKey: 'platform_config.partner_places_discovery_radius_m_help',
  },
  // The one security-relevant number in the feature. It governs the budget on
  // the public validation endpoints, so it lives here rather than as a literal
  // in SQL — during an incident it has to be tightenable without shipping a
  // migration and waiting for a human to apply it.
  coupon_validate_max_per_window: {
    type: 'number',
    helpKey: 'platform_config.coupon_validate_max_per_window_help',
  },
  coupon_validate_window_s: {
    type: 'number',
    helpKey: 'platform_config.coupon_validate_window_s_help',
  },
  // ── Payment provider registry ── (which provider /recargar + web /wallet use)
  active_payment_provider: {
    type: 'select',
    helpKey: 'platform_config.active_payment_provider_help',
    options: [
      { label: 'NETOPIA', value: 'netopia' },
      { label: 'Stripe', value: 'stripe' },
    ],
  },
  // ── NETOPIA Payments (post 2026-05-20 cutover) ──
  netopia_enabled: { type: 'text', helpKey: 'platform_config.netopia_enabled_help' },
  netopia_environment: { type: 'text', helpKey: 'platform_config.netopia_environment_help' },
  netopia_sandbox_signature: { type: 'text', helpKey: 'platform_config.netopia_sandbox_signature_help' },
  netopia_live_signature: { type: 'text', helpKey: 'platform_config.netopia_live_signature_help' },
  netopia_proxy_alert_after_s: { type: 'number', helpKey: 'platform_config.netopia_proxy_alert_after_s_help' },
  // ── Stripe legacy (kept as a row but no longer used) ──
  stripe_enabled: { type: 'text', helpKey: 'platform_config.stripe_enabled_help' },
  // ── Login-code SMS pause switch (00705) ──
  // true stops every login-code SMS from send-sms-otp; SOS, trusted contacts and
  // bulk SMS keep sending. Read on each request, so it takes effect at once.
  sms_otp_paused: { type: 'select', helpKey: 'platform_config.sms_otp_paused_help', options: [{ label: 'false', value: 'false' }, { label: 'true', value: 'true' }] },
  // ── SMS watchdogs (00710, TG-29) ──
  // The SQL reads the numbers whether they are saved as numbers or as text, and the prefixes
  // as a jsonb array or as comma-separated text (with or without the brackets).
  sms_credit_alert_cooldown_min: { type: 'number', helpKey: 'platform_config.sms_credit_alert_cooldown_min_help' },
  sms_login_watch_min_phones: { type: 'number', helpKey: 'platform_config.sms_login_watch_min_phones_help' },
  sms_login_watch_window_min: { type: 'number', helpKey: 'platform_config.sms_login_watch_window_min_help' },
  sms_login_watch_grace_min: { type: 'number', helpKey: 'platform_config.sms_login_watch_grace_min_help' },
  sms_login_watch_silence_min: { type: 'number', helpKey: 'platform_config.sms_login_watch_silence_min_help' },
  sms_login_watch_exclude_prefixes: { type: 'text', helpKey: 'platform_config.sms_login_watch_exclude_prefixes_help' },
  sms_balance_empty_usd: { type: 'number', helpKey: 'platform_config.sms_balance_empty_usd_help' },
  sms_balance_runway_alert_hours: { type: 'number', helpKey: 'platform_config.sms_balance_runway_alert_hours_help' },
  sms_balance_urgent_realert_hours: { type: 'number', helpKey: 'platform_config.sms_balance_urgent_realert_hours_help' },
  // ── Watchdogs of the +536 route through Digits Cloud (00730, TG-37) ──
  // Read the same way as the 00710 ones: numbers saved as numbers or as text, the prefixes as a
  // jsonb array or as comma-separated text (with or without the brackets and the '+').
  sms_digits_balance_alert_usd: { type: 'number', helpKey: 'platform_config.sms_digits_balance_alert_usd_help' },
  sms_digits_balance_empty_usd: { type: 'number', helpKey: 'platform_config.sms_digits_balance_empty_usd_help' },
  sms_digits_login_watch_prefixes: { type: 'text', helpKey: 'platform_config.sms_digits_login_watch_prefixes_help' },
  sms_digits_login_watch_min_phones: { type: 'number', helpKey: 'platform_config.sms_digits_login_watch_min_phones_help' },
  sms_digits_login_watch_window_hours: { type: 'number', helpKey: 'platform_config.sms_digits_login_watch_window_hours_help' },
  // ── Operations notifications ──
  business_notification_email: { type: 'text', helpKey: 'panel_texts.business_notification_email_help' },
  // ── Platform config ──
  // Removed in TG-138 part B (00790 deletes the rows): cash_enabled, wallet_enabled,
  // default_per_km_rate_cup, max_driver_rate_multiplier and the four netopia_* recharge
  // limits and fees. No code read them; NETOPIA limits and fees are fixed in its Edge Function.
  commission_rate: { type: 'number', helpKey: 'platform_config.commission_rate_help' },
  exchange_rate_fallback_cup: { type: 'number', helpKey: 'platform_config.exchange_rate_fallback_cup_help' },
  openweather_api_key: { type: 'text', helpKey: 'platform_config.openweather_api_key_help' },
  area_driver_bands: { type: 'text', helpKey: 'platform_config.area_driver_bands_help' },
  weather_surge_enabled: { type: 'text', helpKey: 'platform_config.weather_surge_enabled_help' },
  weather_surge_multiplier: { type: 'number', helpKey: 'platform_config.weather_surge_multiplier_help' },
  // 00775 (TG-168): what the "Está lloviendo" button charges.
  weather_manual_surge_multiplier: { type: 'number', helpKey: 'platform_config.weather_manual_surge_multiplier_help' },
  weather_cold_threshold_c: { type: 'number', helpKey: 'platform_config.weather_cold_threshold_c_help' },
  weather_cold_multiplier: { type: 'number', helpKey: 'platform_config.weather_cold_multiplier_help' },
  // ── Stuck-ride watchdog (00538, Paso 4 incidente b428022b) ──
  stuck_ride_watchdog_enabled: { type: 'text', helpKey: 'platform_config.stuck_ride_watchdog_enabled_help' },
  stuck_ride_alert_email: { type: 'text', helpKey: 'platform_config.stuck_ride_alert_email_help' },
  stuck_ride_stationary_min_s: { type: 'number', helpKey: 'platform_config.stuck_ride_stationary_min_s_help' },
  stuck_ride_stationary_radius_m: { type: 'number', helpKey: 'platform_config.stuck_ride_stationary_radius_m_help' },
  stuck_ride_chat_window_s: { type: 'number', helpKey: 'platform_config.stuck_ride_chat_window_s_help' },

  // ── Shared ride (Compartir viaje) ──
  shared_ride_discount_per_seat_pct: { type: 'number', helpKey: 'platform_config.shared_ride_discount_per_seat_pct_help' },
  // 00861: the seats of the discount, apart from the people a triciclo takes (max_passengers).
  shared_ride_seats: { type: 'number', helpKey: 'platform_config.shared_ride_seats_help' },

  // ── Loyalty tiers (min completed trips per level; rider + driver combined) ──
  tier_plata_min_trips: { type: 'number', helpKey: 'platform_config.tier_plata_min_trips_help' },
  tier_oro_min_trips: { type: 'number', helpKey: 'platform_config.tier_oro_min_trips_help' },
  tier_platino_min_trips: { type: 'number', helpKey: 'platform_config.tier_platino_min_trips_help' },
  tier_diamante_min_trips: { type: 'number', helpKey: 'platform_config.tier_diamante_min_trips_help' },

  // ── App update prompt (latest published store version per app) ──
  client_latest_version: { type: 'text', helpKey: 'platform_config.client_latest_version_help' },
  driver_latest_version: { type: 'text', helpKey: 'platform_config.driver_latest_version_help' },

  // ── Routing experiment (Google Directions vs Mapbox; OFF by default) ──
  routing_google_enabled: { type: 'text', helpKey: 'platform_config.routing_google_enabled_help' },
  routing_google_daily_cap: { type: 'number', helpKey: 'platform_config.routing_google_daily_cap_help' },

  // ── Referral program (Referidos) ──
  referral_bonus_cup: { type: 'number', helpKey: 'platform_config.referral_bonus_cup_help' },
  referral_welcome_bonus_cup: { type: 'number', helpKey: 'platform_config.referral_welcome_bonus_cup_help' },
  referral_bonus_driver_cup: { type: 'number', helpKey: 'platform_config.referral_bonus_driver_cup_help' },
  referral_welcome_bonus_driver_cup: { type: 'number', helpKey: 'platform_config.referral_welcome_bonus_driver_cup_help' },

  // ── Driver approval bonus: the first approval pays it (00686) ──
  driver_approval_bonus_cup: { type: 'number', helpKey: 'platform_config.driver_approval_bonus_cup_help' },

  // ── Cancellation reputation (Castigo por cancelar, migs 00372-00374) ──
  cancel_rating_value_second: { type: 'number', helpKey: 'platform_config.cancel_rating_value_second_help' },
  cancel_rating_value_third: { type: 'number', helpKey: 'platform_config.cancel_rating_value_third_help' },
  cancel_rating_event_window_days: { type: 'number', helpKey: 'platform_config.cancel_rating_event_window_days_help' },
  low_rating_rider_threshold: { type: 'number', helpKey: 'platform_config.low_rating_rider_threshold_help' },
  low_rating_rider_dispatch_limit: { type: 'number', helpKey: 'platform_config.low_rating_rider_dispatch_limit_help' },
  low_rating_rider_radius_m: { type: 'number', helpKey: 'platform_config.low_rating_rider_radius_m_help' },

  // ── Pause of offers for drivers who cancel (00726, TG-64) ──
  driver_cancel_pause_enabled: { type: 'select', helpKey: 'platform_config.driver_cancel_pause_enabled_help', options: [{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }] },
  driver_cancel_window_days: { type: 'number', helpKey: 'platform_config.driver_cancel_window_days_help' },
  driver_cancel_pause_1_min: { type: 'number', helpKey: 'platform_config.driver_cancel_pause_1_min_help' },
  driver_cancel_pause_2_min: { type: 'number', helpKey: 'platform_config.driver_cancel_pause_2_min_help' },
  driver_cancel_pause_3_min: { type: 'number', helpKey: 'platform_config.driver_cancel_pause_3_min_help' },
  driver_cancel_exempt_review_count: { type: 'number', helpKey: 'platform_config.driver_cancel_exempt_review_count_help' },
  driver_no_show_wait_s: { type: 'number', helpKey: 'platform_config.driver_no_show_wait_s_help' },
  driver_no_show_radius_m: { type: 'number', helpKey: 'platform_config.driver_no_show_radius_m_help' },

  // ── Support shift: handover of rides nobody opens (00683) ──
  support_handoff_after_s: { type: 'number', helpKey: 'platform_config.support_handoff_after_s_help' },
  support_auto_offshift_misses: { type: 'number', helpKey: 'platform_config.support_auto_offshift_misses_help' },

  // ── Wait charge (cargo por espera; cap server-side, mig 00432 DSP-01) ──
  max_billable_wait_minutes: { type: 'number', helpKey: 'platform_config.max_billable_wait_minutes_help' },

  // ── Driver network expansion (00524) — dispatch reach & reactivation ──
  // Staged radius (00525): stage 1 is the head start for nearby drivers.
  dispatch_stage1_seconds: { type: 'number', helpKey: 'platform_config.dispatch_stage1_seconds_help' },
  dispatch_stage1_radius_m: { type: 'number', helpKey: 'platform_config.dispatch_stage1_radius_m_help' },
  dispatch_max_radius_m: { type: 'number', helpKey: 'platform_config.dispatch_max_radius_m_help' },
  dispatch_offer_limit: { type: 'number', helpKey: 'platform_config.dispatch_offer_limit_help' },
  dispatch_heartbeat_window_s: { type: 'number', helpKey: 'platform_config.dispatch_heartbeat_window_s_help' },
  reoffer_cooldown_s: { type: 'number', helpKey: 'platform_config.reoffer_cooldown_s_help' },
  searching_abandon_seconds: { type: 'number', helpKey: 'platform_config.searching_abandon_seconds_help' },
  business_search_minutes: { type: 'number', helpKey: 'platform_config.business_search_minutes_help' },
  reactivation_push_after_s: { type: 'number', helpKey: 'platform_config.reactivation_push_after_s_help' },
  reactivation_push_cooldown_s: { type: 'number', helpKey: 'platform_config.reactivation_push_cooldown_s_help' },
  reactivation_push_radius_km: { type: 'number', helpKey: 'platform_config.reactivation_push_radius_km_help' },  // 00877
  reactivation_push_enabled: { type: 'text', helpKey: 'panel_texts.reactivation_push_enabled_help' },

  // ── Auto-offline por inactividad (00527) ──
  driver_offline_after_minutes: { type: 'number', helpKey: 'platform_config.driver_offline_after_minutes_help' },
  driver_offline_notice_enabled: { type: 'text', helpKey: 'panel_texts.driver_offline_notice_enabled_help' },

  // ── Comunidad de conductores (grupo de WhatsApp) ──
  // Invite link (https://chat.whatsapp.com/<code>). Empty = the join UI
  // stays hidden in the driver app. Editable only by super_admin.
  driver_whatsapp_group_url: { type: 'text', helpKey: 'platform_config.driver_whatsapp_group_url_help' },

  // ── Soporte: números de WhatsApp (00682) ──
  // Ordered list, comma-separated. The one-tap buttons of both apps and the web
  // open the first; the help screens list them all. handleSave refuses what
  // parseSupportPhones cannot read and stores "+<digits>, +<digits>"; the apps
  // fall back to the built-in numbers if the key is ever missing or broken.
  [SUPPORT_PHONES_CONFIG_KEY]: { type: 'text', helpKey: 'platform_config.support_whatsapp_phones_help' },

  // ── Soporte: viajes sin conductor (00628) ──
  support_alert_enabled: { type: 'select', helpKey: 'panel_texts.support_alert_enabled_help', options: [{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }] },
  missed_ride_auto_apology_enabled: { type: 'select', helpKey: 'platform_config.missed_ride_auto_apology_enabled_help', options: [{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }] },
  missed_ride_auto_apology_since: { type: 'text', helpKey: 'platform_config.missed_ride_auto_apology_since_help' },
  scheduled_reprice_notice_pct: { type: 'number', helpKey: 'platform_config.scheduled_reprice_notice_pct_help' },
  scheduled_search_lead_min: { type: 'number', helpKey: 'platform_config.scheduled_search_lead_min_help' },
  scheduled_support_early_min: { type: 'number', helpKey: 'platform_config.scheduled_support_early_min_help' },
  support_alert_after_s: { type: 'number', helpKey: 'platform_config.support_alert_after_s_help' },
  support_offer_ttl_s: { type: 'number', helpKey: 'platform_config.support_offer_ttl_s_help' },
  support_proposal_ttl_s: { type: 'number', helpKey: 'platform_config.support_proposal_ttl_s_help' },
  netopia_close_enabled: { type: 'select', helpKey: 'platform_config.netopia_close_enabled_help', options: [{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }] },
  netopia_retry_unprocessed: { type: 'select', helpKey: 'platform_config.netopia_retry_unprocessed_help', options: [{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }] },
  // ── Envíos en bicicleta (00780) ──
  bicicleta_public: { type: 'select', helpKey: 'platform_config.bicicleta_public_help', options: [{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }] },
  bicicleta_discount_pct: { type: 'number', helpKey: 'platform_config.bicicleta_discount_pct_help' },
  fare_raise_enabled: { type: 'select', helpKey: 'platform_config.fare_raise_enabled_help', options: [{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }] },
  fare_raise_after_s: { type: 'number', helpKey: 'platform_config.fare_raise_after_s_help' },
  fare_raise_steps_pct: { type: 'text', helpKey: 'platform_config.fare_raise_steps_pct_help' },
  fare_raise_max_pct: { type: 'number', helpKey: 'platform_config.fare_raise_max_pct_help' },
  fare_raise_min_interval_s: { type: 'number', helpKey: 'platform_config.fare_raise_min_interval_s_help' },
  zone_fare_floor_enforced: { type: 'select', helpKey: 'platform_config.zone_fare_floor_enforced_help', options: [{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }] },
  support_alert_email: { type: 'text', helpKey: 'platform_config.support_alert_email_help' },
  support_help_keepalive_s: { type: 'number', helpKey: 'platform_config.support_help_keepalive_s_help' },

  // ── Resumen diario del equipo (00656) ──
  team_digest_enabled: { type: 'select', helpKey: 'platform_config.team_digest_enabled_help', options: [{ label: 'true', value: 'true' }, { label: 'false', value: 'false' }] },
  team_digest_preview_to: { type: 'text', helpKey: 'platform_config.team_digest_preview_to_help' },
};

export default function PlatformConfigPage() {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  // ADM-002: writes to platform_config now require super_admin tier
  // (mig 00292 split the pc_admin policy into super_admin write +
  // admin read). UI mirrors the policy so non-super-admins see the
  // values but can't try to save.
  const { isSuperAdmin, loading: superAdminLoading } = useIsSuperAdmin();
  const [configs, setConfigs] = useState<ConfigEntry[]>([]);
  const [loading, setLoading] = useState(true);
  // The settings were not read: nothing on the page may say what they are, or that there are none.
  const [readError, setReadError] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [replacingSecrets, setReplacingSecrets] = useState<Record<string, boolean>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useBriefly<string>(3000);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [invitingDrivers, setInvitingDrivers] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  // Current WhatsApp group invite link (saved value, not the in-progress
  // edit). Strip any jsonb quoting defensively.
  const whatsappValue = configs.find((c) => c.key === 'driver_whatsapp_group_url')?.value;
  const whatsappGroupUrl = typeof whatsappValue === 'string'
    ? whatsappValue.replace(/^"|"$/g, '').trim() : '';

  const load = useCallback(async () => {
    setLoading(true);
    setReadError(null);
    try {
      const data = (await adminService.getPlatformConfig()).filter(row => !retiredKeys.has(row.key));
      setConfigs(data);
      const vals: Record<string, string> = {};
      data.forEach((c: ConfigEntry) => {
        if (isEditableValue(c.value) && !isSecretKey(c.key)) vals[c.key] = inputValue(c.value);
      });
      setEditValues(vals);
    } catch (err) {
      setReadError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function handleSave(key: string) {
    if (retiredKeys.has(key)) return;
    const raw = editValues[key];
    const config = configs.find((c) => c.key === key);
    if (raw === undefined || !config || !isEditableValue(config.value)) return;

    // The support numbers are stored as "+<digits>, +<digits>". A value the apps
    // could not open is refused here instead of silently falling back on every phone.
    // Fare steps are validated here and stored as a jsonb numeric array.
    const bands = key === 'area_driver_bands' ? raw.split(',').map(v => Number(v.trim())) : undefined;
    if (bands && (!bands.length || bands.some(v => !Number.isInteger(v) || v < 5 || v > 999999))) {
      setErrorKey(key);
      showToast('error', t('platform_config.area_driver_bands_invalid'));
      return;
    }
    const steps = key === 'fare_raise_steps_pct' ? parseFareRaiseSteps(raw) : undefined;
    const value = key === SUPPORT_PHONES_CONFIG_KEY
      ? parseSupportPhones(raw)?.join(', ') ?? null
      : steps === null ? null : steps ? steps.join(', ') : raw;
    if (value === null) {
      setSavedKey(null);
      setErrorKey(key);
      showToast('error', t(steps === null
        ? 'platform_config.fare_raise_steps_pct_invalid'
        : 'platform_config.support_whatsapp_phones_invalid'));
      return;
    }

    setSavingKey(key);
    setSavedKey(null);
    setErrorKey(null);

    try {
      const storedValue = bands ? [...new Set(bands)].sort((a, b) => a - b) : steps ?? value;
      await adminService.updatePlatformConfig(key, storedValue);
      setConfigs((prev) =>
        prev.map((c) => c.key === key ? { ...c, value: storedValue } : c),
      );
      if (isSecretKey(key)) {
        closeSecretEditor(key);
      } else {
        setEditValues((prev) => ({ ...prev, [key]: value }));
      }
      setSavedKey(key);
      showToast('success', t('platform_config.saved'));
    } catch {
      setErrorKey(key);
    } finally {
      setSavingKey(null);
    }
  }

  function closeSecretEditor(key: string) {
    setReplacingSecrets((prev) => ({ ...prev, [key]: false }));
    setEditValues((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  async function handleInviteDrivers() {
    setInviteOpen(false);
    if (!isSuperAdmin || !whatsappGroupUrl || invitingDrivers) return;
    setInvitingDrivers(true);
    try {
      const userIds = await adminService.getApprovedDriverUserIds();
      if (userIds.length === 0) {
        showToast('warning', t('platform_config.whatsapp_invite_none', {
          defaultValue: 'No hay conductores aprobados para invitar.',
        }));
        return;
      }
      const res = await notificationService.sendCampaignPush(userIds, {
        title: t('platform_config.whatsapp_invite_push_title', {
          defaultValue: 'Grupo de WhatsApp de conductores',
        }),
        body: t('platform_config.whatsapp_invite_push_body', {
          defaultValue:
            'Únete al grupo oficial de conductores de TriciGo. Abre la app para entrar.',
        }),
      });
      showToast('success', t('panel_texts.whatsapp_invite_sent', { count: res.sent }));
    } catch (err) {
      showToast('error', err instanceof PushBatchError
        ? t('notifications.partial_send_error', { sent: err.sent, targeted: err.targeted })
        : t('platform_config.whatsapp_invite_error', {
          defaultValue: 'No se pudo enviar la invitación.',
        }));
    } finally {
      setInvitingDrivers(false);
    }
  }

  function getLabel(key: string): string {
    const translationKey = `platform_config.${key}`;
    const translated = t(translationKey);
    // If no translation found, return the key formatted nicely
    return translated !== translationKey ? translated : key.replace(/_/g, ' ');
  }

  return (
    <div>
      <SettingsHeader title={t('platform_config.title')} description={t('platform_config.subtitle')} />

      {!superAdminLoading && !isSuperAdmin && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-4 mb-6 text-sm" role="status">
          {t('platform_config.requires_super_admin', {
            defaultValue:
              'Solo super_admin puede modificar esta configuración. Tu cuenta puede consultar los valores actuales pero no guardarlos.',
          })}
        </div>
      )}

      {readError && (
        <AdminErrorBanner title={t('common.load_error')} message={readError} onRetry={() => void load()} />
      )}

      {!loading && !readError && (
        <div className="admin-card p-6 mb-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-green-100 text-green-700" aria-hidden="true">
              <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.9 9.9 0 0 0 4.79 1.22h.01c5.46 0 9.9-4.45 9.9-9.91C21.95 6.45 17.5 2 12.04 2Zm5.8 14.16c-.24.68-1.4 1.3-1.94 1.35-.5.05-1.13.07-1.82-.11a15.6 15.6 0 0 1-1.65-.61c-2.9-1.25-4.8-4.17-4.94-4.36-.15-.19-1.19-1.58-1.19-3.02 0-1.43.75-2.13 1.02-2.42.27-.29.58-.36.78-.36l.56.01c.18.01.42-.07.66.5.24.58.82 2.01.9 2.16.07.15.12.32.02.51-.1.19-.15.31-.29.48-.15.17-.31.38-.44.51-.15.15-.3.31-.13.6.17.29.76 1.25 1.63 2.02 1.12.99 2.06 1.3 2.35 1.45.29.15.46.12.63-.07.17-.19.72-.84.91-1.13.19-.29.39-.24.66-.15.27.1 1.7.8 1.99.95.29.15.48.22.55.34.07.12.07.68-.17 1.36Z"/></svg>
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-semibold text-ink">
                {t('platform_config.whatsapp_invite_title', { defaultValue: 'Grupo de WhatsApp de conductores' })}
              </p>
              <p className="text-sm text-ink-muted mt-1">
                {whatsappGroupUrl
                  ? t('platform_config.whatsapp_invite_help', {
                      defaultValue: 'Invita por notificación push a todos los conductores aprobados a unirse al grupo.',
                    })
                  : t('platform_config.whatsapp_invite_no_url', {
                      defaultValue: 'Configura primero el enlace del grupo (driver_whatsapp_group_url, abajo) para poder invitar.',
                    })}
              </p>
              {whatsappGroupUrl && (
                <a href={whatsappGroupUrl} target="_blank" rel="noopener noreferrer" className="font-mono text-xs text-primary-500 hover:underline mt-1 inline-block break-all">
                  {whatsappGroupUrl}
                </a>
              )}
            </div>
            <button
              onClick={() => setInviteOpen(true)}
              disabled={!isSuperAdmin || !whatsappGroupUrl || invitingDrivers}
              title={!isSuperAdmin ? t('platform_config.requires_super_admin', { defaultValue: 'Solo super_admin puede invitar' }) : undefined}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              {invitingDrivers
                ? t('platform_config.whatsapp_invite_sending', { defaultValue: 'Enviando…' })
                : t('platform_config.whatsapp_invite_button', { defaultValue: 'Invitar a conductores aprobados' })}
            </button>
          </div>
        </div>
      )}

      <AudienceConfirmModal
        open={inviteOpen}
        title={t('platform_config.whatsapp_invite_confirm_title', { defaultValue: 'Invitar al grupo de WhatsApp' })}
        count={async () => (await adminService.getApprovedDriverUserIds()).length}
        describe={(people) =>
          t('platform_config.whatsapp_invite_confirm', {
            defaultValue:
              'Se envía una notificación a todos los conductores aprobados: {{people}}. Una vez enviada, no se puede deshacer.',
            people,
          })
        }
        preview={{
          title: t('platform_config.whatsapp_invite_push_title', { defaultValue: 'Grupo de WhatsApp de conductores' }),
          body: t('platform_config.whatsapp_invite_push_body', {
            defaultValue: 'Únete al grupo oficial de conductores de TriciGo. Abre la app para entrar.',
          }),
        }}
        onConfirm={handleInviteDrivers}
        onCancel={() => setInviteOpen(false)}
      />

      {loading ? (
        <SettingsSkeleton />
      ) : readError ? null : configs.length === 0 ? (
        <div className="admin-card p-8 text-center">
          <p className="text-ink-subtle">{t('platform_config.empty', { defaultValue: 'No hay ajustes para mostrar.' })}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {configs.map((config) => {
            const known = KNOWN_KEYS[config.key];
            const secret = isSecretKey(config.key);
            const editable = isEditableValue(config.value);
            const list = isScalarList(config.value);
            const replacing = replacingSecrets[config.key];
            const isEdited = editable && (secret
              ? replacing && !!editValues[config.key]
              : editValues[config.key] !== inputValue(config.value));

            return (
              <div
                key={config.key}
                className="admin-card p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-ink">
                      {getLabel(config.key)}
                    </p>
                    <p className="font-mono text-xs text-ink-subtle mt-0.5">
                      {config.key}
                    </p>
                    {known && (
                      <p className="text-sm text-ink-muted mt-1">
                        {t(known.helpKey, { defaultValue: '' })}
                      </p>
                    )}
                  </div>
                  {!editable ? (
                    <div className="w-full min-w-0">
                      <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-surface-sunken p-3 text-sm font-mono text-ink">
                        {secret ? '••••••••' : JSON.stringify(config.value, null, 2)}
                      </pre>
                      <p className="text-sm text-ink-muted mt-2">{t('platform_config.database_only')}</p>
                    </div>
                  ) : secret && !replacing ? (
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm text-ink">••••••••</span>
                      <button
                        onClick={() => {
                          setEditValues((prev) => ({ ...prev, [config.key]: '' }));
                          setReplacingSecrets((prev) => ({ ...prev, [config.key]: true }));
                          setErrorKey(null);
                          setSavedKey(null);
                        }}
                        disabled={!isSuperAdmin}
                        className="px-4 py-2 rounded-lg text-sm font-medium bg-surface-sunken text-ink disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {t('platform_config.replace_secret')}
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {!secret && !list && known?.type === 'select' && known.options ? (
                        <select
                          aria-label={getLabel(config.key)}
                          className="w-32 px-3 py-2 border border-line bg-surface text-ink rounded-lg text-sm"
                          value={String(editValues[config.key] ?? config.value ?? '').replace(/^"|"$/g, '')}
                          onChange={(e) =>
                            setEditValues((prev) => ({ ...prev, [config.key]: e.target.value }))
                          }
                        >
                          {known.options.map((opt) => (
                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={secret ? 'password' : list ? 'text' : known?.type ?? 'text'}
                          autoComplete={secret ? 'new-password' : undefined}
                          step={!list && known?.type === 'number' ? 'any' : undefined}
                          aria-label={getLabel(config.key)}
                          className="w-32 px-3 py-2 border border-line bg-surface text-ink rounded-lg text-sm text-right font-mono"
                          value={editValues[config.key] ?? ''}
                          onChange={(e) =>
                            setEditValues((prev) => ({
                              ...prev,
                              [config.key]: e.target.value,
                            }))
                          }
                        />
                      )}
                      <button
                        onClick={() => handleSave(config.key)}
                        disabled={!isEdited || savingKey === config.key || !isSuperAdmin}
                        title={!isSuperAdmin ? t('platform_config.requires_super_admin', { defaultValue: 'Solo super_admin puede guardar' }) : undefined}
                        className="px-4 py-2 rounded-lg text-sm font-medium bg-primary-500 text-white hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        {savingKey === config.key
                          ? t('platform_config.saving')
                          : t('platform_config.save')}
                      </button>
                      {secret && (
                        <button
                          onClick={() => closeSecretEditor(config.key)}
                          disabled={savingKey === config.key}
                          className="px-4 py-2 rounded-lg text-sm font-medium bg-surface-sunken text-ink disabled:opacity-50"
                        >
                          {t('common.cancel')}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {savedKey === config.key && (
                  <p className="text-sm text-green-700 dark:text-green-600 mt-2 flex items-center gap-1">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                    {t('platform_config.saved')}
                  </p>
                )}
                {errorKey === config.key && (
                  <p className="text-sm text-red-600 mt-2">
                    {t('platform_config.error_saving')}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
