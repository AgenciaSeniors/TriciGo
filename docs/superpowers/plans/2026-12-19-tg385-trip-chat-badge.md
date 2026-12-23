# TG-385 | Read the rider's unread chat count during a trip

White text on the error red in the unread badge measures 3.76:1. Its
fixed 18-point height does not accommodate larger text. A wider label
also grows left over the chat icon.

1. Render the isolated action bar with 0, 1 and 12 unread messages.
   Check the real foreground and background in both themes, the visible
   cap, the accessible count and all three callbacks.
2. Capture the existing bar at 360 pixels in both themes at normal and
   doubled text size. Compare label and badge bounds and icon coverage.
3. Keep the 18-point minimum size and anchor the badge's inner edge.
   Use an explicit line height and the existing dark error and white
   tokens. Keep the rest of the bar visually unchanged.
4. Repeat the captures and focused tests. Run types, lint and locale
   checks. Verify the count on Android and iOS at 360 points before
   release. No live rides, chat, calls or safety actions.

## Initial browser results at d9344056 (superseded)

React Native Web in offline Chromium, 360 CSS pixels wide, 2× device
pixel ratio. These synthetic examples use Spanish labels, Ionicons
glyphs, mocked callbacks and 12 unread messages. The probe scaled text
and line heights together. For styles without an explicit line height
it assumed 21 px for the default text and 14 px for the caption.

| Theme and text scale | Before (5f505512) | After |
| --- | --- | --- |
| Light, 100% | [Before](../../qa/tg385/before-light-1x.png) | [After](../../qa/tg385/after-light-1x.png) |
| Light, 200% | [Before](../../qa/tg385/before-light-2x.png) | [After](../../qa/tg385/after-light-2x.png) |
| Dark, 100% | [Before](../../qa/tg385/before-dark-1x.png) | [After](../../qa/tg385/after-dark-1x.png) |
| Dark, 200% | [Before](../../qa/tg385/before-dark-2x.png) | [After](../../qa/tg385/after-dark-2x.png) |

The contrast ratio for the count increased from 3.76 to 8.31 in both
themes. At 200% the 42 px line box exceeded the original 18 px
background. The new line and background both measure 28 px. The
horizontal overlap of the badge and icon boxes fell from 18.81 to
6 px. At 100% the new 14 px line fits inside 18 px. The action bar
height stayed at 63 and 77 px respectively for normal and large text.
The same checks with one unread message fit at both scales. Zero
unread messages produced no badge.

Four regression cases failed on the base and the zero control passed.
After the change all 58 checks in six suites passed, along with client
types, targeted lint and locale parity.

## Pending device checks

On Android and iOS, repeat with normal and enlarged text in light and
dark mode using a fixture ride with 0, 1 and 12 unread messages.
Confirm the badge clears the caption and adjacent buttons. Verify
TalkBack and VoiceOver announce the full count even when the visible
count is capped at 9+. Native font metrics can differ from Chromium.

## Android follow-up · December 20

The Android 14 check of d9344056 at 360 points showed two lines for
9+ at 200% and the badge covered the caption. The browser example above
did not reproduce native text measurement inside the 28-point icon box.

1. Add a regression for a capped count at the boundary and above it.
   Check that the count is a single line, in normal flow next to the
   icon, and that their row can grow before the caption starts.
2. Keep the icon in its own 28-point box. Let the icon and pill share
   the button width, with no absolute offsets. Keep the full count in
   the button's accessible name, all three handlers and both themes.
3. Repeat the geometry checks at 360 points with normal, 130% and
   doubled type. Distinguish synthetic layout from an Android rerun.

## Follow-up results

The former badge was positioned absolutely inside a fixed icon box.
The icon now owns that box alone. A single-line count is its sibling
in a row, so a taller pill also pushes the caption down. Two points of
vertical padding on each side allow for fractional font rounding at 130%.

The eight new size and positioning checks failed at d9344056. With the
new layout, all 89 tests in nine rider suites passed against 221ec3a7.
Run from the root with the workspace dependencies available.

```sh
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 tripActionBadge.screen rideActive.screen rideActiveTrip.screen rideActiveCancel.screen rideActiveStops.screen rideActiveRoutes.screen rideActiveLastSeen.screen chatQuickReplies.screen chatDelivery.screen)
```

For an offline layout check, take the rendered View, Pressable and Text
styles from both themes, preserving each button's flex and padding. Pass
them to React Native's Yoga engine. Use widths of 320, 360 and 412 points,
0, 1, 9, 10, 12 and 999 unread, and text scales of 1, 1.3 and 2. Model
the single digit as 7 points wide and 9+ as 13, with a 14-point line,
before scaling. Use 6 points per caption character before scaling.
Check space for the full line, the pill around it, no overlap with the
icon box, and the next caption and action outside the pill.

The old pill crossed the caption in 18 of 108 cases. The new layout
passed all 108. At 360 points and 200%, the capped text has 26 × 28
points in a 34 × 32 pill with four points clear before the caption.
These are synthetic text measurements, not an Android or iOS verdict.

The following captures use the updated screen-test DOM, with the test
icon stubs replaced by the Ionicons glyphs. All 36 browser cases at
360 px fit. The older images above document the previous browser pass.

| Text scale | Light | Dark |
| --- | --- | --- |
| 100% | [Light](../../qa/tg385/row-light-1x.png) | [Dark](../../qa/tg385/row-dark-1x.png) |
| 130% | [Light](../../qa/tg385/row-light-1.3x.png) | [Dark](../../qa/tg385/row-dark-1.3x.png) |
| 200% | [Light](../../qa/tg385/row-light-2x.png) | [Dark](../../qa/tg385/row-dark-2x.png) |

Repeat the original Android 14 scenario at 360 × 800 and verify both
platforms with real font metrics and screen readers before release.
