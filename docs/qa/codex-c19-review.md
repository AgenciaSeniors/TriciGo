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
