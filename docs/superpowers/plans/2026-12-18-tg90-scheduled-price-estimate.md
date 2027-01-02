# TG-90 follow-up: the price of a scheduled ride is a forecast estimate

Status: plan for Eduardo's approval. No code, no migration in this PR.
Depends on: PR #1434 (`claude/tg90-scheduled-rides`, 00739/00740, not merged, not applied).

## Decision being implemented

Eduardo, 2026-12-18:

> «se analiza un precio estimado, pero puede cambiar según el clima y las otras condiciones del precio en
> ese momento, para hacer el estimado se calcula con los precios y se ve el pronóstico del próximo día del
> clima, ahí podemos ver si hay probabilidad de lluvia o no y ahí podemos estimar, pero es solo un estimado»

So for a ride booked for later:

1. At booking the rider sees an **estimate**: the tariff of the scheduled hour plus the surcharge the
   weather forecast expects for that hour.
2. When the ride's search opens, the server **re-quotes** it with the conditions of that moment (real
   weather surcharge, exchange rate). That is the price the driver sees and the rider pays.

A ride asked for now does not change: what you see is what you pay (strict parity, 00299).

## What the code does today (read 2026-12-18)

| Fact | Where |
|---|---|
| The quote is computed on the device. The band uses the server clock in Cuba time. | `packages/api/src/services/ride.service.ts:666` (`getLocalFareEstimate`), band at `:819-825` (master) |
| #1434 already prices a scheduled ride with **its own hour's band** (`scheduled_at` param) | branch `ride.service.ts:687-688`, `:821-824` |
| The weather surcharge is the **current** one for every quote, scheduled or not | `ride.service.ts:736` (`surgeKey = 'weather_surge'`), `:775-780` (`rpc('get_weather_surge')`, fallback 1.0) |
| `get_weather_surge()` = `MAX(automatic, manual)`, kill switch `weather_surge_enabled`, cap 3.0 | 00375, 00775 (lines 28-29, 111-112) |
| `sync-weather` reads OpenWeather **current** weather (`/data/2.5/weather`) at 5 Havana points every 15 min, worst point wins; key read from `platform_config.openweather_api_key` (not an env secret) | `supabase/functions/sync-weather/index.ts:34`, `:101`, `:179`, `:191`; multipliers `:47-68` (drizzle 1.3, rain 1.7, heavy 2.0, storm/extreme 2.2) |
| `rides.exchange_rate_usd_cup` = fresh rate stamped by the server at booking | 00774 (`tg_rides_exchange_rate`) |
| The estimate snapshot (`snapshot_type='estimate'`, enum 00001) stores `total = estimated_fare_cup`; `complete_ride_and_pay` charges it | 00299; writer `_write_ride_estimate_snapshot(ride, p_replace)` (00628, last redefined 00725 `:479`, `:563`) |
| Precedents that **rewrite the estimate snapshot in place** after booking: support's service change (00628, `p_replace => true`) and "Sube tu oferta" (00708 `:195-202`) | 00628, 00708 |
| A scheduled ride's search opens only in `activate_scheduled_rides()`: after 00739 it sets `scheduled_notified = true, search_started_at = now()` then `PERFORM dispatch_ride()` in a per-row `EXCEPTION` block | branch 00739 `:167-177` (md5 `4ccac590…` → `0ff79fd7…`); live body in `supabase/tests/00739/live-bodies.sql:310-341` |
| 00740 opens it 20 min early (`scheduled_search_lead_min`) | branch 00740 `:122` |
| Support may offer/assign by hand up to `scheduled_support_early_min` (120) min **before** the search opens | branch 00739 `:55-57`, `:212-221` (`admin_offer_ride_to_driver`, `admin_assign_ride_to_driver`) |
| Cancelling a scheduled ride from its detail is free only while nobody took it | branch 00739 `:478-508` (`cancel_scheduled_ride`) |
| The ceiling (00631) clamps declared `surge_multiplier` to [1, 3] | 00631, 00725 |

Two gaps follow: a scheduled ride is quoted with today's weather (meaningless for a ride in 3 days), and
the server never re-quotes, so the price is frozen at booking. Note also that **the server does not
compute fares**: every quote comes from the device and the server only checks a floor and a ceiling.
The re-quote at search open runs in a cron, with no device, so it needs a server-side formula (section 2).

## 1. The price shown at booking

`getLocalFareEstimate({ …, scheduled_at })` keeps the band of the scheduled hour (#1434) and replaces
the current surcharge with the forecast one:

- New RPC `get_weather_forecast_surge(p_at timestamptz)` → `{ multiplier, pop, condition, slot_start,
  fetched_at, source }`. Dedupe key `weather_forecast:<slot_start>` instead of `weather_surge`.
- Any error, `PGRST202`, a missing slot or a stale forecast → multiplier **1.0** with `source = 'none'`.
  Never the current surcharge, never an error to the rider.
- `FareEstimate` gains `is_forecast: true`, `forecast_pop`, `forecast_condition`, and, when the
  forecast surcharge applies, `fare_if_clear_cup` (the same quote at 1.0) so the screen can say both.

**Forecast source: OpenWeather 5 day / 3 hour forecast** (`https://api.openweathermap.org/data/2.5/forecast?lat&lon&appid&units=metric`).

- Free plan, the same key `sync-weather` already uses (`platform_config.openweather_api_key`), no new
  secret. 40 slots of 3 h, each with `weather[0].id` (same codes `getWeatherMultiplier` maps), `pop`
  (0..1) and `rain.3h` (mm in 3 h).
- Not chosen: hourly forecast (`pro.openweathermap.org/data/2.5/forecast/hourly`, paid Developer plan)
  and One Call 3.0 (`/data/3.0/onecall`, hourly for 48 h, 1,000 free calls a day but needs a card on the
  account). The 3-hour step is enough for an estimate; we can switch later without touching the apps,
  only the Edge Function.
- Horizon: 5 days. Booking allows 7 (00739 `:253-287`). Beyond the horizon: no forecast, multiplier 1.0,
  text "Todavía no hay pronóstico para ese día".
- Cost: 5 Havana points (`HAVANA_POINTS`) × one call every 3 h = 40 calls a day. Free plan allows
  60/min and 1,000,000/month. Zero extra cost.
- Other cities: the surcharge is citywide and read only in Havana today (TG-168). The forecast follows
  the same rule (Havana points, applied to every city). Per-city weather stays out (see section 5).
- Reminder: the OpenWeather key was readable by `anon` until 00608 and has not been rotated. Rotate it
  before adding a second consumer.

**From a forecast slot to a multiplier** (decision for Eduardo, question 1). Per point and slot:
condition from the code, else from `rain.3h / 3` mm/h with the same cuts as `conditionFromRainAmount`
(0.5 and 7.6). Then, worst point wins, as in `sync-weather`. Proposed rule:

- `pop >= 0.5` and a rain/storm condition → that condition's multiplier (1.3 … 2.2).
- otherwise → 1.0, and if `pop >= 0.3` the screen adds "Si llueve, puede subir hasta X".

Alternative: the statistical expectation `1 + pop × (m − 1)` (a 60 % chance of rain at 1.7 gives 1.42).
It is fairer on average but produces prices that match no real condition; the threshold rule is easier
to explain.

The forecast never includes the manual "Está lloviendo" surcharge (00775): that one is for now.

## 2. The price charged

**Re-quote at search open, in the database, in the same transaction that opens the search.** The
driver's offer is created by `dispatch_ride` right after, in that transaction, so the driver always sees
the final price, and so does the push of the offer.

New function `_reprice_scheduled_ride(p_ride_id uuid) returns jsonb` (SECURITY DEFINER, owner only):

1. Lock the ride. Do nothing if it is not scheduled, already repriced
   (`scheduled_ride_quotes.repriced_at IS NOT NULL`) or has a driver.
2. Base before weather: `pre = (estimated_fare_cup − stops_surcharge − fare_raise_cup) / q_surge`,
   where `q_surge = LEAST(rides.surge_multiplier, server_forecast_at_booking)`. The `LEAST` closes the
   only new abuse: declaring a high forecast surcharge to shrink the base. Understating it only makes
   the rider pay more at open.
3. Exchange rate: `pre × fx_now / rides.exchange_rate_usd_cup` (all CUP tariffs derive from USD through
   `recompute_cup_from_usd_prices`). No stored rate or no fresh rate → ratio 1.
4. Weather: `new = round(pre × fx_ratio × get_weather_surge())` (real surcharge, manual one included,
   kill switch respected).
5. Floors: not below the band minimum of the scheduled hour nor the zone minimum (00725, if applied).
   Not above the 00631 ceiling: a re-quote above it keeps the old price.
6. Write: `UPDATE rides SET estimated_fare_cup, estimated_fare_trc, surge_multiplier` with a
   transaction flag `app.scheduled_reprice = '1'` (the pattern of `app.ride_payment_to_mixed`), then
   `recalc_ride_estimate_with_waypoints` if the ride has stops (it re-adds their surcharge on the new
   base), then `_write_ride_estimate_snapshot(ride, p_replace => true)` as 00628 does. Discounts:
   the promo/partner/shared trigger recomputes them on the new fare (a non-client write may recompute;
   00631 only blocks clients from raising them).
7. Store old and new price, `fx_ratio`, real surcharge and reason in `scheduled_ride_quotes`.

Pricing edits made by admins between booking and the ride (`pricing_rules` USD values) are **not**
re-read: the base stays the one quoted, only exchange rate and weather move. Re-reading the tariff
would need the full fare formula in SQL (route time split of BUG-221, experiments, Moto Deportiva
offset), which is a separate project.

**Contract with the snapshot.** Keep one `estimate` snapshot, rewritten in place at open. No new enum
value, no change to `complete_ride_and_pay` (31,904 chars, 00744). The quote shown at booking lives in
`scheduled_ride_quotes.quoted_fare_cup` for audit and support.

**Where it runs.** Inside `activate_scheduled_rides`, between the `UPDATE … scheduled_notified = true`
and `PERFORM dispatch_ride`, in its **own** sub-block: a failure logs `rpc_attempt_log`
(`rpc_name = '_reprice_scheduled_ride'`, `outcome = 'reprice_failed'`) and the ride opens at the
booking price. The search never waits for the re-quote. Also called from `admin_offer_ride_to_driver`
and `admin_assign_ride_to_driver` when they act before the search opened, so a driver taken early by
support also sees the final price.

Corporate rides: `tg_rides_validate_corporate` checks the prepaid hold when the estimate rises. If the
higher price no longer fits the company wallet, the update fails inside the sub-block and the ride
keeps its booking price. Wallet rides: a shortfall at the end already becomes cash (00637).

**Telling the rider** (decision for Eduardo, questions 2 and 3). Proposed threshold: notify when the
new price differs from the shown one by **10 % or more** (`scheduled_reprice_notice_pct`, platform_config).
One inbox row plus push, written like the 00739 notices (`scheduled_ride_notices`, new kind
`price_changed`), category `ride`:

- Up: «Tu viaje de las {{hora}} cuesta {{nuevo}}» / «El precio cambió por el clima y las condiciones de
  ahora. Antes era {{anterior}}. Si no te sirve, cancélalo gratis.»
- Down: «Tu viaje de las {{hora}} bajó a {{nuevo}}» / «Pagarás menos de lo que viste al programarlo.»

Free cancellation when it went **up** by the threshold or more: a cancel with reason
`scheduled_price_rose` never creates a `cancellation_rating_events` row, until the driver starts the
trip. `cancel_ride` gets that exemption (like the driver no-show); `cancel_scheduled_ride` already
cancels for free before a driver takes it. Alternative: hold the dispatch until the rider confirms a
rise above the threshold, which can lose the ride if nobody answers in the 20 minutes.

The live ride screens (client `RideActiveView`, web `/track/[id]`) show "Precio actualizado: X (antes Y)"
while the ride is repriced and searching or accepted, read from two new projected columns.

## 3. Where the forecast lives

- Table `public.weather_forecast_slots` (`slot_start timestamptz PK`, `multiplier numeric(3,2)`,
  `pop numeric(3,2)`, `condition text`, `point text`, `codes jsonb`, `fetched_at timestamptz`).
  RLS on, no policies, `GRANT … TO service_role` only (lock table, CLAUDE.md "GRANT explícito").
- Writer: new Edge Function `sync-weather-forecast` (`verify_jwt = true`), cron every 3 h through
  `cron_http_post('sync-weather-forecast', …)`, never `net.http_post` raw. It upserts the 40 slots and
  deletes slots older than 6 h. A separate function, so a forecast failure never touches the current
  surcharge.
- Reader: `get_weather_forecast_surge(p_at)` SECURITY DEFINER, `GRANT EXECUTE` to `anon, authenticated,
  service_role` (the quote runs before sign-in on web), returns the slot containing `p_at`. Kill switch
  `weather_surge_enabled = false` → 1.0. Stale: `fetched_at` older than **12 h** → `source = 'stale'`,
  multiplier 1.0. The function never raises.
- Server copy at booking: `tg_rides_scheduled_quote` (AFTER INSERT, scheduled rides only) writes
  `scheduled_ride_quotes` (`ride_id PK`, `quoted_fare_cup`, `declared_surge`, `server_forecast_surge`,
  `forecast_slot`, `exchange_rate_usd_cup`, `repriced_at`, `repriced_fare_cup`, `actual_surge`,
  `fx_ratio`, `notice_sent_at`). Lock table, service_role only; the rider reads old/new price through the
  ride projection. Its own `EXCEPTION` block: a failure never blocks booking (the re-quote then uses
  `declared_surge` capped at 1.0 for the `LEAST`, i.e. it assumes no forecast surcharge).
- Watchdog: `check_cron_http_failures` covers the HTTP side by the label. A forecast older than 12 h
  only degrades estimates to 1.0, so no alert of its own.

## 4. Screens and texts that say the price is fixed

| Where | Today (branch #1434) | Must say |
|---|---|---|
| Client `ScheduleRideRow.tsx:146`, web `ScheduleRideField.tsx:69`, key `common:schedule.price_note` (es/en/pt) | «El precio es el de esa hora y no cambia.» | «Es un precio estimado para esa hora. Puede cambiar con el clima y la tasa de cambio del momento; te avisamos si cambia.» |
| Same place, forecast applied | (nothing) | «Incluye recargo por lluvia: el pronóstico da {{pct}} % de probabilidad.» or «Si llueve, puede subir hasta {{price}}.» or «Todavía no hay pronóstico para ese día.» |
| Web `/book` button, `common:schedule.request_service` (`book/page.tsx:2621`, `:2682`) | «Programar {{service}} · {{price}}» | «Programar {{service}} · aprox. {{price}}» |
| Client home request button (branch `(tabs)/index.tsx`, same key) | same | same |
| Client and web `ScheduledRideCard`, `schedule.detail_body` | hour only | add «Precio estimado: {{price}}» and, after the re-quote, «Precio: {{price}}» |
| `schedule.done_msg` | hour only | unchanged; the card carries the price |
| Driver `IncomingRideCard.tsx:747-773` | shows the hour; the fare is `estimated_fare_cup` | no change: the offer is created after the re-quote, so the number is final. Add no "estimate" word for the driver |
| Push of the offer (`notify_driver_new_offer`) and of the assignment (00739 `:222-225`) | fare read from the ride | no change, same reason |
| 00739 notices (`:352-358`) | no price | no change |
| Terms proposal 00788, `docs/superpowers/plans/2026-12-18-tg128-legal-text-proposals.md:117` | «El precio que ves al pedir es el que pagas.» | «El precio que ves al pedir es el que pagas. En un viaje programado es un estimado: lo recalculamos cuando empezamos a buscar conductor, con el clima y la tasa de ese momento, y te avisamos si cambia.» Coordinate with whoever writes 00788 so the sentence lands in the same migration |
| Web FAQ and home (`web.json` pricing answers) | do not mention scheduled rides | no change while `scheduled_rides_enabled` is off on web (TG-132) |

All keys in es/en/pt (TG-92 test), tuteo, no em dashes, `defaultValue` equal to the Spanish text.

## 5. Migrations, guards, tests, rollout

Two migrations, numbers chosen at write time (the pre-flight in CLAUDE.md):

**A. Forecast** (independent of #1434): `weather_forecast_slots`, `get_weather_forecast_surge`, cron
`sync-weather-forecast`, GRANTs. Rehearsal `supabase/tests/<A>/run.sh`: red without it; slot lookup,
stale → 1.0, kill switch → 1.0, `anon` can execute the RPC but cannot read the table.

**B. Re-quote** (after 00739 and 00740 are applied): `scheduled_ride_quotes`, `tg_rides_scheduled_quote`,
`_reprice_scheduled_ride`, the `scheduled_reprice_notice_pct` setting, the `price_changed` notice kind,
the `scheduled_price_rose` exemption. In-place patches with md5 guards (the `m00739_patch` pattern):

- `activate_scheduled_rides()`: from **`0ff79fd76f372e4e333cf8e3e665368d`** (the body 00739 leaves;
  00740 does not touch it). New lines marked `-- <B>`.
- `admin_offer_ride_to_driver(uuid,uuid)` and `admin_assign_ride_to_driver(uuid,uuid,text)`: from the
  bodies 00739 leaves; their md5 are read from the 00739 rehearsal (`tests.sql` prints them) when B is
  written, never guessed.
- `cancel_ride` (exemption) and `notify_scheduled_ride_riders` (new kind): from the live bodies at write
  time, with `pg_get_functiondef`.
- Not patched: `complete_ride_and_pay`, `dispatch_ride`, `_write_ride_estimate_snapshot` (called as is).

Rehearsal `supabase/tests/<B>/run.sh` on top of the 00739/00740 scaffold: red without B; re-quote at open
(clear → rain 1.7, fx up 5 %), snapshot total equals the new fare and `complete_ride_and_pay` charges it;
offer row and driver push carry the new fare; `LEAST` cheat (declared 3.0) gives no discount; reprice
failure still opens the search; corporate shortfall keeps the old price; already-repriced ride untouched
by support's early offer then open; notice only above 10 %; `scheduled_price_rose` cancel leaves no rating
event; negative tests for each md5 guard; CRLF copy.

Edge Function tests: `sync-weather-forecast/index.test.ts` (slot parsing, worst point, `rain.3h`, a
point failing, upsert shape), like `sync-weather/index.test.ts`.

App tests: `packages/api` unit test for `getLocalFareEstimate` with `scheduled_at` (calls the forecast
RPC, never `get_weather_surge`; 1.0 on `PGRST202`); screen tests extending
`apps/client/src/screens/__tests__/scheduleRide.screen.test.tsx` and
`apps/web/src/screens/__tests__/scheduleRide.screen.test.tsx` (the estimate wording, rain note, "no
forecast" note, the repriced card); `currencyName`/i18n key tests pass.

**Rollout order**

1. #1434 merged, 00739 and 00740 applied (their own order).
2. Migration A + deploy `sync-weather-forecast`; check the first slots land.
3. Migration B (rehearsed in prod inside a rolled-back block with the QA accounts).
4. Merge the app PR: web deploys; client OTA. Until the OTA, the installed app quotes a scheduled ride
   with the current surcharge; the server re-quote corrects the charge anyway.

**Out of scope**: re-reading tariff edits made after booking; per-city weather; showing a price range;
hourly or paid forecast APIs; recurring rides (off, `recurring_rides_enabled`); deliveries scheduled for
later (they follow the same code path; no separate design).

## Resumen para Eduardo

Un viaje programado muestra un **precio estimado**: la tarifa de esa hora más el recargo que el
pronóstico de OpenWeather espera para ese bloque de 3 horas (gratis, la misma clave de hoy, hasta 5 días
adelante). Cuando empieza la búsqueda (20 min antes), el servidor recalcula con el clima real y la tasa
de ese momento; el chofer ve ese precio antes de aceptar y es el que se cobra. Las tarifas que se cambien
en el panel después de programar no se aplican a ese viaje.

Decisiones que quedan:

1. **Lluvia probable:** ¿se suma el recargo solo si la probabilidad es 50 % o más (y con 30 % se avisa
   «si llueve, puede subir hasta X»), o se cobra una parte según la probabilidad?
2. **Aviso:** ¿avisamos al pasajero cuando el precio cambia 10 % o más (subida o bajada)?
3. **Si sube:** ¿el pasajero puede cancelar sin castigo hasta que empiece el viaje, o prefieres frenar la
   búsqueda hasta que confirme el precio nuevo (con riesgo de quedarse sin chofer)?
4. **Más de 5 días:** el pronóstico llega a 5 días y se puede programar hasta 7. ¿Mostramos el precio sin
   recargo con «todavía no hay pronóstico», o limitamos la programación a 5 días?
