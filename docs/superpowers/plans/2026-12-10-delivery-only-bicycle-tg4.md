# TG-4: bicycles for deliveries only, and a "deliveries only" mode for every driver

Status: reviewed in two rounds; what round 2 left open was fixed here without a third round. No code yet. TG-67 was merged into TG-4.

## Goal

1. A person with a bicycle signs up as a courier, is approved from the panel and receives only deliveries, never passenger rides.
2. Any other driver can switch to "Solo mensajería" in the app and switch back whenever they want.

## Decisions

| Topic | Decision | Source |
| --- | --- | --- |
| "Solo viajes" | Stays. It is today's "Acepta carga" off, and those drivers (178 on 10/12) do not change | Task owner, 10/12 |
| Bicycle documents | ID card, selfie, photo of the bicycle. No driver's license, no registration | Task owner, 10/12 |
| Where the mode is chosen | Driver home, next to "Conectarme", saved in the profile | Task proposal, accepted 10/12 |
| Support | Cannot offer or assign a passenger ride to a "Solo mensajería" driver. A driver whose vehicle serves that ride is listed, marked and disabled. A bicycle serves no passenger service, so it is not listed there, as an Auto is not listed on a moto ride | Task owner, 10/12, bicycles out of the list included |
| Panel | Mark, count and filter | Task owner, 10/12 |
| Bicycle price | 20 % less than the moto. Replaces the fixed amount of 27/11 | Task owner, 10/12 |
| Bicycle load | 15 kg at most, no special distance limit; the offer shows distance and weight | TG-4 comment, 27/11 |
| Bicimoto | It is a moto: rides and deliveries. The sign-up card says so | Eduardo, 28/11 |
| Money and reputation | Do not change with the mode | Task proposal, accepted 10/12 |

The three choices a driver ends up with:

| Choice | `vehicles.accepts_cargo` | `driver_profiles.cargo_only` | Passenger rides | Deliveries |
| --- | --- | --- | --- | --- |
| Solo viajes | false | false | yes | no |
| Viajes y mensajería | true | false | yes | yes |
| Solo mensajería | true | true | no | yes |
| Bicycle (fixed) | true | true | no | yes |

## Migrations

Numbers on 2026-12-10 in the afternoon: #1319 took 00741, so this work uses 00779, 00780 and 00781. Check master and every open PR again before each push.

### 00779: the enum value, alone in its file

`ALTER TYPE public.vehicle_type ADD VALUE IF NOT EXISTS 'bicicleta'`. It cannot be used in the transaction that adds it, and it cannot be removed afterwards.

### 00780 (service and price) and 00781 (mode and dispatch)

Split in two while implementing, so that the price can be rehearsed and reviewed on its own. 00780 is "Service and price" below; 00781 is the rest. Between the two, only a test account could order a bicycle, and no driver would get it.

**Base.** 00726 is in master and was not applied in production on 10/12. 00781 requires it: the patches start from the bodies 00726 leaves and stop on any other body. Before writing the patches, read the live bodies again.

**Service and price**

- `service_type_configs` gets `bicicleta_envio` with `max_passengers = 0` and `is_active = true`, because the fare floor, the snapshot and `accept_ride_v2` need an active service. Who can order it is a separate setting, `platform_config.bicicleta_public`, which starts at `false`: until it is `true`, only a test account (`users.is_test`) can create a bicycle delivery, and 00685 sends those only to test drivers. Opening it is the last release step.
- `platform_config.bicicleta_discount_pct` starts at 20; the reader accepts 0 to 90 and falls back to 20. `f = 1 - pct / 100`.
- `_sync_bicycle_prices()` derives the bicycle's rows from `moto_standard`. In one statement per table it writes **both** columns of each price, waiting rate included: `*_usd = moto *_usd * f` and `*_cup = ROUND(moto *_cup * f)`. The CUP price never waits for an exchange-rate change, and it uses the moto's CUP as it is at that moment, whatever rate the panel used to compute it.
- **Overlapping bands:** today the first band returned wins, in no fixed order, so the moto and the bicycle could use different ones. Every reader tries bands with days first, then bands with a time window, then the rest, with ties by `COALESCE(derived_from, id)`. A band and its copy have the same days, window and key, so both services pick the same pair. It applies to the quote (`orderPricingRules` in `@tricigo/utils`) and to the SQL readers `_write_ride_estimate_snapshot` and the waiting charge (patched with an md5 guard).
- `pricing_rules.derived_from uuid` (unique, references the moto band, ON DELETE SET NULL) links each bicycle band to its source. The sync upserts by it and copies window, days and `is_active`. When the moto band is deleted, its bicycle band becomes inactive and is not deleted, because snapshots reference it.
- AFTER statement triggers run the sync on any write to `service_type_configs` or `pricing_rules`, and when the percentage changes. `recompute_cup_from_usd_prices()` writes those tables, so after it the bicycle is derived again from the moto's new CUP. The sync's own writes do not start it again (`app.bicycle_price_sync`).
- **Locks:** a BEFORE statement trigger on both tables takes one transaction advisory lock before any row is locked, and the percentage trigger takes the same lock. A panel edit, a rate change and a percentage change run one after the other. Without it, the rate change (all rows) and a panel edit (moto row, then bicycle row) could deadlock.
- A direct edit of the bicycle's prices is overwritten by the sync in the same transaction. The panel shows them read-only.
- The normal quote, the fare floor, the ceiling (00631), the stop surcharge (00633), the waiting charge and the snapshot read these rows, so `getLocalFareEstimate` needs no special case. Each component is rounded to whole CUP, so a quote can differ from exactly 80 % by a few CUP.
- A BEFORE INSERT OR UPDATE OF `service_type`, `ride_mode` guard on `rides` refuses `bicicleta_envio` unless `ride_mode = 'cargo'` (DETAIL `bicycle_delivery_only`), for every caller. On INSERT it also refuses a customer who is not a test account while `bicicleta_public` is false (DETAIL `bicycle_not_available`).
- **15 kg on the server:** a BEFORE INSERT OR UPDATE guard on `delivery_details` refuses a missing weight (DETAIL `bicycle_weight_required`) or one above 15 (DETAIL `bicycle_weight_limit`) for a `bicicleta_envio` ride. A deferred constraint trigger on `rides` refuses, at commit, a `bicicleta_envio` ride without its `delivery_details` row (DETAIL `bicycle_needs_package`). The two-request fallback of `createRide` therefore cannot leave a bicycle ride without its package: only `create_ride_with_delivery` (00733) can create one, and 00781 stops if that function does not exist. As a second barrier, the offer and ride triggers below refuse a bicycle ride without a package row or above 15 kg. A package without a declared weight is allowed, as for any vehicle.
- `_ride_service_change_error` already refuses a cargo ride and a service with `max_passengers <= 0`, so support cannot change a ride to or from the bicycle. A test covers it.

**Mode**

- `driver_profiles.cargo_only boolean NOT NULL DEFAULT false`. A client cannot write it directly: a SECURITY INVOKER guard refuses a change when `current_user` is `anon` or `authenticated`, admins included (DETAIL `cargo_only_via_rpc`): only the functions write it. An INSERT from a client starts at false.
- `set_my_cargo_only(p_on boolean)` (SECURITY DEFINER, `authenticated` only) changes the caller's own profile. Errors: `cargo_only_requires_cargo`, `bicycle_cargo_only`, with the text in Spanish.
- **Lock order: offer, then profile.** It is the order `accept_ride_v2` has (ride, offer, and the profile through `ride_offers_refresh_acceptance`). The function never locks a ride. Steps, inside a subtransaction:
  1. lock the caller's live passenger offers (`pending` and `expires_at > clock_timestamp()`), ordered by id;
  2. lock the profile and, in a new statement, check the active vehicle;
  3. if a live passenger offer exists that was not locked in step 1, roll the subtransaction back, which releases the locks, and start again, up to 3 times. Then answer `busy` and the app asks to try again;
  4. write the mode and withdraw the locked offers that are still live at that instant. An offer already past `expires_at` and waiting for the cron is left alone: it expires normally and counts.
- **Withdrawn offers do not count against the driver.** `ride_offers.withdrawn_at` is set together with `status = 'expired'`. `tg_ride_offer_refresh_acceptance` is patched to leave rows with `withdrawn_at` out of its total. `total_rides_offered` goes down by the number withdrawn. If the offer is re-armed later (expired to pending), a trigger clears `withdrawn_at` and the counter goes up again. Accepted, rejected and normally expired offers count as today.
- BEFORE on `vehicles`, for a bicycle: a new one, or a vehicle changed to bicycle, gets `accepts_cargo = true`; turning it off later is refused (DETAIL `bicycle_cargo_required`). `max_cargo_weight_kg` is set to 15 when missing and refused above 15.
- AFTER on `vehicles`: an active bicycle sets `cargo_only = true`; an active vehicle that stops accepting cargo sets it to false. It locks the profile row and then reads it in a new statement. Changing to a bicycle sends the driver to review and offline (00650), so pending offers cannot be accepted.
- Changing from bicycle to another type still goes through review. The mode stays on until the driver turns it off.

**Last check, whatever path gives the ride**

Reading eligibility and writing the offer or the ride are separate steps in dispatch and in support, so the mode can change in between. Two triggers check again, with the profile locked `FOR NO KEY UPDATE`:

- `ride_offers`, BEFORE INSERT and BEFORE UPDATE to `pending`: a passenger ride for a `cargo_only` driver is not offered. From dispatch the row is skipped, so one driver does not stop the round. From support it is an error, and the functions return `driver_cargo_only`. The INSERT already takes this profile lock today through `ride_offers_increment_offered`.
- `rides`, BEFORE UPDATE OF `driver_id`, when a driver is set: a passenger ride for a `cargo_only` driver is refused (DETAIL `driver_cargo_only`). It covers `accept_ride_v2`, support's assignment and the reclaim. A ride the driver already has is not touched.

**Dispatch.** In-place patches with an md5 guard; each keeps the `-- 00679`, `-- 00685`, `-- 00714`, `-- 00716` and `-- 00726` lines its body has.

| Function | Base md5 | Change |
| --- | --- | --- |
| `find_best_drivers` | `f64ea326…` (after 00726) | WHEN for `bicicleta_envio`, because its ELSE is triciclo; `AND (p_is_delivery OR NOT dp.cargo_only)` |
| `_vehicle_types_for_service` | `5299ab64…` | WHEN for `bicicleta_envio` |
| `_driver_can_serve_ride` | `770b020e…` | No passenger ride for a `cargo_only` driver. Covers support's offer and assignment |
| `notify_offline_drivers_for_searching_rides` | `169dbc8b…` | Label `bicicleta` in both CASEs and in the vehicle match; a passenger group skips `cargo_only` drivers |
| `_reclaim_released_ride` | `638c9028…` | A released passenger ride does not go back to a driver who is now `cargo_only`: it keeps searching. A delivery does go back |
| `_md_driver_allowed` | read live | A pilot in `cargo_only` passes for services other than `moto_deportiva`, so he receives deliveries. Every caller also has the `cargo_only` check, so he gets no passenger ride. Out of the mode he is exclusive to Moto Deportiva again |
| `_moto_deportiva_raw_status` | `25ff0c64…` (after 00726) | A `cargo_only` pilot does not count as available |
| `tg_ride_offer_refresh_acceptance` | read live | Leaves withdrawn offers out |
| `admin_offer_ride_to_driver`, `admin_assign_ride_to_driver` | read live | Return `driver_cargo_only` instead of `wrong_vehicle_type` when that is the reason. The assignment also locks the driver's offer for that ride right after the ride and before it reads the profile. Today it writes the ride first and the offer later, which with the new `rides` trigger would be profile, then offer, and could deadlock with the switch |
| `_write_ride_estimate_snapshot`, `_wait_charge_for` or its live reader of bands | read live | The same band order as `orderPricingRules` |
| `find_nearby_vehicles` | `84b19826…` | Without a requested type, leaves bicycles out before its LIMIT. A delivery by bicycle asks for `bicicleta` |

`admin_ride_assist_candidates` is not patched: it already returns the drivers whose vehicle serves the ride, and those have to stay in the list. Returning a new column would need `DROP FUNCTION`. The panel reads `cargo_only` for the listed ids from `driver_profiles`, which admins and operators can read, and the server refuses on its own.

`panel_driver_profiles` gets `cargo_only` as its last column. The view keeps its gate, and the md5 recorded for it in 00668 is the base to check.

## Code

1. **Shared types:** `VehicleType`, `ServiceTypeSlug`, the zod service enum in `packages/api/src/schemas.ts`, `VEHICLE_TO_SLUG`, `DELIVERY_VEHICLE_TYPES`, `DELIVERY_DISPATCH_POOL`, `serviceTypeToVehicleType`, the speeds in `geo.ts`, `test-vehicles.ts`, `historyExport.ts`.
2. **Required documents by vehicle type:** one function in `@tricigo/utils`, used by the driver app and the panel. `auto-admin` runs on Deno and keeps a copy; a test compares the two. The function decides with the newest document of each type only, so an older verified one never hides a pending one.
   - `vehicles.photo_required_since timestamptz` is set by the server when an existing vehicle changes to or from bicycle. The `vehicle_photo` must have been reviewed (`verified_at`) after it; the app uploads the photo just before it saves the vehicle, so the upload time does not serve, so the photo of the old moto does not approve the bicycle. It is NULL for every other vehicle, whose review does not change.
   - **The server checks it when it approves.** A BEFORE UPDATE OF `status` trigger on `driver_profiles`, on the change to `approved`, requires for a bicycle, or for a vehicle with `photo_required_since`, that the newest `vehicle_photo` is verified, with the review after that date (DETAIL `vehicle_photo_not_verified`). It holds for `ops_set_driver_status`, for `auto-admin` and for any other writer. `tg_vehicles_client_guard` locks the profile before it changes the type, so a conversion and an approval cannot cross: the approval sees the vehicle as it is at that moment.
   - **Fourth list, found while implementing:** `admin_incomplete_driver_signups` (00621, live body after 00663 and 00668) and `REQUIRED_DRIVER_DOCS` build the WhatsApp message to someone who did not finish signing up. The vehicle is saved only at the last step, so the server does not know that person has a bicycle and the message would ask for a license. The app saves the chosen type at the vehicle step in `driver_profiles.signup_vehicle_type` (nullable), and the function leaves license and registration out for a bicycle.
   - `edit-vehicle` asks for the new photo together with that change, and uploads it before it saves the vehicle, as it already did: a failed upload changes nothing.
3. **Passenger app and web:** the bicycle appears only in the delivery picker, only while `bicicleta_public` is true or the account is a test one, and is quoted only for deliveries, never in the ride list. Images, map markers and ETA records.
4. **Driver app**
   - Bicycle card in sign-up and in `edit-vehicle`, with a line saying a bicimoto is registered as a moto.
   - No plate, year or passenger capacity asked for a bicycle. `vehicles.year`, `capacity` and `plate_number` are `NOT NULL` (00001) and no migration adds a range CHECK, so a bicycle stores `0`, `0` and `''`, and every screen leaves out an empty plate, year or capacity. Confirm against the live table before writing 00781.
   - Cargo is always on for a bicycle and its switch is hidden. Weight field limited to 15.
   - Home: the "Viajes y mensajería / Solo mensajería" switch next to "Conectarme", and "Solo recibes envíos" while it is on. With cargo off, it explains how to turn cargo on. A bicycle sees the text without the switch.
   - The switch calls `set_my_cargo_only` and shows the new state only after the server confirms it. Then it removes the passenger offers on screen. Before the migration is applied the switch is hidden.
   - The offer shows total distance and the package weight (`get_offer_package`, 00721).
   - An icon other than `bicycle-outline`, which the triciclo uses.
5. **Panel**
   - "Solo mensajería" mark in Conductores, in the live map and in the driver's detail; count and filter in Conductores.
   - Assist page: those drivers marked and disabled on a passenger ride.
   - Labels, markers, vehicle filters and pricing page. Bicycle prices are read-only there and say they follow the moto.
   - The service-type editor accepts `max_passengers = 0`.
   - `panel-read.service.ts` keeps a vehicle whose plate is empty.
   - `bicicleta_discount_pct` and `bicicleta_public` in `KNOWN_KEYS`.
6. **Texts** in es, en and pt, and `ride_receipt.ts`.
7. **CLAUDE.md:** the three choices, the price rule and the new md5 values.

## Acceptance

- A bicycle can be registered without plate, license or registration, and approved with its three documents.
- A bicycle delivery is offered only to bicycles. A bicycle never gets a passenger offer, reminder, support offer or support assignment.
- A `cargo_only` moto, triciclo, auto or confort gets deliveries and no passenger ride through any of those four paths, and gets passenger rides again after switching back.
- The bicycle's fare is 20 % below the moto's for the same trip and time band, and still is after a moto price change or an exchange-rate change.
- Drivers with "Acepta carga" off see no change.

## Tests

- **SQL rehearsals** `supabase/tests/00779`, `00780` and `00781`: RED without the migration, GREEN with it, applied twice, with a CRLF copy and negative tests of each md5 guard. The scaffold loads captured production bodies and checks their md5. Cases:
  - each acceptance point and each DETAIL; the bicycle slug refused on a passenger ride by INSERT and by UPDATE; `cargo_only` not writable directly, neither on the caller's row nor on another's;
  - **two sessions, in both orders, with no deadlock:** accepting and switching on the same offer; switching between dispatch's read and its INSERT; the same for a re-arm, a support offer and a support assignment, this one also with the driver's own offer pending and each session paused after its first lock; turning cargo off while switching the mode on;
  - acceptance rate before the switch, after it and after the next normal offer, with a passenger and a delivery offer pending; a withdrawn offer re-armed later; an offer past `expires_at` before the cron runs, which still counts;
  - a passenger ride released by silence, then the switch, then a heartbeat: it keeps searching. The same with a delivery: it goes back;
  - 15 and 15.1 kg on creation, on an UPDATE of the weight, and through support's offer and assignment; a bicycle ride without a package refused at commit; a package without a weight accepted;
  - approval from the panel's function and from a direct status write, with the bicycle's photo missing, pending and verified, and a conversion that commits between reading and approving;
  - a real account refused and a test account accepted while `bicicleta_public` is false;
  - a pilot in the mode gets a moto delivery and its reminder, no passenger ride, and Moto Deportiva again after leaving it;
  - prices: a panel edit of the moto and of a band read back before any rate change; the same with an anchor computed at an old rate; a band added, switched off and deleted; two overlapping bands in both return orders; a percentage change; a rate change concurrent with a panel edit;
  - 30 bicycles nearer than one moto: the passenger map still returns the moto.
- **Vitest:** slug maps, `isPackageCompatible` at 15 and 15.1 kg, validation without a plate, documents by type and the Deno copy, and a moto changed to bicycle with the old photo verified and the new one missing, pending and verified, in the panel and in `auto-admin`.
- **Screen tests:** home switch (success, server refusal, no connection, bicycle), sign-up with a bicycle, the delivery picker with the bicycle and the ride list without it, assist page, panel filter and mark.
- **Emulator** with the QA accounts, never María or Carlos: register and approve a bicycle, complete a delivery, and QA Moto in "Solo mensajería" receiving a delivery and not a ride.

## Order of release

1. Cross-review of the code, then the PR.
2. With an explicit OK for each step: 00721, 00726, 00733, 00745 and 00753 (fixed) if still pending; then `auto-admin` and `send-email` (the receipts); then 00779 to 00782. `auto-admin` goes before 00781: the version on master ignores a refused approval, so after the vehicle-photo trigger it would log a driver as approved and push "Cuenta aprobada" every 5 minutes (only with `auto_approve_drivers_enabled`, which is `false` on 2026-12-18). The new one is safe before the migrations. 00781 stops if `get_offer_package` or `create_ride_with_delivery` does not exist.
3. Merge, which deploys web and panel. `bicicleta_public` is still false, so only test accounts can order a bicycle delivery.
4. OTA for both apps if the native fingerprint does not change.
5. With a QA rider and a QA bicycle, create a delivery with a declared weight and check that the published driver version shows it before accepting. If it does not, stop here.
6. Approve the first real bicycles and set `bicicleta_public` to true from the panel.
7. Review the bicycles registered as motos and write to those drivers.

Installed driver apps do not know the type `bicicleta`. They matter only if a bicycle driver opens an old version, so sign-up starts with the OTA. Installed passenger apps do not offer it.

## Risks

- **Fewer drivers for passengers.** Each driver in "Solo mensajería" leaves the passenger pool. The panel count makes it visible.
- **The passenger map can show a `cargo_only` moto, triciclo or car** that will not take a ride. Hiding it would also hide it from someone sending a package. If it matters, `find_nearby_vehicles` needs a mode parameter, in its own change.
- **TG-6 (several vehicles per driver)** adds `has_plate` with a CHECK that allows no plate only for moto and triciclo. Its next delivery has to include `bicicleta`, and choosing another vehicle has to run the mode triggers.
- **#1357 (00719)** replaces `get_cargo_vehicle_caps`. This plan does not touch it; both versions group by type, so the bicycle appears in either.
- **TG-6, #1459 (00745) and #1460 (open drafts, 2026-12-11)** rework vehicles: per-vehicle review, `tg_vehicles_client_guard` replaced, and `vehicles_plate_needed` requires a plate for every type but moto and triciclo, which a bicycle does not have. Whichever lands second integrates the other: the bicycle joins the no-plate types, and the photo rule here (`photo_required_since`) has to be reconciled with the per-vehicle review there.
- **#1377 (00725, open)** patches `_write_ride_estimate_snapshot` from the same base as 00780 and adds `zone_fare_minimums` per service type: whichever lands second takes the other's body as its base, and `bicicleta_envio` needs a decision on its zone minimums (today the sync copies none).
- **A withdrawn offer can still push.** `ride_offers_withdraw_check` takes back an offer that landed during the switch, but the new-offer push triggers have already queued the push with the row as it was. Only in that race window; fixing it means patching `notify_driver_new_offer`.
- **#1434 (00739, open on 2026-12-10)** patches `admin_offer_ride_to_driver`, `admin_assign_ride_to_driver` and `notify_offline_drivers_for_searching_rides`, three of the bodies 00781 patches. Whichever lands second is refused by its own md5 guard and has to take the other's bodies as its base.
- **#1377, #1360 and #1434** also edit `ride.service.ts` or dispatch. Re-read the live bodies and merge master, not rebase, after the review.
- **Abuse:** a client that declares the bicycle slug to pay less on a passenger ride is refused by the guard. On a real delivery it gets the bicycle price and only bicycles receive it.

## Open points

- Dimensions and package categories a bicycle accepts were not decided. Default: the driver declares them, as for any other vehicle.

## Verification commands for the reviewer

```bash
git ls-tree origin/master supabase/migrations/ | tail -3
grep -n "WHEN p_service_type\|ELSE ARRAY\|_md_driver_allowed\|accepts_cargo" supabase/tests/00726/live-bodies.sql
sed -n '565,597p' supabase/migrations/00726_driver_cancellation_pause.sql
sed -n '40,125p' supabase/migrations/00716_reactivation_push_deliveries.sql
sed -n '120,160p' supabase/migrations/00502_wait_charge_time_bands.sql
grep -n "max_passengers" supabase/migrations/00628_support_assisted_matching.sql
grep -rn "_driver_can_serve_ride" supabase/tests/00671/live-bodies.sql
grep -n "REQUIRED_DOC" "apps/admin/src/app/drivers/[id]/page.tsx" supabase/functions/auto-admin/index.ts
node --test scripts/cross-review-tricigo.test.mjs
```

Not runnable on the author's laptop on 2026-12-10: the SQL rehearsals (no Postgres yet) and the pnpm suites (dependencies still downloading).

## Differences from the plan, found while implementing

- **The offer that lands late is taken back by an AFTER trigger** (`ride_offers_withdraw_check`), not skipped by a BEFORE trigger: by then the two counter triggers have locked the profile, so it reads the mode that won without a new lock.
- **`_ride_service_change_error` is not patched.** The service has `max_passengers = 0`, which that function already refuses.
- **`bicicleta_envio` starts active.** Who can order it is decided by `bicicleta_public`, checked on the server.
- **The vehicle photo counts by its review, not by its upload.** The app uploads the photo before it saves the vehicle, so "uploaded after the change" could never be met.
- **The images exist now:** generated from the style of the moto and the triciclo, and a line icon for the web.

## Plan review

`cross-plan-tricigo`, work id `tg4-delivery-only-plan`, Codex as reviewer, areas dispatch, money, access, schema and edge-functions.

**Round 1 (2026-12-10, plan at 43a1f4b0): BLOQUEADO**, nine blockers and one reservation. Each was checked in the code.

| Finding | Change |
| --- | --- |
| TG4-1, switching could deadlock with an accept or let a late offer through | `set_my_cargo_only` with the order offer, profile; two triggers check again when the offer and the ride are written |
| TG4-2, the reclaim could give back a passenger ride | `_reclaim_released_ride` patched; the `rides` trigger as a second barrier |
| TG4-3, support could give a bicycle more than 15 kg | Refused when the delivery is created or its weight changes |
| TG4-4, the bicycle's CUP price was not updated with the moto | The sync writes USD and CUP together; one advisory lock for every price write |
| TG4-5, expiring offers lowered the acceptance rate | `withdrawn_at`, left out of the rate |
| TG4-6, bicycles missing from support's list | Scope written down: the list shows vehicles that serve the ride, and a bicycle serves no passenger ride. The server refuses it anyway |
| TG4-7, the old vehicle's photo could approve the bicycle | Newest document per type and `photo_required_since` |
| TG4-8, a pilot in the mode received nothing | `_md_driver_allowed` patched: he receives deliveries |
| TG4-9, the weight depended on 00721 | 00721 is a requirement, and the service starts inactive |
| TG4-10 (reservation), bicycles could fill the passenger map | Left out on the server, before the LIMIT |

**Round 2 (2026-12-10, plan at a37f373d): FIX_NAO_CONFIRMADO.** TG4-2 and TG4-8 confirmed. By the rule of `cross-plan-tricigo`, the rest was fixed in the plan without a third round, so these changes have **not** been reviewed by Codex. The code review has to look at them first.

| Finding | Change after round 2 |
| --- | --- |
| TG4-1, support's assignment could still deadlock | It locks the driver's offer before the profile |
| TG4-3, a bicycle ride without its package could reach support | Refused at commit; 00733 is a requirement |
| TG4-4, overlapping bands could cancel the discount | One band order for both services |
| TG4-5, offers already expired were forgiven | Only live offers are withdrawn |
| TG4-6, bicycles in support's list | Decided by the task owner on 10/12: bicycles are not listed on a passenger ride |
| TG4-7, the approval itself did not check the photo | Trigger on the change to `approved` |
| TG4-9, the weight could not be tested before opening | `bicicleta_public`: test accounts first |

## 2026-12-18: rebase on master (TG-6 and TG-65)

The branch was 73 commits behind master. Merging it in brought in TG-6 (several vehicles per driver,
00745, applied in production) and TG-65 (00753, in master, not applied):

- The migrations moved from 00746-00748 to 00779-00781 (master and open PRs hold 00749-00778).
- 00781 started from a `tg_ride_offer_refresh_acceptance` body no migration or production has
  (md5 3643ec69; production f9c2c065) and would have aborted. It now starts from production's.
- `admin_offer_ride_to_driver` and `admin_assign_ride_to_driver` start from what 00753 leaves.
  `_reclaim_released_ride` is accepted with 00745 alone or with 00745 and 00753: 00753 itself still
  expects the body from before 00745 (638c9028) and would abort in production; that is a master bug,
  outside this task.
- New 00782: a bicycle is "Sin chapa" (00745's has_plate), is approved by `ops_review_vehicle` on its
  photo alone, and the photo rule at driver approval reads the vehicle's own photo and skips a vehicle
  already approved on its own review (without this, reinstating a suspended driver was blocked).
- The driver app's new vehicle components (`VehicleFields`, `vehicleConfigs`, add/edit-vehicle) carry
  the bicycle; the panel's vehicle review card and record document count follow the vehicle.
