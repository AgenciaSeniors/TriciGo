# TG-18 · One delivery action per double tap

## Why the existing guard misses fast results

A sender can tap the delivery button twice before noticing its feedback. The
button in `apps/web/src/app/track/[id]/DeliveryShareButton.tsx` disables itself
while `shareOrCopy` is pending. Its `finally` block clears that guard as soon
as the promise settles. A fast clipboard or share result lets the next tap
invoke the browser operation and the shared callback again.

The [December 19 plan](2026-12-19-tg18-delivery-share-parity.md) holds the
first share open during the second tap. PR #2006 handles browser capability
errors and cancellation. Neither covers a second activation immediately
after success. The button source is identical on the two tested commits.

## Reproduction and evidence

[Recorded counts](../../qa/tg18/share-activation.csv) cover master
`757db753eb238a9b4182af479222f184b8bc2e11` and PR #2006
`5bd862676ff925f72fbe76853b9a456db4ce7086`. Chrome 159.0.8154.108 on
macOS 27.2.1 rendered the real React button with synthetic delivery props
and the web translations. Clipboard and share operations were in-memory
doubles. No recipient, system clipboard or live trip participated.

1. Render the button with a synthetic delivery and a callback counter in
   Spanish, English and Portuguese. Compare each outgoing message against
   the rider translation with the corresponding synthetic link and code.
2. Have the share method resolve immediately. Repeat with sharing unavailable
   and an immediately resolving clipboard write. Send two touch sequences at
   the same button center on a 390 × 844 CSS viewport, then two mouse clicks
   on a 1366 × 880 viewport. Use browser input events and record their times.
3. Repeat both channels with a deferred result. Finish it successfully only
   after the second input. An empty second-click interval in the CSV means
   the disabled button emitted no second click. Both inputs were dispatched.

| Outcome per commit | Attempts | Browser calls per pair | Shared callbacks per pair |
| --- | ---: | ---: | ---: |
| Immediate success | 12 | 2 | 2 |
| Pending through both inputs | 12 | 1 | 1 |

Fast touch activations were 123.5–161.9 ms apart and mouse activations were
87.4–90.6 ms apart. All payloads matched the rider text. These observations
show duplicate calls to doubles. Real native sheet behavior and delivery to
a recipient were outside this test.

When a mounted button received a second delivery's props, the original
copied label could also remain visible for the new delivery. A second
successful action used the right payload. This is a component observation.
Whether the route reuses the component in that situation needs device QA.

## Proposed change

Keep the patch in `DeliveryShareButton.tsx` and a separate
`apps/web/src/screens/__tests__/deliveryShareActivation.screen.test.tsx`.
Leave #2006's adapter and parity test intact. Coordinate the track directory
with TG-10 before implementation. No change to service calls, messages,
local storage keys, tracking, authorization, ride state or delivery codes.

- Capture the current delivery and time synchronously on acceptance. A
  component-local ref closes the gap before React renders the disabled state.
  Keep the first share inside the initiating user gesture. Never queue a
  second action or delay the first behind a timer.
- Keep one action in flight for that delivery. On success only, ignore
  repeats inside a proposed 300 ms window measured from the accepted
  activation with a monotonic clock. The observed rapid pairs fit inside this
  interval. A long-running sheet already covers the interval. Discarded
  input must leave the first feedback and expiry unchanged. Allow a fresh
  action at or after the boundary. The existing three-second copied label
  has a separate purpose.
- Cancellation or failure releases the guard immediately. The next tap,
  Enter or Space must work even within the window. Preserve the existing
  localized error and the adapter's one fallback attempt. A canceled action
  must never write to the clipboard or mark a delivery shared.
- Scope the guard and visible outcome to the current delivery. Compare the
  button's token and code in memory only. On replacement, invalidate the
  old attempt for UI updates and clear its feedback timeout. A new delivery
  can share immediately. An older promise settling later must never mark the
  replacement, change its label or release its pending guard. Preserve the
  original ride's own successful callback semantics. Never log payloads
  or add identifiers to the DOM.
- On unmount, cancel pending feedback timers and invalidate outstanding UI
  updates. A new mount starts clean. Keep native button behavior, focus
  order and keyboard activation. Browser click counts alone are insufficient
  for keyboard and assistive input.

## Verification after independent plan review

The area classifier reports **dispatch** for the button. Review the plan
against the general and dispatch checklists before changing product code.
Run the following first against the unchanged button with the new tests.
Record the actual failures, then repeat after the fix.

1. Use controlled time to exercise two immediate successes on each
   channel, a same-tick reentry, a second activation at 150 and 299 ms,
   and a deliberate repeat at 300 ms. Require exactly one action and
   callback per accepted gesture. Hold each result beyond 300 ms to verify
   the pending guard wins over elapsed time.
2. Cancel the sheet, deny clipboard access and reject a write. Verify zero
   false marks. Recover permission and retry immediately by pointer and
   keyboard. Add the cross-realm cancellation check on a combined copy with
   #2006. Check Enter, Space and key repeat in a real browser.
3. Replace the delivery after a copy and during pending success, cancellation
   and failure. Both orders of completion must preserve the new delivery's
   state. Verify the replacement's first action carries only its own link
   and code, stale timers are harmless, and unmount/remount leaks no work.
4. Repeat the recorded browser matrix. Check a real OS sheet separately
   on iPhone Safari and Android Chrome using synthetic data, with no
   external sends. Confirm the rider app's translated message still matches.

```sh
printf '%s\n' 'apps/web/src/app/track/[id]/DeliveryShareButton.tsx' \
  apps/web/src/screens/__tests__/deliveryShareActivation.screen.test.tsx \
  | node scripts/review-areas.mjs --stdin
cd apps/web
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 \
  deliveryShareActivation.screen deliveryShareParity.screen rideShare.test \
  trackShare.screen trackRide.screen safetyShareMark.screen
../../node_modules/.bin/tsc --noEmit --incremental false
../../node_modules/.bin/eslint 'src/app/track/[id]/DeliveryShareButton.tsx' \
  src/screens/__tests__/deliveryShareActivation.screen.test.tsx
```

Complete the dispatch and independent code reviews on the actual patch.
Either reverting the button change and its dedicated test together or
keeping this plan unimplemented leaves the browser adapter untouched.
