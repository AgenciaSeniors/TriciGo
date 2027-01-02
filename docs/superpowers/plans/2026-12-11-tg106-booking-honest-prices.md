# Rider booking: honest prices and a sheet that shows whole (TG-106) Implementation Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** on the rider's booking sheet, every label and price says what is true, and nothing the rider needs to read sits under the button, the tab bar or off the map. The ticket lists what the 8/12 screen audit (TG-7) found; this plan fixes what no other open branch fixes.

**Architecture:** rider app only, JavaScript only. The sheet is `SelectingView` in `apps/client/app/(tabs)/index.tsx`. Decisions that can be tested alone go into pure helpers in `apps/client/src/lib/`. The ride store and `useRide` get the default service and the promo code kept after a cancel. `RideMapView` gets an optional fit padding, and `(tabs)/_layout.tsx` hides the tab bar while booking. No server change, no migration, no new native module (`expo-linear-gradient` is already in the build: the login screens use it).

**Tests:** screen tests with `@tricigo/screen-test` (the real home screen against a fake backend, the Mapbox map stubbed, as `bookRide.screen.test.tsx`), and unit tests of the helpers. Each one fails on master.

Jira: TG-106 (epic TG-1, version 2.0.0: no OTA before it). It completes TG-79, TG-81, TG-83, TG-84, TG-85, TG-87 and TG-88.

---

## Already done elsewhere (not repeated here)

| Ticket item | Where |
| --- | --- |
| The stop adds 164 CUP with no line | Lucía's branch `claude/tg87-ride-stops` (TG-87): `StopsFareLine` in the fare card. |
| "No pudimos calcular la tarifa" and "0.0 km · ~1 min" for a trip that is too short | TG-83, #1388, checked in the simulator on 10/12. |
| The empty pickup (grey strip where the vehicles go) | TG-79, #1419: the sheet asks for the pickup. |
| TriciCoin chosen with a short balance gives no warning | TG-81, #1410: "No tienes saldo suficiente" with "Recargar" and "Pagar en efectivo". Here only the balance under the chip. |
| The recipient's phone stored without +53 | TG-85 / TG-9: `normalizeRecipientPhone` at request time. Here only the field. |
| "Moto Deportiva · Exclusiva" cheaper than "Moto" | No change: it is the rule (moto minus 200 CUP); the ticket leaves the label to marketing. |

## Decisions

### Vehicles

- **Triciclo says "Hasta 3 personas"**, not "Económico" (`service_desc.triciclo_basico`; en "Up to 3 people", pt "Até 3 pessoas"). The other descriptions are true and stay ("Rápido", "Cómodo", "Premium").
- **The vehicle chosen by default is the last one the rider used, or the cheapest.** Only while the rider has not picked a vehicle for this trip: a new draft flag `serviceTypeChosen` (like `paymentMethodChosen`), set by `setServiceType` (a tap on a card, a service button on the home screen, an announcement that names a service) and cleared by a fresh draft and by `resetServiceSelection`. The default is set by a new store action, `applyDefaultServiceType`, that does not set the flag.
  - The rule is a pure helper, `pickDefaultService({ prices, lastUsed, passengers })`: the last used vehicle if it has a price for this trip and seats for the passengers; otherwise the cheapest priced vehicle with seats for them. Seats: Moto 1, Triciclo 3, Auto 4, Confort 4. Never Moto Deportiva (one pilot, it has its own card) nor Envío. With no price yet, nothing changes.
  - It runs again when the prices or the passenger count change, while the rider has not picked one: a Moto chosen by default for one person becomes the cheapest vehicle for two.
  - The last used vehicle is saved per account in AsyncStorage (`@tricigo/last_service:<user id>`) when a passenger ride is created. Envío and Moto Deportiva are not saved.

### Fare card and button

- **"CUP por km" goes away.** Its numbers do not match the distance shown (it divides the minimum fare too), it does not follow the discount, and TG-84 and TG-88 report that it scares. The card keeps the fare, the distance, the minutes and the USD figure.
- **The applied code is a line of the fare card:** "Código BIENVENIDA · −461 CUP" (green, in the payment currency), next to the crossed-out price, instead of a box under the code field that the button covered. An invalid code keeps its message under the field. The signup code's line keeps its text ("Descuento de tu código {{code}}: {{amount}}").
- **"Compartir viaje" says how much, with the server's own numbers.** Off: "El conductor puede llevar a otras personas en los asientos libres y pagas hasta {{amount}} menos". On: "{{count}} asientos libres: pagas {{amount}} menos". "Conductor", never "chofer".
  - The amount follows the rule of `tg_rides_validate_promo_discount` (00559, unchanged by later patches): capacity `max_passengers` of `triciclo_basico` (4 when null), occupied seats clamped to 1 … capacity − 1, free seats = capacity − occupied, discount = `min(floor(base × free × pct / 100), base)`, with `pct = shared_ride_discount_per_seat_pct` (7 when the key is missing) and the base the fare without stops (`discountBaseCup`). A pure helper `shareRideDiscount` holds it.
  - Today the screen hard-codes 7 % and 4 seats, so a changed setting already shows a wrong price. The terms are read instead: new `rideService.getShareRideTerms()` reads the setting (a public `platform_config` key, like the ones `getConfigValue` reads) and the capacity (public `service_type_configs`), both without a filter the server does not use. A missing key or a null capacity give the server's defaults, which is exact.
  - **When the terms cannot be read** (a failed request, a value that is not a positive number), nothing is guessed: the toggle says "…y pagas menos" with no amount, the fare card has no share line, and the price on the card and the button does not subtract a share discount. The rider then sees at most what the server charges. The terms are read again when the sheet comes back into focus.
  - The seats stepper goes up to capacity − 1 (today a fixed 3).
- **The button is one line:** the label on the left, the price on the right, each in one line (the label shrinks before it wraps). Its accessible name does not change ("Solicitar viaje Triciclo · 1,250 CUP").
- **"Calculando…" only when there is no price yet.** *(Changed on 12/12 to follow #1461, see "Code review".)* While the price on screen is priced again (the 60-second refresh, a change of payment method), the button says "Actualizando tarifa…" and stays off until the new answer (TG-79: no request at a price about to change).
- **A fare that could not be calculated is said above the button, with the reason, and the button becomes "Reintentar"** (enabled; it prices the trip again). The reason is the estimate's error ("Sin conexión…") or, without one, "No pudimos calcular la tarifa" (`ride.no_price`, as in #1461), in a red line. A point outside Cuba keeps its reason and a disabled "Fuera del área de servicio": trying again cannot fix it.
- **The payment chips say what they are:** a second line under each name: Efectivo "Al conductor", TriciCoin "Saldo: 1,250" (the balance already read for TG-81; nothing until it is read), Mixto "TriciCoin + efectivo".

### Sheet and map

- **No tab bar on the home tab while booking** (`flowStep === 'selecting'`). Only on that tab: "Recargar" opens the TriciCoin tab, which keeps its bar to come back. A pure helper `tabBarHidden(flowStep, routeName)` holds the rule.
- **A 20 pt fade above the button** (`LinearGradient`, from transparent to the sheet's colour) and 20 pt of padding at the end of the list, so the last row scrolls above it.
- **The map frames the trip in the band the rider sees,** between the address card and the sheet. Geometry, with every number measured with `onLayout` in the booking screen's coordinates: `mapHeight` (the screen, which the map fills), `topReserved` (the bottom of the address card) and `sheetTop` (the top of the sheet: `mapHeight − sheetBottom − sheetHeight`, so the keyboard offset on iOS counts). A pure helper `bookingMapPadding({ mapHeight, topReserved, sheetTop })` returns `{ top: topReserved + 16, bottom: mapHeight − sheetTop + 16 }`, so the fitted box ends 16 pt above the sheet. There is no percentage cap.
  - **Not enough room:** when the band left between those paddings is under 120 pt (the keyboard open, a very short screen), the helper returns `hold` and the camera keeps its last framing; it frames again as soon as the band is back (the keyboard closes). Before the first measurement, the map keeps today's padding.
  - `RideMapView` takes an optional `fitPadding` (`{ top, bottom } | 'hold'`); without it, every other screen keeps its 60 pt. A new padding moves the camera only when it changes by 8 pt or more.
  - The route pill sits 8 pt above the sheet instead of at 52 %.

### Delivery

- **No delivery price without a vehicle.** The Envío card says "Según vehículo" with no amount and the fare card is hidden until a vehicle is chosen; the button says "Elige el vehículo del envío" (disabled). The flat `mensajeria` price (3,371 in the audit) is never shown.
- **Each vehicle chip shows its price** for this trip under its name.
- **The form gets room, and the map keeps a band for the trip:** with Envío selected the sheet can grow up to `mapHeight − topReserved − 152` (the 120 pt band plus its two 16 pt paddings) instead of stopping at 50 %. At 780 pt with the address card ending at 175 pt that is 453 pt, against 390 today. With the keyboard open on iOS the sheet goes over the address card as today, up to the top safe area, and the camera holds (above).
- **Recipient and phone on their own full-width rows,** the phone with a fixed "+53" before it. The prefix hides while the typed number starts with "+" (a number from another country). The field's accessible name is "Teléfono del destinatario"; what is stored does not change.

### The code after a cancel ("verificar" in the ticket)

Checked in the code: `cancelRide` calls `resetAll()`, which empties the code field, so the next booking shows the full fare with nothing to explain it. The server returns the use when a ride is canceled (00658/00665), so the code still works. **After the rider cancels, a code that was applied stays in the field and is validated again on the next booking without a tap,** with the same rule as the signup code (`signupPromoAction`, new store field `carriedPromoCode`). Only the rider's own cancel: a driver cancel or a search that expired go through the watcher and are not part of this.

## Acceptance

- At 360 dp, in light and dark: no price wraps under the button's label; the applied code, the stop line (once TG-87 merges) and the fare error are visible without scrolling under the button; the map shows the pickup and the destination in the band between the address card and the sheet, with the ride sheet and with the delivery form; with the keyboard open the camera holds and frames again when it closes.
- The share amount on screen equals what the server's rule gives for the current setting and capacity (also a setting other than 7 %), and with terms that cannot be read no amount is shown and no share discount is subtracted.
- No "Económico", no "CUP por km", no "chofer" on the sheet.
- With no history the cheapest vehicle with seats is selected; with history, the last one used; a vehicle the rider tapped is never replaced.
- The button never says "Calculando…" next to a price on screen, and a failed price leaves a usable "Reintentar".
- A delivery shows no price until a vehicle is chosen, and then that vehicle's price.
- After the rider cancels a ride that had a code, the next booking shows the code applied again.
- Every existing client test still passes; each new test fails on master.

## Files

- `apps/client/app/(tabs)/index.tsx` (`SelectingView` only; the Expo web branch of the home screen is not touched).
- `apps/client/app/(tabs)/_layout.tsx`.
- `apps/client/src/components/RideMapView.tsx` (optional prop, the other callers unchanged).
- `apps/client/src/stores/ride.store.ts`, `apps/client/src/hooks/useRide.ts`.
- New: `apps/client/src/lib/defaultService.ts`, `apps/client/src/lib/tabBar.ts`, `apps/client/src/lib/shareRide.ts` (`shareRideDiscount`), `apps/client/src/lib/mapPadding.ts` (`bookingMapPadding`), a component for the one-line button, their tests.
- `packages/api/src/services/ride.service.ts` (`getShareRideTerms`, a read) and its test.
- `apps/client/src/lib/bookingCta.ts` and its test.
- `packages/i18n/src/locales/{es,en,pt}/rider.json`.
- Screen tests under `apps/client/src/screens/__tests__/`.

## Risks

- *(Replaced on 12/12 by #1461's rule: the button waits with "Actualizando tarifa…".)* **The button stays usable while the same trip is re-priced.** The ride then carries the price on screen, which is at most `FARE_ESTIMATE_TTL_MS` old and which `confirmRide` checks; it is what happens today when the rider taps one second before the 60-second refresh starts. A change of payment method also clears the code's result (existing behaviour); the button then shows the fare without the code, and the server still applies a signup code on its own (00665).
- **The vehicle changes without a tap** when the prices land. The rider sees the selected card and the price on the button before asking. It never changes after a tap, and never to Moto Deportiva or Envío.
- **The code kept after a cancel is validated without a tap** (`validate_promo_code`, a read the server logs, 00684). It is sent with the ride only if valid, and the server checks it again at insert.
- **A fit padding larger than the map** makes Mapbox zoom out to nothing: the helper never returns one that leaves less than 120 pt; it holds the camera instead.
- **Without the tab bar** the booking still has its ways out: the ✕ and Android's back (both discard the draft, as today).
- **Many existing screen tests assume Triciclo is selected** (their configs make Moto cheaper). They seed "last used: Triciclo", so they keep testing what they tested; the new tests cover the default itself.
- **The share amount is a preview.** It mirrors 00559's rule with the setting and capacity read from the server; the server still computes the real discount at insert. A setting changed between the read and the request makes the preview off until the next focus; it never subtracts a discount the app could not read.

## Verification commands for the reviewer

Run from the repository root (dependencies installed with `pnpm install --frozen-lockfile`):

```bash
# The current booking tests, which the change must keep green.
pnpm --filter @tricigo/client exec vitest run src/lib/__tests__/bookingCta.test.ts src/screens/__tests__/bookRide.screen.test.tsx src/screens/__tests__/bookDelivery.screen.test.tsx src/screens/__tests__/pickupWithoutLocation.screen.test.tsx src/screens/__tests__/rideMap.screen.test.tsx src/screens/__tests__/riderOfflineWallet.screen.test.tsx

# What the plan says about today's code.
grep -n "cup_per_km\|share_ride_desc\|request_delivery\|ctaState.kind === 'no_price'\|maxHeight: '50%'\|placeholder=\"+53 5...\"" "apps/client/app/(tabs)/index.tsx"
grep -n "inActiveRide" "apps/client/app/(tabs)/_layout.tsx"
grep -n "paddingBottom: 60" apps/client/src/components/RideMapView.tsx
grep -n "serviceType: 'triciclo_basico'\|deliveryVehicleType: 'moto'\|paymentMethodChosen\|promoCode: ''" apps/client/src/stores/ride.store.ts
grep -n "resetAll();" apps/client/src/hooks/useRide.ts
grep -n "service_desc\|\"triciclo_basico\": \"Económico\"" packages/i18n/src/locales/es/rider.json
# The server's share rule (plan review P1-01) and the hard-coded 7 % / 4 seats on today's screen.
grep -n "max_passengers\|shared_ride_discount_per_seat_pct\|v_occ :=\|v_free :=\|FLOOR(v_fare_base" supabase/migrations/00559_partner_discount_trigger.sql
grep -n "SHARE_PCT = 7\|4 - shareOcc\|Math.min(3, (draft.passengerCount" "apps/client/app/(tabs)/index.tsx"

# The stop line lives in Lucía's TG-87 branch, not on master.
git show origin/claude/tg87-ride-stops:apps/client/src/components/BookingStopRows.tsx | grep -n "export function StopsFareLine"
```

## Tasks

- [ ] 1. Helpers and their unit tests: `pickDefaultService` (`apps/client/src/lib/defaultService.ts`), `tabBarHidden` (`apps/client/src/lib/tabBar.ts`), `shareRideDiscount` (cases: pct 5 → 150 on 1,000 with 3 free seats; capacity 4 and 5; occupied 0 and above capacity clamped; the base cap), `bookingMapPadding` (cases: a 50 % sheet; Codex's 800/640 case returns `hold` instead of a box under the sheet; the keyboard offset; the delivery sheet at its maximum leaves exactly 120 pt), `bookingCtaState` gets `outOfArea` and `retry` (a `no_price` that can be retried is enabled) and "calculating only without a price" (`bookingCta.test.ts`).
- [ ] 2. Store: `serviceTypeChosen`, `applyDefaultServiceType`, `carriedPromoCode`; `useRide`: save the last used vehicle after `createRide`, keep the code after the rider's cancel.
- [ ] 3. Sheet: default vehicle effect, fare card (no per-km line, code line), share text with the amount, one-line button, fare error notice with "Reintentar", payment chip lines, fade, measured sheet and address card, route pill.
- [ ] 4. Delivery: no flat price, chip prices, taller sheet, recipient rows and "+53".
- [ ] 5. `RideMapView` `fitPadding` (`{ top, bottom }` or `hold`); `_layout.tsx` with `tabBarHidden`; `rideService.getShareRideTerms()` with its test (setting missing → 7, capacity null → 4, a failed read → null).
- [ ] 6. Texts es/en/pt in `rider.json` (`i18nKeys.test.ts` checks the three).
- [ ] 7. Screen tests (new file `bookingSheetTg106.screen.test.tsx`, plus `rideMap.screen.test.tsx`: the camera uses the given padding, ignores a change under 8 pt and keeps its bounds while `hold`): Triciclo's description; default vehicle (no history → Moto; last used Triciclo → Triciclo; two passengers → the cheapest with seats; a tap stays after re-pricing); no "CUP por km"; payment chip lines; share amount with the setting at 7 and at 5, and with the terms read failing (no amount, price without the share discount); re-pricing keeps the button; fare error with "Reintentar" that prices again; outside Cuba disabled; code line in the card; code kept after a cancel; delivery without vehicle has no price and chips show theirs; "+53" before the phone. The existing booking tests seed "last used: Triciclo" so they keep testing what they tested.
- [ ] 8. `pnpm check-types`, `pnpm lint`, the client tests, `pnpm review:areas`; zone reviewers (money and dispatch: `index.tsx`, `useRide`, the store); cross-review; PR with the template.

## Expected conflicts

- **`claude/screen-texts-i18n`** (session "App del pasajero: textos sin traducir", no PR yet) changes the same lines of `SelectingView`: the `SERVICE_META` field names, the mixed-payment texts, the applied-code text and the button title. Whoever merges second resolves them. That session was told which lines this plan changes.
- **`claude/tg87-ride-stops`** puts `StopsFareLine` in the same fare card as the code line.
- **#1434 (TG-90), #1377 (TG-36), #1379 (TG-66), #1454 (R9-04)** touch `index.tsx`, `useRide` or the store, in other places.

## Rollout

Nothing to deploy on the server. The web and the panel do not change. The app gets it with the 2.0.0 build (TG-1: no OTA before it).

## Not in this plan

- The web's `/book`: it has no per-km line and already says "conductor"; its own audit items are tracked apart.
- Keeping the code after a driver cancel or an expired search.

## Plan review

Work id `tg106-booking-plan` (Codex, `cross-plan-tricigo`).

- **Round 1: BLOQUEADO**, two findings, both checked in the repository and right.
  - P1-01: the share amount used a fixed 7 %, while 00559 reads `shared_ride_discount_per_seat_pct` and the triciclo's `max_passengers`. Fixed: `shareRideDiscount` mirrors 00559, `getShareRideTerms()` reads both, and terms that cannot be read show no amount and subtract nothing.
  - P1-02: the 60 % cap left part of the fitted box under a tall delivery sheet. Fixed: the padding comes from the sheet's real top (keyboard included), the camera holds when the band left is under 120 pt, and the delivery sheet leaves that band.
- **Round 2: FIX_CONFIRMADO**, no reservations. Codex ran the current booking suites (65 tests) and the geometry and discount calculations for the reviewer's cases.

## Code review

**Zone reviewers** (access, dispatch, money; read-only, before the cross-review). Fixed in `2b2a869d`, each with a test that fails with the fix undone:

- A carried code that was also the signup promotion's code looped `validate_promo_code` on a delivery or a company ride: the signup effect cleared the result and the carried one validated it again. The carried effect now leaves the signup code to its own effect and follows its rule (a passenger ride the rider pays). It only validates, never clears.
- A carried code was applied without a tap to a delivery or a company ride. Now it stays in the field there.
- "Cambiar a Moto" after a cold start restored the default draft, and the default vehicle replaced the Moto. Now the Moto is marked as the rider's choice.
- The store's Triciclo could be requested before the default was decided, and the selection then moved. The default is now decided as soon as it can no longer change (`decideDefaultService`), once per trip and number of people (the 60 s refresh never moves it). Until then the button prices nothing.
- A code was carried after `ride_already_closed` even when the ride had completed. Now only when it closed `canceled`.
- The watcher could reset the draft after the rider's own cancel had carried the code. It checks the ride again after its second answer.
- Both on master already:
  - changing a delivery's vehicle kept a discount priced on the previous vehicle;
  - "Aplicar" on a delivery without a vehicle priced the code on the flat mensajería fare.
- Smaller fixes:
  - a share setting of 0 or less, or a capacity under 2, gives no terms;
  - the code and share lines use the payment currency;
  - `getInsuranceConfig` gets its doc comment back;
  - the api test now checks the key and slug it reads.

Left on purpose: `ReviewingView` still has a 7 % default (nothing sets `flowStep: 'reviewing'`), and the web `/book` (out of scope).

**Cross-review** (`cross-review-tricigo`, work id `tg106-booking`, Codex reviewing):

- **Round 1: BLOQUEADO.** P1-01: the button checked only the trip, while the default was decided per trip and number of people. So a Moto chosen automatically for one person stayed requestable for two while the vehicles that fit were being priced again. And with no priced vehicle that fits, the Moto was kept and the decision recorded.
- **Fix, in `94116915`:** `defaultSelectionState` returns `ready`, `wait` or `no_fit`.
  - The rider's own choice is always `ready`.
  - An automatic choice is `ready` only once it is decided for this trip and these people, and everyone fits.
  - `wait` shows "Calculando...".
  - `no_fit` offers "Reintentar", and is not recorded as a decision.
- **Round 2: FIX_CONFIRMADO.**

**Second cross-review** (work id `tg106-booking-v2`, after two merges of master made the line stale; Eduardo's OK relayed by Luis):

- **Round 1: BLOQUEADO.** P1-01: the delivery vehicle chips (added here) read the passenger quote. With a zone minimum (TG-36) the passenger quote is raised and the delivery keeps its own copy in `delivery_estimate`, so a chip said 24,500 CUP while the button said 580 CUP. Fixed in `aa97369b` with `estimateForRideMode(..., true)`.
- `278a2489`: the review map lists `apps/client/src/services/lastService.ts` as not sensitive (the CI's map test asked for it).
- `c4154c33`: Eduardo's #1461 covers five of these points and decided some differently. Luis asked to keep his decisions where the two differ:
  - the button waits with "Actualizando tarifa…" while the price on screen is redone;
  - the reason with no price is a red line, "No pudimos calcular la tarifa" when there is no other;
  - his "Compartir viaje" texts (the amount still from the server's terms);
  - his stop line, "+X CUP por la parada".
- **Round 2: FIX_NAO_CONFIRMADO.** Codex confirmed the fix in the code, but the new test was wrong: it asked that "24,500" appear nowhere, and the passenger cards show it by design. In the whole file the test passed only because the quote shares its zone minimums per route for 20 s, so the minimum never applied there. `89b0586d` corrects the test without a new review: it moves the clock past that window, checks that the passenger cards show the minimum, and checks each delivery chip and the button. Without the fix it fails, alone and in the whole file.
- Eduardo chose another Codex round over the emergency path.

**Third cross-review** (work id `tg106-booking-v3`, after merging master with #1454 in `5beb06bf`):

- **Round 1: BLOQUEADO.** P1-01: a code's result followed from a Moto ride to a delivery by Moto. This branch had made the stale-promo clear watch `selectedFareSlug` (the delivery's vehicle) instead of master's `serviceType`, and the two kinds of ride share `moto_standard`. Under a zone minimum, the ride's 10 % of 24,500 CUP stayed on a delivery of 580: the screen showed 0 CUP, and the server charges 522.
- **Fix, in `cf4501bf`:** the clear watches `serviceType|selectedFareSlug(draft)`. Two screen tests cover the two directions, and they fail without the fix, alone and in the whole file.
- **Round 2: FIX_CONFIRMADO**, with no reservations. Line: `Cross-review: FIX_CONFIRMED tg106-booking-v3 cf4501bf`.

**After the third cross-review** (2026-12-13):

- **Merge with master at `e4edc71f`.** It had conflicts with #1491 (TG-113, the rider offline), and the booking keeps both sides:
  - the top bar uses TG-113's `topInset` and keeps this branch's measurement;
  - without a connection, TG-113's "Necesitas conexión para solicitar un viaje." comes first, then the red reason line;
  - the new button is off without a connection, as TG-113 wants.
- **`1db40bd7`: the map frames the stops too.** Found in the emulator test of 12/12: a stop added while booking stayed off screen.
  - The camera's refit key is now the ride plus its stops, keyed by their coordinates.
  - A new route still never moves the camera (BUG-286).
  - Only the ride decides the follow, so a stop added after the follow does not move it.
  - A stop added after a dragged pin is framed.
  - Checked in the emulator: the stop enters the frame.
- **The `tg106-booking-v3` line went stale:** the merge changed `index.tsx`, which master also changed.

**Fourth cross-review** (work id `tg106-booking-v4`, OK from Eduardo), on the whole branch from `70ebace1` to `c561d85a`:

- **Round 1: APROVADO_COM_RESSALVAS.** No P0 or P1. Codex ran lint, check-types, check:i18n, both suites, and an offline case of its own.
- **R1, accepted:** two time-sensitive tests ran past their 5 s while every suite ran at once: `notificationToken.screen.test.tsx` (TG-73) and `digits-balance.test.ts` (TG-37). They came from master and this branch does not touch them. Alone, they pass, and on CI too.
- **Line:** `Cross-review: APPROVED_WITH_RESERVATIONS tg106-booking-v4 c561d85a`.
