# Rider offer raise ("Sube tu oferta")

Date: 2026-11-28. Jira: TG-34 ("Entender por qué los conductores no aceptan las ofertas"). Status: design approved by Eduardo on 2026-11-28, not implemented.

## Problem

Measured on 2026-11-28 over 28 days, without test accounts (full numbers in the TG-34 comment of that day):

- 406 offers gave the driver the full 60 s window. 13 % were accepted, 35 % rejected in the app, 16 % ran out on screen and 35 % left no trace in the app.
- Among the 262 offers a driver saw on screen, acceptance falls with the distance to the pickup: 46 % under 1 km, 41 % at 1-2 km, 23 % at 3-5 km, 15 % at 5-8 km, 9 % beyond 8 km. 78 % of the offers seen were 3 km or more away. Acceptance also rises with earnings per km counting the unpaid pickup leg: 13 % below 150 CUP/km, 36 % above 400.
- Of the 100 rides canceled without a driver, 31 had only drivers 3 km or more away (3.7 km median for the nearest), at least one of them saw the offer and passed, and the rider waited 750 s (median) before canceling. These riders wanted the ride. This design is for them.

It does not fix the other causes in TG-34 (close drivers who never see the offer, the frozen countdown, "Rechazar" not reaching the server). Those are separate steps of TG-34 and ship first (see Rollout).

## Decisions (Eduardo, 2026-11-28)

1. The rider chooses how much to raise, as in inDrive.
2. The option appears when nobody accepted the first round: 45 s after the request.
3. The automatic radius expansion to 50 km stays as it is. A raise notifies again every driver who already had the offer, near or far, including those who passed, and adds drivers who were not offered yet.
4. The raise is part of the fare and pays the normal commission (15 %).
5. Steps of +10 %, +20 % and +30 %. The rider can raise again while searching, up to +50 % in total.
6. Support: the alert stays at 60 s. Support sees whether and how much the rider raised, cannot raise on the rider's behalf, and a vehicle type change resets the raise to zero.

## Scope

In scope: passenger and cargo rides paid by the rider (cash, TriciCoin, mixed), in the rider app, the web (`/track/[id]`), the driver app, the admin panel and the database.

Out of scope, refused by the server:
- Corporate rides (the company prepays an estimate; `tg_rides_validate_corporate`).
- Split rides (each payer agreed to a share of a fixed fare).
- Scheduled rides while they are not due yet.

Out of scope for this design: a support action that raises for the rider, an estimated wait time on the card, and any change to who receives the offer besides the re-notification.

## Rider experience (app and web)

While the ride is `searching` and 45 s have passed since `rides.created_at` by the server's clock (`fare_raise_after_s`), the searching screen shows a card:

> **No encontramos un conductor cerca todavía**
> Si subes tu oferta, más conductores pueden aceptar, también de más lejos.
> [ +10 % · +290 CUP ] [ +20 % · +580 CUP ] [ +30 % · +870 CUP ]

- The amounts are computed on the fare before any raise (see Price) and shown in CUP with `formatCUP`.
- A step that would pass the cap is not shown. When the cap is reached, the card says "Ya subiste tu oferta al máximo (+50 %)." and shows no buttons.
- After a raise: "Subiste tu oferta a 3.190 CUP. Ya les avisamos a los conductores." The buttons come back 30 s later (`fare_raise_min_interval_s`) if the ride is still searching.
- The price shown everywhere on the searching screen is the new one. The ride poll already refreshes on a change of `estimated_fare_trc` (00628).
- An error shows its Spanish message from the server; the card stays so the rider can retry (network error) or disappears (ride no longer searching).
- Copy keys go to the three locales (es, en, pt): this is real copy, not an a11y label.

The rider app and the web build the card from the same pure helper in `@tricigo/utils` (`fareRaiseOptions(baseFareCup, raisedPct, config)` returns the visible steps with their amounts), tested once.

## Server

### Data

- `rides.fare_raise_pct smallint NOT NULL DEFAULT 0` (0 to `fare_raise_max_pct`), `rides.fare_raise_cup integer NOT NULL DEFAULT 0` (the raise in CUP, fixed when it is made) and `rides.fare_raised_at timestamptz` (the last raise, for `too_soon` and the card's cooldown).
- `ride_fare_raises` (lock table: RLS with no policies, GRANT to `service_role` only): `id`, `ride_id`, `step_pct`, `total_pct`, `fare_before_cup`, `fare_after_cup`, `offers_notified`, `created_at`. One row per raise. Support reads it through `admin_ride_fare_raises(ride_id)` (ops staff only), and the measurement query uses it. Uses `uuid DEFAULT gen_random_uuid()` (no sequence grants).
- `platform_config`: `fare_raise_enabled` (false until rollout), `fare_raise_after_s` (45), `fare_raise_steps_pct` (`[10,20,30]`), `fare_raise_max_pct` (50), `fare_raise_min_interval_s` (30). All in `KNOWN_KEYS` of the admin platform-config page with es/en/pt help text.

### `raise_ride_fare(p_ride_id uuid, p_step_pct int, p_expected_fare_cup int)`

`SECURITY DEFINER`, `SET search_path = public, pg_catalog`, EXECUTE for `authenticated` only. Returns `jsonb`: on success `{status: 'raised', fare_cup, raise_pct, raise_cup, offers_notified}`; on refusal `{error: '<code>'}`, as the 00628 RPCs do. Every call is logged with `log_rpc_attempt`.

It locks the ride `FOR UPDATE` first (same order as `accept_ride_v2` and `cancel_ride`), then checks, in order:

| Code | When |
|---|---|
| `disabled` | `fare_raise_enabled` is not true |
| `not_found` | no ride, or the caller is not its rider (`customer_id = auth.uid()`) |
| `not_searching` | status is not `searching`, or the ride has a driver |
| `not_allowed` | corporate, split, or scheduled and not due |
| `too_early` | less than `fare_raise_after_s` since the search started (`created_at`, or `scheduled_at` for a scheduled ride) |
| `too_soon` | less than `fare_raise_min_interval_s` since the last raise |
| `invalid_step` | `p_step_pct` not in `fare_raise_steps_pct` |
| `max_reached` | `fare_raise_pct + p_step_pct > fare_raise_max_pct` |
| `fare_changed` | `estimated_fare_cup <> p_expected_fare_cup` (the rider saw another price) |
| `rider_balance_too_low` | TriciCoin ride and the wallet does not cover the new fare, with the same rule as the 00628 service change |

### Price

- Base: `estimated_fare_cup - fare_raise_cup`, the fare before any raise, stops surcharge included.
- New total percentage: `fare_raise_pct + p_step_pct`. New raise: `round(base * total_pct / 100)`. New fare: `base + raise`. `estimated_fare_trc` gets the same value as `estimated_fare_cup` (1 TRC = 1 CUP).
- The estimate snapshot is updated in place (`total`, `subtotal`, `commission_amount` with the live commission rate), as `recalc_ride_estimate_with_waypoints` does. It is not rebuilt with `_write_ride_estimate_snapshot`: a rebuild would read today's rates and could change the rest of the price.
- `complete_ride_and_pay` charges the snapshot total, so the raise is charged and pays commission with no change there.
- Discounts (promo, shared ride, partner place) stay as they were, computed on the fare before the raise: `rides_validate_promo_discount` does not fire on `estimated_fare_cup`. A promo must not pay for the raise.
- `tg_rides_validate_insurance` fires on every UPDATE and recomputes the premium on the new fare, as with a service change. Today `trip_insurance_enabled` is off, so the premium stays 0.
- Invariant: `pre_waypoints_total` and the stops surcharge never include the raise, and every function that recomputes the estimate adds the raise last. Today that is `recalc_ride_estimate_with_waypoints`, which uses `COALESCE(pre_waypoints_total, total)` as its base. Without a patch, a stop added after a raise would drop the raise (when a stop existed before) or charge it twice. The patch, from the live body with an md5 guard, uses `COALESCE(pre_waypoints_total, total - fare_raise_cup)` as the base and adds `fare_raise_cup` at the end. The plan lists every writer of `pre_waypoints_total` and of `estimated_fare_cup` and checks each one.
- Triggers on the ride UPDATE, checked against the live bodies on 2026-11-28: `enforce_ride_update_columns` forbids only the driver to change the estimate, and its customer branch does not look at it; `rides_client_write_guard` passes because the RPC runs as its owner; `trg_rides_validate_corporate` does nothing for a ride without a company. No transaction flag is needed for the price.

### Re-notifying drivers

In the same transaction, after the price:

The same mechanism `_apply_ride_service_change` uses for a vehicle type change (00628):

1. Every offer of the ride in `pending`, `expired` or `rejected` is set to `expired` with an `expires_at` older than `reoffer_cooldown_s`. This bypasses the cooldown on purpose: the price changed. `acceptance_rate` does not move (it counts accepted offers over all offers, and neither number changes).
2. `dispatch_ride(p_ride_id)` re-arms those rows on the same row, with a fresh TTL, for every driver `find_best_drivers` still returns (online, free, in range for the ride's age), and inserts offers for drivers never offered. A driver who went offline is not re-offered.
3. The pushes come from the existing triggers: `trg_notify_driver_reoffer` on `expired → pending` and `trg_notify_driver_new_offer` on insert, one per offer. The RPC sets the transaction flag `app.ride_fare_raise` around `dispatch_ride`, and `notify_driver_new_offer` (patched, md5 guard) titles those pushes "El pasajero subió la oferta"; the body already carries the new fare.
4. A `dispatch_ride` error never undoes the raise: the offers stay expired and `retry_dispatch_expired_rides` picks the ride up within a minute.
5. `offers_notified` in the response is the number of pending offers after the dispatch.

Cost: at most 5 raises per ride (10 % steps up to 50 %), 30 s apart, so a driver gets at most 5 pushes for one ride.

## Driver app

- The offer card already shows `estimated_fare_cup` from the server, so it shows the raised fare. When `fare_raise_cup > 0`, it adds a label "+290 CUP del pasajero" next to the fare. `getSearchingRides` reads `rides!inner(*)`, so the new columns arrive without a query change.
- `dismissedRequestIds` (`apps/driver/src/stores/ride.store.ts`) blocks a dismissed ride for the whole session. It becomes a map of ride id to the fare the driver dismissed; a ride comes back when its fare is higher.
- Old driver builds: they show the new fare without the label, and a dismissed ride does not come back until the app restarts. This ships by OTA.

## Support and admin

- The assist page (`/rides/[id]/assist`) has a section "Oferta del pasajero": "Subió la oferta +20 % (3.480 CUP)" and one line per raise, from `admin_ride_fare_raises(ride_id)`.
- The waiting-ride banner (`useSupportWaitingRides`) keeps its fields and shows the current fare, raise included. `admin_support_waiting_rides` returns a table with fixed columns, and adding one means dropping and recreating it; not worth it for a line the assist page already shows.
- No new support action. Support's offers and direct assignment use the ride's current fare, so the driver sees the raised price.
- A vehicle type change (`_apply_ride_service_change`, patched with an md5 guard) resets `fare_raise_pct`, `fare_raise_cup` and `fare_raised_at`: the new type has its own price, the one support puts in the proposal. The rider can raise again right away, since the search already passed 45 s.
- The missed-ride apology (00674, 00681) does not change.
- The ride detail page shows the raise in the price breakdown.

## Error handling

- Every refusal is a code in `{error}` with no side effect. The apps map each code to a Spanish message (tuteo).
- A network error keeps the card; the retry carries the same `p_expected_fare_cup`, so a raise that did go through answers `fare_changed` instead of raising twice. The app then refetches the ride.
- A push that cannot be enqueued never undoes the raise: `notify_driver_new_offer` already catches its own errors, and a `dispatch_ride` error is caught in its own block and logged in `rpc_attempt_log` (`dispatch_failed`).

## Testing

- Migration rehearsal `supabase/tests/<n>/run.sh` (Postgres 17 with PostGIS, live bodies of the functions it patches or calls, checked by md5): RED without the migration, GREEN applied twice and from a CRLF copy, negative tests of every guard. Cases: each refusal code; a raise on cash, TriciCoin and mixed; the charged total at completion equals the raised fare with commission on it; the promo discount unchanged; a stop added before and after a raise keeps the raise exactly once; a service change resets it; re-arm of pending, expired and rejected offers with one push each; a concurrent accept and raise (the raise answers `not_searching`).
- Vitest: `fareRaiseOptions` (steps, cap, rounding), the driver dismissal by fare, the rider and web card states.
- Emulator round with the QA accounts: the rider raises from the app, a QA driver who dismissed the offer gets it again with the label, accepts, and the completion charges the raised fare.
- Cross review: it moves money and touches dispatch.

## Measurement

A saved query, by week: rides that reached 45 s searching, how many raised, by how much, and the share of each group that ended with a driver. Success: rides that raised end with a driver clearly more often than comparable rides before the feature (rides that reached 45 s with only drivers 3 km or more away). Eduardo sets the target.

## Rollout

1. TG-34 step 1 first, as its own PR: the countdown computed from the server clock and the "offer received / offer shown" events.
2. Migration applied with `fare_raise_enabled = false`, the next free number at the time (00708 on 2026-11-28; check master and every open PR again right before writing it).
3. Merge: web and admin deploy, rider and driver apps by OTA.
4. Turn `fare_raise_enabled` on and watch the measurement query for two weeks.
