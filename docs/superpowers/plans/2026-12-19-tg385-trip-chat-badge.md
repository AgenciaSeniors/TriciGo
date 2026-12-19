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

## Results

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
