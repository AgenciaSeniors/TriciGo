# TG-104 (rest): one header, one side margin and the brand type on every screen

Jira: TG-104. Done before this plan: #1494 (avatar, switch, driver fonts) and #1519
(«+53», vehicle drawings, brand icons in «Buscar cerca»).

## Goal

Every screen of the rider app (`apps/client`) and the driver app (`apps/driver`) uses:

1. **One screen title** and **one section label**, both taken from the rider's home.
2. **One header**: a 44 pt back button with the title on the same 44 pt line.
3. **One side margin**: the home's 20 pt.
4. **One set of icon boxes**: outline icons in the brand orange on an orange tint.

## Decisions (taken from the rider home, `apps/client/app/(tabs)/index.tsx`)

| Piece | Value | Where it comes from |
|---|---|---|
| Screen title | Bricolage Grotesque 700, 24 pt, line 30, tracking −0.5, `ink.primary` | The home's wordmark font and tracking. 24 pt keeps the size of the old `h3` title, so the line height of the header does not jump. |
| Section label | JetBrains Mono 600, 10 pt, tracking 2, upper case, `ink.subtle`, 8 pt below | Verbatim «RECIENTES», «TU ÚLTIMO VIAJE» on the home. |
| Side margin | 20 pt | The home's `paddingHorizontal: 20`. |
| Back button | 44 pt circle, title vertically centred on it | Brief: 44 pt. It was a 40 pt circle in a 44 pt touch target. |
| Icon box | Orange tint (`rgba(255,77,0,.10)` light / `.15` dark) and an orange outline icon | `MenuRow`'s `primary` tone, which the profile already uses for its first row. Destructive rows keep red. |

The colours follow the theme: `cubanLight` / `cubanDark` from `@tricigo/theme`, read from
NativeWind's scheme like the existing `ScreenHeader`.

The fonts are loaded in both apps (rider `_layout.tsx`, driver `src/lib/appFonts.ts`).
The styles set `fontFamily` inline: NativeWind does not respect class order (CLAUDE.md
«Un Card no se tiñe por className»), and inline styles are what the screen tests read.

## Shared pieces (`@tricigo/theme` and `@tricigo/ui`)

1. `@tricigo/theme`: `layout.screenGutter = 20` (plus `SCREEN_GUTTER`), and the two text
   styles `screenTitleStyle` and `sectionLabelStyle` (font, size, line, tracking; colour
   is added by the components).
2. `@tricigo/ui/ScreenTitle` and `@tricigo/ui/SectionLabel`: the two text styles with
   the theme's ink.
3. `@tricigo/ui/ScreenHeader`: 44 pt back circle, a 44 pt title line, title in
   `ScreenTitle`. Subtitle under it.
4. `@tricigo/ui/ProfileScreenHeader`: becomes a thin wrapper of `ScreenHeader`, so the
   driver's profile screens, the fleet forms and the rider's screens share one header.
   The driver has no other shared header: its own back buttons move to `ScreenHeader`.
5. `@tricigo/ui/Screen`: `padded` uses `SCREEN_GUTTER` (20) instead of `px-4` (16).
6. `@tricigo/ui/MenuRow`: every non-destructive icon box is the orange one.

Each piece gets a test that fails first. The header and the margin are checked from the
inline styles (react-native-web ignores `className`).

## Guard

`apps/<app>/src/__tests__/screenGutter.test.ts` reads every file in `app/` and fails on a
horizontal padding (`px-N`, `paddingHorizontal: N`, `marginHorizontal: N`) that is not
the gutter, except files on an allowlist of screens left for later. An entry that no
longer finds anything fails, so the list only shrinks. Inner paddings (chips, buttons,
cards) are out of scope of the guard: it only looks at the screen's outer container,
which in practice means files listed as "left" keep their entry until moved.

Because separating "outer" from "inner" padding by text is unreliable, the guard starts
narrow: it checks that no screen in `app/` uses `<Screen padded={false}>` together with
its own outer `px-N` other than `px-5`, and that no file defines its own back button
(`arrow-back` / `chevron-back` icon) outside the allowlist.

## Order of commits (smallest risk first)

1. This plan.
2. Theme tokens + `ScreenTitle` + `SectionLabel` (new files, nothing uses them yet).
3. `ScreenHeader` 44 pt + title (changes 33 screens that already use it, rider and driver).
4. `ProfileScreenHeader` → `ScreenHeader` (15 driver screens, 3 fleet forms).
5. `Screen` gutter 20 (every `<Screen>` without `padded={false}`).
6. `MenuRow` orange icon boxes.
7. Screens with their own back button or their own margin, in small groups, skipping the
   files of open PRs (table below), then the guard with the allowlist.
8. Last, and only if the open PRs have landed: the rider home and the driver home.

## Screens

Columns: the current header, the horizontal paddings found in the file (16 = `<Screen>`'s
default `px-4`; values are every `px-N` / `paddingHorizontal` in the file, inner ones
included), the label styles found, and the open PRs that change the file (from
`open-pr-files.tsv`, 18/12 03:25). A screen with an open PR only gets the shared piece
swapped in, or is left for later.

| Screen | Header | Paddings | Labels | Open PRs |
|---|---|---|---|---|
| `client/app/(auth)/complete-profile.tsx` | none | 24 | sans label/caption | - |
| `client/app/(auth)/login.tsx` | none | 24, 16 | sans label/caption | - |
| `client/app/(auth)/verify-otp.tsx` | own back button | 24, 16 | - | - |
| `client/app/(auth)/verify-phone.tsx` | none | 24, 16 | sans label/caption | - |
| `client/app/(tabs)/index.tsx` | own back button | 16, 12, px-1, 8, 32, 20, 4, 18, 10, 3, 14 | mono, uppercase sans, sans label/caption | #1551 #1524 #1474 #1463 #1434 |
| `client/app/(tabs)/profile.tsx` | none | 16, 24 | mono, sans label/caption | - |
| `client/app/(tabs)/rides.tsx` | none | 16, 14, 10, 8 | mono, uppercase sans | #1551 #1463 |
| `client/app/(tabs)/wallet.tsx` | none | 16, 14, 10, 12 | mono, uppercase sans, sans label/caption | #1520 #1278 |
| `client/app/+not-found.tsx` | none | - | - | - |
| `client/app/app/client/profile/corporate.tsx` | none | - | - | - |
| `client/app/app/client/wallet.tsx` | none | - | - | - |
| `client/app/chat/[rideId].tsx` | ScreenHeader | 16, 32 | sans label/caption | - |
| `client/app/dev/proxy-test.tsx` | none | 10 | - | - |
| `client/app/driver-profile/[userId].tsx` | none | - | - | - |
| `client/app/gift/[code].tsx` | none | - | - | - |
| `client/app/notifications/index.tsx` | ScreenHeader | 16, 8, 12 | sans label/caption | - |
| `client/app/profile/about.tsx` | ScreenHeader | 16 | - | - |
| `client/app/profile/add-fleet-driver.tsx` | none | - | - | - |
| `client/app/profile/blocked-users.tsx` | ScreenHeader | 16 | sans label/caption | - |
| `client/app/profile/blog.tsx` | ScreenHeader | 16 | sans label/caption | - |
| `client/app/profile/corporate.tsx` | ScreenHeader | 16, 12 | sans label/caption | - |
| `client/app/profile/devices.tsx` | ScreenHeader | 16, 14 | - | - |
| `client/app/profile/edit-fleet.tsx` | none | - | - | - |
| `client/app/profile/edit.tsx` | ScreenHeader | 16 | - | - |
| `client/app/profile/fleet.tsx` | none | - | - | - |
| `client/app/profile/help.tsx` | ScreenHeader | 16, 12 | sans label/caption | - |
| `client/app/profile/privacy.tsx` | ScreenHeader | 20, 24, 16 | - | - |
| `client/app/profile/recurring-rides.tsx` | ScreenHeader | 16, 24, 12 | - | - |
| `client/app/profile/referral.tsx` | ScreenHeader | 16 | sans label/caption | - |
| `client/app/profile/ride-preferences.tsx` | ScreenHeader | 16, 12 | - | - |
| `client/app/profile/safety.tsx` | ScreenHeader | 16 | sans label/caption | - |
| `client/app/profile/saved-locations.tsx` | ScreenHeader | 16 | - | - |
| `client/app/profile/settings.tsx` | ScreenHeader | 16, 14, 4 | sans label/caption | - |
| `client/app/profile/terms.tsx` | ScreenHeader | 20, 24, 16 | - | - |
| `client/app/profile/ticket-detail.tsx` | ScreenHeader | 16, 20 | sans label/caption | - |
| `client/app/profile/trusted-contacts.tsx` | ScreenHeader | 16, 8 | sans label/caption | - |
| `client/app/promo/[code].tsx` | none | 16 | - | - |
| `client/app/refer/[code].tsx` | none | 16 | - | - |
| `client/app/ride/dispute/[rideId].tsx` | ScreenHeader | 16, 24 | sans label/caption | - |
| `client/app/ride/lost-item/[rideId].tsx` | ScreenHeader | 16, 24 | sans label/caption | - |
| `client/app/ride/share/[token].tsx` | none | 16 | - | - |
| `client/app/ride/[id].tsx` | ScreenHeader | 16 | sans label/caption | #1434 |
| `client/app/support.tsx` | ScreenHeader | 16 | uppercase sans, sans label/caption | - |
| `client/app/wallet/gift.tsx` | ScreenHeader | 16 | sans label/caption | - |
| `driver/app/(auth)/email-login.tsx` | own back link | 16, 8 | - | #1289 |
| `driver/app/(auth)/login.tsx` | none | 12, 24, 16 | uppercase sans, sans label/caption | #1289 |
| `driver/app/(auth)/verify-otp.tsx` | none | 16, 8 | - | - |
| `driver/app/(tabs)/earnings.tsx` | none | 16, 12 | uppercase sans | #1520 #1474 #1282 |
| `driver/app/(tabs)/index.tsx` | none | 14, 16, 12, 10, 20 | uppercase sans | #1551 #1539 #1474 #1463 #1289 #1282 |
| `driver/app/(tabs)/profile.tsx` | none | 16, 14, 20, 10, 24 | uppercase sans | #1551 #1520 #1463 #1289 |
| `driver/app/(tabs)/trips.tsx` | none | 16, 14, 10, 8 | uppercase sans | #1551 #1463 |
| `driver/app/(tabs)/wallet.tsx` | none | 16, 14, 10, 12 | mono, uppercase sans | #1520 |
| `driver/app/+not-found.tsx` | none | - | - | - |
| `driver/app/app/driver/profile/documents.tsx` | none | - | - | - |
| `driver/app/app/driver/wallet.tsx` | none | - | - | - |
| `driver/app/chat/[rideId].tsx` | own back button | 16, 32, 12 | sans label/caption | - |
| `driver/app/gift/[code].tsx` | none | - | - | - |
| `driver/app/notifications/index.tsx` | ScreenHeader | 16, 12, 8, px-1 | uppercase sans, sans label/caption | #1540 |
| `driver/app/onboarding/documents.tsx` | none | 16, 8 | sans label/caption | #1551 #1463 |
| `driver/app/onboarding/pending.tsx` | none | 16, 32 | sans label/caption | - |
| `driver/app/onboarding/personal-info.tsx` | none | 16, 20, 24 | sans label/caption | #1289 |
| `driver/app/onboarding/review.tsx` | none | 16, 12 | sans label/caption | #1551 #1463 #1289 |
| `driver/app/onboarding/vehicle-info.tsx` | none | 20, 14 | sans label/caption | #1551 #1463 |
| `driver/app/profile/about.tsx` | ProfileScreenHeader | 16 | - | - |
| `driver/app/profile/add-fleet-driver.tsx` | none | - | - | - |
| `driver/app/profile/add-vehicle.tsx` | ProfileScreenHeader | 16 | sans label/caption | #1551 #1525 |
| `driver/app/profile/blocked-users.tsx` | ScreenHeader | 16, 20 | - | - |
| `driver/app/profile/blog.tsx` | ProfileScreenHeader | 16 | sans label/caption | - |
| `driver/app/profile/cargo-settings.tsx` | ProfileScreenHeader | 16 | sans label/caption | #1551 #1463 |
| `driver/app/profile/corporate.tsx` | none | - | - | - |
| `driver/app/profile/devices.tsx` | ProfileScreenHeader | 16, 8, 12 | sans label/caption | - |
| `driver/app/profile/documents.tsx` | ProfileScreenHeader | 16, 12 | sans label/caption | - |
| `driver/app/profile/edit-fleet.tsx` | none | - | - | - |
| `driver/app/profile/edit-vehicle.tsx` | ProfileScreenHeader | 16 | sans label/caption | #1551 #1463 |
| `driver/app/profile/edit.tsx` | ProfileScreenHeader | 16, 12, 8, px-1 | sans label/caption | #1551 #1463 #1289 |
| `driver/app/profile/help.tsx` | ProfileScreenHeader | 16, 8, 12 | sans label/caption | - |
| `driver/app/profile/penalties.tsx` | ScreenHeader | 16, 20 | sans label/caption | - |
| `driver/app/profile/performance.tsx` | ScreenHeader | 16 | uppercase sans | - |
| `driver/app/profile/privacy.tsx` | ProfileScreenHeader | 16, 20, 24 | - | - |
| `driver/app/profile/referral.tsx` | ScreenHeader | 16 | sans label/caption | - |
| `driver/app/profile/reviews.tsx` | ScreenHeader | 16, 20, 8 | - | - |
| `driver/app/profile/safety.tsx` | ProfileScreenHeader | 16 | sans label/caption | - |
| `driver/app/profile/settings.tsx` | ProfileScreenHeader | 16 | sans label/caption | - |
| `driver/app/profile/terms.tsx` | ProfileScreenHeader | 16, 20, 24 | - | - |
| `driver/app/profile/ticket-detail.tsx` | own back button | 16, 20 | sans label/caption | - |
| `driver/app/profile/trusted-contacts.tsx` | ProfileScreenHeader | 16, 8 | sans label/caption | - |
| `driver/app/profile/vehicle.tsx` | none | - | - | #1463 |
| `driver/app/profile/vehicles.tsx` | ProfileScreenHeader | 16 | sans label/caption | - |
| `driver/app/refer/[code].tsx` | none | 16 | - | - |
| `driver/app/trip/dispute-respond/[disputeId].tsx` | own back link | 16, 24 | sans label/caption | - |
| `driver/app/trip/lost-item/[id].tsx` | ScreenHeader | 16 | sans label/caption | - |
| `driver/app/trip/[id].tsx` | own back link | 16, 12 | sans label/caption | #1474 |
| `driver/app/wallet/gift.tsx` | ScreenHeader | 16 | sans label/caption | - |
| `driver/app/wallet/recharge.tsx` | own back button | 16, 20 | sans label/caption | - |

## Status at the end of the first run (2026-12-18)

### Shared pieces, done
- `@tricigo/theme`: `SCREEN_GUTTER` / `layout.screenGutter` (20), `screenTitleText`, `sectionLabelText`.
- `@tricigo/ui`: `ScreenTitle`, `SectionLabel`, `IconTile` (new); `ScreenHeader` (44 pt circle,
  44 pt title line, brand title, `marginBottom` and `backLabel` props); `ProfileScreenHeader`
  (now `ScreenHeader`); `Screen` (`padded` = 20 pt inline); `MenuRow` (every box is the
  orange `IconTile`, destructive stays red).
- `@tricigo/screen-test/brand-layout`: `readSharedHeader`, `sectionLabels`,
  `recordClassNames` and `sideMargin` for screen tests.
- Guards: `apps/{client,driver}/src/__tests__/sharedHeader.test.ts` (no back button of a
  screen's own, with an allowlist that only shrinks).

Through the shared pieces, every screen that already used `ScreenHeader` (24 rider, 8 driver),
`ProfileScreenHeader` (15 driver, 3 fleet forms), `<Screen padded>` or `MenuRow` with
`iconBg` changed with them.

### Screens moved one by one
- Driver: `profile/ticket-detail`, `wallet/recharge`, `trip/dispute-respond/[disputeId]`
  (shared header); `profile/blocked-users`, `profile/reviews` (gutter, full-bleed page).
- Rider: `src/components/DriverProfileScreen` (shared header), `support` (section labels),
  `profile/ride-preferences` (gutter).

### Left
- Busy with open PRs (swap the shared piece only when they land): rider home
  `(tabs)/index.tsx` (#1551 #1524 #1474 #1463 #1434), driver home `(tabs)/index.tsx`
  (#1551 #1539 #1474 #1463 #1289 #1282), the booking sheet labels («AGREGAR PARADA»,
  «Método de pago», «Pasajeros», #1524), rider `(tabs)/rides|wallet`, driver
  `(tabs)/profile|trips|wallet|earnings`, driver `trip/[id]` (#1474), driver auth and
  onboarding screens (#1289 #1551 #1463), driver `profile/add-vehicle|edit-vehicle|edit|
  cargo-settings|vehicle`, driver `notifications` (#1540), rider `ride/[id]` (#1434).
- Not busy, not done yet: driver `chat/[rideId]` (avatar, presence and safety menu in its
  header), driver `profile/penalties` (padded `Screen` + `px-5`, 40 pt), rider
  `profile/ticket-detail` (`px-5` inside padded `Screen`), rider and driver
  `profile/privacy|terms` (unpadded, `px-4` header and `px-5` body), driver
  `profile/performance` (uppercase sans card labels, with a contrast test), rider
  `profile/safety` and driver `profile/safety` (their own coloured icon boxes, not
  `MenuRow`), driver `profile/settings` (`SettingsRow` boxes are already one colour,
  navy sunken with orange glyph: decide if they move to `IconTile`), rider auth screens
  (`verify-otp` «Volver» link), rider `ConfirmLocationScreen` (map overlay arrow).
- Margin guard: only the back-button guard is in. A guard for outer paddings needs the
  outer container told apart from inner ones; with `sideMargin` it can be done per screen
  in screen tests instead.

## After the Android run of 18/12 and decision D26 (2026-12-23)

Master (7eba0610) is merged in, and the five points of that run are done, each with a
screen test that failed first:

1. Notifications, both apps: common header height, 20 pt gutter. "Mark all read" moved to
   the end of the filter row, since it no longer fitted beside the title at 320 dp. The
   driver's header is `onLight`: its page is fixed light.
2. Driver: the cream page runs to the edges on 15 profile screens, the gift screen, the
   fleet panel and every failed-read page (`padded={false}`, the gutter inside the page).
   Guard: `apps/driver/src/__tests__/creamPage.test.ts`.
3. Driver Perfil tab: one gutter, the shared title, no cut label.
4. Driver «Mi desempeño»: common header height in its five states.
5. D26: one icon box (`IconTile`) in `MenuRow` and in the rider's `ProfileRow`; green, amber
   and red stay because they say something, any other tone is the brand orange. The rider's
   Perfil has the shared title, the 20 pt gutter and 14 pt on top.
6. Driver Ganancias and Viajes tabs, added after that list: one gutter, 14 pt on top and no
   white strip in every state, and the shared title on Viajes (Ganancias draws none). The
   first width of the Ganancias chart follows the gutter. The guard has no exceptions left.

This closes, from the list above: driver `(tabs)/profile` margins and title, driver
`(tabs)/earnings` and `(tabs)/trips` margins and the title of `(tabs)/trips`, driver
`notifications`, `profile/penalties` margins and `profile/performance` margins.

Still left, besides the list above:
- Driver Perfil tab, `SettingsRow` and both Safety screens: icon boxes of their own.
- Rider Settings: its hex tints keep green on the payment method and amber on notifications,
  which say nothing. Move its rows to `iconBg` once #2025 lands.
- The two fleet forms and the legal pages: `px-4` / `px-5` (14 and 17.5 pt).

## After master 8e95f4c2a (2026-12-24)

Master changed the same pages while this branch was open. No second header came with it, so
`ScreenHeader` is still the only one, and master's way was kept where it did the same work:

- #2096 paints the driver's pages with `<Screen bg="cuban">` (guard `pageBackground.test.ts`)
  and left them `padded`. Both rules hold now: `bg="cuban"` and `padded={false}`, with the 20 pt
  gutter inside the page.
- #2036 rewrote driver About, Blog and the legal pages with the paper on the `Screen` and one 20 pt
  margin. That layout stays; its numbers are the tokens now. This closes the legal pages of the
  driver in the list above.
- #2058 gave the rider's inbox and support ticket the same margin and top space. Its layout stays
  ("mark all read" beside the filters, wrapping below them), with the tokens. This closes the
  rider's `profile/ticket-detail`.
- #2034 draws the driver's inbox skeleton and notices inside the list. They follow the gutter.

## Seen on Android (2026-12-26)

46 screens measured. The ones that had a margin of their own now follow the rest: the rider's chat (34 pt),
Terms and Privacy (14 pt), Cuenta Corporativa (no top space) and the two fleet forms (14 pt).
`headerGutter.test.ts` (packages/utils) fails when the view around the header brings a side margin.
At 200 % text on a narrow phone a settings row shows its value below the label, and the driver's
"mark all read" keeps 12 pt from the filters.
