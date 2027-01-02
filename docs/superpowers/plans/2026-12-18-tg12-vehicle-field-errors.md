# TG-12 · Driver vehicle details and native validation hints

Scope: the presentation of make, model, year, color and passenger capacity
in VehicleFields, used by Add vehicle and Edit vehicle. Start at 435897fa.
The parent routes call driverService. Do not change those routes, validation,
permissions, plate handling, submission, storage, the shared Input or any
service. The component and its imports have no API dependency.

1. Mount the vehicle fields with local state. Exercise actual field labels,
   visible validation errors and native TextInput hints in Spanish, English
   and Portuguese. Check the first render and the next validation after
   valid input. Capture prop values at the native boundary. jsdom does not
   simulate what a screen reader says.
2. If an error is visually present but missing from the native field,
   connect the existing localized error to its own field. Keep the visible
   message unique. Do not require changes to the shared Input.
3. Recheck the focused tests, vehicle forms, locale keys and the proposed
   shared Input revision in isolation. Run the type checker, scoped lint,
   parity and local PR gate. Record physical checks separately.

## TG-276 · Finding and correction

On 2026-12-18 at 21:05 UTC, the driver 1.8.1 form displayed five errors
but supplied no native hint for those inputs in Spanish, English or
Portuguese. The local FieldError renders a separate message, so Input
cannot infer it. This remains true with the shared Input from #1670,
which obtains its hint from the error prop when it receives one.

VehicleFields now passes each existing message explicitly as the native
hint. The visible text and layout are unchanged. The same errors object
controls both, including removal when the parent revalidates. The plate
already goes through a separate component. The change does not affect
when validation runs or which values can be saved.

![Captured native field props and visible messages](./2026-12-18-tg12-vehicle-field-errors.png)

From apps/driver run
`../../node_modules/.bin/vitest run --maxWorkers=1 vehicleFieldErrors.screen addVehicle.screen editVehicle.screen onboardingForm.screen i18nKeys.test`.
The new suite failed three tests with 15 missing hints before the change.
All 72 tests passed afterwards. As a separate compatibility check, the
focused tests substituted the shared Input at 93046758 in an isolated
test import. All 15 assertions failed before the fix and all passed
afterwards. That temporary import is not part of this change.

## Device follow-up

On Android with TalkBack and on iOS with VoiceOver hints enabled, open
Add vehicle and then Edit vehicle. Use a test car with blank details and
trigger validation. Focus each invalid field. Check that the hint matches
its own visible error in each language. Correct the values and revalidate.
Confirm the old hints disappear and no duplicate message is read. Stop
before saving. Native speech and device layout remain unverified.
