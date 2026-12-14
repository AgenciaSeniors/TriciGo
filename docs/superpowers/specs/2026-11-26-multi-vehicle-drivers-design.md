# Drivers with more than one vehicle

Jira: TG-6. Date: 2026-11-26, model changed on 2026-12-03. Status: decisions taken; delivery 1 merged (#1311, `00713`), not applied in prod yet; deliveries 2 and 3 planned together in `docs/superpowers/plans/2026-12-09-multi-vehicle-2-choose-vehicle.md` (`00745`). Migration numbers: check master and every open PR before writing each migration (00707 was taken by master on 2026-11-28).

## Why

Some drivers own more than one vehicle (a moto and a triciclo, an auto and a moto). Four drivers asked for it in the drivers' group (13/08, 15/11, 26/11), and today a driver can only have one vehicle. Letting them keep all of them in one account lets them work with whichever they have that day, and gives TriciGo more supply in the vehicle types that run short.

## Decisions

Taken by Eduardo in TG-6 (27/11) and confirmed by Luis Manuel on 2026-12-03, on top of the ones Luis took on 2026-11-26 that still apply.

- **The driver chooses the vehicle he works with.** One chosen vehicle at a time; offers come only for it. He can change it only while offline and without a ride in progress.
- **Up to 3 vehicles per driver**, counting the ones not deleted, of any types. The rule is enforced on the server, not only in the app.
- **Sign-up stays as it is:** a driver registers with one vehicle and is reviewed as today. That vehicle is his chosen vehicle.
- **"Agregar vehículo" after approval:** from the profile. Each new vehicle is reviewed on its own, with its own documents, because the same driver's license does not cover every vehicle type. A vehicle in review or rejected cannot be chosen. The driver keeps working with his chosen vehicle meanwhile. Only an approved driver adds one: a suspended driver cannot (`vehicle_add_while_suspended`), because a suspension is a sanction and adding a vehicle waits until it ends; support can register one for him. Decided on 2026-12-11, after the second code review of PR 2 asked for it.
- **A vehicle never changes account**, whoever writes (an admin and a write without a JWT included): its review, its documents, its rejection note and its plate's rule belong to the account that registered it. To pass a vehicle to another driver, it is removed from this account and the other one registers it, with its own documents and review. Decided on 2026-12-12 by Luis, after three code reviews of PR 1 found cases of a vehicle an admin moved by SQL (no screen does it).
- **One account, one wallet:** the same balance and commission for every vehicle. The approval bonus (00691) is paid once per person, never per vehicle.
- **The driver can delete a vehicle** (sold it, does not want to work with it any more), except the chosen one while he is online or on a ride.
- **The same vehicle may be registered in several accounts** (a friend borrows the triciclo for a week). A vehicle with a real plate is never online in two accounts at the same time.
- **When an account registers a plate that another account already has, the other accounts are notified.** No consent step: the owner may be away, which is exactly when he lends it. The reviewer sees the other accounts with that plate.
- **"Mi vehículo no tiene chapa" for motos and triciclos:** many electric motos and triciclos in Cuba are legal and have no plate. This answers the open question in TG-6 (28/11), where the stopgap is to write `X12345`. A vehicle without a plate is never blocked by another account, since nothing can tell that two registrations are the same vehicle. The passenger sees "Sin chapa" with the vehicle's color, make, model and photo. Autos and Confort still need a plate. For a vehicle without a plate the reviewer accepts the same document as today (for example, the purchase invoice).
- **The vehicles that work today with a filler plate become "Sin chapa" automatically.** The driver does nothing and keeps working.
- **Bicimotos are registered as motos** (Eduardo, 28/11).
- **License:** the reviewer checks the license already on file. If it does not cover the new vehicle type, the vehicle is rejected with that reason and the driver uploads the new license. Adding a vehicle asks for the type, its data, a photo, the registration (circulación) and the operating license when that type needs one. It does not ask again for the ID card or the driver's license.
- **Deleting keeps the row:** old rides still show which vehicle did them.
- **Changing the type or the plate of an approved vehicle sends only that vehicle back to review.** Today it sends the whole profile back and the driver stops working. If it is the chosen vehicle, the change is allowed only offline, and until the vehicle is approved again the driver goes online with another approved vehicle or not at all.
- **Changing the chosen vehicle expires the driver's pending offers.**
- **A Moto Deportiva pilot works only with a moto.** He only receives Moto Deportiva offers, and that service goes only to motos (00679), so with another vehicle chosen nobody could reach him while the passenger's card said a pilot was available. He cannot choose a vehicle that is not a moto, and approving one does not choose it for him (found by the dispatch and money reviewers of 00745).

## Current behaviour this builds on (verified in prod, 2026-11-26)

- `vehicles.driver_id` references `driver_profiles` with no unique constraint: the schema already allows many vehicles per driver. `find_best_drivers` does `INNER JOIN vehicles v ON v.driver_id = dp.id AND v.is_active = true AND v.type = ANY(v_vehicle_types)`, so it offers rides by every active vehicle. That is why 00650 blocked adding a vehicle after approval: a driver added a moto next to his triciclo and started receiving moto offers. With two active vehicles that serve the same ride, a driver would come out of `find_best_drivers` twice, and `dispatch_ride`'s `INSERT … ON CONFLICT DO UPDATE` would fail with "cannot affect row a second time" (the risk TG-6 asks to check first). Today it cannot happen: every driver has one active vehicle.
- `tg_vehicles_client_guard` (00650): an approved or suspended driver cannot add a vehicle (`vehicle_add_after_approval`); a client cannot change `driver_id` or `is_active`; before approval, registering a vehicle deactivates the previous one; changing the type or plate of an approved driver's active vehicle sends the profile to `under_review` (through `app.vehicle_rereview`, which `tg_driver_profiles_protect_admin_fields` lets through).
- 340 approved drivers, each with exactly one active vehicle (163 moto, 103 triciclo, 57 auto, 17 confort). Two accounts have a second, inactive row from a redone onboarding. 471 approved drivers on 2026-11-27, still none with two active vehicles.
- **Neither `rides` nor `ride_offers` records a vehicle.** The passenger app (`ride.service.ts`, "Fetch vehicle") and `get_shared_ride_by_token` read "an active vehicle of the driver" with `limit 1` and no order; `admin_active_ride_context` reads the newest. Delivery 1 fixes it.
- `driver_documents` has no `vehicle_id`: `vehicle_registration`, `vehicle_photo` and `operating_license` belong to the driver. The admin requires `national_id`, `drivers_license`, `vehicle_registration`, `vehicle_photo` and `selfie` to approve.
- Functions that read `vehicles`: `_driver_can_serve_ride`, `admin_active_ride_context`, `admin_add_moto_deportiva_pilot`, `admin_get_online_drivers`, `admin_list_deliveries`, `admin_ride_assist_candidates`, `driver_heartbeat`, `find_best_drivers`, `find_nearby_vehicles`, `get_cargo_vehicle_caps`, `get_public_delivery_by_token`, `get_shared_ride_by_token`, `notify_offline_drivers_for_searching_rides`, `ops_set_driver_status`, `team_daily_metrics`, `tg_driver_profiles_protect_admin_fields`, `tg_vehicles_client_guard`. Client reads: `admin.service.ts`, `delivery.service.ts`, `driver.service.ts` (`getVehicle`, `registerVehicle`, `updateVehicle`, `updateVehicleCargo`), `ride.service.ts`; passenger screens that show the plate: `RideActiveView`, `RideCompleteView`, `WebActiveRideView`, `DriverProfileScreen`, `ride/[id]`, `chat/[rideId]`, and on the web `track/[id]`, `track/share/[token]`, `rides/[id]`, `chat/[rideId]`. In the driver app, `useDriverRide.ts` keeps the vehicle in memory the first time and never renews it (TG-6).
- **Plates are not reliable today.** Of the 351 active vehicles of approved or in-review drivers, 74 (31 motos, 43 triciclos) share their plate with at least one other account, almost all of them placeholders: `X12345` in 22 accounts, `P123456` in 15, `P12345` in 12, and `P00000`, `X123456`, `X00000`, `P000000`, `A12345`. Three plates that look real are each in two accounts. No Auto or Confort plate is shared. **Cause:** the plate field in `onboarding/vehicle-info.tsx` and `profile/edit-vehicle.tsx` shows `P123456` as its placeholder, and `driver:error_plate_invalid` says "formato: X12345 o X123456". The three most repeated plates in prod are exactly those examples. **Why there is no real plate:** many of those vehicles (electric motos and triciclos) legally have none, and the form gave the driver no way to say so. The passenger is shown that filler plate.

## Design

### Data

`vehicles.is_active` keeps its meaning for every reader: **the vehicle the driver works with**. That is why dispatch, the passenger map and the cargo capabilities do not change: they already read the active vehicle, and there is still one per driver. `vehicles` gains:

- A partial unique index `(driver_id) WHERE is_active`: at most one chosen vehicle per driver. It makes TG-6's duplicate-dispatch risk impossible instead of handling it in `find_best_drivers`. Before creating it, the migration checks that no driver has two active vehicles (none on 2026-11-27).
- `review_status text NOT NULL DEFAULT 'pending'`, `CHECK (review_status IN ('pending', 'approved', 'rejected'))`, plus `reviewed_at timestamptz`. Why a vehicle was rejected, and who rejected it, go in `vehicle_review_notes` (one row per vehicle), which only its driver reads: a passenger reads the vehicle row of any of his rides (00713), and the reason is free text about the driver's papers (found by the access reviewer of 00745). Backfill: the active vehicle of every approved or suspended driver becomes `approved`; every other vehicle stays `pending`.
- `removed_at timestamptz`: a deleted vehicle, or one replaced during onboarding. Backfill: the inactive rows left by a redone onboarding get `removed_at`. A removed vehicle is hidden from the driver app, never chosen, and does not count toward the limit.
- `has_plate boolean NOT NULL DEFAULT true`, with `CHECK (has_plate OR type IN ('moto', 'triciclo'))`. When it is `false`, a trigger keeps `plate_number = 'Sin chapa'`: the column stays `NOT NULL`, and the installed apps, which show `plate_number`, show "Sin chapa" without an update.
- `plate_key text`: the plate with only letters and digits, upper case (the same normalization as `plateKey` in `@tricigo/utils` and the 00650 guard). Set by trigger only for an approved vehicle with a plate that passes the checks, `NULL` otherwise (see Plates).
- The limit: a trigger refuses a fourth vehicle not removed (`vehicle_limit`, "Puedes tener hasta 3 vehículos").

`driver_documents.vehicle_id uuid REFERENCES vehicles ON DELETE SET NULL`, required for `vehicle_registration`, `vehicle_photo` and `operating_license`. Backfill: the driver's single active vehicle. A trigger fills it when an app does not send it (every installed version): the chosen vehicle, else the newest one not removed, else none yet, because the onboarding uploads documents before the vehicle and the registration takes them. An installed app only shows the chosen vehicle, so that is the vehicle it means (changed from "reject otherwise" in the plan of deliveries 2 and 3). The storage path rule of 00650 (`driver-docs/<driver_id>/`) does not change.

`ride_offers.vehicle_id` and `rides.vehicle_id` come from delivery 1.

### Choosing the vehicle

All of this runs on the server, so it holds for every app version and for the system paths (the 00540 auto-restore, the auto-offline cron, support releases).

- **`set_current_vehicle(p_vehicle_id)`** (SECURITY DEFINER, `authenticated`): the vehicle is the caller's, approved and not removed; the caller is offline and has no ride in `accepted` … `arrived_at_destination`. It moves `is_active` to that vehicle (through an internal flag the client guard lets through), expires the caller's pending offers (`pending` → `expired`), and records the change. Errors carry a code in DETAIL (`vehicle_not_approved`, `driver_online`, `driver_on_ride`…) and a Spanish message.
- **Going online** (`is_online` false → true, any path) needs a chosen vehicle that is approved and not removed. A client write without one is refused (`no_vehicle_chosen`); a system path leaves the driver offline.
- **One account online per real plate:** going online with a vehicle whose `plate_key` is the chosen vehicle of another online driver is refused (`vehicle_in_use_elsewhere`, naming nothing personal). It has to be atomic: two accounts going online with the same plate at the same instant cannot both pass (for example, a transaction-level advisory lock on the `plate_key` taken before the check). Vehicles without a plate (`plate_key` NULL) are never checked.
- **A vehicle sent back to review** (type or plate change) stops being chosen. That change is allowed only offline when it is the chosen vehicle.
- **Deleting** sets `removed_at` and, if it was chosen, nothing is chosen until the driver picks another. Deleting the chosen vehicle is refused while online or on a ride.

### Dispatch

- `find_best_drivers`, `dispatch_ride`, `accept_ride_v2`, `_driver_can_serve_ride`, `find_nearby_vehicles` and `notify_offline_drivers_for_searching_rides` keep reading the active vehicle, which is now the chosen one. They are not patched: the chosen vehicle of an approved or suspended driver is always approved (a check after every write of `vehicles`, for every writer), which makes a second guard in each reader redundant (decided in the plan of deliveries 2 and 3; `find_best_drivers` is also patched by the open #1376). `notify_offline_drivers_for_searching_rides` targets offline drivers by their chosen vehicle.
- Delivery 1's triggers record the chosen vehicle on each offer and ride.
- Wallet, commission, priority weights, the approval bonus and Moto Deportiva do not change.

### Plates

- **"Mi vehículo no tiene chapa":** a checkbox in the vehicle form, only for motos and triciclos. Checked, the plate field disappears and the vehicle is saved with `has_plate = false`. A vehicle without a plate gets no exclusivity and triggers no notices. Unchecking it and writing a plate is a plate change, so that vehicle goes to review.
- **New plates and plate changes** are validated in the app and on the server. The fields drop the `P123456` placeholder and the error drops the `X12345 o X123456` examples. The text describes the format instead, without a value that can be copied: "Escribe la chapa tal como aparece en la circulación". The server rejects a filler plate, using the rule in the next point (DETAIL `vehicle_plate_placeholder`, whose message points to the "no tiene chapa" checkbox for motos and triciclos).
- **Existing vehicles with a filler plate** become `has_plate = false` in the migration. A plate is a filler when its whole `plate_key` matches `^[A-Z]{0,2}(0+|12345|123456|1234567)$` or `^[A-Z]{0,2}([0-9])\1{4,}$`. The rule is anchored on purpose, so a real plate that only contains `12345` is not touched. Measured on 2026-11-26: 74 active vehicles (44 triciclos, 30 motos; 71 approved, 3 in review), none an Auto or a Confort, and the anchored rule catches exactly the same vehicles as a loose one. TG-6 (28/11) counted 27 `X12345`, 25 `P123456`, 19 `P12345`, 8 `X123456` and 7 `P00000` among active vehicles: re-measure before the migration. Their drivers do nothing and keep working.
- **Real-looking plates registered in more than one account** (three on 2026-11-26) keep their plate with `plate_key = NULL`, so they block nobody. They show up in the panel's vehicle queue as "Chapa repetida" until a reviewer checks them against the circulación.
- **`plate_key` is only set on approval**, for a vehicle with a plate that passes the checks.
- **Notice to the other accounts:** when the normalized plate of a registration or a plate change matches the `plate_key` of non-removed vehicles in other accounts, each of those accounts gets a push and an inbox entry ("Juan P. registró un vehículo con la chapa de tu triciclo"). The name is reduced to first name and initial with `_third_party_person_name`. It goes out at registration, before approval, so a false registration is found before it can work. Sent through `cron_http_post`, at most once per plate, registering account and day (`rate_limits`).

### Driver app

- **Home, next to "Conectarme":** "Trabajas con: Moto · ABC123" (or "Sin chapa"), and "Cambiar" while offline, which opens the list of approved vehicles. While online the line shows without "Cambiar". With no approved chosen vehicle, "Conectarme" explains why and links to "Mis vehículos".
- **Perfil → "Mis vehículos":** each vehicle with its type, plate (or "Sin chapa"), status ("En revisión", "Aprobado", "Rechazado: motivo"), which one is chosen, and "Eliminar" with a confirmation. "Agregar vehículo" hides itself at 3.
- **"Agregar vehículo":** type, make, model, year, color, plate (or "Mi vehículo no tiene chapa" for a moto or a triciclo), capacity, photo, circulación (or what the reviewer accepts for a vehicle without a plate), and the operating license when that type needs it. The vehicle and its documents are saved together and the vehicle stays "En revisión". Cargo settings stay per vehicle (`profile/cargo-settings`), and `edit-vehicle` works by vehicle id.
- **Changing the type or plate of an approved vehicle** warns that that vehicle goes to review and, if it is the chosen one, that it is allowed only offline.
- `getVehicle` returns the chosen vehicle, and the copy `useDriverRide.ts` keeps in memory is renewed when it changes.
- Installed versions keep working with their single vehicle; they cannot add vehicles (the button does not exist there).

### Admin panel

- **A "Vehículos en revisión" queue**, separate from new drivers. The admin and the operator (ops staff, as in 00672) see the vehicle's data and documents, the driver's license on file, and the other accounts with the same plate. Vehicles with a real-looking plate registered in another account are marked "Chapa repetida". They can approve, or reject with a reason, and the driver gets a push. Each decision is recorded in `admin_actions`. The first approval of a driver (`ops_set_driver_status`) approves his onboarding vehicle in the same call.
- **The driver detail page** lists every vehicle with its status, documents and which one is chosen, instead of a single "Vehículo" card.
- "Online drivers", the filters and the live map show the chosen vehicle.

### What the passenger sees

- The vehicle of the ride (`rides.vehicle_id`): plate, color, photo. For a vehicle without a plate, "Sin chapa" next to the color, make, model and photo. The same goes for the shared tracking link, the receipt, the SOS message to trusted contacts, the web pages and the support view.
- **`v_select`** changes so that a passenger can only read the vehicles recorded on their rides (`id IN (SELECT r.vehicle_id FROM rides r WHERE r.customer_id = auth.uid())`) instead of every vehicle of a driver they rode with. 00644's own check rejects a new `SELECT` policy on `vehicles` when 00644 is run again; this change edits `v_select` and does not add a policy.
- **Installed passenger apps** that predate delivery 1 read the vehicle by `driver_id` + `is_active` + `limit 1`, which is the driver's chosen vehicle. During a ride it is the ride's vehicle, because the driver cannot change it with a ride in progress. On a past ride they show the vehicle he has chosen now if the passenger also rode in it, or none. That is accepted. Delivery 1's app change is JS only and ships by OTA.

## Deliveries

Delivery 1 was merged on its own (#1311). Deliveries 2 and 3 ship in one PR (2026-12-09: as few PRs as the rules allow; the server alone gives the driver nothing to use and the screens alone cannot save anything):

1. **The offer and the ride record their vehicle, and the passenger sees that one.** `rides.vehicle_id`, `ride_offers.vehicle_id` (also recalculated when an offer is re-armed), the backfill, the readers, `v_select`, the passenger app and web, the receipt and the SOS message. Two triggers fill the columns with one helper (`_driver_vehicle_for_service`). Nobody notices a change. Plan: `docs/superpowers/plans/2026-11-26-multi-vehicle-1-vehicle-on-ride.md`.
2. **Vehicles on the server.** The new `vehicles` columns and their backfill, the one-chosen index and the limit of 3, the filler plates turned into "Sin chapa", `plate_key`, `set_current_vehicle`, the going-online checks (chosen and approved, one account per real plate), the rewrite of `tg_vehicles_client_guard` for per-vehicle review, documents per vehicle, and the plate notices. The vehicle forms gain the "Mi vehículo no tiene chapa" checkbox and lose the copyable examples, and the passenger screens show "Sin chapa". Drivers with a single vehicle notice nothing.
3. **Several vehicles in the apps and the panel.** "Mis vehículos", "Agregar vehículo", the vehicle choice on the home, the panel queue and the driver detail page. When it ships, the answer "¿Puedo tener más de un vehículo?" changes in the FAQ (TG-32), the driver guide and the group's pinned message.

The changes look JS only, so OTA should be enough. The plan confirms that with `@expo/fingerprint`.

## Testing

- **Each migration's rehearsal** in `supabase/tests/<number>/`: RED without the migration, GREEN applied twice, a CRLF copy, and negative tests of every self-check. Cases:
  - a driver can have at most 3 vehicles not removed, and at most one chosen;
  - choosing is refused online, on a ride, for a vehicle in review, rejected, removed or another driver's, and it expires the pending offers;
  - two approved vehicles of different services: offers come only for the chosen one;
  - going online without an approved chosen vehicle is refused for a client and leaves a system path offline;
  - two accounts with the same real plate cannot both be online with it, including two sessions at the same instant; without a plate they can;
  - the passenger reads only the vehicles of their rides, and the installed apps' query returns the ride's vehicle during a ride;
  - an offer re-armed after its vehicle was replaced (by dispatch and by support) records the vehicle chosen now, and so does the ride that accepts it;
  - a pilot still gets only Moto Deportiva, and cannot work with a vehicle that is not a moto;
  - filler plates become `has_plate = false` with `plate_number = 'Sin chapa'`, and the real-looking shared plates keep their plate with `plate_key = NULL`;
  - an Auto or a Confort cannot be saved without a plate;
  - a placeholder plate is rejected on a new registration and on a plate change.
- **A rehearsal in prod inside a rolled-back block**, with the QA accounts (QA Moto, QA Auto, QA Confort, QA Pasajero).
- **vitest** for the app logic (the vehicle choice, the vehicle list, plate validation) and `pnpm check-types`.
- **An emulator round** with QA Moto: add an auto, approve it from the panel, choose it and get an auto ride, choose the moto and get a moto ride; the passenger sees the right vehicle and plate each time, also in the history and the receipt.
- This touches dispatch and access: `cross-plan-tricigo` on the plan before code, then the dispatch, access and schema reviewers and `cross-review-tricigo` on each PR.

## Accepted limits

- **A borrowed vehicle without a plate can be online in two accounts at once:** nothing identifies it.
- **One vehicle without a plate could be used to approve several accounts.** The reviewer catches it by looking at the photos, as today.
- **Installed passenger apps show the driver's current vehicle on a past ride**, or none (see "What the passenger sees").

## Out of scope

- `acceptance_rate` also counts offers another driver took first (`superseded`), which lowers every driver's rate under parallel dispatch. It is a separate fix.
- **A triciclo with 12 seats can only be registered with 8** (drivers' group, 27/11): a separate decision on capacity limits.
- Per-vehicle earnings or statistics.

## Rejected

- **Offers for every vehicle the driver marks available, at once** (Luis, 2026-11-26), with a "Disponible para viajes" switch per vehicle, the others out of service during a ride, and a "No tengo el ___ conmigo" button to decline without penalty. Replaced by choosing one vehicle (Eduardo, TG-6, 27/11; Luis, 2026-12-03): dispatch stays as it is, there is no per-vehicle service state to keep in sync, and the driver works with the vehicle he has with him. It loses "whichever ride comes first".
- **One vehicle per type, four at most** (Luis, 2026-11-26): replaced by up to 3 of any types. With one chosen vehicle, two of the same type do no harm.
- **Bringing the other vehicles back when the driver returns near where he left them:** the app cannot know where the vehicles are.
- **The owner's consent before another account registers his vehicle:** the lending owner may be away, which is exactly when he lends it. A notice plus the reviewer's check covers impersonation.
- **Identifying the vehicle by plate as it is today:** 74 vehicles share filler plates, and exclusivity would block those drivers whenever two of them are online at once.
- **Keeping the filler plates and allowing duplicates:** the data would keep lying, the passenger would keep seeing a fake plate, and new drivers would keep copying the examples.
- **A wallet or account per vehicle:** one person, one account.
