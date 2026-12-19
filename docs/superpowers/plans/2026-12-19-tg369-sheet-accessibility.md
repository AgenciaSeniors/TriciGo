# TG-369 | Announce the driver sheet and its handle in the app language

## Investigation scope

Separate the content, decorative background and handle in the locked library.
Trace their native props with synthetic content, compare the current screen
test double, and record a verification matrix for the three consumer screens.
Keep the investigation outside the product, translation files and native setup.

## Evidence on 82b4c71f

The Android observation in [TG-335](https://edua56621636.atlassian.net/browse/TG-335?focusedCommentId=12879)
concerns the accessibility tree. It does not establish what TalkBack speaks.
The driver home and active trip showed the issue. The trip summary also uses
the sheet and needs a device check.

In `packages/ui/src/DraggableSheet.tsx`, the native branch passes colors and
indicator styles to `BottomSheetLib`. The dependency locked at 5.2.8 creates
three different elements under `src/components`:

| Element | Source in @gorhom/bottom-sheet | What reaches the native view |
| --- | --- | --- |
| Background | `bottomSheetBackground/BottomSheetBackground.tsx` | A hardcoded accessible adjustable view named “Bottom Sheet”, even with pointer events off |
| Content | `bottomSheet/BottomSheet.tsx`, `constants.ts` and `BottomSheetContent.tsx` | A second accessible adjustable view named “Bottom Sheet” by default. The sheet label prop reaches this view |
| Handle | `bottomSheetHandle/BottomSheetHandleContainer.tsx` and `BottomSheetHandle.tsx` | An adjustable handle with “Bottom sheet handle” and “Drag up or down to extend or minimize the bottom sheet” |

A temporary offline probe rendered the actual wrapper with a captured sheet,
then the installed background container, background and handle with React
Native view stand-ins. It modeled content using the package's exported
defaults after checking the forwarding expressions. No gesture engine,
device or translation provider ran. Light, dark and dark with footer each
failed three Spanish expectations (one panel, translated handle and
translated hint). The actual trip summary was not mounted.

All 15 diagnostic controls passed. In each variant, the three default nodes
matched. Overriding only the sheet label left the background and handle
unchanged. Turning off content accessibility still left both. Omitting the
background removed only its announcement and omitting the handle removed
only its own. Those last two checks isolate the sources and would lose
visual elements if used as the fix.

## Proposed change after plan review

1. Recheck current reservations and locale changes, especially #1795, #1780,
   #1575 and #1289. Add the panel name, handle name and short drag instruction
   to `packages/i18n/src/locales/{es,en,pt}/common.json` together. Review
   Spanish wording with the user action in mind, e.g. “Panel del mapa”,
   “Ajustar altura del panel” and “Arrastra hacia arriba o hacia abajo”.
2. In the shared sheet, give the native content its localized label. Supply
   a stable, module-level decorative background through `backgroundComponent`.
   Use an inaccessible view without a label or role. Forward pointer events
   and the flattened style including absolute fill. Preserve the default
   radius of 15 before the wrapper overrides the upper corners, and retain
   the existing theme colors, shadow and border. Keep the background outside
   the content subtree so hiding it cannot hide the children.
3. Use a stable `handleComponent` rendering the package's public
   `BottomSheetHandle`. Pass through the supplied handle props including
   animated values, style and indicatorStyle. Override the handle label and
   hint through the app's translation hook. Retain its adjustable role and
   gesture container. Do not mount a second handle or replace the component
   type on language changes. Leave the web fallback, backdrop, footer,
   keyboard behavior, actions and snap points alone.
4. Add a driver screen regression test using a file-local mock that actually
   renders the background and handle slots. The existing
   `packages/screen-test/src/stubs/gorhom-bottom-sheet.tsx` omits them.
   Fail it first against the baseline and assert one panel, a separate
   handle and the translated hint in all three languages. Switch language
   while open and check the next render, including indicator styling and a
   reachable footer. Repeat with the installed package when upgrading it.

## Device acceptance and risks

Check HomeBottomSheet (online and offline), DriverTripView with a pinned
action and TripCompleteView in Android TalkBack and iPhone VoiceOver. On
each, inspect the tree and listen at both snap extremes, after switching
languages and after returning from another screen. Confirm one panel name,
one distinct handle, the appropriate hint when hints are enabled, and
independent focus on scroll content and footer actions. Check light and
dark surfaces where supported. Verify dragging, opening the keyboard and
closing it, without submitting a ride action.

An accessible container can group descendants on iOS. If it traps focus,
block delivery and test a separate semantic label outside the interactive
subtree while silencing the container's default label and role. Do not
hide descendants or add gesture promises that have not been verified.
Revert the isolated UI and translation changes together if focus regresses.

## Verification commands for the reviewer

Run from the repo root with the locked dependencies installed.

```sh
rg -n 'BottomSheetLib|backgroundStyle|handleIndicatorStyle' packages/ui/src/DraggableSheet.tsx
rg -n 'accessib|HandleComponent|indicatorStyle' node_modules/@gorhom/bottom-sheet/src/components/{bottomSheet,bottomSheetBackground,bottomSheetHandle}
rg -n 'Bottom Sheet|Bottom sheet handle|Drag up or down' node_modules/@gorhom/bottom-sheet/src/components
(cd apps/driver && ../../node_modules/.bin/vitest run --maxWorkers=1 darkSurfaces draggableSheetWeb tripCompleteInset driverTripActions)
node scripts/check-i18n-parity.mjs
```

The four suites passed 103 cases in a disposable checkout. They guard
neighboring behavior and cannot validate spoken output.

## Plan review

Pending opposite-model review. The runner is absent. The shared wrapper
alone is unclassified. The driver routes and imported services involve
access, dispatch and money. Coordinate with TG-110 and the active trip
branches before implementing. No consumer, dependency, catalog, native
configuration or production state changed in this delivery.
