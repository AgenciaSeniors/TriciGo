# TG-7: Rider About spacing and brand

## Scope and acceptance

D26 calls for a single 20 pt gutter, 14 pt above the header and Bricolage
Bold at 24 pt. The rider About screen uses Screen's px-4, a pt-4 wrapper
and Montserrat for the product name. Use one explicit inset on Screen's
scrolling content and the Bricolage font already registered by the rider app.
Keep the title row in the shared ScreenHeader. Its typography belongs to
TG-104 (#1609). Avoid a second gutter when that change lands.

Only change apps/client/app/profile/about.tsx and add a focused screen test.
Keep the logo, build version, paper, legal destinations, back button and
scroll-owned bottom inset. No shared component, dependency or API changes.
Check the theme, top, sides and bottom independently. A desktop rendering
does not establish device font metrics.

## Verification commands for the reviewer

From apps/client run the following.

- `pnpm exec vitest run src/screens/__tests__/riderAbout.screen.test.tsx src/screens/__tests__/profilePromises.screen.test.tsx`
- `pnpm exec tsc --noEmit`
- `pnpm exec eslint app/profile/about.tsx src/screens/__tests__/riderAbout.screen.test.tsx --config ../../tools/lint-rules.config.mjs`

Repeat the layout test with the shared UI and theme changes from #1609
in a disposable copy. Verify the final diff with the repository PR gate.

## Evidence

On `757db753eb238a9b4182af479222f184b8bc2e11`, six new cases failed:
four for missing explicit page insets and two for the product name typeface.
NativeWind classes are not applied in jsdom. The zeros there are not a
measurement of the old device margin. With the change all nine cases
passed across both files, as did client types and scoped lint.

In a separate checkout I repeated all nine checks with the changed UI and
theme files from #1609 at `4e4dc46e1bb44798884ea8ffd6429c31a0219360`.
All passed. Its MenuRow patch does not apply cleanly to this base, so I
used the exact file from that commit in the test copy. The rider page
uses ProfileRow. This check does not establish that #1609 can be merged.

On a 360 × 800 dp Android 15 emulator, I opened the screen in an offline
Expo Router stack. In both themes the back control starts at x=40 px
and y=76 px after a 48 px status bar, at 2 px per dp. At 200% font
scale the title wraps, and after scrolling the last legal row spans
x=40 to 680 px and ends at y=1512 of 1600 px. The back control returned
to the test home. The test used the real app icon and Bricolage Bold,
a system-following theme fixture and no user account or remote services.
