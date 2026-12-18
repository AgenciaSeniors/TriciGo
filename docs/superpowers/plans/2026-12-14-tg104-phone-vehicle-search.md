# TG-104: phone prefixes, home vehicle and nearby categories

## Scope

- Put the country prefix inside the shared `Input` for phone keyboards. Remove the detached prefixes from both logins, rider phone verification and driver registration. Preserve all values, handlers, validation, country switching and the demo country picker.
- Keep the existing branded offer images (already on `origin/master`). Reuse their service map for the driver's selected work vehicle on the home sheet.
- Keep the existing nearby category labels and outline icons; give all eight the same brand orange and box treatment.

## Verification

1. Add screen regressions for the prefix sharing the input container without a flag, the home vehicle image and the category colors/labels. Run them before implementation to prove failure against the unchanged master code.
2. Run the affected login, phone verification, onboarding, offer, home and address search screen tests with Node and the installed Vitest.
3. Run TypeScript for client, driver and UI, then `git diff --check`. Native baseline and layout still need a device check because the screen harness uses react-native-web.

## Executed evidence

All 13 new TG-104 cases failed against the `origin/master` versions of the implementation files: client `2 failed`, driver `11 failed`. The implementation files were temporarily replaced with `git show origin/master:<path>` output, then restored byte for byte in a `finally` block. No Git branch, index or history operation was used. Assertions caught the detached prefixes, category colors and missing home pictures.

From `apps/client`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/login.screen.test.tsx src/screens/__tests__/verifyPhone.screen.test.tsx src/screens/__tests__/nearbyCategories.screen.test.tsx src/screens/__tests__/searchCategoryRepeats.screen.test.tsx src/screens/__tests__/contactPhone.screen.test.tsx src/screens/__tests__/gift.screen.test.tsx src/screens/__tests__/fareSplitSheet.screen.test.tsx
```

Result: `Test Files 7 passed (7)`, `Tests 63 passed (63)`.

From `apps/driver`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/login.screen.test.tsx src/screens/__tests__/onboardingForm.screen.test.tsx src/screens/__tests__/offerVehicle.screen.test.tsx src/screens/__tests__/homeWorkVehicle.screen.test.tsx src/screens/__tests__/homeOfflineSheet.screen.test.tsx src/screens/__tests__/contactPhone.screen.test.tsx src/screens/__tests__/gift.screen.test.tsx
```

Result: `Test Files 7 passed (7)`, `Tests 79 passed (79)`.

From the worktree root, each TypeScript command exited with code 0 and no diagnostics:

```sh
node node_modules/typescript/bin/tsc --noEmit -p apps/client
node node_modules/typescript/bin/tsc --noEmit -p apps/driver
node node_modules/typescript/bin/tsc --noEmit -p packages/ui
git diff --check
```

The offer card and its existing regression were preserved. The driver already has byte-identical triciclo and moto selection assets from the rider app, including their 2x and 3x variants. Existing translated category labels and outline glyphs were also preserved.

## Remaining visual verification

Check the login and registration fields on Android and iOS in light and dark themes: prefix and digits must share the baseline, field background and height. Check nearby labels at narrow widths and the selected work vehicle both online and offline. The screen harness uses React Native Web and does not establish native pixel alignment.
