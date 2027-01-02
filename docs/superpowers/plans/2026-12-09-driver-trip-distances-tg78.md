# Driver trip screen: one distance, one leg, the step's action in view (TG-78) Implementation Plan

**Goal:** During a ride, the driver app shows one distance and one time to the next point, measured once and shown the same in the title, the navigation banner and the far-pin sheet. The banner guides only the current leg. Nothing says «Llegaste» before the driver marked the arrival. The step's main action is always in view.

**Jira:** TG-78 (assigned to Luis). It is the driver side of TG-71. Eduardo's comment on TG-96 (2026-12-08) leaves TG-96 points 5 to 14 "for another PR, together with TG-78"; this PR covers points 5, 6, 7 and the distance part of 8. Eduardo's branch `claude/driver-offline-trip-actions-9e6b2c` (TG-96 points 1 to 4 and TG-76, not pushed) changes `useDriverRide.ts`, `useFinishRide.ts` and the accept flow: this PR does not touch those files.

**Tech stack:** Expo / React Native driver app, `@tricigo/utils` (pure helpers, vitest), `@tricigo/ui` (`DraggableSheet` over `@gorhom/bottom-sheet` 5.2.8), screen tests with `@tricigo/screen-test`.

---

## What the screenshots show, and why (read in the code)

Trip `a13a8f6c`, iOS simulator, QA Triciclo, driver moved by SQL.

| Symptom | Cause |
|---|---|
| «Llegaste al pasajero» at «Aceptado», 24 m from the pickup (capture 10) | `LiveDistanceHint` says «Llegaste al {target}» at ≤ 100 m straight line in any status before the arrival, and hides itself once the arrival is marked. |
| «Voy en camino» below the fold when the sheet opens (capture 08) | The sheet opens at 38 % and the action comes after the nav banner, the stepper, the title, the rider card and the hint. On a 640 dp phone even the title alone fills 38 %. |
| «Destino en ~0 min» next to «A 3.4 km del destino» (capture 13) | `useDriverETA` sets 0 min / 0 m at `arrived_at_pickup` and never recomputes after the target changes: its 30 s throttle and its "moved less than 50 m" gate keep the old values (the driver had not moved). The 0 m distance is hidden, so only «~0 min» shows. The hint measures a straight line from another position source (`useLocationStore`), `useDriverETA` reads `Location.getLastKnownPositionAsync()`. |
| Banner still «Inicia el recorrido · 24 m · 0 min» during the ride (capture 13) | `useTripAutoNavigation` starts the trip navigation only if no navigation is running. The pickup navigation ends by itself only within 20 m of its route's end, so it keeps running through `in_progress`. |
| At the destination: banner «Dirígete por Calle 17 · 4.2 km · 13 min» (capture 15) | That same pickup navigation: after the jump to the destination it rerouted from there back to the pickup (4 km, El Capitolio ↔ 23 y 12). |
| «Destino en ~1 min · 492 m» while the hint says «Llegaste al destino» (capture 15) | `useDriverETA`'s last OSRM answer, up to 30 s and 50 m old, against the hint's live straight line. |
| The far-pin sheet keeps «3361 m» after arriving (capture 15) | `farPinPrompt.distanceM` is the straight line at the tap; the sheet renders it frozen and nothing closes it when the driver moves. |
| «264 m» invisible in the banner (TG-108, func/15) | The banner's step length in `text-neutral-300`, which loses to `Text`'s default `text-neutral-950` (NativeWind orders a plugin's classes alphabetically, CLAUDE.md § «Un Card no se tiñe por className»). Also «Luego:» and «Salir» (TG-101). The step length is also static: the whole step, not what is left of it. |
| «24 m · 0 min» in the banner next to «~1 min · 24 m» in the title (func/08) | The banner rounds seconds to minutes with `Math.round` (0) and sums whole steps; the title takes OSRM minutes with a floor of 1. |
| «Luego: Llegaste a tu destino» on the way to the pickup (func/08) | The route's last step is an `arrive`, and `getManeuverLabel` names every `arrive` «Llegaste a tu destino», whatever the leg and before arriving. The voice says the same at the pickup. |

## Decisions

- **One measurement per leg** (`packages/utils/src/tripLeg.ts`, pure and tested):
  - The leg: the pickup while `accepted` / `driver_en_route`, the destination (through the pending stops) while `in_progress`, none at `arrived_at_pickup`, `arrived_at_destination` and after.
  - With the in-app navigation running to that leg's point: what is left **along its route**, from the driver's projection on the polyline (arc length), and the route's time scaled to it. Live with every GPS fix, no extra request.
  - Without it (navigation stopped, route not loaded, no network): straight lines through the pending stops × 1.3 (the urban factor `estimateRoadDistance` already uses) at 20 km/h (the old fallback speed). Same position source as everything else: `useLocationStore`.
  - Minutes shown are `max(1, round(s / 60))` everywhere: never «0 min» while there is road ahead.
  - `useDriverETA` keeps its name and file (it is a classified dispatch file in `docs/review/areas.json`) and becomes this measurement: no OSRM call of its own, no throttle, no state carried between statuses.
- **The title, the banner and the far-pin sheet read that one value**, with the same formatter (`formatDistance` of `@tricigo/utils`) and the same minute rule. The banner's right side reads «~N min · D», in the title's order.
- **The navigation follows the leg** (`useTripAutoNavigation`): the navigation is allowed toward the pickup while going to it, and toward the destination at `arrived_at_pickup` (manual preview from «Guía») and `in_progress`. A navigation toward any other point is stopped; the existing auto-start then starts the right one (the trip one at `in_progress`). At `arrived_at_destination` nothing is allowed, and «Maps» / «Guía» are hidden there. `useInAppNavigation` exposes the point it navigates to and which leg it is.
- **Only the latest route request may change the route** (plan review P1-1). Today `startNavigation`, the deviation reroute and `updateNavWaypoints` commit their answer whenever it arrives, and `stopNavigation` invalidates nothing: a pickup reroute that resolves after the switch to the destination would put the pickup route back under a destination label. Every request takes a number from one counter, `stopNavigation` takes one too, and an answer is applied (route, step, `isNavigating`, the point, the leg) only if its number is still the last one. `isLoading` / `isRerouting` are cleared by the last request or by the stop, never by a stale answer.
- **No «Llegaste» in the navigation, on screen or by voice** (plan review P1-2). Today `buildSpokenInstruction` says «Llegaste a tu destino» / «Llegaste a la Parada N» for an `arrive` step, spoken 50 m before it and again at the route's end (`useInAppNavigation` also hardcodes it there), all before the driver taps «Llegué». The builders take the leg and speak in the future: «Estás llegando al punto de recogida» / «al destino» / «a la Parada N», and the 200 m one «En N metros llegarás al punto de recogida» / «al destino» / «a la Parada N». The route's end uses the same builder. «Llegaste…» stays only where the server already confirmed the arrival: the title at `arrived_at_*` and the toast after a successful «Llegué», both unchanged. Once the status leaves the leg the navigation is stopped, so nothing is spoken after the arrival either.
- **The banner's numbers are live**: the step length becomes what is left to the next maneuver along the route, hidden on the last step (the right side already says it). The final `arrive` is named by leg («Llegada al punto de recogida» / «Llegada al destino»), an intermediate one «Llegada a la parada N». The texts get explicit light colors on the dark strip (TG-101's banner bullet).
- **No «Llegaste» before the fact**: `LiveDistanceHint` goes. Its no-GPS warning duplicated `GpsConsentBanner`, which stays. The title says «Llegaste…» only at `arrived_at_*`, as today. Near the destination the main button keeps its pulse as the prompt.
  - `FinishRideBanner` («Ya terminé el viaje», 00697) says «Parece que ya llegaste al destino» within 100 m of the destination in any earlier step, and also far from it while the passenger has not answered (plan review round 2). Its title becomes a question, true in both cases: «¿Ya dejaste al pasajero en su destino?» (en «Did you drop off the passenger at their destination?», pt «Você já deixou o passageiro no destino?»). The body and the button do not change.
- **The far-pin sheet** shows the same distance as the title, closes when the driver gets within `FINISH_RIDE_RADIUS_M` (100 m, the server's arrival radius) of the marked destination or when the ride leaves `in_progress`, and no longer says the pin «estaba mal ubicado» as a fact (TG-108). Closing it this way does not log `far_pin_override_canceled`: the driver did not cancel.
- **The step's action is pinned**: `DraggableSheet` gets a `footer` (gorhom's `footerComponent`, fed through a context so the footer is not remounted on every render). `DriverTripView` puts there the step's action: the main button, or «Llegué a Parada N» / «Continuar desde Parada N». It stays in view at every snap point, and the wait timer appearing above can no longer move it under a finger (TG-96 point 13). Other sheets do not pass `footer` and do not change.

## Out of scope (tickets that own it)

- The offer's pickup distance in a straight line (TG-108).
- ~~«Ya terminé el viaje» next to «Llegué al destino»~~, ~~the sheet's top under the header~~ and ~~TG-96 points 11 and 13~~: brought in on 2026-12-12 (section «Added on 2026-12-12»). The camera padding stays in TG-108, the map's own route line in TG-8.
- TG-96 points 9, 10 and 14 (money, the final screen, chat name): TG-109, TG-114.

## Tasks

1. `packages/utils/src/tripLeg.ts` + `__tests__/tripLeg.test.ts`; export from `index.ts`. `packages/utils/src/navigation.ts`: the arrival phrases by leg, in the future; its tests change from «Llegaste…» to the new phrases.
2. `useInAppNavigation`: the request counter; `destination`, `leg`, live `progress` and `nextManeuverDistance_m`; the route's end speaks through the builder; `getManeuverLabel` takes the arrival label. Hook test (jsdom, `fetchNavigationRoute` with promises the test resolves, `expo-speech` mocked): (a) a pickup reroute that resolves after the switch to the destination is dropped, the route, point and steps stay the destination's; (b) a start that resolves after a stop does not start; (c) approaching the end of a pickup route, nothing spoken contains «Llegaste», and the phrases name the pickup.
3. `useTripAutoNavigation`: stop a navigation that is not for the allowed point; pass the leg on start. Unit test with a fake navigation: pickup navigation running at `in_progress` is stopped and the trip one starts with `leg: 'dropoff'`; at `arrived_at_destination` it is stopped; a manual destination navigation at `arrived_at_pickup` is kept.
4. `useDriverETA`: the single measurement.
5. `DraggableSheet.footer` + the screen-test stub renders `footerComponent`.
6. `DriverTripView`: title, banner and far-pin from the measurement; pinned action; toolbar target; no `LiveDistanceHint`. `NavigationOverlay`: props, live numbers, labels, colors.
7. i18n (es, en, pt): `nav.arrive_pickup`, `nav.arrive_dropoff`, `nav.arrive_stop`, `nav.remaining`, the far-pin copy and `trip.finish_banner_title` (with the default in `FinishRideBanner.tsx`).
8. Screen test of `DriverTripView`: no «llegaste» (any case) on screen before the arrival, at `accepted` 24 m from the pickup and at `in_progress` 30 m from the destination (where «¿Ya dejaste al pasajero…?» shows), and «Llegaste al destino» once the status is `arrived_at_destination`; title and banner equal; the banner on the trip route after `in_progress`; no «~0 min» after `arrived_at_pickup`; the far-pin sheet follows the position and closes; the action in the footer.
9. `pnpm check-types`, the driver and utils tests, `pnpm review:areas`, area reviewer, cross-review, PR.

## Review areas

`pnpm review:areas --stdin` with the files above: **dispatch** (`useDriverETA`, `useInAppNavigation`, `useTripAutoNavigation`, and `DriverTripView` because it calls `deliveryService`), **money** (`DriverTripView` calls `walletService` for the commission rate) and **access** (`DriverTripView` calls `incidentService` for the SOS). This PR changes none of those service calls, the ride's state machine, the server or the money shown.

## Risks

- **Stopping a navigation that should run.** The guard compares the navigation's point with the allowed one; both come from the same ride row, compared within 5 m. A manual «Guía» at `arrived_at_pickup` targets the destination, which is allowed there. If the comparison failed, the effect would stop and restart navigation in a loop: the auto-starts are latched once per ride, so the worst case is a navigation that stops and is not restarted (the toolbar's «Guía» stays available).
- **The estimate is coarser than OSRM** when navigation is not running (×1.3 straight line). It is the same number everywhere and is replaced by the route's as soon as navigation runs, which it does by default (auto-start on accept and on trip start).
- **The pinned footer** changes `DraggableSheet`, shared with `HomeBottomSheet` and `TripCompleteView`; without `footer` the component renders exactly as before.
- **Merge with Eduardo's branch**: it will change `DriverTripView`'s main button (loading and confirmation). The button's JSX moves into the footer unchanged, so his change applies to the same lines in their new place.

## How it is checked

- Unit and screen tests above, each failing on master's code.
- On the emulator (CLAUDE.md § «Rondas de prueba en el emulador»): a ride with QA Moto, the GPS moved with `adb emu geo fix`, looking at each step: one distance, the banner on the current leg, no «Llegaste» before tapping, the action in view at the 20 % snap.

## Added on 2026-12-12: the TG-108 pieces (TG-96 points 8, 11, 12, 13)

Eduardo decided on 2026-12-12 (comment on TG-96, mirrored on TG-78 and TG-108) that TG-78 is the base of the driver's trip screen, and that four pieces of Lucía's TG-108 branch (`claude/tg108-driver-trip-states` at 85c99b8e) come here. They are adapted to this branch's code (the leg's measurement, the pinned footer), not copied:

- **One notice and one main button per step (point 8).** `apps/driver/src/utils/tripStep.ts`: `showFinishBanner` shows «Ya terminé el viaje» only where the app is behind the ride (an earlier step at the destination, or a stop still pending during the ride) or while the passenger has not answered. During the ride without stops, «Llegué al destino» is the one action. `stepEmphasis` steps the step's button back (outlined, `stepButtonLook`) while the banner leads. Near the destination the banner also stays once the finish came back with an answer the driver has to see (`finishHasAnswer`: the passenger's «no», no trail proof, support, an error), as it did before this rule: that answer can come by the hidden 30 s check, with no toast (found by the dispatch reviewer). TG-108's «near»/«far» titles and the far emphasis need its fresh-fix check (`useFreshFix`, `fixAt` in the location store), which is not here: they stay in TG-108.
- **The sheet under the header (point 12).** `DraggableSheet.topInset`, passed to gorhom (its percentage snap points are of the height below it); the trip view passes the safe-area top plus the floating header's 60 px. The snap points stay as they are, except that the lowest one is at least the handle plus the pinned action (`tripSheetSnapPoints`): with the inset, 20 % of the height under the header no longer held them on Android with 3-button navigation (found by the dispatch reviewer). With the pinned footer the action is in view at every height, so TG-108's measured snap points and the camera padding are not needed for this point. The final screen (`TripCompleteView`) gets the same inset (`tripSheetTopInset`), in a follow-up after Eduardo's #1464, which changes that file.
- **«Llamar» stays (point 11).** `get_ride_contact_info` answers through the whole active trip; the phone went away when its read failed on a step change, because the screen wrote the failed read's null over the phone it had. The screen keeps the phone of the same trip.
- **The wait box (point 13).** `WaitTimer` shows from `arrived_at_pickup`, before `driver_arrived_at` arrives, with the same three rows (counter, status, rule) in every state, so nothing below it moves when the count starts or the free time runs out. It counts on `serverNowMs` (`waitReading`, pure), with the server's rules (`_wait_charge_for`, 00660) read by `useWaitRules`: the service's `free_wait_minutes` and `max_billable_wait_minutes`, with the server's defaults (5 and 20), and the wait rate of the band the wait started in (`waitRateAt`: the first active pricing rule of the service whose window and days hold the arrival on Cuba's clock, else the service's rate, else 0). With a 0 rate it says the wait is not charged; with the rate unknown, only that it may be. Found by the money reviewer (no cap) and by Codex in round 1 of `tg78-driver-trip-v5` (a 0 rate shown as charged).

Tests: `apps/driver/src/utils/__tests__/tripStep.test.ts`, `waitReading.test.ts`, and six cases at the end of `driverTripDistances.screen.test.tsx` (the 30 m case changes: no banner there now). Each failed on the code before the change, and undoing each piece makes one of them fail.

## Device check (TG-1 rule 7), still to do

A task moves to Listo only after a check on a phone or the emulator, with screenshots in the PR. The code is in master since #1457 (2026-12-12); the final screen's inset is on `claude/tg78-final-screen-inset`, after #1464.

**Accounts.** The ride has to be between test accounts (`users.is_test`): a real passenger's ride is offered to real drivers nearby (00685). Either the QA accounts, driven by SQL (CLAUDE.md, «Rondas de prueba en el emulador»), or the demo accounts, which only Eduardo opens.

**Setup on the emulator.**
- The driver dev client of 2026-12-10 (`tricigo-driver-dev-apk`, run 48546523033) fits master: only `playwright` changed in the lockfile since, nothing native of the driver.
- Metro from this worktree on 8082 (`driver-metro-tg78` in `.claude/launch.json`: `--dev-client --no-dev --minify`, with `EXPO_NO_METRO_LAZY=1` and `EXPO_PUBLIC_DEMO_MODE=false` in `apps/driver/.env`), `adb reverse tcp:8082 tcp:8082`.
- Open: `exp+tricigo-driver://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8082`.
- Move the driver with `adb emu geo fix <lng> <lat>` (longitude first). The emulator is shared: agree on the screen with whoever is using it, and leave its density and GPS as they were.

**What to check and capture**, one screenshot each, in the order of a ride with one stop:
1. Accepted: «Voy en camino» in view at the bottom without dragging the sheet (ticket screenshot 08).
2. Accepted, under 100 m from the pickup: no «Llegaste al pasajero» before «Llegué» (screenshot 10).
3. On the way to the pickup: the title and the banner say the same distance and minutes, never «0 min», and no «Luego: Llegaste a tu destino».
4. «Llegué»: the wait box with «Confirmando la hora de llegada…», then «Espera gratis: quedan …» and its rule, and nothing under it moves; «Llamar» still there.
5. «Iniciar viaje»: the banner on the leg to the stop or the destination, not «Inicia el recorrido · 24 m»; title and banner equal and moving with each `geo fix`.
6. At the stop: «Llegué a Parada 1» pinned, then «Continuar desde Parada 1».
7. Away from the pin, «Llegué al destino»: the far-pin sheet's distance moves with the driver and the sheet closes by itself within 100 m.
8. At the destination: one notice and one main button.
9. The sheet pulled up to the top, during the trip and on the summary: it stops under the floating header.

## Plan review

Work id `tg78-driver-trip-plan` (`cross-plan-tricigo`, Codex reviewing; areas access, dispatch, money).

- **Round 1: BLOQUEADO.**
  - P1-1: a late route answer (pickup reroute, waypoint update or start) could put the previous leg's route back after the switch. Fixed in the plan with one request counter (Decisions, «Only the latest route request may change the route»; Task 2 tests).
  - P1-2: the voice said «Llegaste…» 50 m before an `arrive` and at the route's end, before the driver confirmed. Fixed in the plan with future, leg-aware phrases from one builder (Decisions, «No «Llegaste» in the navigation»; Tasks 1 and 2).
- **Round 2: FIX_NAO_CONFIRMADO.** P1-1 confirmed fixed. P1-2 remained because the plan left `FinishRideBanner`'s «Parece que ya llegaste al destino» out of scope while its goal and its screen test forbid any «Llegaste» before the confirmation. Fixed in the plan after round 2, without a new review (per the skill): the title becomes a question (Decisions, under «No «Llegaste» before the fact»), and the screen test covers `in_progress` 30 m from the destination and the title after `arrived_at_destination` (Task 8).

## Verification commands for the reviewer

From the worktree root (`node_modules` installed, `node-linker=hoisted`):

```bash
# 1. Stale ETA: 0 min / 0 m set at arrived_at_pickup; the 30 s throttle and the 50 m gate keep it after the status changes; another position source.
grep -n "setEtaMinutes(0)\|THROTTLE_MS\|MIN_MOVE_M\|getLastKnownPositionAsync" apps/driver/src/hooks/useDriverETA.ts
# 2. The trip navigation never starts while another navigation runs (the pickup one).
grep -n "status !== 'in_progress'\|inAppNav.isNavigating || inAppNav.isLoading" apps/driver/src/hooks/useTripAutoNavigation.ts
# 3. A reroute goes back to destinationRef (the pickup during the ride); the remaining distance sums whole steps.
grep -n "destinationRef.current\|dist += step.distance_m" apps/driver/src/hooks/useInAppNavigation.ts
# 4. «Llegaste al …» at <= 100 m in any status before the arrival; hidden once arrived.
grep -n "isClose\|distance_at_target" apps/driver/src/components/trip/LiveDistanceHint.tsx
grep -n "liveHintTarget" apps/driver/src/components/DriverTripView.tsx
# 5. The far-pin sheet renders the distance stored at the tap.
grep -n "farPinPrompt?.distanceM" apps/driver/src/components/DriverTripView.tsx
grep -n "setFarPinPrompt({ distanceM })" apps/driver/src/hooks/useDriverRide.ts
# 6. The banner's step length loses to Text's default color; «arrive» is always «Llegaste a tu destino».
grep -n "text-neutral-300\|text-neutral-400\|text-error" apps/driver/src/components/NavigationOverlay.tsx
grep -n "primary: 'text-neutral-950" packages/ui/src/Text.tsx
grep -n "nav.arrive'" apps/driver/src/hooks/useInAppNavigation.ts
# 7. The gorhom footer API exists in the installed version (5.2.8); intermediate arrivals carry waypoint_index.
grep -n "footerComponent" node_modules/@gorhom/bottom-sheet/lib/typescript/components/bottomSheet/types.d.ts
grep -n "waypoint_index" packages/utils/src/geo.ts
# 8. Areas of the planned files.
printf '%s\n' apps/driver/src/components/DriverTripView.tsx apps/driver/src/hooks/useDriverETA.ts apps/driver/src/hooks/useInAppNavigation.ts apps/driver/src/hooks/useTripAutoNavigation.ts | node scripts/review-areas.mjs --stdin
# 9. Current suites (baseline 2026-12-09: utils 80 files / 1548 tests, driver 43 / 332).
(cd packages/utils && npx vitest run) && (cd apps/driver && npx vitest run)
```
