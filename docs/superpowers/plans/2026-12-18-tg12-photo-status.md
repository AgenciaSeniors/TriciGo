# TG-12 · Vehicle photo status in Add and Edit vehicle

Start at 5e2bf3d3. A selected photo keeps its local URI after an upload
fails. Both forms keep the slot and attach a localized error for retry.
Only PhotoSlotRow is in scope. Do not modify the picker, storage, upload
logic, document review, the parent routes, shared UI or services.

1. Exercise the actual row with synthetic props. Compare the final icon,
   visible message, native button value and busy state after a failure.
   Simulate retry and completion on the same row. Check a fresh selection
   and empty required and optional slots in the three app languages.
2. If the local URI produces a success icon after failure, make the indicator
   reflect upload state. Preserve the chooser action, button label, thumbnail
   and visible error and use existing translations.
3. Run related driver forms with synthetic tests, type checking, lint, locale
   parity and the PR gate. Check the QA registry against other open branches.
   Device speech, contrast and real capture or upload remain unverified.

## TG-292 · Results on 2026-12-18 UTC

The original component used the local URI to show success. The same photo
keeps that URI when the upload fails. We reproduced the contradiction with
synthetic photo props in Vitest and jsdom on Linux, driver 1.8.1. The first
five tests failed on the original component and passed with the fix.
We repeated the comparison with nine cases covering all three app locales.

The button retains its label and chooser action. Its value is the error
when present, otherwise the visible status. A retry clears the error and
reports progress, a confirmed upload gets the check, and replacing the
photo clears the check until the next confirmation.

![Captured icon and button properties across synthetic transitions](2026-12-18-tg12-photo-status.png)

Run from apps/driver with one worker:

```sh
../../node_modules/.bin/vitest run --maxWorkers=1 vehiclePhotoStatus.screen addVehicle.screen editVehicle.screen photoRecovery.screen i18nKeys.test
```

All 57 tests passed. TypeScript, lint for both changed source files and
locale parity passed. The diagnostic image summarizes the values captured
from the component. No real photo, session, camera or upload was used.

## Device follow-up

On both forms, choose a test photo in an authorized test environment.
Simulate an upload failure and dismiss the alert. Focus the button with
TalkBack and VoiceOver and confirm the error is announced with the label.
Retry, then replace the uploaded photo. Verify the icon and spoken value
at each step, including legibility with enlarged text and dark mode.
