# TG-17 · Keep the visible notification count in the desktop link name

Pending independent access plan review. This finding concerns point 5, separate from the list states in #2001 and the navigation migration in #1978.

## Reproduction and effect

At `757db753`, the signed-in desktop link in `apps/web/src/app/web-header.tsx` sets `aria-label={l.label}` (line 323). This overrides the text from NotificationBadge. The phone menu derives its name from the contents. A person using the accessibility tree on desktop cannot tell whether the badge is present from the link name.

Offline Chromium with the real header, styles and translations, synthetic auth and notification events, a pathname adapter and local images. We read the visible link and its computed name with Chromium Accessibility.getPartialAXTree. The header was byte-identical to master. No real account or network calls.

| Unread | Visible badge | Desktop name at 1366px | Open menu name at 360px |
| --- | --- | --- | --- |
| 0 | none | Notificaciones | Notificaciones |
| 1 | 1 | Notificaciones | Notificaciones 1 |
| 9 | 9 | Notificaciones | Notificaciones 9 |
| 10 or 12 | 9+ | Notificaciones | Notificaciones 9+ |

All 12 positive desktop cases in Spanish, English and Portuguese omitted the badge. All 15 mobile cases and three desktop zero cases matched. At 12 unread, axe-core 4.14.1 also flagged label-content-name-mismatch on desktop at 1024 and 1366px in both themes and all three languages. The current test checks placement only.

## Proposed change after approval

1. Extend `apps/web/src/screens/__tests__/webHeader.screen.test.tsx` using its fake backend. First fail on the desktop name with one and twelve unread. Assert no suffix for zero, a single translated label, and a single space followed by 1 through 9 or 9+. Check a refresh from 12 to 0 and ensure a signed-out visitor has no inbox link. Keep the mobile and placement tests.
2. Limit the fix to the desktop notification link in `web-header.tsx`. Derive the accessible suffix and visible badge from the same display value. Keep the other link names and the current layout. Never expose the uncapped value as a second label. Keep the phone menu unchanged.
3. Repeat the matrix above and verify the **computed** names in Chromium, including read-count updates. Check the translated names, keyboard focus, active route, sign-out, session and subscription call counts. Require no new requests and no duplicate announcements. Check the existing web suite, lint, types, i18n parity and the PR gate. Confirm with a screen reader on a device before claiming device coverage.

The visual order, colors, theme, href, Next navigation, login, logout, notification reads, subscriptions and backend stay out of scope. The header is classified as access. The client and notification service are dependencies only. Independently review the plan before editing code, then run the access reviewer and cross-review on the resulting commits.

## Verification commands for the reviewer

Run from a checkout with the workspace dependencies installed.

```sh
printf '%s\n' apps/web/src/app/web-header.tsx apps/web/src/screens/__tests__/webHeader.screen.test.tsx packages/api/src/client.ts packages/api/src/services/notification.service.ts | node scripts/review-areas.mjs --stdin
sed -n '160,202p;240,255p;306,330p' apps/web/src/app/web-header.tsx
sed -n '270,284p;470,502p' apps/web/src/screens/__tests__/webHeader.screen.test.tsx
(cd apps/web && ../../node_modules/.bin/vitest run --maxWorkers=1 --no-cache webHeader.screen)
```

Baseline result was 22 passing tests. For the browser check, use a synthetic signed-in fixture with recharge enabled, set the mock unread total before mount and wait for the badge when positive. Inspect the visible `a[href="/notifications"]` under `.nav-desktop` or the open `.nav-mobile-menu` in the Accessibility pane. Compare its name with the table, then repeat with the other locales. Neither a CSS visibility check nor a clean test run alone demonstrates a matching accessible name.
