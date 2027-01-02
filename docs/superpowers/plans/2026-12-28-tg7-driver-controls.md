# TG-7 · Language picker and chat composer on the driver app

## Independent presentation checks

Compare the three entry points to LanguageSwitcher (login, registration and
home) at 360 dp and with enlarged text. Check whether a dark phone opens a
white picker, how selection and focus behave, and whether long labels leave
room for the check mark. Use the existing phone scheme for the picker alone.
Keep the app scheme light (TG-358) and the map trigger at 44 by 44 (TG-389).
Keep the other triggers inside the available header and their current width.
Test switching the phone scheme while the sheet is open. Keep storage, modal
dismissal, cover tracking and language selection unchanged.

Check the driver ChatInput independently in both of its supported themes.
Measure the placeholder on the field, icon and chip contrast, the touch area
of Send, disabled whitespace, a second press and keyboard input. Require
4.5:1 for text, 3:1 for icons and at least 44 by 44 for Send. Use existing
palette tokens. Keep quick reply payloads, network behavior and keyboard
handling intact. Exercise the real controls in screen tests before and after
the patch. Use synthetic fixtures only.

## Separate follow-up requiring plan review

The driver route apps/driver/app/chat/[rideId].tsx forces lightPrimary,
a white header and light bubbles, typing indicator and composer. This route
uses blockService and rideService (access and dispatch). Do not change it as
part of the controls patch. Review its plan before implementation.

The follow-up would read the existing phone scheme on the route, keep the
app scheme light, and select one matching palette for the background, status
bar, header, separator, avatar fallback, warning, incoming messages, typing
indicator and composer. Preserve the dark ink on orange messages. Do not
modify block, report, read receipts, outbox, presence, safety or ride logic.
Test a theme transition while typing and offline, reconnection, retry,
an unknown rider, a late account change and a blocked rider. Confirm the
same message is never sent twice. Check the keyboard and status bar, empty
state and full conversation in Spanish, English and Portuguese at 360 dp
and enlarged text on Android and iPhone. Device captures remain necessary.

## Verification commands for the reviewer

From the repository root with installed dependencies, run

```sh
node scripts/review-areas.mjs --base origin/master
printf '%s\n' 'apps/driver/app/chat/[rideId].tsx' | node scripts/review-areas.mjs --stdin
cd apps/driver
node ../../node_modules/vitest/vitest.mjs run languageMenu chatLayout chatQuickReplies chatOwnBubble chatScreen phoneScheme homeHeader onboardingHeader --maxWorkers 2
```

## Results for the controls only

On master 5cc67c04d six new checks failed. With a dark phone the three
language entry points still relied on the app's light sheet. In the dark
composer the hint measured 3.68:1 against the input. Send was 40 by 40 in
both themes. The picker now passes both its ink and surface to the sheet
and preserves the selected option during a theme change. The dark hint
measures 6.23:1. Send is 44 by 44. The two existing exceptions in the grey
detector now match the exact new dark-only ink styles. The rendered tests
measure both styles over their own backgrounds.

| Synthetic comparison at 360 CSS pixels | Normal | Enlarged |
| --- | --- | --- |
| Dark phone and separate dark composer | [100%](../../qa/tg7-driver-controls/e7-dark-1.png) | [200%](../../qa/tg7-driver-controls/e7-dark-2.png) |
| Light phone and separate light composer | [100%](../../qa/tg7-driver-controls/e7-light-1.png) | [200%](../../qa/tg7-driver-controls/e7-light-2.png) |

Each column shows two independent components. Chromium rendered the React
Native Web markup and styles exported from the screen fixtures, with Inter,
Ionicons and the sheet's NativeWind spacing and typography supplied by
the capture harness. Text sizes were scaled for the larger examples.
The suggestions scroll horizontally. The chat route still selects light.
These are component comparisons only. On a device, also check opening and
closing the sheet over each entry point, actual font scaling, TalkBack and
VoiceOver selection, keyboard motion and the last reachable suggestion.
