# TG-368 — Vehicle examples in the driver profile

## Goal and scope

Show a matching make and model for each selected type in Add and Edit Vehicle.
The shared VehicleFields inputs currently suggest a motorcycle make and an
electric tricycle model even on a bicycle. Use short production model names
and one localized example format in the three driver dictionaries.
Before selection, keep the existing mixed make hint and omit the type-specific model.

## Acceptance and risks

- Bicycle shows Trek / Marlin 5, tricycle Bajaj / RE, motorcycle Yamaha / YBR 125,
  car Lada / 2107 and Confort Toyota / Corolla, with a localized prefix.
- Pressing another type updates the hints even when returning to a previous type.
  Examples never become values. Typed or saved values, labels and errors survive.
- Keep onboarding strings and behavior intact. No change to the selector, validation,
  routes, document uploads, role checks, server support or stored vehicle data.
  Only VehicleFields and driver.json copy change in the app. The profile routes
  call driverService, but the hints depend solely on the current form type.
- Check the separate TG-337 validation patch in both orders and run its recovery tests
  alongside these cases. Verify that no translation edit targets the same keys.

## Verification commands for the reviewer

From the root, inspect existing usages and run the neighboring tests first.
Run the new vehicleExamples screen suite against the unchanged component and
dictionaries, then run it again with the change. Use synthetic responses only.

```sh
git grep -nE 'vehicle_(make_placeholder|model_placeholder|example)' -- apps/driver packages/i18n
node scripts/check-i18n-parity.mjs
cd apps/driver
pnpm exec vitest run --maxWorkers=1 addVehicle.screen editVehicle.screen profileAppearance.screen vehicleFieldErrors.screen onboardingForm.screen i18nKeys untranslatedText vehicleExamples.screen
pnpm exec tsc --noEmit --incremental false
```

On a test device, switch types with empty and populated fields, check examples
on a narrow screen and confirm the accessible names remain Make and Model in
the current language. Browser-backed tests cannot verify native announcements.
