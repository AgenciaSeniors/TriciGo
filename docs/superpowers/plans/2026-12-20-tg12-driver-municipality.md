# TG-12 · Driver signup address selection

## Scope and acceptance

Cover item 2 with a new screen test in
`apps/driver/src/screens/__tests__/driverMunicipality.screen.test.tsx`.
Start from a valid synthetic draft and a fixture with a confirmed number.
Keep the real selects, Cuban place data, validator and local onboarding store.
Use the test HTTP adapter for the background referral lookup. No device,
account operation, SMS or live service is required.

- Open an existing La Habana / Playa draft. Switching to Matanzas must remove
  Playa from the choices. A blank field alone is insufficient evidence of a
  reset. Press Next and check the required error, unchanged draft and no navigation.
- Select Cárdenas, advance once and remount the first step. The draft must
  contain the canonical province and municipality keys and show both names.
- Change back to La Habana. The previously selected municipality must not return
  automatically. Explicitly choose another municipality and verify the draft.

## Risks and boundaries

An obsolete key can pass a nonempty check even if its display label disappears.
Prove the test detects that by omitting the reset in a disposable local copy.
Independently check that dropping the municipality when saving fails the round trip.
Only the test and this plan ship. The route imports auth and referral services,
which are out of scope. Leave the conflict check, vehicle form, geography data
and all other product files unchanged. Mobile keyboard and touch behavior still
require Android and iOS rounds.

## Verification commands for the reviewer

From the repository root with workspace dependencies available, run the existing
form cases before the change and both suites afterwards.

```sh
(cd apps/driver && ../../node_modules/.bin/vitest run --maxWorkers=1 onboardingForm.screen)
(cd apps/driver && ../../node_modules/.bin/vitest run --maxWorkers=1 driverMunicipality.screen onboardingForm.screen)
(cd apps/driver && ../../node_modules/.bin/tsc --noEmit --incremental false)
node scripts/check-i18n-parity.mjs
node scripts/review-areas.mjs --base origin/master
```
