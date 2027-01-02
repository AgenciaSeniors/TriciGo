# Keep address notes reachable above the Android keyboard (TG-84)

[TG-311](https://edua56621636.atlassian.net/browse/TG-311) · [TG-13 rider round](https://edua56621636.atlassian.net/browse/TG-13)

## Scope and observation

[Report 12593](https://edua56621636.atlassian.net/browse/TG-84?focusedCommentId=12593)
documents an Android 14 emulator showing the keyboard over the note and
Guardar in Detalles de la recogida. To reproduce, open the rider app with
a synthetic pickup, choose Agregar detalles and type several lines. Keep
the keyboard open while trying to save. Do not order a ride. Repeat for
the destination as a regression check. The original report concerns pickup.
No physical device has been verified here.

[PR #1713](https://github.com/AgenciaSeniors/TriciGo/pull/1713) handles the
booking sheet under this modal. Its keyboard handling deliberately excludes
fields in the modal. Keep that branch independent. No changes to the home
route, the map, offers, pricing, promotion fields or services belong here.

At 0665fa4c, both the address picker and the booking review in
`apps/client/app/(tabs)/index.tsx` mount `AddressDetailsSheet`. The component
hides its 60 dp tab-bar spacer on keyboard show. Its shared `BottomSheet`
uses a full-screen transparent Modal, an 88% content cap and iOS-only
keyboard padding. Android depends on the window resizing. The address
component has no scroll container to reach an action below the visible
area. A keyboard event alone cannot establish how much a given Android
window already resized.

## Baseline evidence

The address, keyboard field and shared control suites passed all 30 tests.
A separate local Vitest probe in a disposable copy rendered the actual
address modal, wrapped KeyboardAvoidingView to record its props and fired
keyboardDidShow. It checked both endpoints. In Android mode the tab-bar
spacer disappeared, the wrapper received no behavior and its inline bottom
padding remained zero. The same probe observed padding behavior on iOS.
Both Android assertions for an explicit adjustment failed and both iOS
controls passed. Hiding the keyboard restored the spacer and a simulated
tap saved once. This only checks the component contract. The test DOM
cannot model a native window resize or establish a physical overlap.

## Proposed work after plan approval

1. Capture the modal frame, keyboard top, field and action bounds on an
   Android emulator with fake data. Measure the modal root in screen
   coordinates before and after keyboard show, resize, rotation and hide.
   Check that both measurements share an origin, including the status bar.
   Reproduce first with a full-height window and then a resizing window.
2. Add failing tests in the rider screen suite, beside
   `apps/client/src/screens/__tests__/addressDetailsSheet.screen.test.tsx`.
   Exercise pickup and destination, an already-resized root, a partial
   overlap, keyboard hide and a late measurement after close. A retained
   test should verify visible space and scroll reachability independently
   of which React Native wrapper is used.
3. In `packages/ui/src/BottomSheet.tsx`, propose an opt-in Android-only
   mode enabled solely by `apps/client/src/components/AddressDetailsSheet.tsx`.
   Measure the unpadded modal root. Reserve only the remaining overlap
   between its bottom and the keyboard top, bounded by the root height.
   For example, with root bottom 800 and keyboard top 501, reserve 299.
   With a root ending at 501, reserve zero. Do not add the navigation
   inset twice or reuse a stale keyboard height. Reject measurements
   after close or a newer event, and clear offsets on hide. Preserve
   existing safe-area padding, backdrop semantics, Back handling,
   iOS padding and the default behavior of every other sheet.
4. Bound the note form to the remaining space. Allow scrolling when the
   field, quick words and actions cannot all fit. Keep the focused text
   reachable, allow a single tap on Guardar with the keyboard open and
   retain the tab-bar spacer when hidden. Check the shortest supported
   viewport before choosing whether actions can stay pinned. A pinned row
   must never consume the whole scroll area.
5. Check with #1713 in an isolated test copy. The parent sheet must stay
   put while the modal owns focus. Exercise keyboard dismissal and reopen,
   Android Back twice, Cancelar, backdrop tap and one save per tap. A
   typed note must stay with its account, endpoint and point. Check that
   closing without saving retains the draft and cancelling discards it.
   Recheck both apps' other sheets, including the shared backdrop action.

## Acceptance and boundaries

On Android 14 at 360 × 800 and 360 × 569 dp, then on a phone with gesture
navigation and one with three buttons, type to the last line with normal
and enlarged text. The cursor must stay visible. Guardar must be reachable
above the keyboard and save only the intended note. Capture geometry and
redacted screenshots. Repeat on iOS and check the tab bar after dismissing
the keyboard. Stop if coordinate origins or resize behavior are unclear.

The parent calls customer and corporate services. The form reads the auth
store and the ride draft. Read the access, dispatch and money checklists
before implementation. Never change account or point isolation, trip
state, fare, promo handling, permissions, native settings or network calls.
Do not send notes to a driver or submit a trip during testing. Retest
with separate synthetic accounts. Keep user data out of logs and images.
Add TG-311 to the TG-13 QA ledger with its round ID and device evidence
when the plan is accepted. Do not record a device pass from a simulated event.

## Verification commands for the reviewer

Run from a checkout with installed workspace dependencies.

```sh
git grep -n 'AddressDetailsSheet' -- 'apps/client/app/(tabs)/index.tsx'
git grep -nE 'keyboardUp|CLEARANCE|draftKeyFor' -- apps/client/src/components/AddressDetailsSheet.tsx
git grep -nE 'KeyboardAvoidingView|behavior=|maxHeight|onRequestClose' -- packages/ui/src/BottomSheet.tsx
printf '%s\n' 'apps/client/app/(tabs)/index.tsx' apps/client/src/components/AddressDetailsSheet.tsx apps/client/src/stores/auth.store.ts apps/client/src/stores/ride.store.ts packages/ui/src/BottomSheet.tsx | node scripts/review-areas.mjs --stdin
pnpm --filter @tricigo/client exec vitest run --maxWorkers=2 addressDetailsSheet keyboardField sharedControlsAccessibility
```

## Plan review

Work ID `tg84-address-keyboard-plan`. Awaiting independent review of
access, dispatch and money. The local cross-review runner is unavailable.
No verdict or implementation. The plan and screen controls cannot stand
in for the device checks above.
