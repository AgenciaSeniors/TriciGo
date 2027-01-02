# Driver "I already finished the trip" button

Date: 2026-11-20. Status: approved, built in 00697 (applied in prod on 2026-11-21 as 00694).

## Intent

On 2026-11-19 two drivers made the whole trip and then cancelled it, because the app still
showed an earlier step:

| Ride | Driver | What reached the server | What the GPS trail shows | End |
|---|---|---|---|---|
| `bab9b7f3` | Denis (first ride ever) | `accepted` only | Reached the pickup (2 m), then the destination (16 m) | Cancelled by him, 1 h after accepting |
| `d252ec48` | Damián | `driver_en_route`, `arrived_at_pickup` | Went from the pickup to the destination (5 m) | Cancelled by him at the destination |

The network was fine in both: the server received about 1,200 and 3,300 position updates and
every heartbeat, but no request to `update_ride_status_v2` after the last step shown above,
not even a failed one. Nothing was deducted from them (cancelling is free, and it was the
first cancellation of the day for each), and the platform lost both commissions (321 and
472 CUP). These were the only two such rides in 30 days.

The marketing team relayed a suggestion from a passenger: a button to say the trip is done,
instead of cancelling. This spec designs that button. It does not explain why the steps were
not sent: that needs the drivers' account of what they saw, asked separately.

## Decisions taken (Eduardo, 2026-11-20)

1. The button works for every payment method. A cash ride is charged when the GPS trail
   proves the trip. A ride paid from a wallet (TriciCoin, mixed) or by a company also needs the
   passenger to confirm in their app.
2. If the passenger does not answer, the driver collects the fare in cash and the ride is
   closed as a cash ride. The passenger's wallet is never charged without their OK.

## What the driver sees

Three screens (mockup shown in the session on 2026-11-20):

1. **Prompt.** While the ride is `accepted`, `driver_en_route`, `arrived_at_pickup` or
   `in_progress`, and the driver's current GPS position is within 100 m of the destination, the
   trip sheet shows a banner above the normal step button: "Parece que ya llegaste al destino"
   with a primary button "Ya terminé el viaje". The normal step button stays below it.
   The same question appears when the driver taps "Cancelar viaje" within 100 m of the
   destination: "¿Ya hiciste el viaje?" with "Sí, terminar y cobrar" and "No, cancelar igual".
2. **Confirmation.** "¿Terminaste el viaje?" with the pickup and destination, the amount to
   collect, and "Sí, terminar y cobrar" / "Todavía no".
3. **No proof.** If the server cannot prove the trip from the trail: "No pudimos confirmar el
   recorrido", a WhatsApp button to support, and "No canceles: un viaje cancelado ya no se
   puede cobrar".

For a wallet or company ride, after "Sí, terminar y cobrar" the sheet says "Esperando que el
pasajero confirme". After 60 seconds without an answer it adds "Cobrar en efectivo" (not for a
company ride, which shows the support button instead). If the passenger says no, the sheet
says "El pasajero dice que el viaje no terminó" and shows the support button.

Not shown for cargo rides: they need the recipient's code and the delivery photo, and support
already handles them (00660 refuses them without that proof).

The 100 m prompt is only a hint on the phone. The decision is always the server's.

## What the passenger sees

On a wallet or company ride, a card in the active ride screen, built like the existing
"¿Tu conductor está aquí?" card (BUG-244): "Tu chofer dice que el viaje terminó. ¿Llegaste a
tu destino?" with "Sí, llegué" and "No, todavía no". A push with the same text goes out when
the driver asks. The web tracking page shows the same card (parity rule).

On a cash ride the passenger sees nothing new: the ride moves to completed and the normal
completion push and receipt go out.

## Server

Migration `00697_driver_finish_ride.sql` (planned as 00693; that number went to
`00693_poi_admin_area_survives_sync` while this was being built. Applied in prod as 00694, a number
`00694_driver_keepalive_nudge` took in master the same day, so the file moved to 00697 unchanged). It goes after `00692_trail_current_driver_only.sql`, which makes
every function that reads a ride's trail keep only its current driver's points.

### New columns on `rides`

`finish_requested_at timestamptz`, `finish_confirmed_at timestamptz`,
`finish_rejected_at timestamptz`, `finished_via text` (CHECK in `driver_trail`,
`driver_trail_rider_confirmed`, `driver_trail_cash_fallback`). Clients cannot write them:
`tg_rides_client_write_guard` (00634) only lets clients change its allowlist.

### Trail proof: `_ride_trail_finish_proof(p_ride_id uuid) returns jsonb`

SECURITY DEFINER, only for its owner. From the `ride_location_events` of this ride written by
its current driver (`driver_id` filter, the rule of 00692: since 00686 a ride can carry points
from a driver it was taken away from):

- a point within 100 m of `pickup_location` (the radius `update_ride_status_v2` uses for an
  arrival), not needed when the ride is already `in_progress` or `arrived_at_destination`;
- a point within 100 m of `dropoff_location` recorded after that pickup point.

Points are ordered by `recorded_at`. That is the phone's clock, which can be off by an hour
in Cuba (Denis's phone was), but all points come from the same phone, so the order holds.
Returns the two points' times and distances, or `{ok: false, reason}`.

### `driver_finish_ride(p_ride_id uuid, p_expected_status text, p_cash_fallback boolean default false) returns jsonb`

SECURITY DEFINER, EXECUTE for `authenticated`. In order:

1. Lock the ride (`FOR UPDATE`), as `complete_ride_and_pay` does.
2. The caller must be the assigned driver. The status must equal `p_expected_status`
   (`ride_changed` otherwise) and be one of the four active ones above or
   `arrived_at_destination`. Not cargo (`cargo_not_supported`). Not a split ride with an
   accepted invitee (`split_not_supported`): the invitees pay from their own wallets, and
   none of them is asked. Support handles those.
3. Trail proof (`no_trail_proof` otherwise).
4. If `finish_rejected_at` is set and later than `finish_requested_at`: `rider_rejected`.
5. Decide how to charge. A company ride is one with `corporate_account_id`; a wallet ride is
   one paid with `tricicoin` or `mixed`.
   - cash ride: charge now, `finished_via = 'driver_trail'`;
   - wallet or company ride with `finish_confirmed_at >= finish_requested_at`: charge now,
     `driver_trail_rider_confirmed`;
   - wallet ride, `p_cash_fallback`, and the request is at least 60 s old: set
     `payment_method = 'cash'` under the transaction flag `app.ride_payment_to_cash`, charge
     now, `driver_trail_cash_fallback`;
   - company ride, or a payment method other than `tricicoin`/`mixed`, with `p_cash_fallback`:
     `needs_rider` (named `company_needs_rider` in the first draft);
   - otherwise: set `finish_requested_at = now()` if it is null and return `awaiting_rider`.
6. To charge: move the ride through the missing steps, one UPDATE per step, as
   `admin_advance_active_ride` does. `driver_arrived_at` and `pickup_at` keep the values the
   driver's own taps wrote. When this function fills the arrival, the arrival and the start
   both take the time of the trail point at the pickup (as built; the draft said
   `_ride_gps_departure_at`), so a wait the driver never marked is not charged. When the driver
   marked the arrival himself, the start comes from `_ride_gps_departure_at` and the wait is kept. Then
   `complete_ride_and_pay` with the estimate's distance and duration (the snapshot sets the
   price). Return the amount to collect in cash, worked out from the ride row as
   `admin_complete_active_ride` does.
7. Write one row to `rpc_attempt_log` (`driver_finish_ride`, outcome = the result) every time.

### `rider_respond_ride_finish(p_ride_id uuid, p_confirm boolean) returns jsonb`

SECURITY DEFINER, EXECUTE for `authenticated`. Only the ride's passenger, only while
`finish_requested_at` is set and the ride is still active. Sets `finish_confirmed_at` or
`finish_rejected_at` to `now()`. It never charges: the driver's app, which polls the ride every
5 seconds, calls `driver_finish_ride` again and that call charges. This keeps every charge on
the driver's call, so `enforce_ride_transition` and `complete_ride_and_pay` need no new path
for a passenger.

### Push to the passenger

Trigger on `rides` AFTER UPDATE OF `finish_requested_at`, by `cron_http_post` (label
`driver-finish-request`), like `notify_rider_gps_override_request` (00357). A failure never
blocks the request; it lands in `rpc_attempt_log`.

### Patched live function

`enforce_ride_update_columns` (md5 `0b912f46f8ec7e63eca4777c4b28c495`, length 4278 on
2026-11-20) blocks every change
of `payment_method` made with a user's JWT, even inside an RPC. Add one exception next to the
00637 one: an active ride going from `tricicoin` or `mixed` to `cash` while
`app.ride_payment_to_cash = '1'`. Patch the live body with an md5 guard.

## Driver app

- Banner, cancel interception and the three sheets in `DriverTripView`.
- `driverService.finishRide(rideId, expectedStatus, cashFallback)` returns typed results
  (`AppError` codes for `no_trail_proof`, `rider_rejected`, `needs_rider`,
  `ride_changed`).
- While `awaiting_rider`, the existing 5-second poll calls `finishRide` again when the ride
  row shows `finish_confirmed_at` or `finish_rejected_at`.
- A network failure shows "Sin conexión, prueba de nuevo". It is not queued: the
  transition buffer never queues a charge (see `advanceStatus`).
- Ships by OTA (JS only).

## Passenger app and web

- Card in `RideActiveView` and in `apps/web/src/app/track/[id]/page.tsx`, while
  `finish_requested_at` is set and neither answer is.
- `rideService.respondRideFinish(rideId, confirm)`.
- Ships by OTA and the web deploy. A passenger app without the card can't answer, so the
  driver ends up collecting cash, which is the agreed outcome.

## Admin panel

The ride detail shows how it finished, from `finished_via`: "Terminado por el chofer con el
GPS", "con confirmación del pasajero" or "cobrado en efectivo, el pasajero no respondió".

## Copy

Tuteo, no dashes as punctuation. New keys in `driver.json` and `common.json` (es, en, pt).

## Risks

- **Fake GPS.** On a cash ride a fake trail gains the driver nothing: he pays the commission.
  On a wallet ride the passenger has to confirm, and without an answer the passenger pays
  cash in person, so no wallet is touched.
- **Wrong destination pin.** If the pin is far from where the trip really ended, there is no
  point within 100 m of it and the driver is sent to support, as today.
- **Rides that happened without any trail** (app killed the whole time) can't be proved and
  still need support.

## Tests

- `supabase/tests/00697/run.sh`: red before the migration, green after, applied twice and from
  a CRLF copy, with negative tests of each guard. Cases: cash ride from each starting status;
  no pickup point; pickup after dropoff; another driver; passenger confirms; passenger rejects;
  cash fallback before and after 60 s; company ride fallback; cargo; split ride; points from a
  previous driver do not count; wait charge kept only
  when the driver marked it; `enforce_ride_update_columns` still refuses every other
  `payment_method` change.
- Trial in prod inside a rolled-back block with the QA accounts (they dispatch only to each
  other since 00685).
- Unit tests for the driver and passenger services and for the banner's 100 m check.

## Out of scope

- Finding out why the step taps were not sent (ask Denis and Damián what they saw).
- Moving the steps forward automatically from the GPS.
