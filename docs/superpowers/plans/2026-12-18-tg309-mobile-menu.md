# TG-309 · Dismiss the mobile menu and follow the current route

[Web QA, item 1](https://edua56621636.atlassian.net/browse/TG-14?focusedCommentId=12599) · [Bug](https://edua56621636.atlassian.net/browse/TG-309) · baseline `efedcd29`.

## Reproduction

In a 360 × 640 viewport, load `/moto` without a session. Focus the collapsed menu button, press Enter, press Tab three times to reach Moto, then press Escape. The menu remains expanded and the focus outline stays on Moto. The close button works.

With the same header mounted, change the pathname to `/auto`. The menu stays open and Moto stays highlighted even after manually closing and reopening it. A full reload highlights Auto correctly. A real integration check should use the Next link under “Otros servicios de TriciGo” on a service page and browser Back and Forward. Ordinary header anchors can cause a full page load, which masks the stale state.

| After Escape | Same instance on /auto | Reloaded on /auto |
| --- | --- | --- |
| ![Focus stays on Moto](tg309/escape-es-light-360.png) | ![Moto is still highlighted on the Auto route](tg309/route-es-light-360.png) | ![Auto highlighted after reloading](tg309/reload-es-light-360.png) |

Local Chromium 156.0.8078.79 rendered the real WebHeader, CSS, Montserrat and translations. The probe replaced the image loader, theme subscription, feature flag and session with local fixtures. A history update and React rerender supplied the next pathname. The line below the header displays the simulated route. These screenshots illustrate an isolated component. The deployed router, physical devices and assistive technologies remain untested.

All 12 runs (360 and 640 px wide, 640 px high, light and dark, Spanish, English and Portuguese) failed three expectations each. Escape should collapse and return focus, a route change should dismiss the open menu, and reopening should highlight Auto. The corresponding 36 controls passed for initial selection, selection after reload and explicit close. The existing 11 header tests passed.

## Cause and boundaries

The root layout keeps WebHeader mounted. In `apps/web/src/app/web-header.tsx`, the login link reads the live `usePathname()`, but the active marker reads a second value copied from `window.location.pathname` only on mount. The disclosure state changes only on the button click. There is no Escape handler.

The header also reads the session, signs out locally, reads a recharge flag and subscribes to notifications. This puts the proposed fix in **access**. Preserve the auth effects, notification subscriptions, logout scope, link sets, feature flags and theme. No change to account data, API services, styles, translations or service pages is planned.

## Implementation after plan approval

1. In `apps/web/src/screens/__tests__/webHeader.screen.test.tsx`, supply a mutable pathname in the Next mock. Reproduce each failure on the same mounted instance before changing the header. Test a route update separately from Escape.
2. In `web-header.tsx`, add a ref on the disclosure button. Handle bubbling Escape within the header only when the disclosure is expanded and the event is unhandled. Collapse it and focus its button. Keep Tab and Shift+Tab navigation native. Do not install a document-wide listener.
3. Use the live pathname for link selection. Match an exact path or a child segment, preserving the special unhighlighted wallet shortcut. Inspect hydration with rewrites. If needed, keep the initial marker neutral until mounted and then derive it from the hook. Close the open menu when the pathname changes without focusing the old header or intercepting links.
4. Test Escape from both button and link, repeated Escape, reopening, keyboard activation, the same-path rerender, Back and Forward, a nested route and a nonmatching prefix. Check signed-out and synthetic signed-in states. Preserve login visibility and ensure no new session reads, sign-outs or notification subscriptions on a pathname change.
5. Rerun the browser matrix with a real Next router. Verify Android Chrome at 360 px and iPhone Safari, including hardware keyboard and screen reader. Check desktop links at 1366 px and when resizing. Record results and request the access review and independent code review on the implementation commit.

## Verification commands for the reviewer

Run from the repository root with workspace dependencies installed.

```sh
grep -nE 'currentPath|pathname|setMenuOpen|aria-expanded|onKeyDown' apps/web/src/app/web-header.tsx
grep -nE 'WebHeader|ServiceLanding|<Link' apps/web/src/app/layout.tsx apps/web/src/app/{moto,auto}/page.tsx apps/web/src/components/ServiceLanding.tsx
printf '%s\n' apps/web/src/app/web-header.tsx apps/web/src/screens/__tests__/webHeader.screen.test.tsx packages/api/src/client.ts packages/api/src/services/notification.service.ts packages/api/src/hooks/useFeatureFlag.ts | node scripts/review-areas.mjs --stdin
(cd apps/web && ../../node_modules/.bin/vitest run webHeader)
```

## Plan review

Work ID `tg309-mobile-menu-plan`. Pending independent access plan review. The cross-review runner is unavailable on the author's machine. No verdict or implementation is recorded.
