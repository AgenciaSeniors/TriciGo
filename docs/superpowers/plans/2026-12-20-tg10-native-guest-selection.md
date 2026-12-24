# TG-10 · Non-color selection in the rider app

## Plan

Check the rider's two booking options in Spanish, English and Portuguese,
in light and dark mode. TG-371 fixed the text colors. A rider who cannot
distinguish those colors should still be able to tell which button is active.

If the controls only differ by color, make the selected border thicker
and use the existing high-contrast selected ink. Offset the thickness
with padding so switching preserves button dimensions. Leave the language,
semantics, callbacks and text fields untouched. Do not change the booking
route, native wrapper, store, eligibility, services or feature flag.

Check the initial self choice, guest choice, a repeat press after editing,
the switch back to self and the required guest variant. Compare border width,
padding, contrast and selected state. Keep device verification separate.

## Verification commands for the reviewer

```sh
pnpm --filter @tricigo/client exec vitest run guestRideChoice guestRideContrast nativeGuestEligibility untranslatedText --maxWorkers=1
pnpm check:i18n
```

## TG-426 reproduction and evidence

On client 1.8.1 at `757db753`, show the guest selector for an eligible trip.
Compare the two controls with color cues removed. Both used the same field
style, a one-unit border and ten units of padding. Only the text color changed.
The selected state already reached the native control. React Native Web
drops that prop, so the test reflects it into a data attribute on the real
pressable. This checks what React Native receives, not screen reader output.

All eight cases failed before the change. The selected button now has a
filled radio dot, like the cancellation reasons, and a two-unit outline with
nine units of padding, keeping the same total inset. The dot is empty on the
other one, so the choice reads without the outline and without color. Both
options and both fields are at least 44 units high, and a filled field still
says its name on Android (TG-315).
The test checks at least 3:1 contrast against the button fill and confirms
that reselecting a guest keeps the typed name. All 40 cases in the three
guest suites and the untranslated text scan passed offline.

For the device retest, enable grayscale and large text on Android and iOS.
Choose self, then guest, type a sample name and choose guest again. Check
that the mark follows the choice, that wrapping is stable and that the name
remains. Return to self and confirm the fields disappear. Check the single
guest button on a required guest form. Repeat in both themes. Stop before
booking. No SMS, feature activation or live trip is part of this check.
