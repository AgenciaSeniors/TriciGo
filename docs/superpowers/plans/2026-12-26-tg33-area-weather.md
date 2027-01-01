# TG-33: weather and driver counter of the pickup area

Decided by Eduardo on 2026-12-26: for Matanzas, the rain and the counter go first; hotel search and own prices later.

## Goal

- A ride pays the weather of the place where it is picked up. Today `sync-weather` measures Havana and that surcharge applies in the whole country.
- The rider home says how many drivers are online in the pickup area. Today `count_online_drivers` counts the whole country, so Matanzas looks full when nobody is there.
- One rule says which area a point belongs to, for the weather now, the forecast of TG-90 and the counter.

Base: PR 2178 (TG-90), in `master` since 2027-01-01. 00867 and 00868 are applied in production and are not edited here. New migration: 00870.

## Design

1. `service_areas` (slug, name, center, radius, active, sort). RLS on, explicit GRANTs, clients cannot read or write it.
   - `habana`: 23.10, -82.38, 45 km. `matanzas`: 23.07, -81.40, 32 km (Matanzas city 23.05, -81.58; Cardenas 23.04, -81.20; Varadero 23.15, -81.25).
   - `_service_area_at(lat, lng)`: the active area that contains the point, the nearest center when two do, or NULL.
2. Weather.
   - `service_area_weather` (area, multiplier, condition, point, checked_at, manual_until). `sync-weather` reads the points of each area, the worst wins inside its area, and one area failing leaves the other alone. Havana keeps its five points and keeps writing `platform_config.weather_surge_multiplier`.
   - `get_weather_surge_at(p_lat, p_lng)`: automatic or manual, the higher; same switch, same cap (3.0). Outside every area: 1.0. Nobody measured rain there, so none is charged.
   - `get_weather_surge()` keeps answering Havana: installed apps call it.
   - `set_manual_rain_surge(p_hours)` keeps meaning Havana; an optional area argument chooses the other. `/settings/weather` shows both.
   - Forecast: `weather_forecast_slots` (00867) does not change and stays Havana's, so the writer already published keeps working at every step. The other areas go in a new table, `weather_area_forecast_slots`, with primary key `(area, slot_start)` and the same columns, lock and grants. `get_weather_forecast_surge(p_at, p_lat, p_lng)` picks the table by the area of the point, with the staleness rules of 00867, and answers 1.0 outside every area. The one-argument version keeps meaning Havana.
3. Server prices. Read in production on 2026-12-26, two functions take the weather into a price: `_business_quote_fare` (md5 `6cc37c75…`) and, from 00868, `_reprice_scheduled_ride` (with `tg_rides_scheduled_quote` for the forecast). Both pass the pickup. Patched over the live body behind an md5 fence.
   - `_business_quote_fare(service, distance, duration)` does not receive the pickup today, and `issue_business_quote` has it. 00870 creates the version with `p_lat, p_lng`, drops the old signature in the same migration (00870 aborts if `pg_proc` shows a caller other than `issue_business_quote`), repeats its REVOKE and GRANT, and passes the coordinates from `issue_business_quote`.
   - `tg_rides_validate_estimated_fare` only names it in a comment: not touched. Its ceiling uses the declared surcharge, 1 to 3.
   - `complete_ride_and_pay` is not touched. A ride with a snapshot is charged from it. Without one, the ride's own `surge_multiplier` comes first, and `get_weather_surge()` only when that is missing or zero, which no ride asked for by an app has.
   - `track-competitor-prices` compares our price with the competition's on fixed routes, one of them in Santiago. It asks for the weather of each route's pickup, so the panel shows what a rider would pay there.
4. App and web quote. `getLocalFareEstimate` asks for the pickup's weather. `PGRST202` falls back to `get_weather_surge()`. The key of the shared request carries the point as it is sent, never rounded: rounded to two decimals, 22.784 (inside Matanzas) and 22.781 (outside) shared one answer for 20 seconds. The forecast's key follows the same rule, with its hour.
5. Counter. `get_area_driver_band(p_lat, p_lng)`: approved, online, heartbeat 5 minutes old or less, inside the area of the point. Test accounts count only for a test account.
   - It answers only the band (5, 10 or 25) or NULL: fewer than 5, or outside every area. Never the number.
   - Bands in `platform_config.area_driver_bands`, with its name and help in the panel (es, en, pt).
   - In `IdleView` it replaces `count_online_drivers`, which stays for installed apps. Text: «{{count}} o más conductores cerca». No band, no chip.
   - An older answer never replaces a newer one; the chip goes away when the pickup changes; a failed read keeps the last good one of the same pickup (the two failures PR 1849 reproduced).

## Acceptance

- Rain in Havana does not raise Matanzas, and the other way round. A pickup in Santiago pays no rain.
- (22.784, -81.40) and (22.781, -81.40), asked one after the other in both orders with rain in Matanzas: 1.7 and 1.0, also within the 20 seconds of the shared answer.
- `issue_business_quote` with two pickups in areas with different weather gives two different surcharges.
- The published `sync-weather-forecast` keeps updating Havana after 00870, before the new one is published.
- A ride quoted in Matanzas and charged there uses the same number. Scheduled and business rides too.
- Installed apps see no change in Havana.
- 4 drivers: no chip. 5 and 9: "5 o más". 10: "10 o más". 25: "25 o más". `get_area_driver_band` never gives the exact number. `count_online_drivers` still does, for the whole country, because installed apps call it: it is retired after 2.0.0 is adopted, not here.

## Files

`supabase/migrations/00870_*.sql`, `supabase/tests/00870/`, `supabase/functions/sync-weather`, `supabase/functions/sync-weather-forecast`, `supabase/functions/track-competitor-prices`, `packages/api/src/services/ride.service.ts`, `apps/client/app/(tabs)/index.tsx`, `apps/admin/src/app/settings/weather/page.tsx`, `apps/admin/src/app/settings/platform-config/page.tsx`, locales, `CLAUDE.md`.

## Risks

- An app that declares Havana's surcharge for a ride in Matanzas (installed versions): accepted, as today, until people update. A scheduled ride quoted that way is charged the rain once (28/12).
- A pickup near the edge of an area: the rider sees the price before asking, and the server uses the same rule.
- Free OpenWeather calls: three more points every 15 minutes and every 3 hours.
- Deploy order: 00870 (00867 and 00868 are already applied), the two functions, then the web and the apps. In Havana only one thing changes on the way: the page of PR 2178, published first, asks for the forecast without a place, so from 00870 until this one is published it quotes a ride for later without it.

## Validation

Rehearsal `supabase/tests/00870/run.sh` (red, green, applied twice, CRLF copy), tests of both functions, of the quote and of the home screen, and an undone rehearsal in production before applying.

## Verification commands for the reviewer

```bash
grep -rn "get_weather_surge\|count_online_drivers" apps packages/api/src supabase/functions --include=*.ts --include=*.tsx
sed -n '/FUNCTION public.get_weather_surge/,/\$/p' supabase/migrations/00775_*.sql
grep -n "get_weather_surge\|get_weather_forecast_surge" supabase/migrations/00846_*.sql supabase/migrations/00867_*.sql supabase/migrations/00868_*.sql
node --test scripts/review-areas.test.mjs
```

## Plan review

Codex, round 1 (`tg33-area-weather-plan`): BLOCKED. B1, the rounded key shared a surcharge between a point inside and one outside: the key is no longer rounded. R1, the business quote does not receive the pickup: its signature, caller and grants are now in the plan. R2, `count_online_drivers` still gives an exact number: the acceptance says so. R3, a composite key broke the published forecast writer: the other areas go in their own table.

Round 2 (`tg33-area-weather-plan-v2`): APPROVED with two notes, both taken: the price observatory asks for the weather of each route, and the reason to leave `complete_ride_and_pay` alone is the order it reads the surcharge in, not a cap.

## Code review

`tg33-area-v1` (Claude, code by Codex): APPROVED with three notes. R2 and R3, old hashes in the rehearsal's README and old sentences in `CLAUDE.md`: corrected. R1, accepted: an app from before 2.0.0 declares the rain of Havana, so a ride scheduled there with a pickup in another area could be repriced with that rain in its base (3400 instead of 2000, or 5780 instead of 3400). It ends when those apps update. Fixed on 28/12: 00867 keeps for an hour what `get_weather_surge()` served, and 00870 the forecast that the whole country was served until then, so the booking takes that rain out of the base (L1 to L7 of the rehearsal, CW0 to CW9 of 00868). The booking screen of 1.8.1 on a phone has no picker for the time; only its browser build had one.
