# TG-405 Android sheet overflow

## Reproduction and ownership

At 360 × 800 dp with a 275 dp keyboard, the Android check in TG-405 comment
13882 found the passenger ticket action behind the keyboard. Swiping also
failed to reveal Save in the recurring ride form. The two forms on #1892
opt into the keyboard inset, but their fields and buttons have no shared
vertical scroll view. The inset alone cannot make a tall form fit.

This change owns only the layout contract of packages/ui/src/BottomSheet.tsx.
The client screen harness will exercise it with synthetic content. The two
service-backed screens opt in through #1892, which remains a separate
dependency with its own owner and required reviews. Do not change the
screens, their services, writes, keyboard event calculations or native config.

## Implementation and checks

1. Reproduce the missing scroll ancestor with both a single form container
   and sibling controls. Check focus and an uncontrolled draft across IME
   show/hide, a button tap, nested suggestions and a second keyboard cycle.
2. Give plain Android content opting into avoidKeyboard a single scroll
   view that can shrink, keeps handled taps and supports nested scrolling.
   Keep it mounted even while the keyboard is hidden, to avoid resetting
   the input. Leave a caller's existing root scroll view in charge.
   Leave iOS and non-participating sheets unchanged.
3. Check both existing editors (saved places and trusted contacts) for
   double scrolling. Re-run the two original reproductions in a disposable
   checkout with #1892, also with #1899 for address suggestions. Inspect
   both mobile suites. Never submit a live ticket or ride.
4. Device follow-up on the combined build: on Android at 360 × 800 dp,
   enter a subject and a multiline description. Scroll to Send ticket
   without hiding the keyboard. Repeat on the destination suggestions,
   then with both addresses selected and one weekday checked. Verify
   Save, dismissal and reopening. Check short forms, existing scroll
   views and iOS separately. DOM structure cannot prove touch geometry.

## Verification commands for the reviewer

From apps/client, before and after the component change:

    pnpm exec vitest run --maxWorkers=1 bottomSheetScroll addContactKeyboard savedLocationsKeyboard

From packages/ui:

    pnpm exec tsc --noEmit

In a disposable copy with #1892 applied, run in each mobile app:

    pnpm exec vitest run --maxWorkers=1 textSheetsKeyboard
