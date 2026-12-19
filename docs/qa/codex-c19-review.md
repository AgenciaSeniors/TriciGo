# Review of Codex pull requests, round c19

Reviewer: Claude (cross model), read only. Base of each PR: `git merge-base origin/master origin/<branch>` on 2026-12-19.
"Fails on base" means: the PR's non-test files were put back to the base, the PR's tests were run again, and they failed.
Every `tsc --noEmit` listed below ended with 0 errors. Em dashes found in the diffs are only in internal English plan titles and QA tables, never in user text.

## #1703 `codex/tg-14-blog-share-pending` (TG-298): OK

Checked that `pending` blocks a second share or copy while the first is open, and that each way out (share done, AbortError, copy done or failed) leaves `pending`. Tests: 3/3 pass; 3/3 fail on base. tsc web clean.
Nit, does not block: the guard reads `state` from the render closure. React re-renders between two discrete clicks, so it holds, but a `useRef` flag would also cover two calls in the same frame.

## #1704 `codex/tg-129-destination-claims` (TG-299): OK

Checked that the four route texts, the meta descriptions and the JSON-LD `Offer` drop `availability` and the "rango orientativo / cuesta más que" claims, and that "estimado en CUP" and "la distancia, la hora y el vehículo" describe what the app does (zone minimum 00725 included). New text uses tú, no em dash. Tests: 29/29 pass; 11 fail on base. tsc web clean.

## #1705 `codex/tg-17-cookie-zoom` (TG-304, TG-17): OK

Checked that the banner only gains `maxHeight: calc(100dvh - 32px)` and `overflowY: auto` (a browser without `dvh` drops the line and keeps today's banner). Tests: 37/37 pass; the new test fails on base. tsc web clean. The test only reads inline styles (jsdom has no layout); the Chromium captures in `docs/qa/tg17/cookie-zoom` are the real check.

## #1706 `codex/tg-11-history-radio` (TG-301): OK

Checked that the chip now sends `aria-checked` (RN maps it to the radio's `checked` state) instead of `selected`, and that `HistoryFilters` is the one component used by the rider (`app/(tabs)/rides.tsx`) and the driver (`app/(tabs)/trips.tsx`), so one test covers both. Tests: 4/4 pass; 4/4 fail on base. tsc ui, driver, client clean.

## #1707 `codex/tg-12-daily-goal-validation` (TG-302): OK

Checked the new parse (`^\d+$`, 1 to 999999), that a bad draft keeps the saved goal and the draft, that typing or Cancel clears the error, and that `earnings.goal_invalid` exists in es, en and pt (Spanish uses tú). Tests (new file plus the driver `i18nKeys` and `untranslatedText` tests): 22/22 pass; 11 fail on base. tsc driver clean.
Behaviour note for the reader, not a bug: "5.000" or "5 000" used to save 5000 and now shows the error. The message says to use digits only, so the person can fix it.

## #1708 `codex/tg-15-table-sort-semantics` (TG-300, TG-15): OK

Checked that `aria-sort` goes only on the column whose `sortKey` matches `sort.columnId`, and only when the table can sort (`onSortChange`). The arrow icon reads the same `sortedColumn`, so icon and `aria-sort` cannot disagree. Tests: 6/6 pass; the new test fails on base. tsc admin clean.

## #1709 `codex/tg-13-rider-offline-disclosure` (TG-303): OK

Checked that with 0 pending rows the header is a plain `View` (no role, no `aria-expanded`, no press), that it becomes a button as soon as a row appears, and that an empty queue closes the list so the next batch starts collapsed. Tests: 5/5 pass; 4 fail on base. tsc client clean.

## #1710 `codex/tg-14-driver-copy-state` (TG-305): OK

Checked that the button is keyed by the code (a late clipboard answer for the old code cannot confirm the new one), that a failed copy clears an old "¡Copiado!", that the 2 s timer restarts on each success and is cleared on unmount, and that a second press while pending does nothing. Tests: 5/5 pass; 5/5 fail on base. tsc web clean.

## #1711 `codex/tg-17-timetable-reflow` (TG-306, TG-17): OK

Checked that only the grid minimum (17rem), the cell padding and the price cell's `nowrap` change; the table keeps its caption and `th` scopes. A price can now wrap at its spaces ("desde" / amount); the captures show it stays readable at 32 px. Tests: 1/1 pass; fails on base. tsc web clean.

## #1716 `codex/tg-13-profile-row-language` (TG-310, TG-13): OK

Checked that the row keeps `accessibilityLabel={label}` and adds the visible subtitle as hint and the visible value as `accessibilityValue`, only when the value is drawn (no `right` slot) and never for empty strings. Tests: 7/7 pass; 4 fail on base. tsc client clean.

## #1717 `codex/tg-15-pager-reflow` (TG-308, TG-15): OK

Checked that the change is only `flex-wrap` on the two inner groups of the pager; button order and handlers are unchanged. Tests: 3/3 pass; 3/3 fail on base. tsc admin clean.

## #1719 `codex/tg-129-place-estimates` (TG-307, TG-129): OK

Checked every new province and city answer: each says "estimado en CUP" before confirming, names the hour and the wait charge (true: `_wait_charge_for`, `pricing_rules` bands), and no line promises the final total. Tú, no em dash. Tests: 20/20 pass; 4 fail on base. tsc web clean.
Out of scope, not changed by this PR: "antes de confirmar, la app te dice si hay alguno disponible" stays in the Isla, Morón and Güines answers, the kind of availability claim #1704 removed elsewhere.

## #1720 `codex/tg-17-driver-store-reflow` (TG-313, TG-17): OK

Checked that only the horizontal padding changes (`min(5vw, 1.5rem)`, same 1.5rem on wide screens) on both closing links. Tests (the landing test plus `textContrast`): 52/52 pass; the new test fails on base. tsc web clean.

## #1721 `codex/tg-14-footer-store-links` (TG-314): OK

Checked that the `site-footer` container exists (`globals.css:2249`), that below 9rem the two links stack and only the `·` is hidden, and that the separator is `aria-hidden` (screen readers still get both links in order). Tests (`zoomLayout`, `webFooter`): 13/13 pass; 2 fail on base. tsc web clean.

## #1722 `codex/tg-32-contact-help-channels` (TG-32): OK

Compared with master: `broadcast-emergency` reads contacts with `auto_share` or `is_emergency` and sends each one an SMS through `send-sms`, never email (index.ts:137-139, 202-216), so "SMS even if you entered an email" is right; trip updates still go by email when there is one (00704/00742). es uses tú; es, en, pt say the same. No code, no tests.

## #1723 `codex/tg-32-history-guides` (TG-32): OK

Compared with master: the three exports call `generateHistoryCSV(…, 'es')`, so the headers are always Spanish, with `Método de pago`, `Tarifa CUP` and `Tarifa TriciCoin` (`historyExport.ts:34-46`); the rider filter offers `mensajeria` and `bicicleta_envio` (labels Mensajería / Delivery / Entregas and Bicicleta, `rides.tsx:103`); the driver filter offers `bicicleta_envio` (`trips.tsx:127`); the web has a "Servicio" filter. No code, no tests.
Nit: "Servicio … las mismas opciones" on the web is loose: the web list also has `triciclo_premium` and `triciclo_cargo` (`apps/web/src/app/rides/page.tsx:20-30`).

## #1729 `codex/tg-316-blog-reader-c19` (TG-316): OK

Checked that a page-0 refresh replaces the open article with the copy of the same id (or closes it if missing), that an append never touches it, that a close during a refresh stays closed (functional `setSelectedPost`), and that stale reads are dropped. Tests: rider 14/14, driver 11/11 pass; 2 and 3 fail on base. tsc client and driver clean.
Minor, not blocking: a refresh re-reads only the pages already loaded (rider `loadedPages * 10`, driver 20). If a new post is published while the person reads the last loaded post, that post falls out of the refreshed window and the reader closes although it is still published (rider `apps/client/app/profile/blog.tsx:52`, driver `apps/driver/app/profile/blog.tsx:49`). Fix if wanted: keep `current` when it is not found and `data.length === limit`.

## #1730 `codex/tg-318-uber-estimate-c19` (TG-318): OK

Checked that every "precio en CUP antes de confirmar" became "precio estimado", that "cuánto vas a pagar … sin sorpresas" and "Nada de que te claven" are gone, and that the new line about the hour, distance, duration and the wait over the free time matches how fares and the wait charge work. Tests: 4/4 pass; 2 fail on base. tsc web clean.

## #1731 `codex/tg-32-blog-retry-c19` (TG-32): OK

Compared with master: both blog screens show `load_error` with the `retry` action (Reintentar / Retry / Tentar novamente in `common.json`); a failed refresh keeps the posts already shown; only the rider has paging, with the retry in the list footer (`apps/client/app/profile/blog.tsx:126-127`), and only the rider help mentions it. No code, no tests.

## #1732 `codex/tg-322-driver-legal-contrast-c19` (TG-322): OK

Checked that only the paragraph color changes, to `palette.ink.secondary` when the saved scheme is dark (the same `palette` that paints the paper), and stays the same in light. Tests: 16/16 pass; the 2 contrast cases fail on base. tsc driver clean.

## #1733 `codex/tg-13-rider-legal-web-c19` (TG-323): OK

Checked that on Expo web the fallback no longer mounts an `<iframe>` of tricigo.com (the site sends `frame-ancestors 'none'` and `X-Frame-Options: DENY`, `apps/web/next.config.ts:30,112`, so the frame was always blank), and shows the error, a link that opens the page in a new tab and Retry. The `<a>` only renders when `Platform.OS === 'web'`; native is unchanged. The link text is the translated title plus the host. Tests (plus `untranslatedText`): 14/14 pass; 2 fail on base. tsc client clean.

## #1734 `codex/tg-317-blog-read-retry-c19` (TG-317, TG-321): OK

Checked that a failed page-1 read now gives `null` and shows `BlogReadError` (text and button from `common`, present in es, en, pt) instead of an empty blog, that a repeated `?q=` uses the first value like the middleware, and that pages 2+ are unchanged. Tests (`blogPagination`, `blogRequest`, `webI18n`): 68/68 pass; 5 fail on base. tsc web clean.
Follow-up, not caused by this PR: `/blog` is sent with `Cache-Control: public, max-age=3600` (`apps/web/next.config.ts:129-133`), and only the middleware sets `no-store` for failed pages 2+. A failed page 1 is a 200 that the browser keeps for an hour, so a visitor who comes back by a link (not a reload) can see the error page again. The Retry button reloads, which revalidates, so the fix in this PR works.

## #1735 `codex/tg-15-filterbar-clear-focus-c19` (TG-319, TG-324, TG-15): OK

Checked that the X button focuses the input before clearing (the button unmounts once the value is empty), that a reset from another control keeps its own focus, and that the browser's own clear button is hidden. Compiled the class with the admin Tailwind config: `[&::-webkit-search-cancel-button]:hidden` does generate `::-webkit-search-cancel-button { display: none }`. Tests (new file plus `panelDataComponents`): 8/8 pass; 2 fail on base. tsc admin clean.

## #1736 `codex/tg-17-home-bento-c19` (TG-320): OK

Checked that the corporate heading's inline `1.4rem` moved to `.bento-tile--dark h3` (the only dark tile, with a plain `1.4rem` fallback before the `clamp(…cqi…)`), and that the new container queries only change spans and padding of the home cards. The regression check is a Playwright script (`scripts/qa/web-home-cards.test.mjs`) that CI does not run, like the other `scripts/qa` checks, so I ran it: `next build` of the branch, standalone server on 127.0.0.1:3103, Chromium: 8/8 widths pass. With `HomeClient.tsx` and `globals.css` put back to the base and rebuilt: 7 of 8 fail. `zoomLayout` and `textContrast`: 55/55 pass. tsc web clean.

## #1737 `codex/tg-32-parcel-help-c19` (TG-32): OK

Compared with master: "Compartir enlace y código" / "Share link and code" / "Compartilhar link e código" exist in the rider app (`rider.json` `share_link_and_otp`) and on the web (`web.json` `track.delivery_share_link_and_code`, `DeliveryShareButton`), and "Enlace y código copiados" is the web's copy confirmation (`delivery_share_copied`). The text says correctly that copying does not send anything. Tú in Spanish, same content in en and pt. No code, no tests.

## #1738 `codex/tg-32-docs-gate-plan-c19` (TG-32): OK

Plan only. It says no gate, workflow, template or script is active and that the opposite-model plan review is pending; nothing is claimed as done. The tools it builds on exist on master (`scripts/check-docs.mjs`, its test, `docs/features/registry.json`), and the `check:docs` alias it proposes does not exist yet, as it says.

## #1739 `codex/tg-315-cargo-label-plan-c19` (TG-315): OK

Plan only, it says no implementation or device verdict is included. Checked its evidence against master: the three placeholders are `L/A/H (cm)` in es, `L/W/H (cm)` in en and `C/L/A (cm)` in pt (`driver.json:910-912`), and `cargo-settings.tsx:212-221` passes only a placeholder, so the accessible name is the abbreviation.

## Summary

27 of 27 reviewed. No BLOCK. Points worth a follow-up, none caused as a regression by its PR:
- #1729: the open article can close on a refresh when a new post pushes it out of the re-read window.
- #1734: a failed `/blog` page 1 is cached by the browser for an hour.
- #1719: three city answers still claim the app says whether a driver is available.
- #1723: "las mismas opciones" on the web service filter is not exact.
