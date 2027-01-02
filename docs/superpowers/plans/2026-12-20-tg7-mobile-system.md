# Mobile design system v2 · TG-7

## Scope and acceptance

Create an offline HTML reference before changing any application. Compare
the two apps at 360 dp, then at 320 and 390. Model D26 with the loaded
font families, spacing, controls and accessible color pairs. Show success,
a pending response and a failed read. All data is fictional. No product
edits, new packages, remote resources or changes to the header PR.

The main risks are enlarged text obscuring navigation, stale success,
silent font fallback and grey text on elevated dark cards. Verify three
states and both themes at 100%, 150% and 200%. Measure text against its
rendered background and check clipping, missing fonts and overflow.
One CSS pixel approximates one dp. Verify Android and iOS independently.

## Source of truth

- TG-104 D26 (Jira comment 13324) sets the shared 24/30 Bricolage 700
  heading, 44 back control, 20 side gutters and 14 before the header.
  The heading can wrap. Keep one owner of the safe area. PR #1609 is a
  candidate, not a shipped baseline.
- Use packages/theme/src/colors.ts, midnight-ember.ts and spacing.ts.
  The rider uses Cuban Modern paper, elev1 and primary/secondary ink.
  The driver uses Midnight Ember screen surfaces in light mode and
  deep navy surfaces with warm ink in dark mode. Map overlays are separate.
- Check apps/client/app/_layout.tsx and apps/driver/src/lib/appFonts.ts.
  Use Montserrat for rider body text and Inter for driver body text.
  Bricolage and JetBrains Mono have separate display and data roles.
- Reuse the semantic pairs in colors.ts. Keep status in words and shape.
  Pair brand orange with near-black. Prefer secondary ink where subtle
  ink would fail AA on dark cards.
- The reference compares components. On migration check resolved styles.
  Wrap Pressable when a style callback discards layout. Inspect tinted
  Card backgrounds after NativeWind resolves competing utilities. Run
  existing contrast and card tint tests before changing UI.

## Verification commands for the reviewer

Open [the offline comparison](../../mockups/mobile-system-v2.html) from a
checkout with the workspace dependencies installed. The specimen uses
the existing wordmark and four local font files. Select a size, reverse
the themes, enlarge the text, and expand the detail using the keyboard.
Select a failed or pending read and check that no route or time remains.

```sh
node --test scripts/qa/mobile-system-v2.test.mjs
```

Use CHROMIUM_EXECUTABLE_PATH for a system Chromium installation. The test
embeds only local assets and opens no network connection. It checks
3 widths × 3 sizes × 2 theme orders × 3 states × 2 apps = 108 specimens,
with details expanded. An initial reading sample rendered at 14 instead
of the labeled 16. The size assertion failed, then passed at 16, 24 and
32. The minimum measured text contrast across the cards was 5.67:1
or better. The test also checks the wordmark, all four fonts, the
header geometry, clipping, and Enter and Space behavior.

## Implementation handoff

The rider card uses radius 16 and the two layers of cubanLight.shadow.card
in light mode. The driver card uses driverRadius.card (12) and the short
card shadow. Keep the 4 dp spacing grid with 8 below each small label, 12
between header items, 16 inside cards, 20 at the edges and 24 between
sections. Absolute line heights for the title and body are 30 and 23.
Use a minimum of 48 for the primary action, allowing growth for wrapping.
Success, waiting and failure pair their light background with the dark
foreground from the same semantic family and always include a label.

Do not copy CSS into React Native. Check both themes on 360 dp Android
and an iPhone at default and enlarged text. Verify the actual safe area,
back target, focus, accessibility labels and installed font faces. Attach
before and after captures to each implementation change. The illustrated
route is fictional. It does not prescribe any change to the mapping API.
