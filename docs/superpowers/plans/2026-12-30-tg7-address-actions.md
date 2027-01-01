# TG-7 · Rider address note actions

## Scope

Preserve the new rider Home and the existing notes sheet in both pickup and
destination modes. Restore usable tap targets for its six quick words. Keep
Cancel and Save legible when their translated labels no longer fit one row.

The proposed platform split in #1966 is separate. The current Home still owns
the booking draft and loading state. Its route imports services that require
access, dispatch and money review. Do not move or change the route, stores,
translation keys, notes, services or shared controls. The sheet imports the
already existing address helper, auth and ride stores. Only the independent
presentation in AddressDetailsSheet and its screen test are in scope.

## Plan and risks

- Check all six rendered targets against the shared touch minimum and exercise
  quick entry and saving. Keep the controls within a scrollable sheet. Avoid
  overlapping hit areas and fixed heights that crop enlarged text.
- Replace fixed half-width cells with naturally sized buttons. Let the row
  wrap using the available space, preserve button order and keep the existing
  full-width behavior when a button occupies a line. Keep the tab-bar gap,
  keyboard handling and outside-tap draft behavior.
- Compare all three languages at narrow widths and enlarged type. Check
  loading-state shape and contrast separately. Leave the loading component
  alone if those checks pass.
- Check a real Android phone and iPhone with the keyboard open and closed.
  Verify the end of a long note, the last quick word, Cancel and Save are
  reachable with large text. Verify a note survives an outside tap and Save
  still applies to the same address. Browser fixtures do not prove native
  keyboard or screen-reader behavior.

## Verification commands for the reviewer

From the repository root run:

```sh
node scripts/review-areas.mjs --base origin/master
node scripts/check-i18n-parity.mjs
cd apps/client
../../node_modules/.bin/vitest run --maxWorkers=1 addressDetailsSheet.screen textSheetsKeyboard.screen homeLoading.screen
../../node_modules/.bin/tsc --noEmit
../../node_modules/.bin/eslint --config ../../tools/lint-rules.config.mjs src/components/AddressDetailsSheet.tsx src/screens/__tests__/addressDetailsSheet.screen.test.tsx
```

## Evidence on 21da320ab

Both added cases failed on the base. The quick words had no minimum dimensions.
The action row split its width equally even when the labels needed more room.
Both cases now pass. The notes, keyboard and loading suites passed 29 tests.
The adjacent booking, accessibility-label and translation checks passed 53.
HomeLoadingState passed its existing shape and both theme checks unchanged.

An isolated Chromium fixture rendered the two action groups using the app's
Tailwind utilities, Montserrat, and static flex boxes in place of native views.
It compared ES, EN and PT at 320, 360 and 430 px with 100%, 130% and 200% type,
using both 14 and 16 px root units. Of 54 combinations, six had action text
extending past its button on the base. None did after the change. The shortest
word target grew from 24.5 to 48 px. The actions occupied separate lines in ten
cases. These are synthetic layout examples at 320 px with a 16 px root, not
phone screenshots or evidence of native keyboard behavior.

The fixture measured 16 px of side padding in each action. A phone ignored the
first version of it (`paddingHorizontal: 16`): there the `px-8` of size "lg" is
`paddingLeft: 28` and `paddingRight: 28`, which Yoga reads first, so each button
was 24 pt wider and wrapped sooner than in the fixture. The sheet now sets
`paddingLeft` and `paddingRight`, which replace the ones of the class, and a
third case checks it. This comes from reading the NativeWind compiler and Yoga,
not from a phone.

| Scale | Before | After |
| --- | --- | --- |
| 100% | [Original](../../qa/tg7-address-actions/before-1x.png) | [Larger targets](../../qa/tg7-address-actions/after-1x.png) |
| 200% | [Overlapping actions](../../qa/tg7-address-actions/before-2x.png) | [Wrapped actions](../../qa/tg7-address-actions/after-2x.png) |
