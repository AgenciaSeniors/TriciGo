# TG-141: consistent metrics across the admin panel

Date: 2026-12-15. Ticket: TG-141 (panel audit 2026-12-08, N11). Baseline: local `origin/master` at
`abe502b1b4aa`. Plan review: `cross-plan-tricigo`, areas `money,access` and `schema` for the proposed SQL.
This document proposes two deliveries. Claude decides on database work before implementation.

## Goal

An administrator can reconcile the same measure for the same dates and population across Funnel, Reports,
Launch Pulse, Earnings and Home. Every rate identifies its denominator. Notification history shows saved inbox
messages to the roles allowed to read them. The audit's 44, 35 and 244 are observations, never fixture targets.
The repository cannot reconstruct the audit's data, account filters or exact observation times.

## Evidence and current definitions

Paths below are relative to `apps/admin/src/` for UI, `packages/api/src/services/` for services and
`supabase/migrations/` for SQL. F, R, L, E, N and H mean `app/funnel/page.tsx`, `app/reports/page.tsx`,
`app/launch-pulse/page.tsx`, `app/earnings/page.tsx`, `app/notifications/page.tsx` and `app/page.tsx`.
PF is `components/panel/ProductFailuresSection.tsx`. A, P, Ls and Ns are `admin.service.ts`,
`panel-read.service.ts`, `launch-pulse.service.ts` and `notification.service.ts`. Numbers after these names
are source lines. SQL numbers in the tables resolve to the files and **last effective changes** below.
“Havana” includes the 00670 correction. “Now” is a snapshot with no date filter.

### SQL version map

Searching only for CREATE misses the body replacements. These are the latest versions in git. Deployment
state and live definitions require separate verification by the coordinator.

| Metric source | Body with the arithmetic | Last effective revision |
| --- | --- | --- |
| `panel_rides`, `panel_driver_profiles` | `00663_marketing_wider_view.sql:46-89` exposes status, fares, dispatch round, accepted/completed times and heartbeat. No customer test flag on the ride view. | `00668_operator_role_base.sql:187-233` patches the gates and staff classification. |
| `get_admin_dashboard_metrics` | `00479_admin_metrics_havana_tz.sql:29-76` originally fixed the day. | `00737_panel_home_counts.sql:13-30,57-142` replaces it after 00670. Vehicle queue is a second RPC, `ops_vehicles_to_review` in `00745_multi_vehicle_drivers.sql:1294-1316`. |
| `get_platform_earnings` | `00479_admin_metrics_havana_tz.sql:79-134`, admin only | `00670_cuba_kept_summer_time.sql:72,83-98`. Confirm the resulting body in `supabase/tests/00737/scaffold.sql:110-170`. |
| `get_rides_by_day`, `get_rides_by_service_type`, `get_rides_by_payment_method` | `00479_admin_metrics_havana_tz.sql:155-179,182-206,209-233` respectively | `00668_operator_role_base.sql:290-295` then `00670_cuba_kept_summer_time.sql:73-75,83-98`. |
| `get_peak_hours` | 00479:137-152, replaced by `00654_gate_panel_analytics_rpcs.sql:80-103` | 00668:298-299 then 00670:71,83-98 |
| `get_driver_utilization`, `get_top_drivers`, `get_admin_wallet_stats` | `00654_gate_panel_analytics_rpcs.sql:105-129`, `00352_gate_residual_data_rpcs.sql:76-102`, `00349_gate_sensitive_data_rpcs.sql:53-75` respectively | 00668:300-301,296-297,288-289 respectively. No date parameters. |
| `get_product_failures` | `00663_marketing_wider_view.sql:338-478` | 00668:302-303, still a rolling window |
| `admin_launch_pulse` | `00621_launch_pulse_and_driver_outreach.sql:99-274`. Its hourly input comes from `snapshot_driver_online_hours` in the same file at 26-95,443-447. | 00668:304-305 then 00670:64,83-98 |

`00642_marketing_role_permissions.sql:292-310` and 00668:283-305 extend selected RPCs to marketing and
then operator. 00654 and 00663 already contain marketing checks. Later lists such as
`00673_operator_support_and_moderation.sql:905-909` check permissions. They do not replace the arithmetic.

### Metric inventory

| Metric | Page and component | Service and source | Current scope, clock and denominator |
| --- | --- | --- | --- |
| Requests, quotes, dispatches | /funnel F:21-40,59-73 | Direct browser HEAD counts on `panel_rides`, no API service | All rows created since browser local time minus 30 dates, no upper bound. Independent subsets with `estimated_fare_cup > 0` and `dispatch_round > 0`. Counts rides, never sessions. |
| Accepted, completed and rates | /funnel F:74-99,126-132,166-178,230-257,269-275 | Same direct reads | Same creation cutoff. Accepted uses current accepted, driver_en_route, arrived_at_pickup, in_progress, arrived_at_destination or completed. Completed uses completed only. Canceled disappears. Each step divided by previous, also by first in table. A failed response can become zero. |
| Live activity and daily outcomes | / H:52-65,89-143 and /reports R:130-175,395-404 | H via `lib/dashboardMetrics.ts:9-14` (20 s shared with bell), R directly via A:209-250 → 00737:82-134 | All accounts including tests. Active = searching plus the five assigned active states above. Searching is a subset. Online = online flag and heartbeat within three minutes. Today = creation since Havana midnight, all statuses, with completed and canceled subsets on Home. |
| Queues and lists | / H:79,150-226,250-275 and /reports R:175-176 | A:237-250 → 00737:93-97,116-127 and 00745:1302-1312. `components/dashboard/waitingQueues.ts:24-49`. A:256-272,612-632 reads driver_profiles and rides. | Open incidents and tickets, pending businesses and POIs, under_review drivers, unfinished pending_verification separately. Vehicles on approved/suspended profiles, nonremoved, pending or needing plate review. Role-filtered links. Latest five under review and six rides by creation are previews. |
| Safety banners | / H, `components/dashboard/SosAlertBanner.tsx:17-22`, `StuckRideBanner.tsx:27-32` | Direct `hooks/useSosAlerts.ts:66,112-117,195-197`, `hooks/useStuckRideAlerts.ts:37-45,59` | Live list lengths of critical open SOS incidents and unresolved stuck ride alerts. Separate from all open incidents. |
| System health | /reports R:79-103,359-385 | Direct health-check HTTP result, panel_rides count error, panel_rides and panel_driver_profiles HEAD | API/DB availability. Active here includes only in_progress, driver_en_route, arrived_at_pickup. Online checks flag plus fresh heartbeat using client time. Both counts repeat the cards. |
| Daily rides and gross fares | /reports R:136,180-181,405-425 | A:2037-2042 → get_rides_by_day, 00479:169-177 | Exactly N Havana creation dates including today, zero-filled. All requests, current completed/canceled counts, sum of completed final_fare_cup. Tooltip shows total requests. No test exclusion. |
| Seven-day forecast | /reports R:32-42,183-216,428-490 | Local regression on that same daily series | At least two points. Fits every selected day including today, predicts seven nonnegative amounts, sums predictions, plots the actual series again. Date stepping uses browser local setters. |
| Service and payment shares | /reports R:137-138,221-225,499-540 | A:2047-2062 → get_rides_by_service_type and get_rides_by_payment_method, 00479:189-204,216-231 | Completed by **completion** since Havana today minus N, so N+1 dates. Each group count / sum of its group's dimension, plus gross final_fare_cup. |
| Peak hours | /reports R:139,219,551-579 | A:2067-2072 → get_peak_hours, 00654:93-101 | All creations since today minus N. Mean rides per Havana hour over dates **with** that hour populated, rounded to one decimal. Missing hours rendered as zero. |
| Utilization and wallet | /reports R:135,141,228,619-701 | A:2087-2092,688-700 → get_driver_utilization and get_admin_wallet_stats | Now. Approved profiles only, online flag alone. Busy has accepted, driver_en_route, arrived_at_pickup or in_progress, idle is other online. Widths / busy + idle + offline. Active account balance sum, requested redemption count and sum, formatted as TriciCoin. |
| Export and filters | /reports R:44-47,59-69,232-280,296-325,705-707 | Direct cities and panel_rides, PF:12,33-56,77-90 → P:543-546 | Two independent 7/30/90 choices, default 30. Only export filters city. Newest 1,000 creations, any date/state, Cuba display date, estimated CUP and final TRC. |
| Product diagnostics | /reports PF:94-126,147-196 | P:274-298,543-546 → get_product_failures, 00663:346-427,447-473 | Server now minus N days, not midnight. Excludes tests and two system accounts. Top 50 normalized missing places by distinct requests and riders, latest seen and imported queue rows. Latest registration outcomes per account/app by update, installs by last open and app/version/platform, failed payment counts and latest by reason on creation. |
| Push reach | /reports PF:26-28,131-145 | Same RPC, 00663:428-446 | Current device existence / distinct active customers by request creation, separately / driver profiles with heartbeat in rolling window. Same exclusions. Rounded integer percent. |
| Commission, balance and rate | /earnings E:44-65,127-167 and / H:135-143, /reports R:172-174 | A:713-731 → get_platform_earnings, 00479:86-132. Home and Reports use 00737:99-106. | Sum final snapshot commission_amount for completed rides by completed_at since Havana midnight, **today minus seven** (eight dates) or month start. Same daily sum on Home, null outside admins. Earnings prints TC. Current platform_revenue balance is a stock. Rate = platform_config commission_rate, default 0.15, rounded percent. |
| Top ten | /reports R:140,583-617 and /earnings E:48-53,67-107,176-201 | A:2077-2082 → get_top_drivers, 00352:87-100 | All time, currently approved profiles including zero rides, completed count, current rating_avg, sum final_fare_cup, descending gross then rides. R uses CUP, E uses TriciCoin and swallows ranking errors. |
| Weekly requests and outcomes | /launch-pulse L:129-167,182-231,351-419,531-607,769-837 | Ls:92-98 → admin_launch_pulse, 00621:107-151,214-224 | 4/8/12 Monday weeks (default 8), newest first. Cards use last complete week. Non-test customers by creation. Distinct requesting and completing riders, completed, open and three canceled buckets. Accepted then canceled = canceled with accepted_at **or** driver_id. Other cancellations split by ride_offers existence. No-driver share = both other buckets / requests. Segment shares / requests, width relative to busiest week. |
| Supply and changes | /launch-pulse L:38-65,235-274,419-441,608-644 | Same RPC, 00621:74-90,153-168 | Distinct non-test drivers with online beats per complete UTC hour, averaged over measured hours in Havana weeks, day 07 through 20 inclusive, night otherwise. Zero-driver hours / measured hours and distinct drivers seen. Missing measurements unavailable. Changes vs previous complete week are relative for counts/means and points for shares. |
| Registrations, approvals, consent, referrals | /launch-pulse L:278-335,645-675,837-857 | Same RPC, 00621:124-130,169-213 | Non-test users by creation, rider if currently no driver profile, coded if signup_code present, push if device exists now. Driver profiles by creation/approval, current opt-ins by opt-in time, referrals by creation/reward for non-test referees. Total signups appears as rider hint at L:651-656, rendered by `components/dashboard/KpiCard.tsx:201-202`. |
| Reach and current totals | /launch-pulse L:700-764 | Same RPC, 00621:250-271 | Non-test users with any user_devices row / all non-test users. Opt-ins / same users. Approved profiles with device / approved profiles of non-test users. Pending, under review and approved online flag counts, no heartbeat cutoff. |
| Inbox KPIs and sample | /notifications N:30-33,77-124,475-537 | Direct notifications reads | Since Havana midnight, exact count and separate unpaged type rows for distribution and distinct types. Unread is all dates. Latest 10 by created_at descending. A row cap can undercount types. |
| History and sending | /notifications N:62-75,175-193,201-245,461,540-559 | Ns:518-532 → notification_log with recipient embed. Ns:18-39,906-907,955-1002 for audience and results. | Newest 50 log rows, all dates, audience, sent_count and date. Group confirmation deduplicates user IDs with non-null tokens, filtered by role when selected. Send result uses batch sent/failed counts. Neither is an inbox count. |

### Time, chart layout and access

* 00479:19-21,44-45,86-89,144-148,162-175,189,216 converted server now to an
  `America/Havana` date and local midnight back to a timestamptz, or grouped converted timestamps.
  The six functions are the dashboard, earnings, peak, daily, service and payment RPCs above.
  00670:15-33,38-45,64-75,93,118-129 substitutes `public.cuba_tz()` even in dynamically rebuilt
  functions. Its mirror is `packages/utils/src/date.ts:7-29`. The Havana calendar stays on summer
  time (UTC−4) through the extension ending 2027-11-07 05:00Z. Stale tzdata would give UTC−5 in
  December 2026. The existing helpers select America/Santo_Domingo inside the exception and
  America/Havana otherwise. Never pin an offset or bypass that correction. The patch uses today's
  zone even for old rows. Use the zone at the relevant instant for new historical grouping.
* All three vertical plots are inline in ReportsPage. The outer flex rows at R:408,437,554 already
  have `h-40`, `h-40`, `h-32`. With `items-end`, the `flex-1 group relative` children at
  R:412,441,563 do not stretch vertically. Their auto height provides no definite basis for the
  empty inner bars' percentage heights at R:417,451,568. Even the 2% floor collapses. The horizontal
  breakdowns use widths and have a different layout.
* The repeated KPIs are Home's live rides, requests today, online drivers, commission and two queues
  on Reports, plus the two health counters there. The same top ten is on Reports and Earnings.
  Only Reports has a forecast in this checkout. Its historical portion duplicates the trend.
* `00040_notification_center.sql:10-41` defines id UUID PK, user_id UUID referencing auth.users,
  type/title/body text, nullable data JSONB, read boolean default false, created_at timestamptz
  default now, with indexes by user/read/date and date. Type constraints change, e.g.
  `00532_partner_places_schema.sql:195-196`. SELECT allows the owner or is_admin().
  `00592_is_admin_anon_safe.sql:33-46` means admin and super_admin read all. Operator and marketing
  have only their own rows. An anonymous caller has neither condition. `00022_push_notification_triggers.sql:24-25`
  and `00673_operator_support_and_moderation.sql:793-801` give operators history access on
  **notification_log only** alongside admins. `packages/utils/src/adminPanelAccess.ts:20-46,55-80,135-148,181-184,210-228`
  allows operators on Notifications with push.one, excludes marketing from that route, restricts
  push.broadcast to admins and excludes operators from Funnel. The two writes in
  `supabase/functions/send-push/index.ts:371-384,441,586` represent different things. A saved
  message does not prove receipt on a phone.

## Design and acceptance

### Shared definitions

1. **Dates.** Put the period contract in `packages/api/src/services/panel-metrics.service.ts`, exported
   through `packages/api/src/index.ts`. One selection, one as-of instant, one pair of ISO bounds.
   7/30/90 means N Havana dates including today, default 30. Start at midnight on today minus
   N−1 calendar dates, end exclusive at tomorrow's midnight. Also offer last complete Monday to
   Monday on Funnel to match Pulse. Use `serverNowMs()` (`packages/api/src/serverClock.ts:27-44`),
   `utcIsoToHavanaLocal` and `havanaDayRangeUtc` (`packages/utils/src/date.ts:311-329,389-395`).
   Advance calendar labels, resolve each boundary separately, use `gte` and `lt`. Avoid local
   setters and elapsed 24-hour arithmetic. Prefer server-returned bounds for RPC results. On a
   midnight mismatch refresh the whole selection. Keep date-only labels stable. Ignore stale
   responses, reset errors on retry and distinguish unavailable data from a measured zero.
2. **Ride populations.** Keep 00737's operational scope including tests so Home matches its linked
   lists. Use the same scope for Reports, its CSV and the default Funnel. Preserve Pulse's non-test
   growth series. Provide a clearly labelled non-test comparison on Funnel for the last complete
   week. Calculate both scopes with the same server aggregation, applying the population filter
   before grouping. A scope and the date field are part of the label. Never silently compare a
   growth week with an operational rolling total. Keep Pulse growth queue counts explicitly scoped.
3. **Requests and outcomes.** A request is one ride by created_at. Completed and canceled requests
   are current status subsets of this cohort. Quotes and dispatches use positive estimate and
   positive dispatch round respectively. For each displayed conversion use a subset of its actual
   denominator. Show quotes and dispatches as shares of requests. Do not assume the flags imply
   one another.
4. **Acceptance.** Step 4 counts distinct rides with accepted_at in the selected interval regardless
   of status or creation time. Step 5 is the subset of those rides now completed, labelled as such.
   Show canceled after acceptance and still open alongside it. Both the table and graphic use
   completed among accepted / accepted. Zero denominator yields no rate. Omit the step 3 to 4 rate
   and acceptance / requests when cohorts cross midnight. Keep the created cohort's completed
   count separate. In Pulse retain the weekly request outcome partition by creation, use recorded
   acceptance instead of the driver_id shortcut, and show the separate weekly acceptance cohort
   and completed subset from the same source as Funnel, including in CSV. Compare like fields.
5. **Amounts.** Gross fares = sum of final_fare_cup on completed requests by creation date across
   daily, service and payment series. Shares divide group counts by all completed requests, including
   unknown categories. Peak = mean requests by Havana creation hour across N dates including zero
   dates. Platform commission = final snapshot commission on completed rides by completed_at.
   Use 00737's commission_today for both Home and Earnings today, with the same role gate and cache.
   Keep month to date and the configured rate from get_platform_earnings. The weekly card keeps the value
   get_platform_earnings returns today, which starts at Havana today minus seven (eight dates including
   today, 00479:88), and is labelled with its real start, "Desde el {{date}}", never as seven days or a week. Platform balance and wallet statistics remain separate
   snapshots. Display monetary values with `formatCUP` (`packages/utils/src/currency.ts:4-9,129-132`),
   whole pesos, once, no conversion or division by 100. Never infer driver net or collected commission
   from gross fares. Top ten = existing all-time approved-driver ranking, explicitly labelled, one
   owner in Earnings. Keep rating and completed count.
6. **Present state.** Keep 00737 as the sole source for operational online, active and queue counts.
   Pulse's live online tile should read online_with_signal from the shared dashboard service and
   identify its all-profile scope. Preserve measured hourly averages as a distinct series. Label
   utilization as approved profiles by availability flag and ride state, omit its conflicting total
   online footer. Keep Pulse's weekly signup, consent, referral and measured-hour definitions above.
7. **Push.** One shared selector in `launch-pulse.service.ts` takes Pulse.now. Return numerator,
   denominator and nullable percentage for all non-test users and for approved non-test drivers
   using the two current device-existence fractions above. Share rendering and rounding on both
   pages. Reports requests `getPulse(1)` once for this snapshot. Pulse uses its existing payload.
   Label as current device registration, independent of period. Never sum devices, require opt-in,
   infer delivery or substitute signup counts. Retain period-specific registration outcomes in PF.
8. **Inbox.** One saved notifications row per recipient is one history item. Count today's rows
   and types with the same bounds, unread across dates. Keep a separately named manual send log
   for admins and operators. No global inbox request until role is ready and push.broadcast is
   granted. No new policy, permission, token read or privileged client.

### Files, changes and regression coverage

All paths use the inventory prefixes. Test names below are proposed under
`packages/api/src/services/__tests__/` and `apps/admin/src/screens/__tests__/`.

| N11 | Implementation and observable acceptance | Red test on the baseline |
| --- | --- | --- |
| 1 | F, L, panel-metrics.service.ts and launch-pulse.service.ts. Replace five page queries with one typed funnel result. Render the same counts and rates twice from one model. Distinguish the acceptance cohort from the creation breakdown in Pulse. | `panel-metrics.test.ts`, `panelMetrics.screen.test.tsx`. A completed and a canceled accepted ride give 2 accepted, 1 completed, 50% in both funnel views. Check the matching Pulse week. |
| 2 | F and new `components/panel/MetricPeriod.tsx`. Accessible period choices, inclusive date labels and Cuba time. Replace stale session/search keys, fixed badge, description and empty copy. A zero first step alone cannot suppress later acceptances. | Same files. Switch 30 to 7, resolve 30 last, assert bounds, selected control, retry, no session copy or stale counts. |
| 3 | R and new `components/panel/ReportBars.tsx`. Reuse one vertical layout. Give each intermediate wrapper full height and bottom alignment with flex. Scale positive values against the plot maximum. True zero stays at zero. Preserve tooltip, accessible value and hour labels. | `reportsMetrics.screen.test.tsx` checks all three actual wrapper/bar pairs and zero cases. Browser measurement below. |
| 4 | R, PF, MetricPeriod, panel-metrics.service.ts, P. Remove cities fetch, state and filter. One parent selection drives all period data, PF and export. Keep PF's request guard. Remove copied Home grid, its RPC fetch and both health counts, keep availability checks. Move ranking ownership to E. Show actuals once and exactly seven future bars with total in the forecast. Separate snapshots visually. | `reportsMetrics.screen.test.tsx`, update `panelHome.screen.test.tsx:307-322` to assert absence, keep Home/role checks. Verify one selector, all request parameters, no city read, no duplicate cards or actual dates, export bounds and stale-response handling. |
| 5 | R, L, PF, Ls and new `components/panel/PushReach.tsx`. Replace active-period fractions with shared current fractions. Isolate failure from the rest of Reports. | `launch-pulse.test.ts` and reports screen. Supply incompatible active fractions, 3/10 users and 1/4 approved in Pulse. Both pages show 30% and 25%, fractions and same precision. Test 0/0 unavailable. |
| 6 | E, A and R. Use shared daily commission, the "Desde el {{date}}" label with the real start (today minus seven), range and CUP units. Show top ten once, with lifetime label, PersonCell, rating and gross CUP. Surface failure independently from empty results. | `admin.test.ts`, `earningsMetrics.screen.test.tsx`. Home and E both show 235 CUP. Distinct gross, balance, month, seven-day and legacy eight-date values catch swaps. Assert period text, unit, link and ranking failure. |
| 7 | L:645-659. Move latest.signups into a sibling total KPI. Keep rider_signups and driver_signups independent. Use the same completed week as the other tiles. | `panelMetrics.screen.test.tsx`. Supply 244 total, 201 riders and 31 new profiles plus different current-week values. Assert total once as its own labelled value outside the rider tile. |
| 8 | N and Ns. Replace latest-ten sample with paginated inbox history. Select id, user_id, type, title, body, read, created_at only. Use a projected AppNotification type, newest first then id, exact total, controlled page and size. Keep getNotificationHistory as a distinct send log. Refresh authorized views after success. | `notification.test.ts`, `notificationHistory.screen.test.tsx`. Seed different log and inbox titles, more than ten saved rows, tied dates and two pages. Assert order, range, refresh, error, retry, empty and role matrix. |

For 4, constrain the existing CSV to the same created cohort, order by creation and id, use final CUP with
a localized header and preserve numeric cells. Page through the result or disclose truncation before download.
Keep the trend on actual days. Fit the forecast once in the service over the selected series using R:32-42,185-208,
advance Havana date labels and exclude historical bars from the forecast plot. Distinguish an empty series from
an all-zero series. Never calculate a forecast from a failed response.

For 8, page today's type projection in stable order through the exact total. Reject missing counts, partial
or failed pages as unavailable. Keep `notification_log` recipient rendering for personal sends and the existing
confirmation flow. For inbox recipients use `components/data/PersonCell.tsx:21-37` with a batched, role-allowed
public users lookup by IDs on the current page and its fallback. The inbox FK is to auth.users, so the log's
public users embed cannot be copied. Clear inbox state on role change and ignore late reads. No send changes.

**Copy.** Edit `packages/i18n/src/locales/es/admin.json`, `packages/i18n/src/locales/en/admin.json` and
`packages/i18n/src/locales/pt/admin.json` together. Cover funnel steps including quoted and dispatched,
scope, period and chart accessibility, errors, forecast, current reach, lifetime ranking, signups, history,
export and empty states. See Spanish lines 1165-1189 and 2999 for stale copy. Use neutral Cuban tú, for
example “Elige el período”, “Aceptadas en el período”, “Completadas de las aceptadas”, “Últimos 7 días”,
“Facturación histórica en CUP”, “Registros totales”, “Historial de notificaciones” and “Envíos del panel”.
No dash or standalone hyphen as punctuation. Use a localized unavailable label. Check rendered English and
Portuguese without relying on Spanish defaults.

## Risks and database decision

**Recommend a database change for full reconciliation.** No migration is part of this plan file. The latest
versions and intervening patches for each affected RPC are in the SQL map. Do not edit those migrations.

| Decision for Claude | Recommended implementation | Alternative without a migration and its limits |
| --- | --- | --- |
| Acceptance history and weekly parity | One internal aggregate over explicit bounds and population, consumed by a gated funnel read and admin_launch_pulse (00621:131-151 → 00670:64,93). Count each ride once in a window. Use accepted_at first. For redispatch, include earlier proven acceptance times only after verifying retained accepted offers and response timestamps for all paths. Apply the same evidence to the weekly canceled buckets. | Exact HEAD counts on panel_rides with accepted_at bounds and no status predicate for step 4, plus the same bounds and completed status for step 5. Works for ordinary canceled rides. Cannot guarantee “ever”, exclude test customers from this view alone or derive Pulse acceptance totals from its existing buckets. Label as recorded acceptances and mark the missing comparison unavailable. |
| Reports grouping | Use one period aggregate for daily, service, payment and hour buckets on the same creation rows. Replace the four calls in R, leaving legacy contracts intact. Use the same calendar bounds helper for get_product_failures (00663:348-349 → 00668:302-303). | Existing daily RPC takes N. N−1 for service, payment and peak fixes only the extra day. It leaves completion vs creation and missing zero hours. A bounded, fully paged panel_rides projection can group those rows in the service, at extra traffic and snapshot drift. PF still needs an explicit rolling-window caption. |
| Earnings week | Add a versioned admin-only seven-date read using the same final snapshot predicate as get_platform_earnings (00479:86-128 → 00670:72,93). Return effective bounds. Preserve existing callers and old field semantics. | Show the actual range “Desde el {{date}}” beginning seven dates before today, including today. Never label that value as seven days or a Monday week. No reliable subtraction from the existing aggregates. |
| Push, inbox, cards, charts and ranking | Reuse existing reads with the gates above. | Fully achievable without SQL. A selectable ranking would require period-aware aggregation before LIMIT in get_top_drivers (00352:76-102 → 00668:296-297). Lifetime scope avoids this change. |

* **Why the acceptance exception matters.** `00753_redispatch_on_driver_cancel.sql:4-5,68-99` clears
  accepted_at and driver_id and preserves the accepted offer. `00660_stuck_ride_support.sql:495-508`
  also clears the assignment. `00628_support_assisted_matching.sql:1102-1112` illustrates both
  timestamps being written. A later acceptance can overwrite the ride timestamp. Test an earlier
  in-range acceptance followed by one outside and two inside the same window. Use existence or distinct
  ride IDs, never count joined offers. Do not guess from driver_id, cancellation time or dispatch_round.
  Without durable evidence full historical recovery remains an open question.
* **Rollout.** If approved, Claude assigns the migration number after collision checks. Start any
  replacement from the verified live body, preserve gates, use a fixed search_path, schema-qualified
  references, explicit grants and no anon execution. Keep internal helpers private. Rehearse twice
  under `supabase/tests/<assigned number>/` from `supabase/tests/_template/`. Verify allowed and
  denied roles and old client compatibility. A missing RPC (PGRST202) or absent new fields must show
  an explicit limited or unavailable state. Never fall back to a fabricated zero or an unlabelled
  different cohort. Avoid a request per day, week or recipient. No money, ride state or access writes.
* **Wallet isolation.** `00273_remove_driver_cashout.sql:31,51-69` drops wallet_redemptions,
  yet 00349:68-73 reads it and `00438_round8_ride_delivery_insurance_sos.sql:36-37` references it.
  Git alone cannot establish its deployed state. R:132-155 puts wallet reads in the same Promise.all
  as charts. Isolate snapshot errors so a rejected wallet read leaves working plots visible. Test
  that failure separately from the CSS case. Do not recreate a table for this task.
* **TG-146.** The following overlaps come from local remote-tracking diffs. Check for newer heads
  before integration. Do not edit shared controls or fork pagination.
  * #1527, `origin/claude/tg146a-panel-tables` at `5168aa342`, changes L:469,838,856-857,884
    (period wrapping and weekly table width), A, `__tests__/admin.test.ts` and all three admin
    locale files. Preserve the responsive table and wrapping. See also
    `docs/superpowers/plans/2026-12-14-tg145a-panel-people.md:88-90`.
  * #1534, `origin/claude/tg146b-server-paging` at `1152a75b1`, contains overlapping work from A
    and additionally changes P near line 299, A, the three locales and
    `screens/__tests__/panelHome.screen.test.tsx:9,40,99,253-262` (paging fixtures).
    Keep its GET filtering and paging fixtures when replacing the Reports assertions at 307-322.
    Neither local diff directly edits N or E.
  * E:26,186 and N:14,524,545 consume `components/data/DataTable.tsx:81-87,406-407`.
    Use the integrated `components/data/DataTablePagination.tsx:7-34` contract for total, row
    count, page sizes and loading. Review #1534's `hooks/usePanelList.ts` for reuse. #1527 also
    changes `components/data/FilterBar.tsx`. None of these pages directly imports it today.

## Implementation order and tests

**Part A first, metrics (1 through 7).** Lock the period and cohort tests, confirm the database decision,
then implement the approved aggregate and rehearsal if needed. Wire Funnel and Pulse comparison together.
Fix the three plots and controls, CSV and diagnostics. Consolidate reach, live counts and signup cards.
Finish Earnings and remove duplicate sections only after their owners are covered. Translate and test each
step. **Part B second, history (8).** This can be reviewed and rolled back independently of SQL. Land the
projected inbox service and permission tests first, then the table, statistics, log distinction and copy.
Use the TG-146 pagination API available at that point.

* Start each regression against `origin/master` with only the tests present. Record the failing assertion
  and rerun after the change. Exercise existing public methods or page entry points. An import error from a
  proposed module is insufficient. For new helpers pair unit coverage with a failing observable contract.
* Service fixtures must inspect actual request parameters. For a direct read, apply the received
  predicates to fixture rows and answer HEAD with the resulting exact count. For the aggregate RPC,
  assert the bounds and population sent, feed its returned cohort counts to the real service and
  assert both ratios and error handling. Keep the row-level proof in the SQL rehearsal.
  At 2026-12-15 04:00Z Havana has just started
  Dec 15. Seven dates span [2026-12-09 04:00Z, 2026-12-16 04:00Z). Test one millisecond before, exactly
  at each edge and the last included millisecond. Repeat in January 2026 with 05:00Z midnight, on a
  non-Havana host and across month/year rollover. A ride created before the start but accepted at the
  start counts at step 4. One created inside but accepted at the end does not. Include canceled before
  acceptance, canceled after acceptance, open, completed, driver_id alone and duplicate offers.
* No SQL rehearsal: this PR has no migration (coordinator decision 1), so the server-side variant and its
  rehearsal are rejected alternatives. Earnings acceptance for the approved solution: on 2026-12-15 the card
  shows the value get_platform_earnings returns, unchanged, whose window includes 08/12 (eight dates,
  00479:88), labelled "Desde el 08/12", and never presented as seven days or a week. No test excludes the
  eighth date.
* Render real pages with `@tricigo/screen-test`, installFakeSupabase, backend.onPath, renderScreen,
  press and waitFor following `panelHome.screen.test.tsx:9-10,56-80`. Inspect request bodies, filters,
  HEAD counts and DOM. Stub health and channels locally. Test admin, super_admin, operator, marketing
  and unresolved role. Operator keeps the personal send log and never requests global inbox rows.
  Preserve `panelPeople.screen.test.tsx:112-115,132-133`, `panelLabels.screen.test.tsx:128-129,159-160,211,228`
  and `massSends.screen.test.tsx:332` coverage. Adapt fixtures to changed endpoints.
* jsdom cannot validate layout. In an isolated browser with fixture data and compiled styles at 360 and
  1280 px, measure each plot's positive bars with getBoundingClientRect after transitions. Require height
  above zero, maximum within its plot, smaller values shorter and true zero empty. Check seven future
  labels, keyboard operation and no clipping. Capture before and after. Do not use live services.

## Verification commands for the reviewer

From the repository root in PowerShell. These paths exist on the baseline. The first check fails if a key
source assumption changes. The focused suites below are for the coordinator outside a read-only review sandbox.

```powershell
node -e "const fs=require('fs'),check=require('node:assert/strict'); for(const [f,s] of [['supabase/migrations/00663_marketing_wider_view.sql','r.accepted_at'],['supabase/migrations/00670_cuba_kept_summer_time.sql','public.get_platform_earnings()'],['supabase/migrations/00753_redispatch_on_driver_cancel.sql','accepted_at=NULL'],['supabase/migrations/00040_notification_center.sql','user_id = auth.uid() OR is_admin()']]) check.ok(fs.readFileSync(f,'utf8').includes(s),f); console.log('4 source checks passed')"
rg -n 'accepted_at|created_at|status|sessions|rate =' apps/admin/src/app/funnel/page.tsx
rg -n 'items-end|height:|selectedCity|period|ProductFailuresSection|getTopDrivers' apps/admin/src/app/reports/page.tsx
rg -n 'PERIODS|pushReach|getProductFailures' apps/admin/src/components/panel/ProductFailuresSection.tsx
rg -n 'getPulse|signups|users_with_push|drivers_approved_with_push' apps/admin/src/app/launch-pulse/page.tsx
rg -n 'getNotificationHistory|notification_log|notifications|canBroadcast' apps/admin/src/app/notifications/page.tsx packages/api/src/services/notification.service.ts
rg -in '(get_admin_dashboard_metrics|get_platform_earnings|get_rides_by_day|get_rides_by_service_type|get_rides_by_payment_method|get_peak_hours|get_top_drivers|get_admin_wallet_stats|get_driver_utilization|get_product_failures|admin_launch_pulse)\(' supabase/migrations | Sort-Object
rg -n 'notification_select|notification_log_select_operator|FUNCTION public.is_admin\(' supabase/migrations
rg -n 'cubaTimeZone|havanaDayRangeUtc|utcIsoToHavanaLocal' packages/utils/src/date.ts
git diff --name-only origin/master...origin/claude/tg146a-panel-tables -- apps/admin/src packages/api/src/services packages/i18n/src/locales
git diff --name-only origin/master...origin/claude/tg146b-server-paging -- apps/admin/src packages/api/src/services packages/i18n/src/locales
Push-Location packages/api
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/launch-pulse.test.ts src/services/__tests__/panel-read.test.ts src/services/__tests__/admin.test.ts src/services/__tests__/notification.test.ts
Pop-Location
Push-Location apps/admin
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelHome.screen.test.tsx src/screens/__tests__/panelLabels.screen.test.tsx src/screens/__tests__/panelPeople.screen.test.tsx src/screens/__tests__/massSends.screen.test.tsx
Pop-Location
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node scripts/check-i18n-parity.mjs
```

After implementation, also run the new files from the same package directories.

```powershell
Push-Location packages/api
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/panel-metrics.test.ts
Pop-Location
Push-Location apps/admin
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelMetrics.screen.test.tsx src/screens/__tests__/reportsMetrics.screen.test.tsx src/screens/__tests__/earningsMetrics.screen.test.tsx src/screens/__tests__/notificationHistory.screen.test.tsx
Pop-Location
```

## Open questions and plan review

* Does Claude approve the server work for true acceptance history, identical report windows and seven
  commission dates? Which migration number is reserved? Can retained events prove every acceptance
  after reassignment, and from what date? If coverage starts later, show the coverage date.
* Which week, population and field produced the audit's 35? Compare the underlying dates and scope before
  treating that number as a target.
* Proposed work id `tg141-plan`. Cross-model review pending with the coordinator. Record each verdict,
  findings and resolution here before implementation.

## Coordinator decisions (2026-12-15)

1. **No migration in this PR.** Take every "Alternative without a migration" in the risks table,
   with honest labels. Acceptance history: exact HEAD counts on `panel_rides` with `accepted_at`
   bounds, labeled as recorded acceptances; the comparison it cannot prove is shown as unavailable.
   Earnings: the existing value, labelled with its real start "Desde el {{date}}" = Havana today minus
   seven (eight dates including today, as 00479:88 computes it). No test or contract asks for seven dates
   on that card, and it is never called a week (plan review B1).
   Ranking: lifetime scope, labeled as such.
2. **Reports grouping in the service.** Daily, service, payment and hour buckets come from one bounded,
   fully paged `panel_rides` projection over the same creation-date window, with zero-filled hours.
   Cap it at 5,000 rows; above the cap the section shows the limited state with the cap, never a
   partial total presented as complete. Production has about 600 rides today. `get_product_failures`
   keeps its rolling window with an explicit caption.
3. **The audit's 35** is not a target. Record in the evidence which window, population and field each
   card uses; do not tune numbers to match it.
4. **Wallet isolation** as proposed: a failing wallet read never hides working charts.
5. **TG-146.** #1527 is merged; #1534 (server paging) merges before this implementation starts. Build
   on master after it and reuse `usePanelList` and `DataTablePagination`; do not fork paging.
6. Server aggregates for full acceptance history stay out of scope; if wanted later, they get their
   own task and migration.
7. **Havana day bounds (plan review B2).** `havanaMidnightOf` in `packages/utils/src/date.ts` takes the
   offset observed at 12:00 UTC and applies it at midnight, which is wrong on the dates the clock changes
   (Cuba changes at local midnight: 00:00 is skipped in March and repeated in November). Fix the helper in
   this PR, keeping `cubaTimeZone`: find the first UTC instant whose Havana calendar date is the requested
   date, checking the offset at the candidate instant itself. Add tests for a skipped midnight (8 March
   2026 starts at 05:00Z, so 04:00Z still belongs to 7 March) and a repeated one (7 November 2027: a ride at
   04:30Z, local 00:30 on 7 November, is inside the day), plus an ordinary date in each offset. Every new
   period filter and the existing callers of `havanaDayRangeUtc` get the fix.

## Plan review record

- Round 1 (`tg141-plan`): BLOQUEADO. B1: Earnings asked for seven dates from an RPC that sums eight. B2: the
  Havana day-bounds helper is wrong on clock-change dates. Both fixed in commit 7edc34e9e.
- Round 2: B2 CORRIGIDO. B1 NAO_CORRIGIDO: a test bullet still excluded the eighth date. Fixed here: that
  bullet belonged to the rejected migration variant and now requires the eight-date window labelled
  "Desde el 08/12". The two plan-review rounds are used up; the code review of the implementation PR must
  confirm that no test or text asks for seven dates on that card.

