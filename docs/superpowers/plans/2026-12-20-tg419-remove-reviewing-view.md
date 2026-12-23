# TG-419: remove the unreachable «Revisar viaje» step (ReviewingView)

## Goal

`ReviewingView` (`apps/client/app/(tabs)/index.tsx`, lines 5570 to 6294 on `757db753e`, about 725
lines) has not been shown since April: `962d58963` moved the vehicle choice, the price and the
request onto the selecting screen, and `a298a627a` removed the last `setFlowStep('reviewing')`.
Eduardo decided on 20/12 (option 3A) to remove it. The `'reviewing'` value of the flow step goes
with it, so no later change can bring back a screen nobody maintains (it still has a 7 % default
that TG-106 left on purpose, see `docs/superpowers/plans/2026-12-11-tg106-booking-honest-prices.md`).

## Why removing the value is safe

- No production code sets the step: `git grep -nE "setFlowStep\(['\"]reviewing"` finds only tests.
- `bookingStep` takes `'reviewing'` only from `setFlowStep('reviewing')` (`ride.store.ts:478`), and
  the moto replacement copies `bookingStep` as it is (`startMotoReplacement`), so a paused booking
  can never hold it either.
- The ride store is not persisted: `ride.store.ts` has no zustand `persist`; the only AsyncStorage
  key is `@tricigo/pending_review_ride_id` (a ride id, not a step). An app update cannot meet a
  stored `'reviewing'`.
- `RideFlowStep` is used only inside `ride.store.ts` (`git grep -n RideFlowStep`). The web app
  (`apps/web`) has its own flow and never reads this type.

So the only reader of `'reviewing'` that can ever run is code comparing against it, and every
comparison is with a value that cannot happen.

## Acceptance

1. `ReviewingView` and the code only it uses are gone; nothing renders for `'reviewing'`.
2. `RideFlowStep` and `bookingStep` no longer accept `'reviewing'`; TypeScript rejects it.
3. Every comparison with `'reviewing'` is removed with no change of behaviour for the reachable
   steps (`idle`, `selecting`, `searching`, `active`, `completed`).
4. The tests that used `'reviewing'` as a stand-in keep testing the same thing with `'selecting'`,
   or drop the value from a list of steps; no test of the selecting screen, the request, the promo
   code or the paused booking changes its result for a reachable step.
5. Types, lint and the passenger suite pass; in the emulator a ride is requested end to end.

## Files

Production code (`apps/client`):

- `app/(tabs)/index.tsx`
  - Delete `function ReviewingView` (5570 to 6294) and its render at 2531
    (`{flowStep === 'reviewing' && <ReviewingView />}`).
  - Delete `getRecommendedService` (3751), used only by ReviewingView.
  - Drop the imports only ReviewingView used: `formatArrivalTime`, `buildMotoDeportivaCard` and
    `formatScheduledAt` from `@tricigo/utils`, and any other import the type check or lint reports
    as unused after the deletion (for example `useFeatureFlag` stays only if another component in
    the file still calls it).
  - `RideChoices` (6930): `const booking = flowStep === 'selecting';`.
  - Comments that name it: 1573 (the list of components that call `useRideActions` becomes
    `IdleView, SelectingView, SearchingView`), 2949 (`NOT reviewing` loses its reason, so the
    sentence goes), 6050 (the WebHomeScreen note: «on native the equivalent lives on the ride
    draft»).
- `src/stores/ride.store.ts`
  - `RideFlowStep` without `'reviewing'` (30).
  - `bookingStep: 'selecting' | null` (304) and in `pausedBookingStep` (173).
  - `pausedBookingStep` becomes the identity, so it is removed and its two callers
    (`dismissRide` at 592 and `resumeBooking` at 607) use `get().bookingStep` directly, with the
    same `?? 'idle'` and `?? 'selecting'` fallbacks. Its doc comment (TG-10 review v5, B1) goes
    with it.
  - `setFlowStep` (478): `flowStep === 'selecting' ? flowStep`.
- `src/hooks/useRide.ts` (66): `state.flowStep === 'selecting'`. Comments at 162 («owned by
  ReviewingView/SelectingView»), 378 («no ReviewingView transition») and 447 («rendered literally in
  ReviewingView») drop the name; the behaviour they explain stays.
- `src/lib/tabBar.ts` (10): drop `|| flowStep === 'reviewing'`.
- `src/hooks/rideWatcher.ts` (386) and `src/hooks/rideStatusEffects.ts` (85): the heartbeat
  comments say the interval is owned «by ReviewingView/SelectingView»; they become «SelectingView».

Tests (`apps/client`):

- `src/hooks/__tests__/rideWatcher.test.ts:205`: `setFlowStep('selecting')`. The case checks that
  no lookup runs while `isLoading` (the watcher reads `isLoading`, not the step: `rideWatcher.ts`
  `runCheck`), so the result is the same.
- `src/hooks/__tests__/searchHeartbeat.test.ts:28`, `src/lib/__tests__/bookingSheetHelpers.test.ts:152`,
  `src/lib/__tests__/rideFlowLayout.test.ts:18`, `src/screens/__tests__/tabBarBottomEdge.screen.test.tsx:54,77`:
  drop `'reviewing'` from the lists of steps.
- `src/screens/__tests__/riderCancelNotice.screen.test.tsx:339`: the case «with NEW20 applied» uses
  `'selecting'` (the promo code lives on the selecting screen since `962d58963`). Both rows then use
  `'selecting'` and still differ by the code and the promo result, which is what the case is about.
- `src/stores/__tests__/pausedBooking.test.ts`: the helper pauses a booking at `'selecting'` with its
  prices (56, 57); the two cases that resumed «on a usable confirmation» (84, 95) expect
  `'selecting'` with the vehicle and prices kept. The describe «resuming a confirmation that has no
  price any more» (118 to 139) tested `pausedBookingStep`; without a confirmation step it keeps its
  assertions (it already expects `'selecting'`) under a title that says «resuming a booking whose
  prices were cleared».

Docs: `docs/CLIENT_APP_IMPL.md:265` lists the flow steps; drop `'reviewing'`. Plans and QA notes
that mention ReviewingView are history and stay as they are.

## Out of scope

- `draft.insuranceSelected` and `setInsurance` stay. ReviewingView was the only screen with the
  insurance switch, but `useRide.ts:834-835` still sends `insurance_selected` and
  `insurance_premium_cup` when it creates the ride. Removing them changes the request payload (a
  money path) for no gain while `trip_insurance_enabled` does not exist in production. Nothing sets
  it to `true` any more, so the payload keeps sending `false` and `0`, as today.
- i18n keys that only ReviewingView used stay; a separate cleanup can remove them in all locales.
- No change to `SelectingView`, the request, the prices, the promo code or the web app.

## Risks

- A late import or helper of ReviewingView that is also used elsewhere is deleted by mistake: the
  type check and lint catch it, and the passenger suite renders the home screen in every step.
- A test changes meaning when `'reviewing'` becomes `'selecting'`: each change above keeps the
  assertion of the case; the reviewer of the code checks the diff of the seven test files.
- Money: the request path does not change (no edit to `confirmRide`, `useRide.ts` beyond line 66,
  or the store fields sent with the ride).
- Dispatch: `needsSlots` (`useRide.ts:66`) and `bookingStep` keep their behaviour for
  `'selecting'`, the only booking step that can happen.

## Validation

On a PC with the repository installed (the Mac has 8 GB and runs no suites):

```bash
pnpm --filter @tricigo/client exec tsc --noEmit
pnpm exec eslint --config tools/lint-rules.config.mjs "apps/client/app/(tabs)/index.tsx" apps/client/src/stores/ride.store.ts apps/client/src/hooks/useRide.ts apps/client/src/lib/tabBar.ts apps/client/src/hooks/rideWatcher.ts apps/client/src/hooks/rideStatusEffects.ts
(cd apps/client && node ../../node_modules/vitest/vitest.mjs run --no-cache --maxWorkers=2)
git grep -nE "'reviewing'|\"reviewing\"|ReviewingView" -- apps/client   # from the root: expect no output
```

The full passenger suite must have no new failure (on Windows `sentryStoreBuild.test.ts` fails
because of the Git Bash `tar`; it passes in the Linux CI). Then CI 8/8 on the PR, the code review by
the opposite model, and in the emulator: home, choose a destination, see the prices, request, see
the search, cancel.

## Verification commands for the reviewer

All run today on `origin/master` (`757db753e`), with git only:

```bash
# 1. Nothing in production sets the step (only tests do).
git grep -nE "setFlowStep\(['\"]reviewing" -- apps packages ':!**/__tests__/**'   # expect: no output
git grep -nE "['\"]reviewing['\"]" -- apps packages ':!**/__tests__/**' | grep -v drivers_reviewing
#   expect: index.tsx:2531 and 6930, useRide.ts:66, tabBar.ts:10, ride.store.ts:30,173,174,304,478

# 2. The ride store is not persisted.
git show HEAD:apps/client/src/stores/ride.store.ts | grep -n "persist(\|createJSONStorage"   # expect: no output

# 2b. pausedBookingStep and its two callers.
grep -n "pausedBookingStep" apps/client/src/stores/ride.store.ts   # expect: 173, 592, 607

# 2c. Every other mention of the component is a comment.
git grep -n "ReviewingView" -- apps packages | grep -v "app/(tabs)/index.tsx"
#   expect: rideStatusEffects.ts:85, rideWatcher.ts:386, useRide.ts:162,378,447

# 3. RideFlowStep has no reader outside the store.
git grep -n "RideFlowStep" -- . ':!**/__tests__/**'          # expect: ride.store.ts only

# 4. The component bounds and the helper used only by it.
awk '/^function (ReviewingView|RadarPulseAnimation|getRecommendedService)/{print NR": "$0}' "apps/client/app/(tabs)/index.tsx"
grep -n "getRecommendedService" "apps/client/app/(tabs)/index.tsx"   # expect: the definition and one call inside 5570-6294

# 5. The insurance payload that stays.
sed -n '830,837p' apps/client/src/hooks/useRide.ts
```

## Plan review

Work id `tg419-plan`, reviewed by Codex on `4d8bd3723`.

- Round 1: `APROVADO_COM_RESSALVAS`. The premises were confirmed (no setter outside tests, no
  persistence, `RideFlowStep` only in the store, the component bounds and the helper used only by
  it), with no P0 or P1. Type check, lint and the suite were inconclusive in the reviewer's sandbox
  (no dependencies installed); they run on a PC before the PR.
  - R1 (P2): the lint command ran eslint without the project config (`tools/lint-rules.config.mjs`
    has a deliberately unconventional name). Fixed: `--config tools/lint-rules.config.mjs`, and
    `rideStatusEffects.ts` added to the list.
  - R2 (P2): the final grep ran inside `apps/client` after the suite's `cd`, so its root-relative
    pathspec found nothing. Fixed: the suite runs in a subshell and the grep from the root.

## Implementation notes

- The comment at 6050 that the plan placed in WebHomeScreen was inside ReviewingView, so it went
  with the component.
- Besides the three `@tricigo/utils` imports, the deletion left `Input`, `RouteSummary` and
  `FareBreakdownCard` unused in the file; the four are removed. Imports that were already unused on
  master stay (compared name by name against `757db753e`).
- `docs/features/registry.json` marks `trip-insurance` as `off` and `docs/features/trip-insurance.md`
  says no screen offers the switch any more: ReviewingView was its only control, so turning
  `trip_insurance_enabled` on now shows nothing. The help articles stay as they are: they already
  say the option is only there when it appears.
