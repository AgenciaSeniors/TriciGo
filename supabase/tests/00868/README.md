# Scheduled ride repricing rehearsal (TG-90)

The coordinator confirmed these live input bodies on 2026-12-26. No production connection was made here.

| Function | Before | After |
| --- | --- | --- |
| activate_scheduled_rides() | 0ff79fd76f372e4e333cf8e3e665368d | 34a8965310a0ff6a2c7648691b50935a |
| admin_offer_ride_to_driver(uuid,uuid) | b4bbf3542f67842243038b95672f381f | bb3c4ba463ae1d2597d5739309b218db |
| admin_assign_ride_to_driver(uuid,uuid,text) | 350bdb450f679d0a55b9d0fd172f6e6d | ff733c2c69ee95a431b869ff85384796 |
| cancel_ride(uuid,text) | 8556a6474d9be344070b1ef4df06022d | c4746ac27fd803795162f1cdc26875c2 |
| notify_scheduled_ride_riders() | 5bea9cbe662d1c7094ffdd5b3469e364 | 2a012e17d8642d6fed80745e6edcd0da |

Unchanged dependencies, fenced by 00868:

| Function | md5 |
| --- | --- |
| cancel_scheduled_ride(uuid,text) | b7c07ec7d0f518f9f37a6a85b6ce3117 |
| cancel_ride(uuid,text,ride_status,uuid,timestamptz) | 030ef9f5781c0c30399208c26f76f055 |
| recalc_ride_estimate_with_waypoints | 6aeb8724195c124f266c974b3767acf5 |
| _write_ride_estimate_snapshot | d5eb8d429faa46ab620fbfc082116a9a |
| get_weather_surge | f34b488d5a039c39c77c12aaefb212ed |

Run from the repository root against a disposable cluster:

```sh
bash supabase/tests/00868/run.sh none
bash supabase/tests/00868/run.sh supabase/migrations/00868_scheduled_ride_reprice.sql
```

The runner applies twice, rejects a mutation of each of the ten guarded bodies, and runs the behavior suite again with a CRLF copy. tests.sql exercises weather plus FX, snapshot parity and real completion, stops, the real partner discount, prepaid company rejection and charging, support-before-open idempotence, both notice directions and exact thresholds, forged cancellation reasons, the strict cancellation overload and pickup ending the exemption. Dispatch is a boundary probe that writes a real offer through the real push trigger; driver selection itself is unchanged and is not tested here.

The base is 00816's real payment and pricing scaffold, with that migration applied. Input bodies are reconstructed from repository migrations by build-fixtures.mjs, which checks confirmed input md5 values and computes the output hashes. The scaffold executes the original relevant SQL patches before 00868 checks those inputs again. The rehearsal then applies the real 00821 and 00867. The real 00795 waypoint body, 00775 weather reader, prepaid gate and company completion body are used. No external service is contacted.

## Local validation and integration handoff

On 2026-12-26, TypeScript exited 0 for packages/api, packages/utils, apps/client and apps/web.
The fixture builder confirmed the five patched input bodies and reconstructed their output hashes.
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

A conservative limitation of the approved LEAST rule: an old app can quote current weather instead
of the forecast. Any declared surcharge above the server forecast stays in the base. For example,
1,000 at current weather 1.7 is booked at 1,700; with a clear booking forecast, the denominator is 1,
so rain at opening 1.7 yields 2,890, not a reconstructed 1,700. The notice and free cancellation apply,
but the rollout must not promise exact recovery of an old client's weather-free tariff. Reconstructing
that full tariff remains outside this plan.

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
