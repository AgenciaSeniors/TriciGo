# Drivers with more than one vehicle

Date: 2026-11-26. Status: decisions taken with the owner (Luis Manuel). Not implemented. Next free migration number on 2026-11-26: **00707** (master ends at 00704; open PRs hold 00705 #1287, 00706 #1289, 00662 #1160 and 00569 #965). Check master and every open PR again before writing each migration.

## Why

Some drivers own more than one vehicle (a moto and a triciclo, or one of each type). Letting them work with all of them gives them more rides, and gives TriciGo more supply in the vehicle types that run short. Today a driver can only have one vehicle.

## Decisions (owner, 2026-11-26)

- **Sign-up stays as it is:** a driver registers with one vehicle and is reviewed as today.
- **"Agregar vehículo" after approval:** from the profile. Each new vehicle is reviewed on its own, because the same driver's license does not cover every vehicle type. The driver keeps working with his approved vehicles while a new one is in review.
- **One account, one wallet:** the same balance and commission for every vehicle. The approval bonus (00691) is paid once per person, never per vehicle.
- **"Disponible para viajes" per vehicle:** a switch the driver controls.
- **The driver can delete a vehicle** (sold it, does not want to work with it any more).
- **Offers for every vehicle marked available.** Once the driver accepts a ride, his other vehicles stop being in service until that ride ends. When it ends (completed or canceled), every vehicle he had marked available is back in service, even if he is not next to it. The offer shows the vehicle type and the price, and the driver decides.
- **"No tengo el ___ conmigo" on an offer:** declines the offer without counting against the driver's acceptance rate, and takes that vehicle out of service until his next ride ends or until he switches it on again.
- **The same vehicle may be registered in several accounts** (a friend borrows the triciclo for a week). A vehicle with an approved plate is never in service in two accounts at the same time.
- **When an account registers a plate that another account already has, the other accounts are notified.** No consent step: the owner may be away, which is exactly when he lends it. The reviewer sees the other accounts with that plate.
- **"Mi vehículo no tiene chapa" for motos and triciclos:** many electric motos and triciclos in Cuba are legal and have no plate. A vehicle without a plate is never blocked by another account, since nothing can tell that two registrations are the same vehicle. The passenger sees "Sin chapa" with the vehicle's color, make, model and photo. Autos and Confort still need a plate. For a vehicle without a plate the reviewer accepts the same document as today (for example, the purchase invoice).
- **The vehicles that work today with a filler plate become "Sin chapa" automatically.** The driver does nothing and keeps working.
- **One vehicle per type, four at most.** Nobody drives two motos at once; two motos driven by two people is a fleet (`driver_fleets`), each person with an account.
- **An Auto ride for a driver with an Auto and a Confort** is recorded with the Auto.
- **License:** the reviewer checks the license already on file. If it does not cover the new vehicle type, the vehicle is rejected with that reason and the driver uploads the new license. Adding a vehicle asks for the type, its data, a photo, the registration (circulación) and the operating license when that type needs one. It does not ask again for the ID card or the driver's license.
- **Deleting keeps the row:** old rides still show which vehicle did them. A vehicle on an active ride cannot be deleted. A driver who deletes his last approved vehicle cannot go online until he adds another.
- **Going online needs at least one vehicle in service.**
- **Changing the type or the plate of an approved vehicle sends only that vehicle back to review.** Today it sends the whole profile back and the driver stops working.
- **Moto Deportiva is unchanged:** a pilot only receives Moto Deportiva offers, whatever other vehicles he has.

## Current behaviour this builds on (verified in prod, 2026-11-26)

- `vehicles.driver_id` references `driver_profiles` with no unique constraint: the schema already allows many vehicles per driver. `find_best_drivers` does `INNER JOIN vehicles v ON v.driver_id = dp.id AND v.is_active = true AND v.type = ANY(v_vehicle_types)`, so it already offers rides by any active vehicle. That is why 00650 blocked adding a vehicle after approval: a driver added a moto next to his triciclo and started receiving moto offers.
- `tg_vehicles_client_guard` (00650): an approved or suspended driver cannot add a vehicle (`vehicle_add_after_approval`); a client cannot change `driver_id` or `is_active`; before approval, registering a vehicle deactivates the previous one; changing the type or plate of an approved driver's active vehicle sends the profile to `under_review` (through `app.vehicle_rereview`, which `tg_driver_profiles_protect_admin_fields` lets through).
- 340 approved drivers, each with exactly one active vehicle (163 moto, 103 triciclo, 57 auto, 17 confort). Two accounts have a second, inactive row from a redone onboarding.
- **Neither `rides` nor `ride_offers` records a vehicle.** The passenger app (`ride.service.ts`, "Fetch vehicle") and `get_shared_ride_by_token` read "an active vehicle of the driver" with `limit 1` and no order; `admin_active_ride_context` reads the newest. With two active vehicles the passenger could see the wrong plate.
- `driver_documents` has no `vehicle_id`: `vehicle_registration`, `vehicle_photo` and `operating_license` belong to the driver. The admin requires `national_id`, `drivers_license`, `vehicle_registration`, `vehicle_photo` and `selfie` to approve.
- **Rejecting an offer never reaches the server.** `IncomingRideCard`'s `onReject` only hides the card; the offer stays `pending` and expires. `tg_ride_offer_refresh_acceptance` sets `acceptance_rate = accepted / all offers` (expired and superseded included), and the rate weighs 0.10 in the `find_best_drivers` composite. Average among approved drivers: 56.4 %.
- `find_best_drivers` skips drivers with a ride in `accepted`, `driver_en_route`, `arrived_at_pickup` or `in_progress`, but not `arrived_at_destination`: there the driver can already receive offers of any type.
- Functions that read `vehicles`: `_driver_can_serve_ride`, `admin_active_ride_context`, `admin_add_moto_deportiva_pilot`, `admin_get_online_drivers`, `admin_list_deliveries`, `admin_ride_assist_candidates`, `driver_heartbeat`, `find_best_drivers`, `find_nearby_vehicles`, `get_cargo_vehicle_caps`, `get_public_delivery_by_token`, `get_shared_ride_by_token`, `notify_offline_drivers_for_searching_rides`, `ops_set_driver_status`, `team_daily_metrics`, `tg_driver_profiles_protect_admin_fields`, `tg_vehicles_client_guard`. Client reads: `admin.service.ts`, `delivery.service.ts`, `driver.service.ts` (`getVehicle`, `registerVehicle`, `updateVehicle`, `updateVehicleCargo`), `ride.service.ts`; passenger screens that show the plate: `RideActiveView`, `RideCompleteView`, `WebActiveRideView`, `DriverProfileScreen`, `ride/[id]`, `chat/[rideId]`, and on the web `track/[id]`, `track/share/[token]`, `rides/[id]`, `chat/[rideId]`.
- **Plates are not reliable today.** Of the 351 active vehicles of approved or in-review drivers, 74 (31 motos, 43 triciclos) share their plate with at least one other account, almost all of them placeholders: `X12345` in 22 accounts, `P123456` in 15, `P12345` in 12, and `P00000`, `X123456`, `X00000`, `P000000`, `A12345`. Three plates that look real are each in two accounts. No Auto or Confort plate is shared. **Cause:** the plate field in `onboarding/vehicle-info.tsx` and `profile/edit-vehicle.tsx` shows `P123456` as its placeholder, and `driver:error_plate_invalid` says "formato: X12345 o X123456". The three most repeated plates in prod are exactly those examples. **Why there is no real plate:** many of those vehicles (electric motos and triciclos) legally have none, and the form gave the driver no way to say so (owner, 2026-11-26). The passenger is shown that filler plate.

## Design

### Data

`vehicles` gains:

- `review_status text NOT NULL DEFAULT 'pending'`, `CHECK (review_status IN ('pending', 'approved', 'rejected'))`, plus `review_reason text`, `reviewed_by uuid`, `reviewed_at timestamptz`. Backfill: the active vehicle of every approved or suspended driver becomes `approved`; every other vehicle stays `pending`.
- `available boolean NOT NULL DEFAULT true`: the driver's "Disponible para viajes" switch.
- `removed_at timestamptz`. `is_active = false` keeps meaning "no longer part of the account" (replaced during onboarding, or deleted by the driver); `removed_at` records when. A removed vehicle is hidden from the driver app and never in service.
- `has_plate boolean NOT NULL DEFAULT true`, with `CHECK (has_plate OR type IN ('moto', 'triciclo'))`. When it is `false`, a trigger keeps `plate_number = 'Sin chapa'`: the column stays `NOT NULL`, and the installed apps, which show `plate_number`, show "Sin chapa" without an update.
- `plate_key text`: the plate with only letters and digits, upper case (the same normalization as `plateKey` in `@tricigo/utils` and the 00650 guard). Set by trigger only for an approved vehicle with a plate that passes the checks, `NULL` otherwise (see Plates).
- A partial unique index `(driver_id, type) WHERE is_active`: one vehicle per type. Auto and Confort are different types.

`driver_documents.vehicle_id uuid REFERENCES vehicles ON DELETE SET NULL`, required for `vehicle_registration`, `vehicle_photo` and `operating_license`. Backfill: the driver's single active vehicle. A trigger fills it when an app that does not send it (every installed version) uploads during onboarding and the driver has exactly one active vehicle, and rejects the upload otherwise. The storage path rule of 00650 (`driver-docs/<driver_id>/`) does not change.

`ride_offers.vehicle_id` and `rides.vehicle_id` (`uuid REFERENCES vehicles ON DELETE SET NULL`). Backfill `rides.vehicle_id` with the driver's current active vehicle (today exactly one each), which is what the passenger already sees. `ride_offers.decline_reason text`, used for `vehicle_not_with_me`.

`vehicle_service (vehicle_id uuid PK, driver_id uuid, plate_key text, since timestamptz)`: the vehicles in service right now. A partial unique index on `plate_key WHERE plate_key IS NOT NULL` makes "one account at a time per vehicle" atomic: when two accounts claim the same plate at the same instant, one insert wins and the other gets a unique violation, which the functions turn into `vehicle_in_use_elsewhere`. Lock table: RLS on, no policies, GRANT to `service_role` only; drivers read their own state through an RPC.

### When a vehicle is in service

All of this runs on the server, in triggers and RPCs, so it holds for every app version and for the system paths (the 00540 auto-restore, the auto-offline cron, support releases).

| Event | What happens to `vehicle_service` |
|---|---|
| The driver goes online (`is_online` false → true) | Claims every vehicle that is approved, available and not removed, except those whose plate another account holds. If none is claimed, a client write is rejected (`no_vehicle_in_service`, with the vehicle in use elsewhere named when that is the reason) and a system path leaves the driver offline. |
| The driver goes offline (any path) | Releases all his rows. |
| The driver switches a vehicle on or off while online (`set_vehicle_available`) | Claims or releases it at once. A claim refused because another account holds the plate keeps `available = true` and returns `vehicle_in_use_elsewhere`. |
| The driver gets a ride (`rides.driver_id` set, by `accept_ride_v2`, a support assignment or the 00686 reclaim) | Keeps only `rides.vehicle_id`; releases the others, so another account can use them meanwhile. |
| That ride leaves him (completed, canceled, disputed, or `driver_id` changes) | Claims again every vehicle that is approved, available and not removed, except the ones another account took meanwhile. |
| "No tengo el ___ conmigo" (`decline_offer_vehicle_not_with_me`) | Releases that vehicle. It comes back at the end of his next ride or when he switches it on again. |
| A vehicle is removed, rejected or sent back to review | Releases it. |

Because the other vehicles are released while the driver has a ride, the `arrived_at_destination` gap closes: at that point only offers for the vehicle in use can reach him.

### Dispatch

- `find_best_drivers` joins `vehicle_service` (instead of `vehicles.is_active`) and returns the `vehicle_id` it matched. When two of the driver's vehicles in service match (an Auto ride, Auto and Confort in service) it picks the exact type first. Adding the output column changes the return type, so it is `DROP` + `CREATE` with the same arguments, the same ACL (00610 revoked it from clients) and its callers checked. Start from the live body (`pg_get_functiondef`), keeping every patch it carries (00650 Confort, 00679 Moto Deportiva, 00685 test accounts).
- `dispatch_ride` stores that `vehicle_id` in each `ride_offers` row.
- `accept_ride_v2` copies `ride_offers.vehicle_id` to `rides.vehicle_id` and rejects with `vehicle_not_in_service` when that vehicle is no longer in service. Support assignments and `_driver_can_serve_ride` pick the vehicle the same way `find_best_drivers` does.
- `notify_offline_drivers_for_searching_rides` targets offline drivers, who have no `vehicle_service` rows: it matches on vehicles that are approved, available and not removed.
- `find_nearby_vehicles` returns one row per driver (the vehicle of the requested type when there is one), so a driver with two vehicles in service does not show twice on the passenger map. Its return shape does not change.
- The other readers move from "an active vehicle of the driver" to the right vehicle: `rides.vehicle_id` for a ride, approved and not removed for a driver.
- Wallet, commission, priority weights, the approval bonus and Moto Deportiva do not change.

### Declining "No tengo el ___ conmigo"

`decline_offer_vehicle_not_with_me(p_offer_id)` (SECURITY DEFINER, `authenticated`): the offer must be `pending` and the caller's, and the caller must have more than one vehicle in service (otherwise `single_vehicle`; the app only shows the button in that case). It sets `status = 'rejected'`, `decline_reason = 'vehicle_not_with_me'`, `responded_at = now()`, and releases that vehicle. `tg_ride_offer_refresh_acceptance` leaves those rows out of both counts. It cannot be used to decline rides for free: the driver stops receiving offers for that vehicle.

### Plates

- **"Mi vehículo no tiene chapa":** a checkbox in the vehicle form, only for motos and triciclos. Checked, the plate field disappears and the vehicle is saved with `has_plate = false`. A vehicle without a plate gets no exclusivity and triggers no notices: it is never blocked by another account. Unchecking it and writing a plate is a plate change, so that vehicle goes to review.
- **New plates and plate changes** are validated in the app and on the server. The fields drop the `P123456` placeholder and the error drops the `X12345 o X123456` examples. The text describes the format instead, without a value that can be copied: "Escribe la chapa tal como aparece en la circulación". The server rejects a filler plate, using the rule in the next point (DETAIL `vehicle_plate_placeholder`, whose message points to the "no tiene chapa" checkbox for motos and triciclos).
- **Existing vehicles with a filler plate** become `has_plate = false` in the migration. A plate is a filler when its whole `plate_key` matches `^[A-Z]{0,2}(0+|12345|123456|1234567)$` or `^[A-Z]{0,2}([0-9])\1{4,}$`. The rule is anchored on purpose, so a real plate that only contains `12345` is not touched. Measured on 2026-11-26: 74 active vehicles (44 triciclos, 30 motos; 71 approved, 3 in review), none an Auto or a Confort, and the anchored rule catches exactly the same vehicles as a loose one. Their drivers do nothing and keep working. The server uses the same rule to reject a filler plate on a new registration or a plate change.
- **Real-looking plates registered in more than one account** (three today) keep their plate with `plate_key = NULL`, so they block nobody. They show up in the panel's vehicle queue as "Chapa repetida" until a reviewer checks them against the circulación.
- **`plate_key` is only set on approval**, for a vehicle with a plate that passes the checks.
- **Notice to the other accounts:** when the normalized plate of a registration or a plate change matches the `plate_key` of non-removed vehicles in other accounts, each of those accounts gets a push and an inbox entry ("Juan P. registró un vehículo con la chapa de tu triciclo"). The name is reduced to first name and initial with `_third_party_person_name`. It goes out at registration, before approval, so a false registration is found before it can work. Sent through `cron_http_post`, at most once per plate, registering account and day (`rate_limits`).

### Driver app

- **Perfil → "Mis vehículos":** each vehicle with its type, plate (or "Sin chapa"), status ("En revisión", "Aprobado", "Rechazado: motivo") and the "Disponible para viajes" switch; "Eliminar" with a confirmation. "Agregar vehículo" at the top only offers the types the driver does not have yet, and hides itself when he has all four.
- **"Agregar vehículo":** type, make, model, year, color, plate (or "Mi vehículo no tiene chapa" for a moto or a triciclo), capacity, photo, circulación (or what the reviewer accepts for a vehicle without a plate), and the operating license when that type needs it. The vehicle and its documents are saved together and the vehicle stays "En revisión". Cargo settings stay per vehicle (`profile/cargo-settings`).
- **Home, next to "Conectarme":** "Trabajando con: Moto, Triciclo", plus a line for each vehicle that could not go into service ("El auto está en uso en otra cuenta"). The switch reads the state from `get_my_vehicle_service()`.
- **Offer card:** the vehicle type in large letters, and "No tengo el ___ conmigo" when the driver has more than one vehicle in service.
- **Changing the type or plate of an approved vehicle** warns that that vehicle goes to review, and that the others keep working.
- Installed versions keep working with their single vehicle; they cannot add vehicles (the button does not exist there).

### Admin panel

- **A "Vehículos en revisión" queue**, separate from new drivers. The admin and the operator (ops staff, as in 00672) see the vehicle's data and documents, the driver's license on file, and the other accounts with the same plate. Vehicles with a real-looking plate registered in another account are marked "Chapa repetida". They can approve, or reject with a reason, and the driver gets a push. Each decision is recorded in `admin_actions`. The first approval of a driver (`ops_set_driver_status`) approves his onboarding vehicle in the same call.
- **The driver detail page** lists every vehicle with its status and documents, instead of a single "Vehículo" card.
- "Online drivers" and the live map show the vehicles each driver has in service.

### What the passenger sees

- The vehicle of the ride (`rides.vehicle_id`): plate, color, photo. For a vehicle without a plate, "Sin chapa" next to the color, make, model and photo. The same goes for the shared tracking link, the receipt, the SOS message to trusted contacts, the web pages and the support view.
- **`v_select`** changes so that a passenger can only read the vehicles recorded on their rides (`id IN (SELECT r.vehicle_id FROM rides r WHERE r.customer_id = auth.uid())`) instead of every vehicle of a driver they rode with. 00644's own check rejects a new `SELECT` policy on `vehicles` when 00644 is run again; this change edits `v_select` and does not add a policy.
- **Installed passenger apps** that predate delivery 1 read the vehicle by `driver_id` + `is_active` + `limit 1`. With the new policy that is the ride's vehicle while the driver has one active vehicle. With two active vehicles that the passenger rode both, they can show the other plate: RLS cannot know which ride the query is for (plan review of delivery 1, R1). So delivery 3 starts only when those builds are gone (no passenger build without delivery 1 in `app_opens` for 14 days, 00622) or behind a forced minimum version. Delivery 1's app change is JS only and ships by OTA.

## Deliveries

Each one can be merged on its own:

1. **The offer and the ride record their vehicle, and the passenger sees that one.** `rides.vehicle_id`, `ride_offers.vehicle_id` (also recalculated when an offer is re-armed), the backfill, the readers, `v_select`, the passenger app and web, the receipt and the SOS message. Two triggers fill the columns with one helper (`_driver_vehicle_for_service`), so `find_best_drivers`, `dispatch_ride` and `accept_ride_v2` do not change in this delivery; delivery 2 makes the helper read `vehicle_service`. Nobody notices a change. Plan: `docs/superpowers/plans/2026-11-26-multi-vehicle-1-vehicle-on-ride.md`.
2. **Vehicles in service, one account per plate.** The new `vehicles` columns and their backfill, the filler plates turned into "Sin chapa", `plate_key`, `vehicle_service` with its triggers and RPCs, dispatch through `vehicle_service`, and the decline RPC (its button does not show yet, since every driver has one vehicle). The vehicle forms gain the "Mi vehículo no tiene chapa" checkbox and lose the copyable examples, and the passenger screens show "Sin chapa". Drivers with a single vehicle notice nothing: no plate shared today gets a `plate_key`, so no account is blocked by another.
3. **Several vehicles.** The rewrite of `tg_vehicles_client_guard` for per-vehicle review, documents per vehicle, "Mis vehículos" and "Agregar vehículo", the panel queue, the notices to other accounts, and the offer button. It starts only when the passenger builds without delivery 1 are gone (see "What the passenger sees").

The changes look JS only, so OTA should be enough. The plan confirms that with `@expo/fingerprint`.

## Testing

- **Each migration's rehearsal** in `supabase/tests/<number>/`: RED without the migration, GREEN applied twice, a CRLF copy, and negative tests of every self-check. Cases:
  - two accounts with the same plate cannot both be in service, including two sessions claiming it at the same time;
  - accepting a ride narrows service to the ride's vehicle, and the end of the ride widens it again, skipping what another account took;
  - going offline releases everything;
  - a decline for "vehicle not with me" does not move the acceptance rate;
  - the passenger reads only the vehicles of their rides, and the installed apps' query shape returns the ride's vehicle while the driver has one active vehicle;
  - an offer re-armed after its vehicle was replaced (by dispatch and by support) records the vehicle active now, and so does the ride that accepts it;
  - an Auto ride with Auto and Confort in service records the Auto;
  - a pilot still gets only Moto Deportiva;
  - filler plates become `has_plate = false` with `plate_number = 'Sin chapa'`, and the real-looking shared plates keep their plate with `plate_key = NULL`;
  - two accounts with the same vehicle without a plate can both be in service;
  - an Auto or a Confort cannot be saved without a plate;
  - a placeholder plate is rejected on a new registration and on a plate change.
- **A rehearsal in prod inside a rolled-back block**, with the QA accounts (QA Moto, QA Auto, QA Confort, QA Pasajero).
- **vitest** for the app logic (which vehicles the home lists, when the offer button shows, plate validation) and `pnpm check-types`.
- **An emulator round** with the QA accounts for each delivery that changes a screen.
- This touches dispatch and access: `cross-plan-tricigo` on the plan before code, then the dispatch, access and schema reviewers and `cross-review-tricigo` on each PR.

## Accepted limits

- **A borrowed vehicle without a plate can be in service in two accounts at once:** nothing identifies it. The account that does not have it receives its offers and declines them with "No tengo el ___ conmigo", which does not count against it.
- **One vehicle without a plate could be used to approve several accounts.** The reviewer catches it by looking at the photos, as today.

## Out of scope

- `acceptance_rate` also counts offers another driver took first (`superseded`), which lowers every driver's rate under parallel dispatch. It is a separate fix.
- Per-vehicle earnings or statistics.

## Rejected

- **Bringing the other vehicles back when the driver returns near where he left them:** the app cannot know where the vehicles are if the driver left home without a ride, so it gave a certainty it does not have.
- **One vehicle in service at a time, chosen with a selector:** loses "whichever ride comes first", which is the point of the feature.
- **The owner's consent before another account registers his vehicle:** the lending owner may be away, which is exactly when he lends it. A notice plus the reviewer's check covers impersonation.
- **Identifying the vehicle by plate as it is today:** 74 vehicles share filler plates, and exclusivity would block those drivers whenever two of them are online at once.
- **Keeping the filler plates and allowing duplicates:** the data would keep lying, the passenger would keep seeing a fake plate, and new drivers would keep copying the examples.
- **A wallet or account per vehicle:** one person, one account.
