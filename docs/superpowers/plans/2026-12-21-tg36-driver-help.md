# TG-36. Make the driver's price explanation readable

[Device evidence](https://edua56621636.atlassian.net/browse/TG-36?focusedCommentId=14281).
Base `757db753eb238a9b4182af479222f184b8bc2e11`. The ES, EN and PT price
answers from #2013 were rendered with the driver Help screen in a local
Expo development client. Android 15 emulator, 720 × 1600 px, 2 px/dp.
The screen was opened with synthetic data and an expanded question.
Closing and reopening it worked by touch. The text remained unreadable.

In dark mode, the question and answer region (x 60–591, y 335–579)
ranged from RGB 249 to 255 on each channel in all three captures.
Even the darkest pixel had less than 1.06:1 contrast on white. The
question's clickable bounds were 604 × 42 px, only 21 dp high. The view
tree showed a clickable group without button semantics. No TalkBack
or VoiceOver run has been performed. The driver has three questions
without a search box. Adding search is outside this corrective change.

## Change after approval

1. Add a regression test next to
   `apps/driver/src/screens/__tests__/supportTickets.screen.test.tsx`.
   Use the existing scheme and synthetic backend setup. Fail on the
   forced-white surface, missing button role, expansion state and small
   target. Check both directions of the theme switch with an answer open.
2. In `apps/driver/app/profile/help.tsx` use the resolved page palette
   for the FAQ surface and primary and secondary text. Avoid a separate
   opacity multiplier. Use a single full-width question control with a
   minimum 44 dp height, accessible name and expanded state. Keep the
   answer reachable separately. Check the Card summary wrapper so it
   cannot hide the control. Prefer the rider Help pattern. Leave the
   shared Card primitive and the ticket submission and service calls alone.
3. Verify adjacent contact and ticket cards for the same forced surface.
   Preserve independent link targets, contact ordering and navigation.
   Do not alter the TG-38 content, activate new answers, add support
   channels or send a ticket. No fare or permission changes.

Accept at least 4.5:1 for text, 3:1 for controls and a visible active
state. Check wrap at 360 dp and text scales 1, 1.5 and 2 in ES, EN, PT.
Open and close by touch, TalkBack and VoiceOver. Check focus after
switching questions, refocusing the app and changing languages.

## Verification commands for the reviewer

```sh
rg -n 'theme="light"|FAQ_KEYS|expandedIdx|opacity-60|accessibilityState' apps/driver/app/profile/help.tsx
rg -n 'isLight|lightThemeClass|accessibilityRole' packages/ui/src/Card.tsx
rg -n 'dark:text-neutral-50|primary:' packages/ui/src/Text.tsx
(cd apps/driver && ../../node_modules/.bin/vitest run --maxWorkers=1 supportTickets.screen profilePromises.screen)
```

## Plan review

Work ID `tg36-driver-help-plan`. Pending independent review. The screen
calls driver services, so access, dispatch and money checklists apply
even though this proposal concerns presentation only.
