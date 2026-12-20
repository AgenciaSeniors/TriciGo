# TG-138 part B — admin settings without effect: proposal

Date: 2026-12-18. Branch: `claude/tg138-settings-proposal-3eyy19`, from `master` at `9f94ff6`.
Part A (#1531, in master) made JSON values read-only, masked secrets and put a
"Sin efecto en las apps" badge on six feature flags. Eduardo asked on 18/12 for
the list of settings without effect, each with a proposal, **before anything is
removed**. This document is that list. It changes no code and applies nothing.

## Method and limits

- Every key and control was searched with `grep -w` across `apps/`, `packages/`,
  `supabase/functions/` (tests excluded) and `supabase/migrations/`. For SQL
  readers, only the **last** `CREATE OR REPLACE FUNCTION` of each function counts
  (a script mapped each function to its latest defining migration and looked for
  the key inside that body). The file named after `@` is that migration.
- Functions patched in place with `DO $patch$` (00524 onward) can carry a key that
  the script attributes to an older file; those cases were read by hand.
- **Production can differ from the repo.** No production query was run (no
  database access in this session). Every SQL-only finding is marked
  *to confirm in production*, with the query to run in the appendix.
- Inventory: 270 `platform_config` keys (254 from `INSERT INTO platform_config`
  in migrations, 117 in `KNOWN_KEYS` of
  `apps/admin/src/app/settings/platform-config/page.tsx`, overlapping), plus the
  `feature_flags` seeds.

Legend for the proposal column:
**DELETE** remove the control and the row (one migration that deletes it);
**CONNECT** make code read it; **KEEP** it works, say why;
**DECIDE** a product question for Eduardo.

---

## 1. `/settings/feature-flags`

All seeds in `supabase/migrations/00004_feature_flags.sql:36-41` unless noted.

| Setting | Written in | Readers | Turning it off today | Proposal | Risk |
|---|---|---|---|---|---|
| `sos_enabled` | 00004:41 | none (only the badge list in `feature-flags/page.tsx:17`) | Nothing. The SOS button and `broadcast-emergency` keep working. | **DELETE**. A switch that looks like it turns SOS off, but does not, is the most dangerous control in the panel: someone may "turn it off" during an abuse wave and believe it is off, or worse, someone may later wire it and switch off safety by mistake. SOS must not be switchable. | None: no reader. |
| `cash_payment_enabled` | 00004:37 | none | Nothing; cash stays offered in both apps and web. | **DELETE** (duplicate of `cash_enabled`, also dead, §2). | None. |
| `tricicoin_payment_enabled` | 00004:38 | none | Nothing. | **DELETE** (duplicate of `wallet_enabled`, also dead). | None. |
| `driver_registration_open` | 00004:39 | none | Nothing; driver signup stays open. | **DELETE**. If Eduardo ever needs to close signups, that is a new feature (driver app onboarding + `verify-otp`), not this row. | None. |
| `promotions_enabled` | 00004:40 | none | Nothing. Promotions are paused one by one in `/promotions`, which works. | **DELETE**. | None. |
| `surge_pricing_enabled` | 00004:36 | none | Nothing. Zone/demand surge was removed in 00375/00376; the only surge is weather, switched by `weather_surge_enabled` in `/settings/weather` (works, `sync-weather/index.ts:179,184`). | **DELETE**. | None. |
| `scheduled_rides_enabled` | 00042:98 | `apps/web/src/app/book/page.tsx:124` | Hides "Programar viaje" on web `/book`. The apps show "Próximamente" regardless. | **KEEP** (TG-132). Note for the page: it governs web only. | Turning it on re-opens web scheduling, with the known issues listed in CLAUDE.md (TG-132). |

Other flags in the table (`formal_disputes_enabled`, `lost_and_found_enabled`,
`recurring_rides_enabled`, `categorized_ratings_enabled`,
`notification_center_enabled`, `trip_insurance_enabled`,
`diaspora_recharge_enabled`, `referral_program_enabled`) have readers and are out
of scope. `referral_program_enabled` is read only in SQL (00615) — to confirm in
production.

## 2. `/settings/platform-config`

### 2a. Keys with no reader (beyond and including the audit list)

| Setting | Written in | Readers | Turning it off / changing it today | Proposal | Risk |
|---|---|---|---|---|---|
| `cash_enabled` | 00110 (INSERT), `KNOWN_KEYS:90` | none | Nothing. | **DELETE** | None. |
| `wallet_enabled` | 00110, `KNOWN_KEYS:91` | none | Nothing. | **DELETE** | None. |
| `default_per_km_rate_cup` | `KNOWN_KEYS:120` only (no seed in repo) | none | Nothing; per-km rates live in `pricing_rules` / `service_type_configs`. | **DELETE** (KNOWN_KEYS entry, and the row if production has one) | None. |
| `default_per_km_rate_trc` | 00016, 00017 | none | Nothing. | **DELETE** | None. |
| `max_driver_rate_multiplier` | 00016, `KNOWN_KEYS:119` | none | Nothing. | **DELETE** | None. |
| `netopia_min_recharge_cup`, `netopia_max_recharge_cup`, `netopia_fee_usd`, `netopia_fee_type` | 00280 / `KNOWN_KEYS:82-85` | none. `create-netopia-payment-intent/index.ts:395-398` says they "are no longer read … inert" | Nothing: fee and limits are hard-coded (USD limits, 3 % min $0.50). | **DELETE** (4 rows). The page today suggests the admin can change the recharge limits; they cannot. | None. |
| `stripe_publishable_key`, `stripe_secret_key`, `stripe_webhook_secret`, `stripe_min_recharge_cup`, `stripe_max_recharge_cup`, `stripe_fee_usd`, `stripe_fee_type` | 00110, 00132, 00281 | none (Stripe EFs read secrets from env) | Nothing. | **DELETE** (7 rows; also the 7 orphan `*_help` strings in `admin.json`). `stripe_enabled` stays: read by `create-stripe-payment-intent/index.ts:172` and `create-stripe-recharge-intent/index.ts:76`. | Low: confirm `stripe_secret_key`/`stripe_webhook_secret` rows are empty or rotated before deleting (they were readable before 00517). |
| `tropipay_min_recharge_cup`, `tropipay_max_recharge_cup`, `tropipay_webhook_secret` | 00020 | none | Nothing. | **DELETE** (3 rows). | None. |
| `tropipay_client_id`, `tropipay_client_secret`, `tropipay_server_mode` | 00020 | `supabase/functions/create-ride-payment-link/index.ts:91-97` | Changes the TropiPay link that EF creates. | **DECIDE**: is `create-ride-payment-link` (TropiPay) still a product, or is it dead since NETOPIA? If dead, delete the EF and the three rows together. | Medium if deleted while something still calls the EF. |
| `euplatesc_enabled` | 00277 | none | Nothing. | **DELETE** | None. |
| `auto_approve_redemptions_enabled`, `auto_approve_redemptions_max_trc` | 00061; deleted by 00273:45-49 | none (feature dropped in 00273) | Nothing. | **DELETE** if production still has them (to confirm). These are the audit's "redemption keys". | None. |
| `search_timeout_seconds` | 00007; reader `auto_cancel_stale_searching_rides@00149` | that function has no caller: its cron `cancel-stale-rides` was unscheduled in 00269:280-281 | Nothing. | **DELETE** the row. Also propose dropping `auto_cancel_stale_searching_rides()` in the same migration: re-scheduling it by mistake would mass-cancel every search after 120 s. | Low. Dropping the function is optional. |

Not found in the repo, to confirm in production (appendix query): the audit's
"counters" and the "11 translation keys". No `INSERT` in the migrations matches a
counter or a translation-looking key, so they were created by hand or by an Edge
Function outside this search. Proposal once identified: counters → move to the
health page (§9) if a function writes them, else **DELETE**; translation keys →
**DECIDE** (the texts belong in `packages/i18n`, not in `platform_config`).

### 2b. Duplicates and keys a function overwrites

| Setting | Written in | Readers | Problem | Proposal |
|---|---|---|---|---|
| `weather_surge_enabled` (vs flag `surge_pricing_enabled`) | `KNOWN_KEYS:124`, `/settings/weather` | `sync-weather/index.ts:179,184`; `get_weather_surge()` | Works. The duplicate is the dead flag. | **KEEP**; delete the flag (§1). Remove the row from the generic list and leave it only on `/settings/weather`. |
| `weather_surge_multiplier` | written every 15 min by `sync-weather/index.ts:174`; `KNOWN_KEYS:125` (editable) | `get_weather_surge()` | An admin edit is overwritten at the next sync. | **KEEP** the key; make it read-only status (§9). |
| `exchange_rate_fallback_cup` | written by `sync-exchange-rate/index.ts:330` on every successful sync; `KNOWN_KEYS:122` | `packages/api/src/services/exchange-rate.service.ts:206` | Same: an edit lasts until the next successful sync (≤ 15 min). | **KEEP**; read-only status (§9). |
| `team_digest_preview_to` | 00656, `KNOWN_KEYS:237` | `team_digest_recipients@00656` | Works, but only if 00656 is applied; CLAUDE.md says it was not (PR #1142). If the row does not exist in production, the panel shows nothing for it. | **KEEP**, **DECIDE** together with `team_digest_enabled`: does the team digest ship? If not, remove both `KNOWN_KEYS` entries. |

### 2c. Keys with live readers (sampled, no action)

The remaining ~150 non-status keys have a live reader (Edge Function, app code or
the last definition of a SQL function). Examples checked by hand:
`commission_rate` (`walletService.getConfigValue` in `partners/page.tsx:119`,
`TripCompleteView.tsx:79`), `offer_ttl_seconds` (`driver.service.ts:1628`),
`guest_rides_enabled` (`useGuestRidesEnabled.ts:10`), `sms_routes`
(`_shared/sms.ts`), `client_latest_version` (`UpdateAvailableSheet.tsx`),
the dispatch, cancellation, tier, stuck-ride and SMS watchdog keys (SQL, latest
bodies listed in the appendix). The full key → reader table is in the appendix.

## 3. `/settings/cities` — "Activo" (`cities.is_active`)

| Setting | Written in | Readers | Turning it off today | Proposal | Risk |
|---|---|---|---|---|---|
| `cities.is_active` | `settings/cities/page.tsx:101-102` | trigger `rides_enforce_active_city` → `tg_rides_enforce_active_city@00238` (lines 50-70; trigger created in 00157:103-107); `city.service.ts:37,89` (`detectCity`, `getAllCities`: campaigns and segments city filter) | **It has an effect, contrary to the audit.** A ride whose pickup falls inside that city's box is rejected with the raw error `city_not_active`. Turning La Habana off would stop every ride there. | **KEEP**, but add a confirmation that says exactly that ("No se podrán pedir viajes en esta ciudad"). Also map `city_not_active` to a readable message in `createRide`. To confirm in production that the trigger exists. | High if someone toggles it believing it does nothing. |

## 4. `/settings/automation`

`auto-admin` (`supabase/functions/auto-admin/index.ts`) runs from cron.

| Setting | Written in | Readers | Today | Proposal | Risk |
|---|---|---|---|---|---|
| `auto_approve_drivers_face_threshold` ("Score facial mínimo") | `automation/page.tsx:24`, 00061 | none: `auto-admin/index.ts:54,74` says the face-score gate was removed (CC-04) | Changing it does nothing; if the rule is on, drivers are approved without any face check. | **DELETE** the threshold input and the row. Keep the on/off rule, with a text that says it approves without a selfie check. | None from deleting; the misleading part is the input. |
| `auto_approve_drivers_enabled` | same | `auto-admin/index.ts:65` | Works. | KEEP (out of scope; it should stay off). | — |
| `auto_resolve_fraud_enabled` / `_hours` | same | `auto-admin/index.ts:97-98` | Works. | KEEP. | — |
| `auto_close_incidents_enabled` / `_hours` ("Auto-cierre") | same | `auto-admin/index.ts:114-123` | Works, but it changes **resolved** incidents to `dismissed` after N hours, so a resolved case ends up labelled "Descartado" and the outcome is lost. | **DECIDE**: should a resolved incident ever change state on its own? Recommendation: **DELETE** the rule (resolved is already final). | Medium: today it rewrites history. |
| Settings hub card text | `settings/page.tsx:50` | — | Says "Reglas del motor auto-accept y auto-nav", which this page is not. | Fix the description in the same PR. | — |

## 5. `/settings/zones`

| Setting | Written in | Readers | Today | Proposal | Risk |
|---|---|---|---|---|---|
| Type "Surge" (`zones.type = 'surge'`, enum `zone_type` 00001:30) | display only, `zones/page.tsx:14,20,134-135`; not editable | none since zone surge was dropped in 00376 | Only a yellow badge. | **DELETE** the `surge` label/badge; a migration sets any `surge` rows to `operational` (the enum value stays: removing an enum value is not worth it). To confirm in production how many rows have it. | None. |
| The page itself ("no map") | name and active only | `is_active` matters for fare minimums (00725, airport) | Works; with minimums only a super admin can toggle (00725 guard). | **KEEP**. Optional: say on the page that boundaries are edited by migration. | — |

## 6. `/wallet` — default tab "Recargas pendientes"

| Setting | Written in | Readers | Today | Proposal | Risk |
|---|---|---|---|---|---|
| Default tab `recharges` (`wallet/page.tsx:47,68`) | — | Lists `wallet_recharge_requests`; no app or Edge Function inserts there any more (recharges go through NETOPIA `payment_intents`) | The page opens on a list that is always empty. | **DELETE** the tab and open on the ledger, once production confirms there are no pending requests (appendix). | Low. |

## 7. `/content` — CMS FAQ

| Setting | Written in | Readers | Today | Proposal | Risk |
|---|---|---|---|---|---|
| `cms_content` slug `faq` (`content/page.tsx:18`) | admin edits | none: apps and web read only `terms` and `privacy` (`cmsService.getContent('terms'|'privacy')`, `useLegalCmsContent`). The web support FAQ is hard-coded in `apps/web/src/lib/support-faq.ts` | Editing it changes nothing anyone sees. | **DELETE** the `faq` row and its entry (CONNECT would mean moving the hard-coded FAQ into the CMS for three apps: large, not asked). | None. |

## 8. Menu entries

| Entry | Where | Today | Proposal | Risk |
|---|---|---|---|---|
| `/disputes` | `panelNav.ts:94` | Feature off (`formal_disputes_enabled`); list empty. | **CONNECT**: show the entry only while `formal_disputes_enabled` is on (the flag and `useFeatureFlag` already exist). Keep the route reachable. Small. | None. |
| `/lost-found` | `panelNav.ts:95` | Feature off (`lost_and_found_enabled`). | **CONNECT**, same as above. | None. |
| `/settings/experiments` | settings card `settings/page.tsx:52` | Read-only list of `pricing_experiments`; `ride.service.ts` does read experiments, but the panel cannot create one. | **DECIDE**: will Eduardo run price experiments? If not, remove the card. | None. |
| `/settings/zones` | settings card | See §5. | KEEP. | — |
| `/competitors` | `panelNav.ts:132` | Observatory (00587-00589, `track-competitor-prices`). Useful only if tracking runs and has sessions. | **DECIDE**: is the competitor observatory in use? If `competitor_quotes` is empty in production, hide the entry. | None. |
| `/preview/data` | `panelNav.ts:186` (header name only, not in the menu) | Dev preview with fake rows; reachable by any admin in production. | **DELETE** the page. | None. |
| `/settings/exchange-rate` manual rate | `exchange-rate/page.tsx:160-178` → `upsert_exchange_rate(p_source => 'manual')` | Works, but the effect is unsaid: it re-prices every fare and wallet anchor now, and the next successful `sync-exchange-rate` (every 15 min, 00523) replaces it. | **KEEP**; rewrite `exchange_rate.manual_override_desc` to say both things. | High impact action; the text is the fix. |

## 9. "Salud del sistema" (read-only page)

These keys are written by functions, never by people. Today they sit in the
editable list among the settings (about 70 rows). Proposal: a read-only page
`/settings/health` (or a section of the existing dashboard), grouped as below,
showing status, last check (`*_at`) and detail; and the generic list hides every
key matched by the grouping (`*_status`, `*_at`, `*_detail`, `*_signature`,
`*_since`, `*_alerted*`, `*_candidates`, `*_streak`, plus the named ones).

| Group | Keys (written by) |
|---|---|
| Exchange rate | `fx_health_status/at/detail` (00503), `exchange_rate_fallback_cup` (`sync-exchange-rate`) |
| Weather | `weather_surge_multiplier`, `weather_last_check` (`sync-weather`), `weather_manual_surge_until` (`set_manual_rain_surge`) |
| Crons | `cron_http_health_status/at/detail/signature` (00509), `cron_sql_health_status/at/detail/signature/candidates` (00596) |
| Database | `db_health_status/at/detail` (00577/00690) |
| SMS login and delivery | `sms_health_*` (00556), `sms_delivery_status/at/detail/fail_streak` (00566), `sms_login_status/at/detail/since_at/alerted_*` (00712), `sms_credit_alerted_at/detail` (00710) |
| SMS balances | `sms_balance_status/at/detail/usd/error/alerted_*` (`check-sms-balance`), `sms_digits_balance_*` (`check-digits-balance`), `sms_digits_login_*` status keys (00730) |
| NETOPIA proxy | `netopia_proxy_health`, `_at`, `_detail`, `_{squid,npproxy,edge}`, `_*_since`, `_*_alerted`, `netopia_proxy_anomaly`, `netopia_proxy_watchdog_last_at` (`proxy-health`) |
| POI sync | `poi_sync_health_status/at/detail` (00574) |
| Competitor observatory | `competitor_tracking_health_status/at/detail` (00589) |
| Copy and SRID | `copy_voseo_status/at/detail/signature` (00652), `srid_health_*`, `srid_problems_status`, `srid_grants_status` (00728) |

Thresholds next to them (`*_alert_*`, `*_warn_*`, `*_crit_*`, `*_retention_*`,
`*_prune_batch`) are settings and stay editable, shown in the same group.

## 10. Proposed PRs (fewest possible)

1. **PR 1 — delete the dead controls** (one migration + admin UI; touches the
   `schema` review area, so it needs its rehearsal and the cross-review):
   - migration: `DELETE FROM feature_flags` for the six flags of §1; `DELETE FROM
     platform_config` for every **DELETE** row of §2a and §4; `UPDATE zones SET
     type = 'operational' WHERE type = 'surge'`; `DELETE FROM cms_content WHERE
     slug = 'faq'`; optionally `DROP FUNCTION auto_cancel_stale_searching_rides()`.
     `tg_platform_config_audit` records each delete in `admin_actions`.
   - UI: remove `FLAGS_WITHOUT_READERS`, the dead `KNOWN_KEYS` entries and their
     `admin.json` strings (es/en/pt), the face-threshold input, the `surge` zone
     label, the FAQ slug, the wallet "Recargas pendientes" tab, `/preview/data`;
     fix the automation card text, the exchange-rate text and the cities
     confirmation; hide `/disputes` and `/lost-found` behind their flags.
   - Order: merge after the migration is applied, so the panel never shows a row
     whose key it no longer describes (harmless either way).
2. **PR 2 — "Salud del sistema"** (admin UI only, no migration): the read-only
   page of §9 and the filter that removes status keys from the editable list.
3. The **DECIDE** items go into PR 1 or PR 2 once Eduardo answers; none needs its
   own PR.

## Summary

- DELETE: 34 (6 flags, 24 `platform_config` rows including the automation
  threshold, zone `surge` label, `/preview/data`, wallet tab, CMS FAQ).
- CONNECT: 2 (menu entries `/disputes`, `/lost-found`).
- KEEP: 9 (`scheduled_rides_enabled`, `weather_surge_enabled`, `stripe_enabled`,
  `team_digest_preview_to`, `weather_surge_multiplier`,
  `exchange_rate_fallback_cup`, `cities.is_active`, zones page, manual exchange
  rate), several with a text or read-only change.
- DECIDE: 6 (TropiPay payment link, incident auto-close, experiments card,
  competitors entry, team digest, the unidentified translation keys).

Questions for Eduardo:
1. ¿El link de pago de TropiPay (`create-ride-payment-link`) sigue siendo un producto, o se borra junto con sus tres claves?
2. ¿Un incidente resuelto debe pasar solo a "Descartado" a las N horas, o se borra esa regla?
3. ¿Van a correr experimentos de precio? Si no, se quita la tarjeta "Experimentos".
4. ¿El observatorio de competidores está en uso? Si no, se esconde "Competidores" del menú.
5. ¿Sale el resumen diario del equipo (00656)? Si no, se quitan sus dos ajustes.
6. ¿Qué son las 11 claves de traducción de `platform_config` y quién las escribe? (no aparecen en el repo)

---

## Appendix A — production checks (read-only, to run before PR 1)

```sql
-- Keys present in production that this document does not classify (counters, translations).
SELECT key, jsonb_typeof(value) AS t, left(value::text, 60) AS sample, updated_at
FROM public.platform_config ORDER BY key;

-- Dead rows that PR 1 would delete: confirm they exist.
SELECT key FROM public.platform_config WHERE key IN (
 'cash_enabled','wallet_enabled','default_per_km_rate_cup','default_per_km_rate_trc','max_driver_rate_multiplier',
 'netopia_min_recharge_cup','netopia_max_recharge_cup','netopia_fee_usd','netopia_fee_type',
 'stripe_publishable_key','stripe_secret_key','stripe_webhook_secret','stripe_min_recharge_cup','stripe_max_recharge_cup','stripe_fee_usd','stripe_fee_type',
 'tropipay_min_recharge_cup','tropipay_max_recharge_cup','tropipay_webhook_secret','euplatesc_enabled',
 'auto_approve_redemptions_enabled','auto_approve_redemptions_max_trc','search_timeout_seconds','auto_approve_drivers_face_threshold');

SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.rides'::regclass AND tgname = 'rides_enforce_active_city';
SELECT jobname FROM cron.job WHERE command ILIKE '%auto_cancel_stale_searching_rides%';
SELECT type, count(*) FROM public.zones GROUP BY 1;
SELECT status, count(*) FROM public.wallet_recharge_requests GROUP BY 1;
SELECT slug FROM public.cms_content;
SELECT count(*) FROM public.competitor_quotes;  -- if the table exists
SELECT count(*) FROM public.pricing_experiments;
```

## Appendix B — SQL-only readers (latest defining migration)

Keys whose only readers are SQL functions, with the function and the migration
holding its last definition. All to confirm in production.

- `audit_log_*`, `cron_run_details_*`, `driver_heartbeat_retention_days`: `prune_*@00576`
- `cancel_rating_*`: `preview_cancellation_rating_impact@00486`, `recompute_user_rating@00372`
- `collusion_*`: `detect_collusion_reviews@00654`/`apply_collusion_sanction@00488` (00654 and 00673 patched the gate)
- `competitor_*` thresholds: `check_competitor_tracking_health@00589`, `prune_competitor_quotes@00589`
- `coupon_validate_*`: `_coupon_rate_limit_ok@00534`
- `db_*` thresholds: `evaluate_database_health@00577`, `sample_database_health@00690`
- `dead_driver_*`: `release_rides_from_dead_drivers@00542` (patched 00686), `_reclaim_released_ride@00686`
- `destination_manual_arrival_enabled`: `_destination_arrival_decision@00783`
- `dispatch_heartbeat_window_s`, `low_rating_rider_*`, `reoffer_cooldown_s`: `find_best_drivers`/`dispatch_ride@00524` (patched 00525, 00630, 00685, 00726)
- `driver_auto_restore_*`: `driver_heartbeat@00540` (patched 00686)
- `driver_cancel_*`, `driver_no_show_*`: `_driver_cancellation_assess@00726`
- `driver_keepalive_*`: `nudge_stale_drivers@00694`
- `driver_offline_notice_enabled`: `auto_offline_stale_drivers@00540`
- `exchange_rate_max_jump_pct`: `upsert_exchange_rate@00466`
- `missed_ride_auto_apology_*`: `grant_missed_ride_apologies@00681`
- `moto_deportiva_*`: 00679/00680
- `ops_workflow_alert_cooldown_hours`, `poi_sync_stale_alert_hours`: 00574 (00647, 00651 patched)
- `partner_places_discovery_radius_m`: `get_nearby_partner_places@00563`
- `reactivation_push_*`: `notify_offline_drivers_for_searching_rides@00524`, patched 00714 (`daily_cap`, `ignored_*`) and 00716
- `sms_*` thresholds: 00556, 00566, 00710, 00712, 00730
- `stuck_ride_*`: `check_stuck_active_rides@00538`, `notify_dead_driver_alert@00555` (patched 00646)
- `support_*`: 00628, 00674, 00681, 00683, 00688, 00738 (`support_help_keepalive_s` patched in 00738)
- `team_digest_preview_to`: `team_digest_recipients@00656`
- `tier_*_min_trips`: `recompute_user_level@00411`
- `velocity_max_*`: `check_topup_velocity@00464`

## Appendix C — production results (read-only, 2026-12-18)

Appendix A was run against production on 2026-12-18. What changes in the proposal:

- **Dead `platform_config` rows that exist (12 of 24):** `auto_approve_drivers_face_threshold`,
  `auto_approve_redemptions_enabled`, `auto_approve_redemptions_max_trc`, `cash_enabled`,
  `default_per_km_rate_cup`, `max_driver_rate_multiplier`, `netopia_fee_type`, `netopia_fee_usd`,
  `netopia_max_recharge_cup`, `netopia_min_recharge_cup`, `search_timeout_seconds`, `wallet_enabled`.
  None of the Stripe, TropiPay, `euplatesc_enabled` or `default_per_km_rate_trc` rows exist: PR 1 deletes
  only the `KNOWN_KEYS` entries and `admin.json` strings for those, and there is no stored Stripe or
  TropiPay secret to rotate.
- **`rides_enforce_active_city` exists** on `public.rides`: turning a city off does stop its rides (§3 stands).
- **No cron job** calls `auto_cancel_stale_searching_rides()`.
- **Zones:** 3 `operational`, 1 `surge` (the migration in PR 1 moves that one row).
- **`wallet_recharge_requests` is empty:** the "Recargas pendientes" tab can go.
- **`cms_content` slugs:** `faq`, `terms`, `privacy` (the `faq` row exists).
- **The competitor observatory was never deployed:** no table with "competitor" in its name exists, though
  the key `competitor_tracking_enabled` does. Question 4 has its answer: hide the menu entry and delete
  the key; the route shows nothing useful.
- **`pricing_experiments` has 0 rows.**
- **`team_digest_enabled` and `team_digest_preview_to` exist** (00656 is applied).
- **`feature_flags` has a `value` column, not `is_enabled`** (the query of appendix A must read `value`).
- **239 keys in total.** No translation-looking keys exist (question 6 is closed: nothing to do). The keys
  that look like "counters" are two alert stamps with unusual names, written by the ops workflow watchdog:
  `ops_workflow_alert_at:sync-osm-delta.yml (delta OSM diario)` and
  `ops_workflow_alert_at:sync-pois.yml (POI sync semanal)`; they belong in the health page (§9).
- **Two secrets are stored as `platform_config` rows:** `eltoque_api_token` and `openweather_api_key`. They
  are not settings and should not be in the editable list; moving them to Edge Function secrets is part
  of the open rotation task (migration 00516), not of this PR.

## Appendix D — PR 1 as implemented (2026-12-18, same branch)

Only the items that needed no decision. The open questions (TropiPay payment link and its keys,
incident auto-close, the Experiments card, the team digest keys) are untouched.

**Migration `00790_remove_settings_without_effect.sql`** (not applied), rehearsal in
`supabase/tests/00790/`:

- `feature_flags`: deletes the six flags of §1. `scheduled_rides_enabled` stays.
- `platform_config`: deletes the twelve rows Appendix C found in production. Every key was grepped
  again (`grep -w` across `apps/`, `packages/`, `supabase/functions/`, and the last SQL definition
  of each function) right before writing the migration:
  - the netopia four: only a comment in `create-netopia-payment-intent/index.ts:395` saying they are inert;
  - `search_timeout_seconds`: read only by `auto_cancel_stale_searching_rides()` (last body 00149),
    which no cron calls and which falls back to 120 s without the row. The function is **not** dropped;
  - the other eight: no reader outside the admin page this PR changes.
- **Kept, with its reason:** `competitor_tracking_enabled`. Section 8 / Appendix C proposed deleting
  it, but `supabase/functions/track-competitor-prices/index.ts:97-100` reads it with
  `configFlag(..., true)`: without the row, the observatory would count as **on** if it is ever
  deployed. The row stays (it is `false` in production); only the menu entry goes.
- `zones`: `type = 'surge'` → `'operational'` (one row in production). The enum value stays.
- `cms_content`: deletes slug `faq`.
- The Stripe, TropiPay (min/max/webhook secret), `euplatesc_enabled` and `default_per_km_rate_trc`
  rows do not exist in production, so the migration does not name them; the TropiPay client keys stay.

**Admin UI:** `FLAGS_WITHOUT_READERS` and its badge; the eight dead `KNOWN_KEYS` entries and their
`admin.json` strings, plus the seven orphan Stripe help strings; the face-score input of
`/settings/automation` (the rule now says it approves without comparing the selfie face); the
`surge` zone label; the `faq` page in `/content` (filtered to `terms` and `privacy`, so it is gone
before the migration too); the wallet "Recargas pendientes" tab (the page opens on the ledger);
`/preview/data`; the `/competitors` menu entry (the route stays, named in the header). Texts fixed:
the automation card, the manual exchange rate (re-prices fares and dollar-anchored wallets now, the
next sync every 15 minutes replaces it). New: the cities "Activo" switch asks first ("No se podrán
pedir viajes con recogida en …"). `/disputes` and `/lost-found` leave the menu while
`formal_disputes_enabled` / `lost_and_found_enabled` are off (routes stay reachable).

**Pending:** mapping the raw `city_not_active` error where rides are created. The trigger raises
it without a `DETAIL` code, and the screens that create rides (rider app, web `/book`)
would each need a translated message: not small, left for its own change.
