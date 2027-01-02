# TG-7 · Driver trip chat count

## Scope

Only change the presentation of the unread count in
`apps/driver/src/components/trip/TripActionToolbar.tsx`. White on the current
red is 3.76:1. An absolutely positioned, fixed-height badge risks clipping a
large count or covering the icon. The caption must stay clear at 360 points.
The toolbar already wraps buttons as a group.

Keep the badge in the layout beside the icon. Let the counter grow with text,
keep its visible count on one line and preserve the button's full accessible
count. Keep the existing driver palette except for the badge's red shade.
Do not change the active trip screen, its actions, chat reads, routes, services,
the driver home or the passenger app.

## Acceptance

- Zero hides the count. One and nine show their actual values and twelve
  shows 9+ while the accessible name announces twelve.
- At 100%, 130% and 200%, the badge fits its text and clears the icon, caption
  and adjacent controls. Aim for at least 4.5:1 text contrast.
- Confirm navigation and action isolation using a synthetic trip, with the
  unread hook replaced by a fixture. Check 360-point light and dark previews
  and inspect layout under a constrained Yoga parent. These checks cannot
  establish device rendering or screen-reader speech.

## Verification commands for the reviewer

Run the existing checks before making changes, then include
`tripToolbarChatBadge.screen` in the driver run.

```sh
(cd apps/driver && ../../node_modules/.bin/vitest run --maxWorkers=1 cardTints.test driverTripDistances.screen tripActionFeedbackIdle.screen)
(cd apps/driver && ../../node_modules/.bin/tsc --noEmit --incremental false)
node scripts/check-i18n-parity.mjs
node scripts/review-areas.mjs --base origin/master
```

## Local evidence

Screenshots show the Spanish active-trip toolbar rendered in Chromium with
React Native Web, Inter, Ionicons and a synthetic unread count of twelve.
Viewport width is 360 CSS pixels with 16 on each side. Midnight Ember keeps
the buttons dark in both themes. Only the surrounding surface changes.

| Text | Light before | Light after | Dark before | Dark after |
| --- | --- | --- | --- | --- |
| 100% | [Before](../../qa/tg7-driver-chat/before-light-1x.png) | [After](../../qa/tg7-driver-chat/after-light-1x.png) | [Before](../../qa/tg7-driver-chat/before-dark-1x.png) | [After](../../qa/tg7-driver-chat/after-dark-1x.png) |
| 130% | [Before](../../qa/tg7-driver-chat/before-light-1.3x.png) | [After](../../qa/tg7-driver-chat/after-light-1.3x.png) | [Before](../../qa/tg7-driver-chat/before-dark-1.3x.png) | [After](../../qa/tg7-driver-chat/after-dark-1.3x.png) |
| 200% | [Before](../../qa/tg7-driver-chat/before-light-2x.png) | [After](../../qa/tg7-driver-chat/after-light-2x.png) | [Before](../../qa/tg7-driver-chat/before-dark-2x.png) | [After](../../qa/tg7-driver-chat/after-dark-2x.png) |

With the same font weights and scales, the rendered count passed all 18
nonzero cases after the change. Its contrast increased from 3.76:1 to
8.31:1. At 200% the full row grew from 164 to 170 points. The gap from
the badge to both the icon and caption measured 2 points.

To check finite layout constraints separately, a local probe used the Yoga
engine shipped with React Native 0.83.4. It applied the rendered toolbar
styles to five actions, with measured Inter widths rounded up, scaled line
heights and 22-point icons. The probe checked 1, 9 and 12 unread at all
three text sizes, four available widths (280, 320, 328 and 360 points) and
two count widths (measured and 25% wider). The count needed to fit its
single line, stay inside its button and clear the icon and caption. All
72 cases passed after the change. The old badge failed these combined
conditions in all 72 cases. For example at a width of 328 with 200% text,
9+ needed 27 points of width and received 14 before the change and 27
afterwards. The new badge measured 35 by 28 points.

These are simulated text measurements. For device verification, use a test
ride with five actions available. Check 0, 1, 9 and 12 unread messages at
all three text sizes in each theme on Android and iOS. Check that 9+ stays
intact, the screen reader announces twelve, the chat opens for the correct
ride and the counter clears after reading. Do not place a call or send SOS.
