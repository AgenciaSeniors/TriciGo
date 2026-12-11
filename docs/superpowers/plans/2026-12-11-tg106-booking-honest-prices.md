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
- **"Compartir viaje" says how much:** off, "El conductor puede llevar a otras personas en los asientos libres y pagas hasta {{amount}} menos" (computed with the current passenger count, the server's 00347 rule: 7 % of the fare without stops per free seat); on, "{{count}} asientos libres: pagas {{amount}} menos". "Conductor", never "chofer".
- **The button is one line:** the label on the left, the price on the right, each in one line (the label shrinks before it wraps). Its accessible name does not change ("Solicitar viaje Triciclo · 1,250 CUP").
- **"Calculando…" only when there is no price yet.** Re-pricing the same trip (the 60-second refresh, a change of payment method) keeps the price on the button and the button usable: that price is the one on screen and it is younger than `FARE_ESTIMATE_TTL_MS`, which `confirmRide` checks.
- **A fare that could not be calculated is said above the button, with the reason, and the button becomes "Reintentar"** (enabled; it prices the trip again). The reason is the estimate's error ("Sin conexión…") or, without one, "No pudimos calcular el precio de este viaje.". A point outside Cuba keeps its reason and a disabled "Fuera del área de servicio": trying again cannot fix it.
- **The payment chips say what they are:** a second line under each name: Efectivo "Al conductor", TriciCoin "Saldo: 1,250" (the balance already read for TG-81; nothing until it is read), Mixto "TriciCoin + efectivo".

### Sheet and map

- **No tab bar on the home tab while booking** (`flowStep === 'selecting'`). Only on that tab: "Recargar" opens the TriciCoin tab, which keeps its bar to come back. A pure helper `tabBarHidden(flowStep, routeName)` holds the rule.
- **A 20 pt fade above the button** (`LinearGradient`, from transparent to the sheet's colour) and 20 pt of padding at the end of the list, so the last row scrolls above it.
- **The map frames the trip in the part the rider sees.** `RideMapView` takes an optional `fitPadding`; the booking passes the bottom of the address card plus 16 at the top and the sheet's height plus 16 at the bottom (both measured with `onLayout`, the bottom capped at 60 % of the map). A new padding moves the camera only when it changes by 8 pt or more. The route pill sits 8 pt above the sheet instead of at 52 %.

### Delivery

- **No delivery price without a vehicle.** The Envío card says "Según vehículo" with no amount and the fare card is hidden until a vehicle is chosen; the button says "Elige el vehículo del envío" (disabled). The flat `mensajeria` price (3,371 in the audit) is never shown.
- **Each vehicle chip shows its price** for this trip under its name.
- **The form gets room:** with Envío selected the sheet can grow up to the address card (and, with the keyboard open on iOS, up to the top safe area) instead of stopping at 50 %.
- **Recipient and phone on their own full-width rows,** the phone with a fixed "+53" before it. The prefix hides while the typed number starts with "+" (a number from another country). The field's accessible name is "Teléfono del destinatario"; what is stored does not change.

### The code after a cancel ("verificar" in the ticket)

Checked in the code: `cancelRide` calls `resetAll()`, which empties the code field, so the next booking shows the full fare with nothing to explain it. The server returns the use when a ride is canceled (00658/00665), so the code still works. **After the rider cancels, a code that was applied stays in the field and is validated again on the next booking without a tap,** with the same rule as the signup code (`signupPromoAction`, new store field `carriedPromoCode`). Only the rider's own cancel: a driver cancel or a search that expired go through the watcher and are not part of this.

## Acceptance

- At 360 dp, in light and dark: no price wraps under the button's label; the applied code, the stop line (once TG-87 merges) and the fare error are visible without scrolling under the button; the map shows the pickup and the destination above the sheet.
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
- New: `apps/client/src/lib/defaultService.ts`, `apps/client/src/lib/tabBar.ts`, a component for the one-line button, their tests.
- `apps/client/src/lib/bookingCta.ts` and its test.
- `packages/i18n/src/locales/{es,en,pt}/rider.json`.
- Screen tests under `apps/client/src/screens/__tests__/`.

## Risks

- **The button stays usable while the same trip is re-priced.** The ride then carries the price on screen, which is at most `FARE_ESTIMATE_TTL_MS` old and which `confirmRide` checks; it is what happens today when the rider taps one second before the 60-second refresh starts. A change of payment method also clears the code's result (existing behaviour); the button then shows the fare without the code, and the server still applies a signup code on its own (00665).
- **The vehicle changes without a tap** when the prices land. The rider sees the selected card and the price on the button before asking. It never changes after a tap, and never to Moto Deportiva or Envío.
- **The code kept after a cancel is validated without a tap** (`validate_promo_code`, a read the server logs, 00684). It is sent with the ride only if valid, and the server checks it again at insert.
- **A fit padding larger than the map** makes Mapbox zoom out to nothing: the bottom is capped at 60 % of the map's height.
- **Without the tab bar** the booking still has its ways out: the ✕ and Android's back (both discard the draft, as today).
- **Many existing screen tests assume Triciclo is selected** (their configs make Moto cheaper). They seed "last used: Triciclo", so they keep testing what they tested; the new tests cover the default itself.
- **The share amount is a preview.** It uses the formula already on the screen (00347: 7 % of the fare without stops per free seat, occupied seats clamped to 1–3); the server computes the real discount.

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
# The stop line lives in Lucía's TG-87 branch, not on master.
git show origin/claude/tg87-ride-stops:apps/client/src/components/BookingStopRows.tsx | grep -n "export function StopsFareLine"
```

## Tasks

- [ ] 1. Helpers and their unit tests: `pickDefaultService` (`apps/client/src/lib/defaultService.ts`), `tabBarHidden` (`apps/client/src/lib/tabBar.ts`), `bookingCtaState` gets `outOfArea` and `retry` (a `no_price` that can be retried is enabled) and "calculating only without a price" (`bookingCta.test.ts`).
- [ ] 2. Store: `serviceTypeChosen`, `applyDefaultServiceType`, `carriedPromoCode`; `useRide`: save the last used vehicle after `createRide`, keep the code after the rider's cancel.
- [ ] 3. Sheet: default vehicle effect, fare card (no per-km line, code line), share text with the amount, one-line button, fare error notice with "Reintentar", payment chip lines, fade, measured sheet and address card, route pill.
- [ ] 4. Delivery: no flat price, chip prices, taller sheet, recipient rows and "+53".
- [ ] 5. `RideMapView` `fitPadding`; `_layout.tsx` with `tabBarHidden`.
- [ ] 6. Texts es/en/pt in `rider.json` (`i18nKeys.test.ts` checks the three).
- [ ] 7. Screen tests (new file `bookingSheetTg106.screen.test.tsx`, plus `rideMap.screen.test.tsx` for the padding): Triciclo's description; default vehicle (no history → Moto; last used Triciclo → Triciclo; two passengers → the cheapest with seats; a tap stays after re-pricing); no "CUP por km"; payment chip lines; share amount; re-pricing keeps the button; fare error with "Reintentar" that prices again; outside Cuba disabled; code line in the card; code kept after a cancel; delivery without vehicle has no price and chips show theirs; "+53" before the phone. The existing booking tests seed "last used: Triciclo" so they keep testing what they tested.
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
