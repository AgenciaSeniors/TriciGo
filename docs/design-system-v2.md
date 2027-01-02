# Design system v2: what the two apps draw today

The rider app (`apps/client`) and the driver app (`apps/driver`), as they are in the code on 2027-01-02 (TG-7). It
says what is there, not what should be. The values live in `packages/theme` and the pieces in `packages/ui`: when this
page and the code disagree, the code is right and this page needs a fix. The incidents behind each rule are in
`docs/claude/pantallas-y-diseno.md`.

**One thing to know first:** in both apps NativeWind counts **14 pt per rem**, not 16. `p-4` is 14 pt and `text-base` is
14 pt. A size that has to be exact goes in `style`, with the token.

## Type

| What | Face | Size / line (pt) |
| --- | --- | --- |
| Body, `<Text>` | the phone's own: Roboto on Android, San Francisco on iPhone | `body` 14/21, `bodySmall` and `label` 12.25/17.5, `caption` 10.5/14, `badge` 11 |
| Headings, `<Text>` | the phone's own | `h1` 31.5/35, `h2` and `stat` 26/31.5, `h3` and `metric` 21/28, `h4` 17.5/24.5 |
| Screen title, `ScreenTitle` | Bricolage Grotesque bold | 24/30, tracking −0.5 |
| Section label, `SectionLabel` | JetBrains Mono semibold, capitals | 10/14, tracking 2 |
| Figures and details of the home | Bricolage Grotesque, JetBrains Mono | set in each style |
| The accent of a phrase, `DisplayHeading` | Instrument Serif italic | |

- `<Text>` names no family, so most of what a person reads is the font of the phone.
- Both apps load Bricolage Grotesque, JetBrains Mono and Instrument Serif. The rider also loads Montserrat and the
  driver Inter: a few titles and figures use them by their exact name (`Montserrat_700Bold`, `Inter_800ExtraBold`).
- The name of a family alone is not the same on the two phones. `'Inter'` (the driver's home, chat and `driverText`) and
  `'Montserrat'` (the rider's tab bar) draw that face on iPhone and Roboto on Android. On Android, a face asked for by its
  exact name with `fontWeight` 700 or more is Roboto bold too: `driverText.hero`, the amount of an offer.
- The names are in `packages/theme/src/typography.ts`. A name that is not loaded shows the phone's font with no error;
  `appFonts.test.ts` of each app looks for those.
- Text grows with the phone's setting up to 2×; the screen title up to 1.6×, or 1.35× next to the back button under 360 dp.

## Spacing and layout

- Grid of 4: `spacing` goes from 0 to 96.
- Side margin of a screen: `SCREEN_GUTTER`, **20 pt**. `<Screen padded>` sets it.
- Top of the header: `SCREEN_HEADER_TOP`, 14 pt under the safe area.
- Touch target: 48 pt (`TOUCH_TARGET_MIN`), 8 pt apart. The back button is 44 pt.

## Radii and shadows

- `borderRadius` and the classes agree: `sm` 4, `md` 8, `lg` 12, `xl` 16, `2xl` 24, `full`; `rounded-3xl` is 32.
- The driver names them by use in `driverRadius`: tap 4, input 10, card 12, sheet 16, hero 20, pill.
- `shadows` sm, md, lg and xl: black at 5, 10, 15 and 20 %, elevation 1, 3, 6 and 10. The driver has `driverShadow`: flat,
  card, lifted, hero and glow; the glow is only for the main action.
- In dark, a card is told apart by its border and its navy, not by its shadow.

## Colour

Palette `cubanLight` and `cubanDark`; the same values are the classes `cuban-*` and `cuban-dark-*`.

| Role | Light | Dark |
| --- | --- | --- |
| Page, `bg.paper` | `#FFFBF5` | `#0A0E1A` |
| Card, `bg.elev1` | `#FFFFFF` | `#11172A` |
| On a card, `bg.elev2` | `#F4EEE2` | `#18203A` |
| Text, `ink.primary` / `secondary` / `subtle` | `#1A1414` / `#5C534D` / `#716760` | `#F4F0EA` / `#B7C4CF` / `#8A9BAA` |
| Brand, `accent.orange` | `#FF4D00` | `#FF4D00` |
| Orange as text, `colors.link` | `#BF3800` | `#FF7A3D` |
| Amber as text, `accent.warmText` | `#8A5200` | `#FFB547` |
| Loading bars, `colors.skeleton` | `#CFC7B9` | `#33405F` |

- **On the brand orange the text is dark** (`#111111`, 5.68:1). White is 3.33:1.
- Text reaches 4.5:1 on the surface it is drawn on, in both themes; an icon or the edge of a control, 3:1.
- `accent.warm` and `accent.dusk` are for dots, fills and dividers, never for text.
- The driver has a second pair, `midnightEmber.screen` (slate on `#F8FAFC`) and `midnightEmber.map` (navy), for the home,
  the offer and the trip.

**Status.** Always with an icon or a word, never the colour alone.

| | Background | Mark | Text on the background |
| --- | --- | --- | --- |
| Success | `#D1FAE5` | `#10B981` | `#065F46` |
| Warning | `#FEF3C7` | `#F59E0B` | `#92400E` |
| Error | `#FEE2E2` | `#EF4444` | `#991B1B`; in dark `#FCA5A5` |
| Information | `#DBEAFE` | `#3B82F6` | `#1E40AF` |

On the driver's dark panels success is `#22C55E` (`midnightEmber.state`).

## Pieces

- **Header, `ScreenHeader`:** a 44 pt circle to go back, the title beside it 52 pt in, and 24 pt under it. `light` for a
  fixed dark page, `onLight` for a fixed light one.
- **Card:** `elevated`, `outlined`, `filled` and `surface`, all with radius 24 and, in dark, on `elev1`. Padding 10.5, 14
  or 21 pt. `theme="light"` stays white. **A card with its own colour is a `TintedCard`**: a background in the
  `className` of a `Card` can lose to the card's. `cardTints.test.ts` of each app checks it. Four cards of the rider
  are peach in light and the usual navy in dark, and are in its list.
- **Button:** `primary` orange with dark text, `secondary` ink, `outline`, `ghost` and `danger` (`#DC2626` with white).
  Heights of 40, 48 and 56 pt with radius 12, 16 and 24. Disabled is an opaque grey, or navy in dark, never
  a faded orange, and `disabledReason` says what is missing.
- **Icons:** Ionicons, the `-outline` ones, mostly of 16 to 22 pt. In a menu row they go in `IconTile`, 38 pt with an orange
  tint; green, amber and red only when they mean something.
- **Loading:** `Skeleton` with the shape of the page that comes, between 85 and 100 % of opacity.
- **A link that opens a screen:** `LinkLanding` in each app, the page of the theme with a spinner.

## Motion

One level for each phone: `full`, `simple` or `basic`. In `basic`, for weak phones, old Androids and
"reduce motion", things only fade.

| | Full | Simple |
| --- | --- | --- |
| Press | scale 0.97, 90 ms in, 140 out | 0.98, 80 and 120 |
| Something comes in | 220 ms, 12 pt | 160 ms, 8 pt |
| It worked | 260 ms | 180 ms |

Everything that moves goes through `Motion` of `@tricigo/ui/motion`, and only position, scale and opacity move. What gives
information (a search that goes on, the time left of an offer) keeps moving.

## Dark theme

- **Rider:** light, dark or the phone's. Dark surfaces are navy, never grey.
- **Driver:** always light. The login, the sign-up, the map, the offer and the trip are dark by design, whatever the phone
  says; only the map changes with it. A link (`LinkLanding`) shows the page it opens.

## What keeps it this way

| Test | What fails |
| --- | --- |
| `fixedColours` | one more colour written by hand, in either app or in `packages/ui` |
| `appFonts` (each app) | a face the app does not load |
| `cardTints` (each app) | a card whose colour is not the one that shows |
| `textTokenContrast`, `lowContrastGreysGuard` | a grey that does not reach 4.5:1 |
| `darkGreys` (rider) | a grey surface in dark |
| `sharedHeader` (each app) | a header of its own |
| `motionGuard` | something that moves without `Motion` |
