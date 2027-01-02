# Moto Deportiva without a pilot list

Decided by Eduardo on 2026-12-25. Today a super admin adds every pilot by phone
(`moto_deportiva_pilots`, 00679), a pilot only gets Moto Deportiva offers, the fare is the moto
fare minus 200 CUP computed by the app, and the card shows "busy" while another Moto Deportiva
request is searching. Many drivers have asked to join, so it stops being occasional.

## Decisions

1. **The driver marks his moto as sport** when he adds or edits it ("Es moto deportiva", only for
   `vehicle_type = 'moto'`). The mark goes through the vehicle review that already exists (00745):
   an operator confirms it with the photo before the moto gets Moto Deportiva offers. While the mark
   is under review, or if it is rejected, the moto keeps working as a regular moto.
2. **A sport moto is a moto.** It gets regular moto offers and, in addition, Moto Deportiva offers.
   Moto Deportiva requests go only to sport motos.
3. **Same price as the moto, editable like any vehicle.** The −200 offset goes away. Moto Deportiva is
   priced from its own `pricing_rules` and `service_type_configs`, which start as an exact copy of the
   moto's, and the panel's Pricing page gets a Moto Deportiva tab.
4. **No "busy".** The card is requestable while at least one approved sport moto is online, fresh and
   free, like any vehicle. The 120 s "Cambiar a Moto" fallback stays.
5. **The rider is told.** When a sport moto takes a regular moto request, the rider sees that the
   driver comes on a sport motorbike ("Tu conductor viene en una moto deportiva") on the driver card
   of the active ride (app and web) and in the "Conductor asignado" push. The rider can still cancel
   free within the existing grace window (120 s), so nobody is stuck with a sport moto they did not
   want. A Moto Deportiva request needs no notice.
6. **The notice stays:** "Avísame", the waitlist and the cooldown push when a sport moto goes online.

## Also asked on 2026-12-25

- The driver is told by push when his sport mark is approved or rejected, with the reason.
- The card hides while no approved sport moto exists, instead of showing grey.
- Pending sport marks count in the panel's home and bell (the vehicle review queue).
- Everything the panel does for a service (Pricing tab and rules) works for Moto Deportiva.

## Server (00856)

- `vehicles.sport_status text` — `NULL` (not sport), `pending`, `approved`, `rejected` — plus
  `sport_review_notes` in `vehicle_review_notes`. CHECK: not NULL only for `vehicle_type = 'moto'`.
  A type change away from moto clears it (`tg_vehicles_client_guard`). A client can only set it to
  `pending` or `NULL`; only `ops_review_vehicle` (admins and operators, bound to the card token) sets
  `approved`/`rejected`. Marking sport on an approved moto does NOT send the moto itself back to review.
- `_md_driver_allowed(driver, service)`: `moto_deportiva` → the chosen vehicle is a moto with
  `sport_status = 'approved'`; any other service → `true` (pilots stop being excluded from regular
  rides). Every body that calls it (`find_best_drivers`, `notify_offline_drivers_for_searching_rides`,
  `_driver_can_serve_ride`, `admin_ride_assist_candidates`) keeps its `-- 00679` line unchanged.
- `_moto_deportiva_raw_status()`: count approved sport motos instead of pilots; drop the "searching
  < 150 s" busy rule (it still returns `busy` never; the apps keep handling the value).
- The online trigger and the activation notice read sport motos instead of pilots.
- 00745's pilot triggers (`pilot_needs_moto`, `moto_deportiva_pilots_need_moto`) are removed: the
  condition is now true by construction.
- Losing the mark with an offer on the screen: `_chosen_vehicle_carries` (00861) asks for it, so the
  sport offers are withdrawn and a ride is not assigned. A new photo (a document) reviews the mark
  again. An approval needs a photo the reviewer can open.
- A price band in use never has a minimum under the one of its service: the panel refuses to save it, and
  the quote never goes under it, because the server refuses the ride.
- The waitlist notice is of a real driver, to real accounts (`_moto_deportiva_send_notice`).
- Backfill: each current pilot's chosen moto gets `sport_status = 'approved'`; a pilot without one
  stops the migration. The pilot table stays
  (no writes) for history and is dropped in a later migration.
- Pricing: copy the current `moto_standard` USD values into every `moto_deportiva` band (minimum
  included) and the service row (all but its minimum: it is the floor the server refuses a ride
  under, and fares quoted before the migration or without reading the offset are 200 lower), then `recompute_cup_from_usd_prices()`. Set
  `moto_deportiva_price_offset_cup` to `0`, so installed apps (which still add the offset to the moto
  fare) quote the moto price.
- md5 guard on every patched body, live bodies copied from prod, rehearsal in
  `supabase/tests/<n>/` (red without it, green twice, CRLF copy, negative tests), prod rehearsal in a
  reverted block with QA Moto.

## Apps

- `packages/api` `getLocalFareEstimate`: Moto Deportiva priced like any service (no recursion into
  `moto_standard`); remove `applyMotoDeportivaOffset` and the offset constants.
- Driver app: the checkbox in add-vehicle and edit-vehicle (moto only), the state in the vehicle list
  ("Deportiva: en revisión / aprobada / rechazada + motivo"), i18n es/en/pt.
- Panel: the vehicle review card shows the sport mark with approve/reject; `/moto-deportiva` lists
  sport motos (approved and pending) instead of add/remove by phone; Pricing gets the tab and the
  option. `ops_vehicles_to_review` counts pending sport marks.
- Rider app and web: the active-ride driver card (app `RideActiveView`, web `/track/[id]`) shows the
  sport line when `rides.vehicle_is_sport` and the ride is not `moto_deportiva` nor a delivery. The
  column is written when the ride gets its vehicle and stays with that assignment: read from the mark
  of today, the line went away when the moto lost it a minute after the driver took the ride.
  The Moto Deportiva card already handles the statuses.
- Server: `notify_ride_status_change` adds the sport line to the `accepted` push in that same case
  (md5-guarded, keeps its `-- 00699`/`-- 00702`/`-- 00739`/`-- 00815` lines).

## Known gap

Until riders update, a price change on Moto Deportiva reaches only the new apps: installed apps quote
the moto price (moto fare + 0). The server checks only the Moto Deportiva minimum and ceiling, so it
does not reject them. Keep the Moto Deportiva minimum ≤ the moto's until the update is out.

## Order

Migration, then the merge (panel), then the OTA of the driver and rider apps.

## Review

Touches money (pricing), dispatch and access: cross-plan-tricigo before code.
