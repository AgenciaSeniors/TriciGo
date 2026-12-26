# TG-389 · Keep the driver wordmark clear of the language switcher

## Goal and scope

Keep the complete wordmark, language button, optional bell and availability
state legible on the driver home screen at 360 dp. Preserve accessibility
announcements from TG-406. Limit the proposed change to FloatingHeader and
its styles in `apps/driver/app/(tabs)/index.tsx`, plus driver screen tests.

## Reproduction plan

Measure the fixed widths in the header, including both language icons, and
estimate text widths from the installed Inter fonts. Compare 320, 360, 390
and 430 dp with and without the bell, online, off shift and reconnecting.
Repeat with the TG-406 branch in a disposable copy. Use the driver home
screen test harness to check the visible state and reconnecting controls.
These checks supplement the Android emulator observation in Jira.

## Findings on 757db753

The issue reports Android 14 at 360 × 800. In a synthetic Spanish home
screen with a reachable network and availability off, the actions are ES,
the optional bell and “Fuera de línea”. The actions do not shrink. The
wordmark card can shrink to zero even though its image is 76 dp wide.

At 360 dp the container leaves 328 dp after two 16 dp insets. The fixed
part of the language control is 59 dp (15 and 12 dp icons, two 4 dp gaps,
11 dp padding and 1 dp border per side). The bell is 44 dp and the two
gaps use another 20 dp. The status pill needs 42 dp before its text (10 dp
dot, 6 dp gap, 12 dp padding and 1 dp border per side). This leaves 163 dp
for the language text, status text and wordmark card together.

The image starts at 15 dp inside the card and ends at 91 dp. The complete
card including right padding, divider and “Conductor” needs about 174.6 dp.
A width estimate with Inter Bold 12 for ES and Inter SemiBold 13 for the
status gives 15.1 and 87.7 dp respectively. The remaining card is about
60.1 dp wide before rounding, leaving the last 31 dp of the image under
the next control. Hiding the subtitle alone cannot solve that deficit.

| Spanish state, normal text | 320 dp | 360 dp | 390 dp | 430 dp |
| --- | ---: | ---: | ---: | ---: |
| Off shift with bell | 20.1 | 60.1 | 90.1 | 130.1 |
| Off shift without bell | 74.1 | 114.1 | 144.1 | 184.1 |
| Online with bell | 58.7 | 98.7 | 128.7 | 168.7 |
| Reconnecting with bell | 103.9 | 143.9 | 173.9 | 213.9 |

Values are available widths for the card. Reconnecting already uses a
20 dp icon. At 360 dp with the bell and normal text, English and Portuguese
leave about 104.6 and 105.2 dp off shift. At 150% text in Spanish the
estimate falls to 8.7 dp and at 200% the actions alone exceed the row.

The temporary screen probe checked the labels, optional bell and shrink
rules. At 360 dp the estimated image clearance check failed with the bell
and passed without it, both on master and after applying the driver and UI
patches of #1892 (`c4ada3df`). Existing noSignalNotices checks passed
15/15 on master and 21/21 with those patches. jsdom does not measure
native layout. The estimates use text advances from the installed Inter
files at 100 times the requested size, divided by 100. Font fallback and
rounding on a device can change these numbers.

## Proposed changes after review

Use the new Cuban Modern driver design for all proposed layouts. Follow
the migrated `StatusPill` in `apps/driver/src/components/HomeBottomSheet.tsx`
for the availability typography and semantic state treatment. Reuse its
`cubanLight` and `cubanDark` tokens in the header. The measurements above
describe the failing screen only. Check both themes over the map.

1. Add coverage for an off-shift driver with the bell enabled and a reachable
   network. Exercise both header instances, the bell flag, changes in text
   scale, language and orientation. Preserve the disconnected icon case.
2. Reserve space for the complete wordmark before placing actions. Keep the
   existing row when it fits. When it does not, place the availability label
   on a separate line without reducing font scale or removing its text. Keep
   the language and bell controls reachable. At the narrowest widths allow
   a further wrap if the full brand and those two controls cannot coexist.
3. Verify the resulting height against safe-area padding, the notification
   badge, open language menu, map toggles and overlay on both home branches.
   Keep the status accessible to the screen reader, including TG-406's
   reconnecting, online and off-shift labels and announcements. Coordinate
   with #1892 before implementation. Leave trip, availability logic,
   notifications, shared palettes, native modules and backend services unchanged.

## Acceptance and risks

Record actual element bounds on Android and iPhone for 320, 360, 390 and
430 dp where supported. Check Spanish, English and Portuguese at 100%,
150% and 200%, with the bell hidden and present. The wordmark, subtitle
and controls must stay visible and separate. Open the language menu and
bell and test network loss and recovery. Check that a taller header does
not cover map controls. Verify TalkBack and VoiceOver. Repeat driver screen
tests, lint and type checks. Device retest remains pending.

## Verification commands for the reviewer

```sh
rg -n 'FloatingHeader|logoCard:|headerActions:|statusPill:|statusDot:|statusPillText:' 'apps/driver/app/(tabs)/index.tsx'
rg -n 'triggerPill:|gap:|paddingHorizontal:|size=|width: 44' apps/driver/src/components/{LanguageSwitcher,NotificationBell}.tsx
(cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 noSignalNotices.screen)
```

## Plan review

`tg-389-offline-header-plan` is pending. The route maps to dispatch,
access and money. The imported native overlay stays unchanged. The
opposite-model runner is unavailable. No verdict or implementation
is included.
