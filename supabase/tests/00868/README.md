# Scheduled ride repricing rehearsal (TG-90)

The coordinator confirmed these live input bodies on 2026-12-26. No production connection was made here.

| Function | Before | After |
| --- | --- | --- |
| activate_scheduled_rides() | 0ff79fd76f372e4e333cf8e3e665368d | 34a8965310a0ff6a2c7648691b50935a |
| admin_offer_ride_to_driver(uuid,uuid) | b4bbf3542f67842243038b95672f381f | 16cd2952dee26b016d22993b2a5104ca |
| admin_assign_ride_to_driver(uuid,uuid,text) | 350bdb450f679d0a55b9d0fd172f6e6d | 2b1508374c18d77b927ffcc4c2c0aaaf |
| cancel_ride(uuid,text) | 8556a6474d9be344070b1ef4df06022d | 6ae1d33742d68692beb1b41468181be6 |
| notify_scheduled_ride_riders() | 5bea9cbe662d1c7094ffdd5b3469e364 | e53325cef489c4ead5d1500133856464 |
| tg_rides_validate_promo_discount() | 8c459d806f7778f67a785d77b0e717ac | 449441751d7953e869b771ca0129d334 |

Unchanged dependencies, fenced by 00868:

| Function | md5 |
| --- | --- |
| cancel_scheduled_ride(uuid,text) | b7c07ec7d0f518f9f37a6a85b6ce3117 |
| cancel_ride(uuid,text,ride_status,uuid,timestamptz) | 030ef9f5781c0c30399208c26f76f055 |
| recalc_ride_estimate_with_waypoints | 6aeb8724195c124f266c974b3767acf5 |
| _write_ride_estimate_snapshot | d5eb8d429faa46ab620fbfc082116a9a |
| get_weather_surge | f34b488d5a039c39c77c12aaefb212ed |

Forecast rollover and pending notices (PR 2178 follow-up): the 00867 table update/delete trigger
archives the old effective multiplier with its last possible service time, capped by the 12-hour
freshness deadline. Booking accepts only a matching slot/value served within 60 minutes, or the
current value. A minute cron prunes expired rows even if synchronization stops. No Edge Function or
client contract changes; history is server-only. Quotes without an audit row keep the old fallback.
Disabling weather preserves the last eligible values; a refresh while disabled cannot authorize
a multiplier that the reader never exposed. The forecast rehearsal covers both cases.

A served multiplier authenticates weather, not the client amount. A client can already pair the
current multiplier with a fare that omits it. Recent values go through that identical normalization
and the existing scheduled-band and route-zone floors. Compared with using that same verified
multiplier while current, history permits neither a smaller fare nor an unserved multiplier.
FH8 compares that attempted underpayment in both paths and checks both floors.
This change does not claim to recompute the device's entire route tariff in SQL.

An app installed before 00867 quotes a scheduled ride with the weather of that moment, so its price
already has that rain. 00867 keeps for an hour what `get_weather_surge()` served, in `weather_surge_history`
(a trigger before each write of its four settings, plus rain declared by hand that ran out by itself), and
booking accepts that value too, for any hour. CW1-CW9 book, reprice and charge it once. A ride booked before
00868 gets its quote row from the migration, with its own multiplier (CW0).

FH1-FH10 cover rollover booking, the real snapshot/completion/510 CUP commission on 3400 CUP,
forged and expired values, retention, server-only access and binding to the forecast hour.
NM1-NM6 use the real support vehicle-change body, check current inbox and actual push contents,
refresh a queued retry, suppress equal/subthreshold differences and preserve free cancellation.
Price notices lock rides before quotes, as repricing does. The push loop only enqueues price notices
refreshed in that same transaction; a skipped or failed refresh cannot send an old price.

Run from the repository root against a disposable cluster:

```sh
bash supabase/tests/00868/run.sh none
bash supabase/tests/00868/run.sh supabase/migrations/00868_scheduled_ride_reprice.sql
```

The runner applies twice, rejects a mutation of each of the eleven guarded bodies, and runs the behavior suite again with a CRLF copy. tests.sql exercises weather plus FX, snapshot parity and real completion, stops, the real partner discount, prepaid company rejection and charging, support-before-open idempotence, both notice directions and exact thresholds, forged cancellation reasons, the strict cancellation overload and pickup ending the exemption. Dispatch is a boundary probe that writes a real offer through the real push trigger; driver selection itself is unchanged and is not tested here.

The base is 00816's real payment and pricing scaffold, with that migration applied. Input bodies are reconstructed from repository migrations by build-fixtures.mjs, which checks confirmed input md5 values and computes the output hashes. The scaffold executes the original relevant SQL patches before 00868 checks those inputs again. The rehearsal then applies the real 00821 and 00867. The real 00795 waypoint body, 00775 weather reader, prepaid gate and company completion body are used. No external service is contacted.

## Review regressions after 309d375a8

The promotion fixture reconstructs the 00674 body with the exact seat-cap change of 00861.
The scaffold verifies its live input md5, `8c459d806f7778f67a785d77b0e717ac`, and 10,020 characters.
00868 patches it in place, preserving an accepted promotion use only for the matching ride's reprice;
percentage and fixed amounts still follow the new fare. The booked partner survives offer expiry. During repricing, all three discounts and their caps use
`pre_waypoints_total`, excluding stops and rider raises. Seven stop regressions cover percentage,
partner, shared and fixed discounts, a far stop, real rain and a rider raise, including real completion.
The real 00658 cancellation rollback returns both the use and its phone claim. Source attachment
uses the real 00665/00674 triggers; phone identity storage and the source lookups are isolated probes.
No phone identity algorithm or source-selection eligibility is tested here.

New SQL regressions cover percentage/fixed coupons becoming expired, inactive or first-ride-ineligible
between booking and opening, typed/signup/apology origins, clear weather and rain, fixed-discount
capping, an unaccepted coupon and a flag for a different ride. Apology coupons are never first-ride-only
(00674). They also cover an expired partner offer, the separate stop ceiling, the real 00813 bay helper,
an above-ceiling bay fare, insufficient driver funds, a simulated assignment race, and suppressed or
withdrawn support writes. Failed support actions roll back the price, snapshot and repriced marker;
opening later still uses that later weather. Eleven negative md5 tests, reapplication and CRLF remain.
<!-- created-body-hashes -->
| Created function | md5 |
| --- | --- |
| tg_rides_scheduled_price_guard() | 650300923a1cd9bcdbb8d59f0c74d9a2 |
| tg_rides_scheduled_quote() | d469928b47a3f152d7e1b199fb623530 |
| _scheduled_price_cancel_free(public.rides) | b09d478562260d67f487620031a99af3 |
| _reprice_scheduled_ride(uuid) | 94ddf5af83434b0bfb9c5621729b428f |
| _scheduled_reprice_failed(uuid,text) | 6dc8306b6ffb19be91a38d35be8105d1 |
| _notify_scheduled_price_changes() | aebdbc42a03972132780c873036a1b6d |
<!-- /created-body-hashes -->

The revised `_reprice_scheduled_ride(uuid)` body is `94ddf5af83434b0bfb9c5621729b428f`.
These additions require the coordinator's PostgreSQL 16 run; no SQL was executed in this sandbox.

## No-stop marker regressions after 18209ad0d

The discount base is temporary when a ride originally has a NULL `pre_waypoints_total` and no stops.
Restore that marker after the final discount update and snapshot rewrite; keep the new base if stops
exist or the field was already populated. The original NULL allows a later service change and 00795's
first in-trip stop to use the current fare and booked distance. Existing stop/discount cases remain.

The fixture generator and scaffold check the real 00861 service-change bodies:
`_ride_service_change_error` = `bafc6bf3b97e9611391aff9f3d64055f`,
`_apply_ride_service_change` = `1f55ede644cc7283d130186e226957bd`.
The new tests run those bodies for fare increases and decreases, with and without a coupon, then add
the first stop and charge through real completion. Separate transactions exercise 00795's first stop
during the trip, checking booked distance, vehicle minutes and unchanged coupon discounts.
The coordinator must execute these new SQL cases; no PostgreSQL run was possible in this sandbox.

## Local validation and integration handoff

On 2026-12-26, TypeScript exited 0 for packages/api, packages/utils, apps/client and apps/web.
The fixture builder confirmed the six patched input bodies and reconstructed their output hashes.
The scaffold executes the exact relevant patch calls from 00739 and 00753 and the admin-offer
patch row/loop from 00861, then applies the real 00821 to the assignment. These reconstructed
bodies are checked again by 00868's fences. Neither SQL rehearsal was executed in this sandbox:
psql is unavailable. The coordinator already ran 00867 RED/GREEN and its tests successfully.

Vitest could not start here: `[plugin externalize-deps] Error: spawn EPERM`. No retry was made.
The direct Node smoke checks of the production presentation helpers and locale keys/interpolation
parameters passed. They do not substitute for these pending suites (run from the named package):

| Package | Command |
| --- | --- |
| packages/api | `node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/ride.test.ts src/services/__tests__/rideProjectionColumns.test.ts ../../supabase/functions/sync-weather-forecast/index.test.ts` |
| packages/utils | `node ../../node_modules/vitest/vitest.mjs run src/__tests__/scheduledPrice.test.ts src/__tests__/cancellationReason.test.ts` |
| apps/client | `node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/scheduleRide.screen.test.tsx` |
| apps/web | `node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/scheduleRide.screen.test.tsx` |

The coordinator still needs to run the SQL rehearsal above, repository CI checks and the cross-review.
The rehearsal observes dispatch through a boundary probe and the real offer push trigger; a combined
smoke with production's unchanged dispatch selection remains an external check.

Coordinate the legal wording with 00788: the proposal in
`docs/superpowers/plans/2026-12-18-tg128-legal-text-proposals.md:120` still needs the scheduled-ride
exception. That separate legal proposal/migration was left untouched to avoid overlapping its PR.
The approved rollout also calls for rotating the existing OpenWeather key before deploying its second
consumer. No key was read or rotated here.

## Changed files

| File | Purpose |
| --- | --- |
| `CLAUDE.md` | Short scheduled-pricing operating rule and rollout order. |
| `apps/client/app/(tabs)/index.tsx` | Selected forecast, advisory and approximate booking action in native/Expo web. |
| `apps/client/src/components/CancelRideSheet.tsx` | Respect the server-confirmed free-cancellation projection. |
| `apps/client/src/components/RideActiveView.tsx` | Old/new payable prices and the cancellation right before pickup. |
| `apps/client/src/components/ScheduleRideRow.tsx` | Estimate wording and selected forecast note. |
| `apps/client/src/components/ScheduledRideCard.tsx` | Estimated and repriced payable amounts. |
| `apps/client/src/screens/__tests__/scheduleRide.screen.test.tsx` | Forecast notes, approximate action and repriced card coverage. |
| `apps/web/src/app/book/page.tsx` | Selected forecast and approximate booking action. |
| `apps/web/src/app/track/[id]/CancelRideDialog.tsx` | Respect the server-confirmed cancellation right. |
| `apps/web/src/app/track/[id]/page.tsx` | Old/new payable prices and the free-cancel explanation. |
| `apps/web/src/components/ScheduleRideField.tsx` | Estimate wording and selected forecast note. |
| `apps/web/src/components/ScheduledRideCard.tsx` | Estimated and repriced payable amounts. |
| `apps/web/src/screens/__tests__/scheduleRide.screen.test.tsx` | Forecast notes and repriced card coverage. |
| `packages/api/src/services/ride.service.ts` | Scheduled forecast-only quotes, conservative fallback and projected scheduled reads. |
| `packages/api/src/services/_ride-projection.ts` | Additive optional columns with grouped missing-schema fallback. |
| `packages/api/src/services/__tests__/ride.test.ts` | Forecast RPC, fallback, thresholds, current rides and early-support projections. |
| `packages/api/src/services/__tests__/rideProjectionColumns.test.ts` | Missing 00868 column-group compatibility. |
| `packages/api/vitest.config.ts` | Register the independent forecast Edge Function tests. |
| `packages/i18n/src/locales/es/common.json` | Estimate, forecast, repricing and cancellation wording. |
| `packages/i18n/src/locales/en/common.json` | Estimate, forecast, repricing and cancellation wording. |
| `packages/i18n/src/locales/pt/common.json` | Estimate, forecast, repricing and cancellation wording. |
| `packages/types/src/pricing.ts` | Optional scheduled-forecast quote metadata. |
| `packages/types/src/ride.ts` | Optional server-owned old/new price and cancellation projections. |
| `packages/utils/src/scheduledPrice.ts` | Shared forecast and scheduled-price presentation rules. |
| `packages/utils/src/cancelPenaltyNotice.ts` | The projected price rise takes precedence over an older penalty preview. |
| `packages/utils/src/cancellationReason.ts` | Translate the server-only scheduled-price cancellation reason. |
| `packages/utils/src/index.ts` | Export shared scheduled-price helpers. |
| `packages/utils/src/__tests__/scheduledPrice.test.ts` | Probability, price presentation and pickup-cutoff boundaries. |
| `packages/utils/src/__tests__/cancellationReason.test.ts` | Readable scheduled-price cancellation reason. |
| `supabase/config.toml` | Require JWT verification on the new internal forecast writer. |
| `supabase/functions/sync-weather-forecast/index.ts` | Independent authenticated five-point forecast synchronization. |
| `supabase/functions/sync-weather-forecast/index.test.ts` | Real handler with controlled external transports and database adapter. |
| `supabase/migrations/00867_scheduled_weather_forecast.sql` | Locked forecast table, public quote reader and watchdog-aware cron. |
| `supabase/tests/00867/run.sh` | Forecast RED/GREEN runner. |
| `supabase/tests/00867/scaffold.sql` | Isolated forecast dependencies. |
| `supabase/tests/00867/tests.sql` | Forecast lookup, probability, staleness and permissions. |
| `supabase/migrations/00868_scheduled_ride_reprice.sql` | Atomic single re-quote, fallback, notices and cancellation exemption. |
| `supabase/tests/00868/run.sh` | RED/GREEN, idempotence, ten negative md5 guards and CRLF replay. |
| `supabase/tests/00868/scaffold.sql` | Real price/payment foundation, external boundaries and synthetic data. |
| `supabase/tests/00868/tests.sql` | Weather/FX, stops, discounts, company money, support, notices and access cases. |
| `supabase/tests/00868/build-fixtures.mjs` | Reproducible source-body reconstruction and guarded output generation. |
| `supabase/tests/00868/live-bodies.sql` | Original pre-patch repository function inputs. |
| `supabase/tests/00868/prerequisite-patches.sql` | Original relevant SQL patches from 00739, 00753 and 00861. |
| `supabase/tests/00868/dependencies.sql` | Real 00775/00795 bodies and the 00821 input push. |
| `supabase/tests/00868/corporate.sql` | Real prepaid validation and company completion charge. |
| `supabase/tests/00868/promo.sql` | Real partner/shared/promotion recomputation. |
| `supabase/tests/00868/hashes.json` | Expected input/output body checksums. |
| `supabase/tests/00868/README.md` | Guard hashes, validation commands, limitations and complete file inventory. |
