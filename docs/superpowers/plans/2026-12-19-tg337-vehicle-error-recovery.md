# TG-337 · Correcting an invalid vehicle field

[Partial reservation](https://edua56621636.atlassian.net/browse/TG-337?focusedCommentId=12751) · Baseline `6f4e9bf2` · Awaiting independent plan review.

## Goal

Remove an error from both the screen and the input hint when its value becomes valid. Preserve every unrelated error. Keep validation at submission, focus on the first invalid field, and existing document and approval requirements.

## Experiment

Run the real add, edit and onboarding vehicle forms against synthetic screen fixtures. For each language, submit two invalid fields and fix one. Compare visible text with the native input hints before and after typing. Leave one invalid value as a control, then press the same action again to distinguish a stale error from a rejected correction. Do not attach documents, write vehicle records or advance signup.

## Scope

No changes to product code. The three routes import driverService and require access, dispatch and money review. The independent runner is unavailable. Leave the personal information form to the owner of #1289. Keep the shared field work from #1670 and #1678 intact. The header work in #1609 is separate.

## Reproduction and results

Use the motorcycle fixtures in `apps/driver/src/screens/__tests__/{addVehicle,editVehicle,onboardingForm}.screen.test.tsx`. Wrap TextInput as in `vehicleFieldErrors.screen.test.tsx` to record the latest accessibilityHint by label. For each route in Spanish, English and Portuguese:

1. Use the selected motorcycle in Edit. Select a motorcycle and fill the other required text fields in Add and signup. Set year to `1899` and plate to the rejected example `P123456`. Press the primary action. Verify both error strings on screen and in the two input hints.
2. Replace the plate with `M623904`. Verify the input value, then read both messages and both hints before another press. Press again with the year still invalid.
3. Restore the invalid plate and trigger validation. Correct only the year to `2015`. Repeat the comparison before and after pressing. The plate must still fail.
4. In a second run, after correcting the plate in step 2, toggle the no-plate checkbox on and back off before pressing again. Check for a hidden input and then for the corrected value on return.

| Route under apps/driver/app | Plate still flagged after edit | Year still flagged after edit | Only remaining error after retry |
| --- | --- | --- | --- |
| profile/add-vehicle.tsx | 3/3 | 3/3 | 6/6 |
| profile/edit-vehicle.tsx | 3/3 | 3/3 | 6/6 |
| onboarding/vehicle-info.tsx | 3/3 | 3/3 | 6/6 |

Both the visible message and native hint stayed stale in 18/18 corrections. The other field retained its error throughout. On all nine checkbox round trips, hiding the plate removed the visible error, then showing it again restored the valid value with the old error. The temporary assertions for immediate recovery failed in all nine screen and language combinations. All 65 existing controls passed. These measurements cover simulated interaction and input props only.

## Proposed implementation after review

- Add permanent cases in the three screen suites above. Include invalid-to-invalid input, a first edit before any validation, the two correction orders and a valid plate hidden and restored. Assert normal hints return when the error clears.
- In Add, `updateFields` updates values while `submit` writes a snapshot of errors. In Edit, the inline `onChange` similarly updates values only. For previously flagged fields derive the displayed errors from current values with `validateVehicleFields` in `src/components/vehicle/VehicleFields.tsx`. Keep the saved vehicle exception in Edit and preserve separate document errors. Check a late license read during typing so an older result cannot restore stale messages.
- In signup, extract the pure checks from `validate` in `onboarding/vehicle-info.tsx` for reuse with current values. Keep its restrictions for bicycles, cargo and seats. Keep error focus and draft updates in the submit path. Recheck dependent fields when type or plate availability changes.
- Exercise the full save safeguards. Typing must never start uploads, change the active vehicle, bypass validation or send a registration. Check the unchanged saved plate, missing documents and offline retry. Confirm normal hints, error announcements and focus with TalkBack and VoiceOver on devices before closing. Other fields and personal information remain unverified.

## Verification commands for the reviewer

From the repository root with dependencies installed, inspect where values and errors are set and run the existing controls:

```sh
rg -n 'setErrors|setFields|validateVehicleFields' apps/driver/app/profile/{add,edit}-vehicle.tsx
rg -n 'setErrors|setYear|setPlateNumber|setHasPlate|const validate' apps/driver/app/onboarding/vehicle-info.tsx
(cd apps/driver && ../../node_modules/.bin/vitest run --maxWorkers=1 addVehicle.screen editVehicle.screen onboardingForm.screen vehicleFieldErrors.screen untranslatedText)
```
