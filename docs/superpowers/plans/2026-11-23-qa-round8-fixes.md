# QA round 8 fixes (passenger app) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the open bugs of `docs/qa/bugs-rondas.md` that live in the passenger app: R7-02 and R8-01 to R8-09. R8-10 (the "Viaje completado" push text) is a database function and goes in its own PR with a migration and its rehearsal.

**Architecture:** Every fix is client-side (Expo app, shared `packages/ui` and `packages/utils`, locale JSON). No server, schema or money logic changes: the wallet, gift and recharge fixes change layout, copy and a client-side validation that already exists. Behaviour that can be tested as a pure function moves into a helper with unit tests; layout fixes are checked on the source with the TypeScript AST, as `apps/client/src/__tests__/qaRound6Ui.test.ts` does, because the repo has no React Native renderer.

**Tech Stack:** Expo / React Native, i18next (`@tricigo/i18n`), vitest, TypeScript compiler API for source tests.

**Review areas the change touches:** `money` (`apps/client/app/(tabs)/wallet.tsx`, `apps/client/app/wallet/gift.tsx`, `packages/api/src/services/referral.service.ts`) and `dispatch` (`apps/client/app/(tabs)/rides.tsx`, `apps/client/app/ride/[id].tsx`). None of them changes how money moves or how a ride is dispatched: the money files only change copy, layout and the existing $500 cap check; the dispatch files only change copy and the list of filter options.

---

## Acceptance (one line per bug)

| Bug | Done when |
|---|---|
| R7-02 | A place that is both a history row (recent, saved or prediction) and a visible search result shows once, as the search result. It never disappears: a history row is dropped only while its search result is in the final visible list. Two different places stay apart even when close and similarly named ("Bar 21" and "Bar 23" 30 m apart), and a hotel and the street of its entrance, both search results, still show both. |
| R8-01 | With the app in English or Portuguese, the native wallet, the recharge sheet, the gift screen, the native ride history and the ride detail show no Spanish copy, including the wallet history rows whose text the server generates ("Pago de viaje #…", "Ajuste por tipo de cambio (ancla USD)"). Free-text notes written by an admin on an adjustment or a bonus are shown as written. The referral errors are translated. A test fails if a literal `t()` key of those screens is missing in es, en or pt, and another checks the text of a history row in en and pt. |
| R8-02 | On a 360×800 phone the wallet history scrolls with the whole screen: the balance card, actions, month stats and filters are the list header. |
| R8-03 | The "Tipo de servicio" and "Método de pago" filters of Mis viajes show their options when opened. The service list is the active services (Triciclo, Moto, Moto Deportiva, Auto, Confort, Mensajería), not "Triciclo Premium". |
| R8-04 | Above $500 the recharge preview says the maximum and "Pagar con tarjeta" is disabled, like below the minimum. |
| R8-05 | The help answers about cancelling match `cancel_ride` without fixing a number of minutes: the free window is per service (`cancellation_fee_configs.free_cancel_window_s`: 120 s for every service and 180 s for Mensajería on 2026-11-23), so the answers say "the first minutes after the driver accepts" and point to the cancel sheet, which shows whether this cancel counts. They keep: free while searching, the first late cancel of 24 h does not count, later ones lower the rating. No "transferencias", and the settings screen is named as it is. |
| R8-06 | "Método de pago predeterminado" opens a list (Efectivo, TriciCoin, Mixto) with the current one marked; a tap on the row never changes it. |
| R8-07 | The balance cards (home and wallet) have a soft glow with no straight edge inside the card. |
| R8-08 | With the ride in progress or at the destination, the rider's quick replies are not "5 minutos más", "Ya salgo" or "Espera un momento", in the app and the web chat. The driver's "Estoy llegando", "Estoy en la puerta" and "5 minutos más" also stop once the ride started. Each chat follows the ride status while it is open: the app with `useRideChatStatus` (already there), the driver app with the active trip of `useDriverRideStore` (its trip poller keeps the status current), and the web with the ride it already loads, read again every 20 s while the chat is open. |
| R8-09 | The add-stop sheet shows the surcharge in the ride's currency (TRC when the ride is paid with TriciCoin) and says it is added to the ride's fare, in the app and the web. |

## Decisions

- **R8-01, which keys:** only literal `t('key', …)` calls of the native screens (the web branch of `wallet.tsx` keeps its keys; adding them is cheap, so the test covers the whole file where the extraction allows). Each missing key gets the current Spanish `defaultValue` as `es`, and an English and a Portuguese translation. Locale files are edited as text (insert lines inside the right section), never re-serialized: `json.dump` drops the blank lines between sections.
- **R8-01, referral errors:** `referralService.applyReferralCode` throws `AppError` with a code (`REFERRAL_CODE_INVALID`, `REFERRAL_OWN_CODE`, `REFERRAL_ALREADY_USED`, `REFERRAL_PHONE_REQUIRED`) and the Spanish message it has today; the referral screen maps the code to a translated text. Callers that only read `.message` keep working.
- **R8-02:** the screen title stays fixed; everything between the title and the list moves into `ListHeaderComponent`. Nothing else in the list changes (`onEndReached`, `RefreshControl`, empty states).
- **R8-03:** the open dropdown's options render as a wrapped row of chips **below** the horizontal `ScrollView` of dropdowns, not as an `absolute` box inside it. Only one dropdown is open at a time (state lifted to `HistoryFilters`).
- **R8-04:** a pure helper `rechargeAmountIssue(usd, min, max)` returns `null | 'below_min' | 'above_max'`; the preview shows the matching warning and the button uses it for `disabled`. The submit check at `wallet.tsx:925` stays as a second guard.
- **R8-06:** same pattern as the language sheet (R2-13): a `BottomSheet` with radio rows; choosing writes `default_payment_method` once.
- **R8-07:** home card: the flat 140 px rectangle becomes a large circle (diameter 220, half outside the card, clipped by the card's `overflow: hidden`) with the glow color, so its only edge is a curve; no new dependency in `packages/ui`. Wallet card: the gradient covers the whole card (`absoluteFillObject`) instead of a 180 px square, so it fades to transparent inside the card with no seam.
- **R8-08:** `QuickReply` gets `beforePickup?: boolean`; `getQuickRepliesForRole(role, status?)` drops the before-pickup replies when `status` is `in_progress` or `arrived_at_destination`. Without a status it returns what it returns today (web keeps working unchanged).
- **R8-09:** the surcharge uses `formatTRC` when `payment_method === 'tricicoin'` (the same rule as the fare line above it; TRC = CUP 1:1, `cupToTrc` is the identity), and `ride.confirm_stop_note` / `track.confirm_stop_note` say that the amount is added to the ride's fare.
- **R7-02:** the whole selection of `AddressSearchInput.mergedResults` (dedupe, history slots, cap) moves into a pure helper `selectSearchRows(rows, cap)` in `apps/client/src/lib/searchRowSelection.ts`, so it is tested end to end. Inside it:
  - rows of the same group dedupe as today (history with history; search with search, with the POI-vs-street guard);
  - a history row and a search row are the same place only when they are within 100 m **and** the history row's name, the text before its first comma, normalized (lowercase, no accents, no punctuation), equals the search row's name (`displayName`, or its address when it has no name) normalized. Word overlap alone never merges them, so "Bar 21" and "Bar 23" stay apart;
  - the visible list is built as today (2 history slots when there are search results, then the search rows, cut at `cap`), and then, repeatedly, a history row whose same place is a search row **in that visible list** is removed and the list is rebuilt. Removing a history row only makes room for search rows, so its search result stays visible and the place shows exactly once.
- **R8-01, history rows:** a pure helper `transactionTitle(tx, label)` in `apps/client/src/lib/transactionTitle.ts` decides the text of a wallet history row from the **raw** ledger row (`type`, `reference_type`, `description`), not from the presentation kind: `classifyWalletTxn` turns a positive `adjustment` into the kind `refund` (`packages/utils/src/ledger.ts:135`), so deciding by kind would replace an admin's note "Fundador" with "Refund" (cross-plan R1-03, round 2).
  - Server-written, translated: `type` in `ride_payment`, `ride_hold`, `ride_hold_release`, `redemption`, `commission`, `fx_revaluation`, `recharge`, `refund`, `transfer_in`, `transfer_out`, `insurance_premium`, or `reference_type` in `tip`, `cancellation_penalty`, `wallet_transfer`. The row shows the translated label, plus the reference `#xxxxxxxx` when the description has one.
  - Everything else keeps its description as written (`adjustment`, `promo_credit`, `quota_*`, a `referral` reference and any type the app does not know), or the label when there is no description.
  - Measured in production (120 days of `ledger_transactions`): the generated patterns are "Pago de viaje #<id>", "Comision viaje efectivo #<id>", "Ajuste por tipo de cambio (ancla USD)", and "Regalo" / "Recarga" on transfers; the rest are admin notes on `adjustment` and codes on `promo_credit`.

## Risks

- **R8-01:** a wrong translation is a copy bug, not a crash. A key added under the wrong section of the JSON silently stays missing: the new test catches it.
- **R8-02:** moving the header into the list can change keyboard or refresh behaviour; the recharge sheet is a `BottomSheet` outside the list and does not move.
- **R8-03:** `packages/ui/HistoryFilters` is also used by the driver app's history (to check); the change keeps its props.
- **R7-02:** merging history with search rows could hide a place; the exact-name rule and "only while its search result stays visible" exist for that (cross-plan R1-01, R1-02). A history row of a street ("Calle 21 y O") and a hotel at that corner have different names and stay apart.
- **R8-08:** without a known status (a driver chat opened for a ride that is not the active trip, a web chat whose read failed) the replies stay as today.

## Files

- Modify: `apps/client/app/(tabs)/wallet.tsx` (R8-01 keys, R8-02 layout, R8-04 preview and button, R8-07 glow)
- Create: `apps/client/src/lib/rechargeAmountIssue.ts` + test (R8-04)
- Modify: `packages/ui/src/BalanceHeroCard.tsx` (R8-07)
- Modify: `apps/client/app/wallet/gift.tsx` (R8-01, keys only)
- Modify: `apps/client/app/(tabs)/rides.tsx` (R8-01 keys, R8-03 service list)
- Modify: `apps/client/app/ride/[id].tsx` (R8-01 keys)
- Modify: `packages/ui/src/HistoryFilters.tsx` (R8-03)
- Modify: `apps/client/app/profile/settings.tsx` (R8-06)
- Modify: `apps/client/app/profile/referral.tsx`, `packages/api/src/services/referral.service.ts` (+ its test) (R8-01 referral errors)
- Create: `apps/client/src/lib/transactionTitle.ts` + test (R8-01 history rows)
- Modify: `packages/utils/src/chatQuickReplies.ts` (+ test), `apps/client/app/chat/[rideId].tsx`, `apps/driver/app/chat/[rideId].tsx`, `apps/web/src/app/chat/[rideId]/page.tsx` (R8-08)
- Modify: `apps/client/src/components/RideActiveView.tsx`, `apps/web/src/app/track/[id]/page.tsx` (R8-09)
- Create: `apps/client/src/lib/searchRowSelection.ts` + test; modify `apps/client/src/components/AddressSearchInput.tsx` (R7-02)
- Modify: `packages/i18n/src/locales/{es,en,pt}/{common,rider,web}.json` (R8-01, R8-05, R8-09)
- Create: `apps/client/src/__tests__/qaRound8Copy.test.ts`, `apps/client/src/__tests__/qaRound8Ui.test.ts`
- Modify: `docs/qa/bugs-rondas.md` (state of each bug)

## Tasks

### Task 1: R8-01 key coverage test (red)

- [ ] Create `apps/client/src/__tests__/qaRound8Copy.test.ts` with the `usedKeys` / `exists` / `missing` helpers of `apps/client/src/components/__tests__/qaRound2Copy.test.ts` and these cases, each with a guard that the extraction is not empty:
  - native wallet: the slice `function NativeWalletScreen` → `export default function WalletScreen` of `app/(tabs)/wallet.tsx`, namespace `common`;
  - gift: all of `app/wallet/gift.tsx`, namespace `common`;
  - ride history: the slice from the component that calls `useTranslation('rider')` to the end of `app/(tabs)/rides.tsx`, namespace `rider` (and the `common` component separately);
  - ride detail: `app/ride/[id].tsx`, with the two namespaces it uses;
  - referral screen error copy: the four `referral.error_*` keys in es, en and pt.
- [ ] Run `pnpm --filter @tricigo/client exec vitest run src/__tests__/qaRound8Copy.test.ts` and keep the list of missing keys: that list is the work of Task 2.

### Task 2: R8-01 translations (green)

- [ ] For each missing key, insert it in the right section of `packages/i18n/src/locales/{es,en,pt}/{common,rider}.json` with a small script that edits text (opens the section's line range by indentation, appends before its closing brace, adds the comma to the previous last entry). `es` = the current `defaultValue`.
- [ ] History rows (cross-plan R1-03). Test first, `apps/client/src/lib/__tests__/transactionTitle.test.ts`. Each case builds the label the way the row does (`getTransactionLabel(classifyWalletTxn(tx, accountId), t)` with the real classifier and i18n in en and pt), so the integration is covered, not only the helper:
  - `ride_payment`, "Pago de viaje #8de0d270" → "Ride payment #8de0d270" (en) and "Pagamento de viagem #8de0d270" (pt);
  - `fx_revaluation`, "Ajuste por tipo de cambio (ancla USD)" → the translated fx label, no Spanish;
  - `adjustment` **positive** (+500, `reference_type: 'admin_action'`), "Fundador" → "Fundador" in en and pt (the reviewer's case: the classifier calls it `refund`);
  - `adjustment` negative, "Corrección …" → the same text;
  - `promo_credit`, "Bono de bienvenida - código SANTI45" → the same text;
  - `ride_payment` with no description → the label;
  - a source check that the native row renders `transactionTitle(...)` and not `item.description ||`.
  Then `transactionTitle.ts`:
  ```ts
  const SERVER_WRITTEN_TYPES = new Set(['ride_payment', 'ride_hold', 'ride_hold_release', 'redemption', 'commission', 'fx_revaluation', 'recharge', 'refund', 'transfer_in', 'transfer_out', 'insurance_premium']);
  const SERVER_WRITTEN_REFERENCES = new Set(['tip', 'cancellation_penalty', 'wallet_transfer']);
  export function transactionTitle(
    tx: { type?: string | null; reference_type?: string | null; description?: string | null },
    label: string,
  ): string {
    const text = tx.description?.trim();
    if (!text) return label;
    const serverWritten = SERVER_WRITTEN_TYPES.has(tx.type ?? '') || SERVER_WRITTEN_REFERENCES.has(tx.reference_type ?? '');
    if (!serverWritten) return text;
    const ref = text.match(/#[0-9a-f]{8}\b/i)?.[0];
    return ref ? `${label} ${ref}` : label;
  }
  ```
  and use it in `renderTransaction` of the native wallet (`wallet.tsx:1189`): `transactionTitle(item, getTransactionLabel(view, t))`.
- [ ] `referral.service.ts`: throw `new AppError(message, code, 400)` for P0001–P0004 (keep the Spanish message); update `packages/api/src/services/__tests__/referral*.test.ts` to assert the code. `referral.tsx`: show `t('referral.error_<code>')` when the error is an `AppError` with one of those codes, else the message.
- [ ] Run the copy test until it passes; run `pnpm --filter @tricigo/api exec vitest run referral`.
- [ ] Commit: `fix(client): translate the wallet, recharge, gift, ride history and detail (R8-01)`.

### Task 3: R8-05 help answers

- [ ] Add to `qaRound8Copy.test.ts`: for each language, `profile.faq_a3` and `profile.faq_a5` do not promise a free first cancel "del día" (or "of the day", "do dia"), nor "sin penalización" (or "without penalty", "sem penalidade") when the driver does not show, and contain no fixed number of minutes (cross-plan R1-04: the window is per service, 180 s for Mensajería); `faq_a4` does not mention transfers; `faq_a10` names the settings screen with the same word as `profile.settings_title`.
- [ ] Rewrite the four answers in es, en and pt. Spanish:
  - a3: "Puedes cancelar desde la pantalla del viaje. Mientras se busca conductor, y en los primeros minutos después de que acepta, cancelar no baja tu calificación. Después, la primera cancelación de cada 24 horas tampoco; las siguientes sí. Antes de confirmar, la app te dice si esta vez cuenta."
  - a4: "Puedes pagar en efectivo o con TriciCoin, tus créditos de viaje. Los recargas con tarjeta desde la pestaña TriciCoin."
  - a5: "Escríbele o llámalo desde la pantalla del viaje. Si decides cancelar, la app te dice antes de confirmar si esa cancelación cuenta para tu calificación. Si algo salió mal, repórtalo desde el detalle del viaje."
  - a10: "Ve a Perfil > Configuración y toca Idioma preferido." (the menu row is "Configuración"; the test checks a10 contains the text of `profile.settings`, the row the rider taps).
- [ ] Commit: `fix(i18n): help answers follow the current cancellation rule (R8-05)`.

### Task 4: R8-04 recharge cap

- [ ] Test first, `apps/client/src/lib/__tests__/rechargeAmountIssue.test.ts`: `(19.99, 20, 500) → 'below_min'`, `(20, 20, 500) → null`, `(500, 20, 500) → null`, `(500.01, 20, 500) → 'above_max'`, `(NaN, …) → null`, `(0, …) → null`.
- [ ] `apps/client/src/lib/rechargeAmountIssue.ts`:
  ```ts
  export type RechargeAmountIssue = 'below_min' | 'above_max' | null;
  export function rechargeAmountIssue(usd: number, minUsd: number, maxUsd: number): RechargeAmountIssue {
    if (!Number.isFinite(usd) || usd <= 0) return null;
    if (usd < minUsd) return 'below_min';
    if (usd > maxUsd) return 'above_max';
    return null;
  }
  ```
- [ ] In the recharge sheet of `wallet.tsx`: compute `issue` once; show `wallet.recharge_min_warning` or a new `wallet.recharge_max_warning` ("Máximo ${{max}} USD por recarga."); `disabled={isProcessing || !rechargeAmount || issue !== null || !(parseFloat(rechargeAmount) > 0)}`.
- [ ] Source test in `qaRound8Ui.test.ts`: the pay button's `disabled` expression mentions the helper's result.
- [ ] Commit: `fix(client): say the $500 cap in the recharge preview and disable the button above it (R8-04)`.

### Task 5: R8-02 wallet history scrolls with the screen

- [ ] Source test in `qaRound8Ui.test.ts`: in `NativeWalletScreen`, the `FlatList` has a `ListHeaderComponent`, and the hero card text `wallet.balance_label` and the filter chips are inside it (the JSX of the header is not a sibling of the list).
- [ ] Move the block between the title row and the `FlatList` (migration banner, hero card, quick actions, month stats, history title, filter chips) into a `const listHeader = (<View>…</View>)` passed as `ListHeaderComponent`; give the `FlatList` `style={{ flex: 1 }}` and `contentContainerStyle={{ paddingBottom: 24 }}`.
- [ ] Check on the emulator: the history rows scroll and the last one is reachable.
- [ ] Commit: `fix(client): the wallet history scrolls with the screen (R8-02)`.

### Task 6: R8-07 balance card glows

- [ ] `BalanceHeroCard.tsx`: replace `styles.glow` with a circle: `{ position: 'absolute', width: 220, height: 220, borderRadius: 110, top: -90, right: -80, opacity: 0.9 }` (the card already has `overflow: 'hidden'`).
- [ ] `wallet.tsx` hero: the glow `LinearGradient` uses `style={StyleSheet.absoluteFillObject}` with `start={{ x: 1, y: 0 }} end={{ x: 0.35, y: 0.8 }}`.
- [ ] Check with a screenshot of the home and the wallet in light and dark theme.
- [ ] Commit: `fix(ui): soft glow on the balance cards, no straight edges (R8-07)`.

### Task 7: R8-03 history filters

- [ ] Source test: in `packages/ui/src/HistoryFilters.tsx` no element with an `absolute` class is inside a `ScrollView`; `apps/client/app/(tabs)/rides.tsx` lists exactly the six active services and uses `service_type.*` keys.
- [ ] `HistoryFilters`: lift `open: 'service' | 'payment' | null` into `HistoryFilters`; `DropdownChip` becomes the trigger only (`open`, `onToggle` props); below the dropdown row render the open list as `<View className="flex-row flex-wrap gap-2">` of `Chip`s, choosing closes it. Keep the props of `HistoryFilters`.
- [ ] `rides.tsx`: `serviceTypes` = `['triciclo_basico','moto_standard','moto_deportiva','auto_standard','auto_confort','mensajeria']` mapped to `t('service_type.<slug>')`.
- [ ] Check on the emulator: both filters show options and filtering by Moto works.
- [ ] Commit: `fix(client): the history filters show their options and the active services (R8-03)`.

### Task 8: R8-06 default payment method picker

- [ ] Source test: the payment row's `onPress` opens a sheet and does not call the update; the sheet's rows have `accessibilityRole="radio"`.
- [ ] `settings.tsx`: replace `togglePaymentMethod` with `selectPaymentMethod(next)` (closes the sheet, returns if equal, optimistic update + revert as today), a `paymentSheetVisible` state, and a `BottomSheet` like the language one with `PAYMENT_CYCLE` rows labelled `profile.payment_cash/tricicoin/mixed`.
- [ ] Check on the emulator: a tap opens the list; choosing the current one writes nothing (`customer_profiles` unchanged).
- [ ] Commit: `fix(client): the default payment method opens a list instead of cycling (R8-06)`.

### Task 9: R8-08 quick replies by ride phase

- [ ] Test first in `packages/utils/src/__tests__/chatQuickReplies.test.ts`: rider with `in_progress` or `arrived_at_destination` → only `thank_you`; rider with `accepted` → the four rider replies; rider without status → the four; driver with `in_progress` → only `thank_you`; driver with `driver_en_route` → the four driver replies (`arriving`, `at_door`, `five_more_min`, `thank_you`).
- [ ] `chatQuickReplies.ts`: mark `arriving`, `at_door`, `five_more_min`, `on_my_way`, `wait_please` with `beforePickup: true`; add the optional `status` parameter.
- [ ] Pass the status in each chat (cross-plan R1-05):
  - `apps/client/app/chat/[rideId].tsx`: `rideStatus` (from `useRideChatStatus`, already there);
  - `apps/driver/app/chat/[rideId].tsx`: `useDriverRideStore((s) => (s.activeTrip?.id === rideId ? s.activeTrip.status : null))`;
  - `apps/web/src/app/chat/[rideId]/page.tsx`: keep the `status` of the ride it already loads with `getRideWithDriver`, and read it again every 20 s while the chat is open and the ride is not closed.
  Source tests in `qaRound8Ui.test.ts`: each of the three passes a status argument to `getQuickRepliesForRole`.
- [ ] Commit: `fix(chat): no "Ya salgo" once the ride started (R8-08)`.

### Task 10: R8-09 stop sheet currency and note

- [ ] Source test: the add-stop sheet formats `extraFareCup` with `formatTRC` when the ride is paid with TriciCoin.
- [ ] `RideActiveView.tsx`: `{showTrc ? formatTRC(pendingStop.extraFareCup) : formatCUP(pendingStop.extraFareCup)}` with `showTrc = activeRide.payment_method === 'tricicoin'`.
- [ ] `rider.json` `ride.confirm_stop_note` and `web.json` `track.confirm_stop_note` in es/en/pt: "Este monto se suma a la tarifa del viaje." Update the web `defaultValue` and the web surcharge currency the same way.
- [ ] Commit: `fix(client,web): the stop surcharge in the ride's currency and a true note (R8-09)`.

### Task 11: R7-02 one row per place

- [ ] Test first, `apps/client/src/lib/__tests__/searchRowSelection.test.ts`, on the whole pipeline (`selectSearchRows(rows, cap)` returns the visible rows):
  - the R7-02 case: a recent "Capitolio Nacional de Cuba., 66 Cienfuegos, La Habana 10200" and a Google POI "Capitolio Nacional de Cuba." 10 m away → one row, the POI;
  - the reviewer's case (R1-01): three history rows "Hotel Alfa", "Hotel Beta", "Hotel Gamma" and POIs "Hotel Gamma" (same place as the third) and "Hotel Delta" → "Hotel Gamma" visible exactly once, "Hotel Delta" visible;
  - the reviewer's case (R1-02): a recent "Bar 21" and a POI "Bar 23" 30 m apart → both;
  - a POI "Hotel Bruzón" and an api street "Calle 25" 5 m away → both;
  - a recent "Calle 21 y O, Vedado" and a POI "Hotel Nacional de Cuba" 30 m away → both;
  - a recent and a POI with the same name 150 m apart → both;
  - a history row whose same place is a search result cut by the cap → the history row stays;
  - with no search rows, history keeps its full list (today's behaviour).
- [ ] `searchRowSelection.ts`: move the dedupe loop, the history slots and the cap out of `mergedResults` into `selectSearchRows`, add `sameHistoryAndSearchPlace(h, s)` (100 m and equal normalized names), and the rebuild loop described in Decisions.
- [ ] `AddressSearchInput.tsx`: `mergedResults` builds `all` as today and calls `selectSearchRows(all, cap)`; the distance mapping after it stays.
- [ ] Commit: `fix(client): a search result does not repeat a history row (R7-02)`.

### Task 12: verification and delivery

- [ ] `pnpm check-types`, `pnpm --filter @tricigo/client test`, `pnpm --filter @tricigo/utils test -- chatQuickReplies`, `pnpm --filter @tricigo/api exec vitest run referral`, `pnpm lint` on the touched files.
- [ ] Emulator pass with the bug cards' "Volver a probar" steps, in es and en.
- [ ] Reviewer agents `reviewer-money` and `reviewer-dispatch`, then `cross-review-tricigo`.
- [ ] Update `docs/qa/bugs-rondas.md`: each bug to "arreglado (#PR)" with one line of what changed.
- [ ] PR with the template; push and merge only with Eduardo's OK.

## Verification commands for the reviewer

```bash
# The bugs and their causes, as they are on master today
grep -n "^| R7-02\|^| R8-0" docs/qa/bugs-rondas.md
sed -n 1305,1320p 'apps/client/app/(tabs)/wallet.tsx'      # header View outside the FlatList (R8-02)
sed -n 1596,1600p 'apps/client/app/(tabs)/wallet.tsx'      # the FlatList
sed -n 120,128p packages/ui/src/HistoryFilters.tsx         # absolute menu (R8-03)
sed -n 253,258p packages/ui/src/HistoryFilters.tsx         # inside a horizontal ScrollView
sed -n 473,480p 'apps/client/app/(tabs)/rides.tsx'         # service list with triciclo_premium, no auto_confort
sed -n 923,931p 'apps/client/app/(tabs)/wallet.tsx'        # the $500 check only on submit (R8-04)
sed -n 1740,1746p 'apps/client/app/(tabs)/wallet.tsx'      # disabled only below the minimum
sed -n 167,181p apps/client/app/profile/settings.tsx       # PAYMENT_CYCLE toggle (R8-06)
cat packages/utils/src/chatQuickReplies.ts                 # replies by role only (R8-08)
sed -n 1726,1744p apps/client/src/components/RideActiveView.tsx  # formatCUP + "ruta real" (R8-09)
sed -n 940,965p apps/client/src/components/AddressSearchInput.tsx  # isPoiVsStreet guard (R7-02)
# Current suites that must stay green
pnpm --filter @tricigo/client exec vitest run src/components/__tests__/qaRound2Copy.test.ts src/__tests__/qaRound6Ui.test.ts
pnpm --filter @tricigo/utils exec vitest run
```

## Plan review

Work id `qa-round8-fixes-plan`, reviewed by Codex (`cross-plan-tricigo`).

- **Round 1: BLOQUEADO.** Four findings and one reservation, all checked against the code and accepted:
  - R1-01: deduplicating before the history cap could erase the searched place. Now the whole selection is one tested helper and a history row leaves only while its search result is visible.
  - R1-02: word overlap merged different places ("Bar 21" and "Bar 23"). Now history and search rows merge only with equal normalized names within 100 m.
  - R1-03: new keys did not fix history rows, which show the server's Spanish description first. Added `transactionTitle`.
  - R1-04: the help answers fixed 2 minutes, but the window is per service (180 s for Mensajería). The answers no longer state minutes.
  - R1-05 (reservation): the driver and web chats did not follow the ride status. Both now pass one.
- **Round 2: FIX_NAO_CONFIRMADO.** R1-01, R1-02 and R1-04 confirmed. R1-03 not: deciding by the presentation kind would replace an admin's note on a positive adjustment, which the classifier calls `refund`. Fixed in the plan without a third round, as the skill says: the decision now reads the raw `type` and `reference_type`, and the test builds the label through the real classifier with a positive `adjustment`.

## Area reviews of the code

`pnpm review:areas` listed money, dispatch and access. The three read-only reviewers found no P0 or P1. What they found and what changed (commit `a6184da9`):

- **Money P2:** deciding history titles by ledger type hid people's text: `send_gift` stores the sender's note in the description ("Feliz cumple"), and recharge rows carry the USD paid. `transactionTitle` now translates only the fixed server texts measured in production (180 days, 2026-11-23), each tied to the ledger types that write it: "Pago de viaje #…", "Comision viaje efectivo #…", "Comisión · viaje en efectivo", "Ajuste por tipo de cambio (ancla USD)", "Regalo", "Regalo recibido", "Transferencia enviada", "Recarga vía NETOPIA". Everything else stays as written.
- **Money and dispatch P2:** when the stop estimate failed, the app showed "+0" next to the new note that the amount is added. Both the app and the web now say the cost could not be calculated, and show the note only with an amount.
- **Dispatch P2:** the "Mensajería" history filter, reachable now that the options show, filtered `service_type = 'mensajeria'`, but deliveries are stored with the vehicle's slug and `ride_mode = 'cargo'`. It filters by `ride_mode` now, and a vehicle filter leaves deliveries out.
- **Minor, also fixed:**
  - Mixto in the payment filters, Confort in the driver's.
  - Before-pickup quick replies also drop on closed rides.
  - The web chat reads only `rides.status` and keeps polling while the status is unknown.
  - A failed default payment save shows a toast, and one save runs at a time.
  - A pasted `1e400` counts as above the recharge cap.
  - Referral error codes are typed and shared with the invite deep link.
- **Decided on the emulator:** the home glow uses 16 rings at 5 % (not 6 at 13 %): with 6, the steps between rings showed.
