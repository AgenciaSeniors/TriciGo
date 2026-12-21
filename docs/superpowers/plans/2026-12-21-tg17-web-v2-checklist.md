# TG-17 · Finish the shared web theme and branding

[Issue](https://edua56621636.atlassian.net/browse/TG-17) ·
[Product decision](https://edua56621636.atlassian.net/browse/TG-17?focusedCommentId=10011) ·
[Earlier scoped plan](https://github.com/AgenciaSeniors/TriciGo/blob/aeba23d7dafc810a5d663d4c3e78bbe0746bb2e9/docs/superpowers/plans/2026-12-18-tg17-web-theme.md)

Use the new Cuban Modern system and the shared Tailwind preset, including
the cream and navy surfaces. The [mobile reference](https://github.com/AgenciaSeniors/TriciGo/pull/1961)
shows the new direction. The existing browser checks below establish what
must keep working. They do not establish visual approval of the current site.

## Exit criteria against 757db753 and the combined web candidate

| Criterion | Evidence | Remaining work |
| --- | --- | --- |
| Shared tokens and components | Section, Wordmark and StoreButtons each have one named definition under apps/web/src/components/ui. The web package has no theme dependency. There are 19 text marks across 16 files. | Connect the shared preset, migrate remaining uses and verify the rendered CSS. The promo and referral store pairs still use literal URLs after the blog change. |
| System and saved theme | The four theme choices passed on each public check below. The early theme script and local fonts have dedicated tests. | Check first paint again with throttled JS after changing the preset, including authenticated screens. |
| CSS variables | In the combined source, 72 distinct variable references in production CSS, TS and TSX. The two names without static stylesheet definitions come from next/font in webFonts.ts and the TrackPanel inline percentage, which also has a CSS fallback. | Recheck actual computed values in every migrated state. The booking error ([#1911](https://github.com/AgenciaSeniors/TriciGo/pull/1911)) and track.css still request Montserrat by its unregistered name. |
| Header and footer | The guest footer has four columns on desktop and stacks at 360px. The header uses usePathname but still renders internal anchors and its own pair of logos. | Compare signed-in and signed-out menus, active links, Back and the current route after client navigation. Test #1831 before integrating the footer. |
| Small screens | The 21 public routes and redirects in the desktop suite passed at 360 and 1366px. The protected routes in the suite ended at sign-in. | Exercise the actual booking, tracking, wallet, ride history and profile screens in TG-14 with QA accounts. Include physical phones, screen reader and post-deployment checks. |
| Language | Locale parity and untranslatedText passed. Its explicit exclusions include Spanish marketing and legal files. | Route all new UI text through the locale files. Check the translated controls in es, en and pt. Preserve approved legal and search copy. Do not treat an exclusion as a translation. |

## Implementation sequence after plan review

1. **Preset and status component.** Follow the earlier plan for the web
   workspace dependency on @tricigo/theme, Tailwind and PostCSS. Add a
   prefixed utility layer without a second reset, scan only web sources,
   transpile the workspace dependency and bind dark utilities to data-theme.
   Keep the current pre-paint script. Bind web sans to the local Montserrat
   variable. Check the preset's primary 500 and 400 against the light and
   dark action colors. Preserve the AA text and on-primary pairs. Require a
   failing compile test for the missing shared rules, dark selector, local
   font and absence of unprefixed utilities before editing the configuration.
   Use one translated status while a profile session is pending. Exercise
   signed-out, expired, restored and delayed sessions. No profile content
   may appear until the guard resolves.
2. **Wordmark.** Test one visible image with a single accessible brand
   name in each theme, including at 200% text and without JS. Reuse the
   existing image pair in the header while preserving its link name. Replace
   the text mark in each waiting, error or secondary layout below. Preserve
   status announcements and any associated links. Keep the layout height
   stable while images load. Replace repeated buttons, cards, back headers,
   toggles and skeletons with shared primitives only after proving their
   focus, names and loading states on the first consuming page.
3. **Store links.** Use lib/storeLinks.ts for promo and referral. Preserve
   their translated labels, external-link isolation and return navigation.
   Test both stores in the three languages without opening the destinations.
   Coordinate with #1575 and #1938 before touching referral flows.
4. **Header, tracking and booking.** Cover client-side navigation,
   modified clicks, sign-in return and menu dismissal before migrating the
   internal anchors to next/link. Keep external anchors external. Verify the
   active page, signed-in booking action and focus on browser Back. Coordinate
   with #1474 and #1884 on tracking and #1911 on the booking error. Test
   fonts after loading, including unavailable font files. Preserve route
   parameters, fares, permissions, subscriptions and dispatch behavior.

### Text mark inventory

Paths are relative to apps/web/src/app. The count is per rendered branch
in the source, not the number visible on a single screen.

| Group | Files |
| --- | --- |
| Identity and profile | auth/callback/page.tsx, login/page.tsx, profile/ProfileGuard.tsx |
| Requests | book/page.tsx, rides/page.tsx, rides/[id]/page.tsx (2) |
| Tracking | track/[id]/page.tsx (2), track/share/[token]/page.tsx (2) |
| Messages | chat/[rideId]/page.tsx, notifications/page.tsx, support/[ticketId]/page.tsx |
| Value and invitations | wallet/page.tsx, recargar/page.tsx, gift/[code]/page.tsx, promo/[code]/page.tsx, refer/[code]/page.tsx |

The booking and live tracking marks still use green. Keep the shared
tracking footer's surrounding attribution. Avoid a repeated brand
announcement when a parent already names the logo.

## Verification commands for the reviewer

From the repository root on the base checkout with dependencies installed:

```sh
git grep -n 'Trici<span' -- apps/web/src/app
git grep -nF 'play.google.com/store/apps/details?id=app.tricigo' -- apps/web/src/app
git grep -nE 'font-family|fontFamily' -- 'apps/web/src/app/track/*/track.css' apps/web/src/app/book/error.tsx
git grep -l 'Trici<span' -- apps/web/src/app | node scripts/review-areas.mjs --stdin
(cd apps/web && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 webTheme footerGrid webFooter.screen webHeader.screen wordmark.screen theme.screen profileParity.screen profileTruth.screen untranslatedText textContrast publicSections cubaPages)
node scripts/check-i18n-parity.mjs
```

Use the inventory commands before editing. After migration require an
empty search for the hand-built marks and literal store URLs. Repeat the
browser checks from [web QA](../../qa/web-desktop.md) on a fresh build.
Test invalid or expired gift and referral codes without making a payment,
redeeming a code, sending a notification or requesting a real trip.

## Combined browser evidence, 21 December

A disposable tree at 757db753 included the web and browser test changes of
the following PRs. The changes were applied locally without merging branches.

```text
1814 6c67fd00f
1820 f22053c57
1831 7f141d1ba
1839 4c0235b2d
1845 2670fcf22
1898 cfe3dd19e
1905 03ff6aa6f
1908 783364298
1916 914b4cade
1921 dc3f1f638
1924 9b07cb2a4
1928 3b47636ea
1939 32c4187a4
1973 8b9e5101b
```

Next.js 15.5.29 generated 105 pages against a loopback fixture with a
synthetic article and legal documents. Chromium 156 ran with external DNS
blocked. The master browser script still expected older titles for /triciclo
and /moto. The rerun used #1914 at 5af239efa, which matches the current
service titles. Each width passed 84/84 checks across both system themes
and their opposite saved preferences. Four keyboard checks passed for the
policy, legal index and driver page. On /delivery-policy, Lighthouse 12.8.2
accessibility scored 100 at 360px (27 checks) and 1366px (26 checks) in
each theme. The page results do not cover every route. The integrated
web type check passed. The fourteen targeted suites including the new
policy regression passed 188 tests.

## Plan review

Pending independent review. The earlier profile proposal has no recorded
approval. Include access, money, dispatch and native when reviewing this
sequence. The route and service map includes the session guard, claims,
notifications, payments, trips and shared tracking. The lockfile requires
the native check even though this plan targets the web only. Confirm there
are no mobile dependency or fingerprint changes. Reclassify each actual
diff, validate it with its current service imports and review the code
separately. No migrations, payment changes, production work or native
configuration changes are proposed.
