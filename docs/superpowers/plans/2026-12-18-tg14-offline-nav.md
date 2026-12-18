# TG-14 · Keep home navigation usable during a network loss

## Scope and hypothesis

The web's offline status and sticky header both start at the top edge.
The status has a higher stacking order and may intercept pointer input.
Check the signed-out home page on desktop and phone widths. Use a synthetic
session for additional coverage. Do not contact a live service.

Only the root layout's placement of the warning and header, the warning
itself, and regression coverage are in scope. Keep the header, shared CSS,
theme logic, authentication, active trip, other banners and translations
unchanged. The affected paths have no review area. The nested header and
providers use session and notification services and are read-only here.

## Steps

1. Measure the warning and actual header controls at normal and scrolled
   positions. Use hit testing and a pointer action during the outage.
   Check keyboard focus, repeated loss and recovery. Verify the failure
   against the base using a local browser with fake service responses.
2. If reproduced, let the warning take its natural height and keep the
   navigation and its warning together during scrolling. Do not reserve
   blank space while online. Preserve the live announcement and existing
   network event handling.
3. Repeat the browser cases, including small windows, theme changes and
   recovery. Exercise related web tests, lint, types and translation parity.
   Keep actual device and integrated site checks distinct from the fixture.

## TG-293 reproduction and verification

On `5e2bf3d3`, the warning and the navigation both began at y = 0. The
warning covered 32 px of the navigation. Clicking a quarter of the way
down the theme button hit the warning instead. A center-only pointer test
would have missed the defect.

The warning and header now share one sticky grid. Its first row follows
the warning's natural height when present. The second row lets the open
menu shrink within the available viewport. Online the header is the
only item and begins at the top.

For an integrated retest use the [local web instructions](../../qa/web-desktop.md)
and a signed-out Chromium profile. In the repository root run

```sh
pnpm exec playwright test scripts/qa/web-offline-nav.test.mjs --browser=chromium --workers=1
```

The local regression exercise used Chromium 156 on Linux with a loopback
React fixture. It rendered the body from the actual web layout with the
real warning, header, theme code, Montserrat, global CSS and dictionaries.
The Home body was a scrollable placeholder. Next.js helpers, providers,
session and notification APIs were replaced locally. Other banners were
absent. The default offline message and its live region stayed unchanged.
The network went offline through the browser context after loading Home.

| Regression case | Base | Change |
| --- | --- | --- |
| Theme button during two losses, 360 × 780 | Blocked | Works |
| Theme button during two losses, 1366 × 780 | Blocked | Works |
| Last menu link focused while losing connectivity, 320 × 400 | Reachable | Reachable |

| Chromium crop | Before | After |
| --- | --- | --- |
| 360 px | [Covered controls](../../qa/tg14/offline-nav/before-360.png) | [Visible controls](../../qa/tg14/offline-nav/after-360.png) |
| 1366 px | [Covered controls](../../qa/tg14/offline-nav/before-1366.png) | [Visible controls](../../qa/tg14/offline-nav/after-1366.png) |

### Additional local coverage

For each of the three sizes above, repeat in Spanish, English and
Portuguese with light and dark themes and a signed-out or synthetic
signed-in session. Run at the top and after scrolling down 450 px.
Use `elementFromPoint` on the upper quarter of the visible theme button
(or the menu button when the theme button is hidden).

- All 72 probes hit the warning before. All 72 reached the intended
  control after. Focus, horizontal bounds and header recovery passed.
- At the two mobile widths, the last menu link stayed reachable in all
  48 checks. Focusing it and closing the menu can also change the page's
  scroll offset on both builds.
- With the menu left closed, a separate run at all three widths checked
  the reading position. At the page top the body moved down by the
  32 px warning height and returned on recovery. After scrolling, the
  body stayed at y = -381 through loss and recovery. Chromium adjusted
  scrollY from 450 to 482 and back to 450.
- Related web tests passed (26), as did focused lint, web type checking
  and translation parity. Full Next.js integration, demo mode, other
  banners and physical devices were outside this local exercise.
