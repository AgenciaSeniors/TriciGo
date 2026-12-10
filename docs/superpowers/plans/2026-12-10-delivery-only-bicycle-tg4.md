# TG-4: bicycles for deliveries only, and a "deliveries only" mode for every driver

Status: plan written, not reviewed, no code yet. TG-67 was merged into TG-4.

## Goal

1. A person with a bicycle signs up as a courier, is approved from the panel and receives only deliveries, never passenger rides.
2. Any other driver can switch to "Solo mensajería" in the app and switch back whenever they want.

## Decisions

| Topic | Decision | Source |
| --- | --- | --- |
| "Solo viajes" | Stays. It is today's "Acepta carga" off, and those drivers (178 on 10/12) do not change | Task owner, 10/12 |
| Bicycle documents | ID card, selfie, photo of the bicycle. No driver's license, no registration | Task owner, 10/12 |
| Where the mode is chosen | Driver home, next to "Conectarme", saved in the profile | Task proposal, accepted 10/12 |
| Support | Cannot offer or assign a passenger ride to a "Solo mensajería" driver. The driver is listed, marked and disabled | Task owner, 10/12 |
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

Numbers on 2026-12-10: master ends at 00735 and open PRs take up to 00739, so 00740 and 00741 are free. Check master and every open PR again before each push.

### 00740: the enum value, alone in its file

`ALTER TYPE public.vehicle_type ADD VALUE IF NOT EXISTS 'bicicleta'`. It cannot be used in the transaction that adds it, and it cannot be removed afterwards.

### 00741: service, price, mode and dispatch

**Base.** 00726 is in master and was not applied in production on 10/12. 00741 requires it: the patches start from the bodies 00726 leaves and stop on any other body. Before writing the patches, read the live bodies again.

**Service and price**

- `service_type_configs` gets `bicicleta_envio` with `max_passengers = 0`, and `pricing_rules` gets its time bands.
- Its prices are the moto's `*_usd` values times `1 - bicicleta_discount_pct / 100`. `platform_config.bicicleta_discount_pct` starts at 20; the reader accepts 0 to 90 and falls back to 20.
- `_sync_bicycle_prices()` rewrites those rows from `moto_standard`. Triggers run it when a moto price, a moto band or the percentage changes. A copy made once would stop being 20 % less on the next moto change, and #1370, #965 and #1160 change moto prices.
- The sync ignores its own writes and the CUP columns, which `recompute_cup_from_usd_prices()` owns, so an exchange-rate change does not loop.
- Because the rows themselves are 20 % cheaper, the normal quote, the fare floor, the ceiling (00631), the stop surcharge (00633), the waiting charge and the snapshot all use the same price. `getLocalFareEstimate` needs no special case. Each component is rounded to whole CUP, so a quote can differ from exactly 80 % by a few CUP.
- A BEFORE INSERT OR UPDATE OF `service_type`, `ride_mode` guard on `rides` refuses `bicicleta_envio` unless `ride_mode = 'cargo'` (DETAIL `bicycle_delivery_only`), for every caller.
- `_ride_service_change_error` already refuses a passenger ride changed to a service with `max_passengers <= 0`. A test covers it.

**Mode**

- `driver_profiles.cargo_only boolean NOT NULL DEFAULT false`. It is a new column on an existing table, so check that the live table grants and `tg_driver_profiles_protect_admin_fields` let the driver write it on their own row and on no other.
- BEFORE INSERT OR UPDATE OF `cargo_only` on `driver_profiles`: turning it on without an active vehicle that accepts cargo is refused (DETAIL `cargo_only_requires_cargo`); turning it off with an active bicycle is refused (DETAIL `bicycle_cargo_only`).
- BEFORE on `vehicles`, for a bicycle: a new one, or a vehicle changed to bicycle, gets `accepts_cargo = true`; turning it off later is refused (DETAIL `bicycle_cargo_required`). `max_cargo_weight_kg` is set to 15 when missing and refused above 15 (DETAIL `bicycle_weight_limit`).
- AFTER on `vehicles`: an active bicycle sets `cargo_only = true`; an active vehicle that stops accepting cargo sets it to false. It locks the profile row first and then reads it in a new statement. An `UPDATE ... WHERE cargo_only` alone would miss a switch that commits at the same moment.
- Changing from bicycle to another type still goes through review (00650). The mode stays on until the driver turns it off.
- Turning the mode on expires the driver's pending passenger offers. An accepted ride is not touched.

**Dispatch.** In-place patches with an md5 guard; each keeps the `-- 00679`, `-- 00685`, `-- 00714`, `-- 00716` and `-- 00726` lines its body has.

| Function | Base md5 | Change |
| --- | --- | --- |
| `find_best_drivers` | `f64ea326…` (after 00726) | WHEN for `bicicleta_envio`, because its ELSE is triciclo; `AND (p_is_delivery OR NOT dp.cargo_only)` |
| `_vehicle_types_for_service` | `5299ab64…` | WHEN for `bicicleta_envio` |
| `_driver_can_serve_ride` | `770b020e…` | No passenger ride for a `cargo_only` driver. Covers support's offer and assignment |
| `notify_offline_drivers_for_searching_rides` | `169dbc8b…` | Label `bicicleta` in both CASEs and in the vehicle match; a passenger group skips `cargo_only` drivers |
| `_moto_deportiva_raw_status` | `25ff0c64…` (after 00726) | A `cargo_only` pilot does not count as available. Otherwise the card offers a ride nobody would receive |

`admin_ride_assist_candidates` is not patched, unlike the task suggests: support has to see the driver marked and disabled, so the driver must stay in the list. Returning a new column would need `DROP FUNCTION`. The panel reads `cargo_only` for the listed ids from `driver_profiles`, which admins and operators can read, and the server refuses through `_driver_can_serve_ride`.

`find_nearby_vehicles` (the passenger's map) is not patched either. It does not know whether the person wants a ride or a delivery. The apps leave bicycles out of the passenger map by type. A `cargo_only` moto still shows there; see Risks.

`panel_driver_profiles` gets `cargo_only` as its last column. The view keeps its gate, and the md5 recorded for it in 00668 is the base to check.

## Code

1. **Shared types:** `VehicleType`, `ServiceTypeSlug`, the zod service enum in `packages/api/src/schemas.ts`, `VEHICLE_TO_SLUG`, `DELIVERY_VEHICLE_TYPES`, `DELIVERY_DISPATCH_POOL`, `serviceTypeToVehicleType`, the speeds in `geo.ts`, `test-vehicles.ts`, `historyExport.ts`.
2. **Required documents by vehicle type:** one function in `@tricigo/utils`, used by the driver app and the panel. `auto-admin` runs on Deno and keeps a copy; a test compares the two.
3. **Passenger app and web:** the bicycle appears only in the delivery picker and is quoted only for deliveries, never in the ride list. Images, map markers and ETA records.
4. **Driver app**
   - Bicycle card in sign-up and in `edit-vehicle`, with a line saying a bicimoto is registered as a moto.
   - No plate, year or passenger capacity asked for a bicycle. `vehicles.year`, `capacity` and `plate_number` are `NOT NULL` (00001) and no migration adds a range CHECK, so a bicycle stores `0`, `0` and `''`, and every screen leaves out an empty plate, year or capacity. Confirm against the live table before writing 00741.
   - Cargo is always on for a bicycle and its switch is hidden. Weight field limited to 15.
   - Home: the "Viajes y mensajería / Solo mensajería" switch next to "Conectarme", and "Solo recibes envíos" while it is on. With cargo off, it explains how to turn cargo on. A bicycle sees the text without the switch.
   - The switch shows the new state only after the server confirms it. Before the migration is applied the column is missing and the switch is hidden.
   - An icon other than `bicycle-outline`, which the triciclo uses.
5. **Panel**
   - "Solo mensajería" mark in Conductores, in the live map and in the driver's detail; count and filter in Conductores.
   - Assist page: those drivers marked and disabled on a passenger ride.
   - Labels, markers, vehicle filters and pricing page. Bicycle prices are read-only there and say they follow the moto.
   - The service-type editor accepts `max_passengers = 0`.
   - `panel-read.service.ts` keeps a vehicle whose plate is empty.
   - `bicicleta_discount_pct` in `KNOWN_KEYS`.
6. **Texts** in es, en and pt, and `ride_receipt.ts`.
7. **CLAUDE.md:** the three choices, the price rule and the new md5 values.

## Acceptance

- A bicycle can be registered without plate, license or registration, and approved with its three documents.
- A bicycle delivery is offered only to bicycles. A bicycle never gets a passenger offer, reminder, support offer or support assignment.
- A `cargo_only` moto, triciclo, auto or confort gets deliveries and no passenger ride through any of those four paths, and gets passenger rides again after switching back.
- The bicycle's fare is 20 % below the moto's for the same trip and time band, and still is after a moto price change or an exchange-rate change.
- Drivers with "Acepta carga" off see no change.

## Tests

- **SQL rehearsals** `supabase/tests/00740` and `00741`: RED without the migration, GREEN with it, applied twice, with a CRLF copy and negative tests of each md5 guard. The scaffold loads captured production bodies and checks their md5. Cases: each acceptance point; each DETAIL; the bicycle slug refused on a passenger ride by INSERT and by UPDATE; another driver's `cargo_only` not writable; pending passenger offers expired and delivery offers kept; a `cargo_only` pilot; the price after a moto change and after a rate change; two sessions where cargo is turned off while the mode is turned on.
- **Vitest:** slug maps, `isPackageCompatible` at 15 and 15.1 kg, validation without a plate, documents by type and the Deno copy.
- **Screen tests:** home switch (success, server refusal, no connection, bicycle), sign-up with a bicycle, the delivery picker with the bicycle and the ride list without it, assist page, panel filter and mark.
- **Emulator** with the QA accounts, never María or Carlos: register and approve a bicycle, complete a delivery, and QA Moto in "Solo mensajería" receiving a delivery and not a ride.

## Order of release

1. Cross-review of the code, then the PR.
2. With an explicit OK for each step: 00726 if it is still pending, 00740, 00741, `auto-admin` and the functions that use `ride_receipt.ts`.
3. Merge, which deploys web and panel.
4. OTA for both apps if the native fingerprint does not change.
5. Review the bicycles registered as motos and write to those drivers.

Installed driver apps do not know the type `bicicleta`. They matter only if a bicycle driver opens an old version, so sign-up starts with the OTA. Installed passenger apps do not offer it.

## Risks

- **Fewer drivers for passengers.** Each driver in "Solo mensajería" leaves the passenger pool. The panel count makes it visible.
- **The passenger map can show a `cargo_only` vehicle** that will not take a ride. Hiding it would also hide it from someone sending a package. If it matters, `find_nearby_vehicles` needs a mode parameter, in its own change.
- **TG-6 (several vehicles per driver)** adds `has_plate` with a CHECK that allows no plate only for moto and triciclo. Its next delivery has to include `bicicleta`, and choosing another vehicle has to run the mode triggers.
- **#1357 (00719)** replaces `get_cargo_vehicle_caps`. This plan does not touch it; both versions group by type, so the bicycle appears in either.
- **#1377, #1360 and #1434** also edit `ride.service.ts` or dispatch. Re-read the live bodies and merge master, not rebase, after the review.
- **Abuse:** a client that declares the bicycle slug to pay less on a passenger ride is refused by the guard. On a real delivery it gets the bicycle price and only bicycles receive it.

## Open points

- Bicycle images (selection card and map marker) do not exist in the repository.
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

## Plan review

Pending (`cross-plan-tricigo`, areas dispatch, money, access and schema).
