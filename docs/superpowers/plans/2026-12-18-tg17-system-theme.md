# TG-17 — Dark system preference without the head script

The head script already resolves the system choice before hydration (TG-125).
With scripting off the browser uses the CSS fallback instead. The root fallback
sets the palette but omits shadows and primary tints. Several surfaces still
select dark colors only when the script has set the theme attribute.

1. Compare the public home page in a local production build at 360 and 1366 px
   with light and dark system settings, an opposite saved preference, and
   scripting disabled. Keep the existing scripted appearance as the reference.
2. Exercise the actual global stylesheet with the existing cascade test helper.
   Check the public store buttons and corporate tile, ride badges, booking
   controls, wallet row and map popup, plus the dark root palette. Explicit
   light mode on a dark system must still take precedence.
3. Restore fallback parity in globals.css. Keep the header script, CSP, track
   stylesheet and application services unchanged. Test before and after, then
   rerun the web suite, type check, lint, translation check and production build.
4. Capture the home page again, measure the compiled colors and repeat the
   local browser smoke with synthetic API responses. Distinguish isolated style
   checks from signed-in navigation and device checks.

## Fallback evidence

The token comparison and both cascade checks failed first. All 61 focused
checks and all 1,321 web tests then passed. Chromium compared the local
production home page with the inline theme script alone and with scripting
disabled. Saved preferences opposed the system setting. The 12 combinations
now agree within each theme. See [home page crops](../../qa/tg17/fallback/README.md).

Additional elements inserted into the loaded stylesheet showed the 360 px
booking bar switching from white to the same dark card surface as with the
script. The wallet row already used the right surface. No signed-in flows
were exercised. Seven browser smoke routes passed with local data. The blog
and its first article require server data.

## Follow-up — Ride status text contrast

In isolated ride-card samples with the compiled global styles, the 11 px
completed badge measured 2.12:1 in light mode and the canceled badge measured
3.39:1 in light and 4.03:1 in dark mode. Test the text against each translucent
fill composited over the ride card, including the disputed badge as a control.
Change only the foreground colors below 4.5:1. Check the compiled output at
both widths and repeat the test suite. No trip logic or status mapping changes.

### Badge and final build evidence

Four of the nine contrast cases failed on the previous colors. The five
passing controls included the three disputed variants. All nine now pass.
The lowest measured ratio was 5.48:1. See the [sample comparisons](../../qa/tg17/fallback/README.md#ride-history-status-text).

- `pnpm --filter @tricigo/web exec vitest run --maxWorkers=2` passed all 1,330
  tests in 118 files. Types and translation checks passed. Lint found no
  errors and 19 existing warnings.
- The production build generated 105 pages. All seven previously described
  local smoke routes passed again. No blog data was available.
- At both widths the home page store buttons and corporate tile now produced
  byte-identical crops with automatic selection and scripting off for both
  themes. These are browser checks of the local build, not physical devices.
