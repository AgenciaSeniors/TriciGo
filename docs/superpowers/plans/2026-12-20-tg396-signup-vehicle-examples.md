# TG-396 · Vehicle examples during driver signup

## Goal and reproduction

A driver who selects a vehicle during signup should see the same examples as in Add
and Edit Vehicle. On `52b8b410`, `apps/driver/app/onboarding/vehicle-info.tsx` derives
`vehicleType` from the selected service but always passes the generic make and model
strings to both inputs. Only the profile forms read the per-type table in
`apps/driver/src/components/vehicle/VehicleFields.tsx` (TG-368).

A temporary jsdom check rendered signup with the bicycle support RPC simulated as
successful. Starting with empty fields, it selected each card by
`vehicle-type-<type>` on the same screen, then read the two inputs by localized
field label. All 15 pairs (five types in each of Spanish, English and Portuguese)
still showed the same lists starting with Yamaha and YBR 125. Both values remained
empty. After typing a make and model and switching back to bicycle, both typed
values survived in all three languages. No form was submitted.

## Acceptance

| Type | Make | Model |
| --- | --- | --- |
| bicicleta | Trek | Marlin 5 |
| triciclo | Bajaj | RE |
| moto | Yamaha | YBR 125 |
| auto | Lada | 2107 |
| confort | Toyota | Corolla |

Use the existing `driver` translation `profile.vehicle_example` for each value
(`Ej.:`, `E.g.`, `Ex.:` respectively). A hint never populates or clears a value.
Before selection, retain each form's current fallback. Signup has two generic
hints. The profile form only has the generic make hint.

## Steps after plan approval

1. In `apps/driver/src/screens/__tests__/signupVehicleExamples.screen.test.tsx`,
   use the fake backend and reset the draft and bicycle support cache per case.
   Assert the table above for all three languages after consecutive card presses
   without remounting. Check empty values, then type, change type and clear the
   fields to reveal the new hints. Confirm the selected-type assertions fail on
   master. In `onboardingForm.screen.test.tsx`, preserve the orange border and
   Spanish assertions. Check the generic hint before pressing Moto and the exact
   Yamaha hint afterwards. Its current assertion requires the old list after
   selecting Moto.
2. Expose a typed lookup from `VehicleFields.tsx`, already imported by signup.
   It takes `VehicleType | null`, reads the existing `VEHICLE_EXAMPLES` and returns
   the corresponding pair or undefined. Use it in both modules. Translate in the
   render path, passing the selected make and model separately. Avoid copying the
   table, caching translated text or adding state. In signup use the derived
   `vehicleType`, since the persisted draft may still hold the previous selection.
3. Cover a restored Confort draft and a stored bicycle that the server no longer
   supports. After the latter selection resets, neither bicycle hint may remain.
   Repeat the baseline suites and locale check. On Android and iOS, verify that
   localized examples remain readable on an empty form, including after a return
   from the next step. Keep native evidence separate from jsdom.

## Scope and risks

Leave eligibility, loading, profile creation, draft writes, validation, cargo,
seat limits (TG-12), documents, navigation and all service calls unchanged.
An example must never be saved as vehicle data. A bicycle can still proceed
without make or model. Preserving the profile fallback protects the no-selection
case in `profileAppearance.screen.test.tsx`. No locale edits, server changes,
migration or native dependency changes are planned.

## Verification commands for the reviewer

Run from the repository root on the existing code.

```sh
git grep -nE 'vehicle_(make|model)_placeholder|VEHICLE_EXAMPLES|profile.vehicle_example' -- \
  apps/driver/app/onboarding/vehicle-info.tsx apps/driver/src/components/vehicle/VehicleFields.tsx \
  apps/driver/src/screens/__tests__/onboardingForm.screen.test.tsx
printf '%s\n' apps/driver/app/onboarding/vehicle-info.tsx \
  apps/driver/src/components/vehicle/VehicleFields.tsx \
  apps/driver/src/hooks/useBicycleSupported.ts apps/driver/src/lib/ensureDriverProfile.ts \
  packages/api/src/services/driver.service.ts | node scripts/review-areas.mjs --stdin
(cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 \
  bicycleSignup.screen vehicleExamples.screen onboardingForm.screen addVehicle.screen \
  editVehicle.screen vehicleErrorRecovery.screen profileAppearance.screen)
```

## Plan review

Work ID `tg-396-signup-examples-c27-plan`. Pending independent review for access,
dispatch and money because signup calls `driverService`. The runner was unavailable.
No round completed. Review the plan before changing code, then review the complete
implementation separately.
