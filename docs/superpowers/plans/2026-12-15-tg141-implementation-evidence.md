# TG-141 implementation evidence

Date: 2026-12-15. Starting revision after the coordinator merged master and #1534:
`9d787c1dd2941c5229cf7faed39b7ec39a2bf5dc`.

Implementation follows the approved plan's Coordinator decisions and Plan review record. No migration,
production request, dependency installation, commit, push or PR was made. New runtime operations are reads.
Existing notification sending and its confirmation flow are preserved. Shared list pagination and controls
from #1534 are reused without modification. All changes are within the authorized packages, admin app,
tests and this requested evidence file.

## Effective definitions

| Surface | Window, population and field | Denominator / limitation |
| --- | --- | --- |
| Funnel requests | Selected 7, 30 or 90 Havana dates including today, or the last complete Monday week; all `panel_rides`, including test accounts; `created_at >= start AND created_at < end` | One ride is one request. Quotes and dispatches are independent subsets divided by requests. |
| Recorded acceptances | The same bounds on `accepted_at`, independent of status or creation time | Completed, canceled and open are subsets of recorded acceptances. Completion percentage uses accepted rides in both views. A zero denominator is unavailable. |
| Acceptance comparison | Funnel offers the complete-week selection; Pulse remains the non-test growth source | Historical acceptances cleared or overwritten by reassignment cannot be recovered. Non-test acceptance parity is explicitly unavailable on both pages and in Pulse CSV. The legacy Pulse assigned-and-canceled bucket is described honestly, including its `driver_id` predicate. |
| Reports and CSV | One projected `panel_rides` creation cohort, including tests, ordered by creation and id; pages of 500; exact count on every page | At most 5,000 rows. Above that, no chart aggregate, forecast or downloadable partial total is presented. Missing counts, short pages, duplicate IDs, changed totals, failed pages and missing completed fares are unavailable. |
| Gross fares | Sum of `final_fare_cup` on currently completed requests in that creation cohort | Daily, service and payment dimensions reconcile. Unknown categories remain in the completed denominator. CSV keeps numeric CUP cells. |
| Hourly demand | All requests by Havana hour at each row's own instant | Divide each hour's requests by every selected calendar date, including dates with no requests. All 24 buckets exist and missing activity is zero. |
| Forecast | Linear regression over the selected daily series, including zero days | Exactly seven future calendar dates, no historical bars. No population produces no forecast; measured zero fares produce seven zero forecasts. |
| Current snapshots | Wallet, utilization, registered devices and health are independent reads | An error in any snapshot does not hide working cohort charts. Utilization identifies approved profiles by availability flag and ride state; there is no competing online total. Health checks availability only. |
| Device registration | Pulse `now`: `users_with_push/users` and `drivers_approved_with_push/drivers_approved`, excluding test accounts | Same selector, fractions, component and rounding on Pulse and Reports. Reports requests `getPulse(1)` once per snapshot load. Empty denominators are unavailable; registration never asserts phone delivery. |
| Earnings today | `getDashboardMetricsShared().commission_today`, the same source, gate and cache as Home | No fallback to the legacy earnings-today value or gross fares. |
| Earnings since date | `get_platform_earnings().earnings_this_week`, unchanged | Havana today minus seven through today, eight dates. On 2026-12-15 the label is **Desde el 08/12**. Never a seven-day or Monday-week value. All amounts shown as whole CUP. |
| Earnings month / balance / rate | Existing `get_platform_earnings` fields | Month-to-date commission, current platform balance and configured rate are distinct. Missing amounts reject the read instead of becoming zero. |
| Driver ranking | Existing top ten, all time, currently approved drivers | Owned only by Earnings. Gross CUP, completed count, rating and person link are retained. Ranking failure differs from an empty ranking. |
| Pulse signups | The same latest complete growth week as its other cards | Total signups, rider signups and new driver profiles are separate sibling KPIs. Operational online uses dashboard `online_with_signal` across all profiles. Measured supply averages stay separate, with absent measurements unavailable. |
| Saved inbox | One saved notifications row per recipient, all dates, stable creation/id paging | Global inbox reads wait for a resolved role and `push.broadcast`; operators retain only the separate manual panel-send log. Current-page recipients use one batched public users read and an id fallback. |
| Inbox statistics | Today's exact Havana creation bounds for total and paged type distribution; unread across all dates | Every type page must match the exact total. Missing, partial, duplicated, drifting or failed pages are unavailable. Role changes invalidate pending work. Successful sends refresh authorized views. |
| Product diagnostics | Existing `get_product_failures(days)` rolling window | The parent period drives its day parameter. An explicit rolling-window caption distinguishes it from calendar cohorts. The old active-period push fractions are removed. |

The audit's 35, 44 and 244 are not reconciliation targets. The signup test's 244 is a deliberately distinct
fixture total alongside 201 riders, 31 driver profiles and incompatible current-week values.

## Red evidence

Tests exercised real existing pages or public methods. New-service helper tests are paired with observable
page regressions, rather than using a missing import as the proof. HTTP fixtures run the real Supabase
client and apply the actual query predicates before HEAD counts, ordering and pagination. No live database
or service was used; this evidence does not claim deployed SQL or RLS verification.

| Regression on the starting implementation | Observed failure |
| --- | --- |
| `date.test.ts` | **3 failed, 57 passed**. March 8 returned 04:00Z instead of 05:00Z; November 7 returned 05:00Z instead of the first 04:00Z midnight. The previous permissive DST expectations were replaced. |
| `panelMetrics.screen.test.tsx` | **7 failed** in the final baseline replay. The old page showed 100.0% instead of 50.0%, lacked a selectable seven-date window, turned a failed HEAD into zero, lacked the new cohort controls/model and could not retain the requested selection. |
| `reportsMetrics.screen.test.tsx` | First **6 failed**, then the additional **5 failed** cases were checked separately against the old page. Wallet failure hid charts; the old page still rendered uncapped/duplicate data, lacked the shared selector and coherent export, issued requests before role resolution and did not provide the new empty/zero or isolated-push behavior. |
| `earningsMetrics.screen.test.tsx` | Original page run **6 failed** for the actual start label, protected reads, separate signup KPI and ranking failure. A corrected HTTP-500 ranking replay separately produced **1 failed, 11 skipped** with an assertion expecting `Ranking unavailable`, while the old page rendered an empty ranking and legacy TC/week labels. |
| Missing measured supply hint | Separate original-Pulse replay **1 failed, 12 skipped**: expected `día No disponible`, received `día 0 · noche 0`. |
| `admin.test.ts` | Four missing/null/invalid platform-earnings cases failed on the original defaults; valid returned amounts remained unchanged. Additional utilization regressions reject missing/null/invalid counts and preserve an optional abort signal. |
| `notificationHistory.screen.test.tsx` | Original page **5 failed, 4 passed**. It lacked the projected saved inbox, more-than-ten-row history, pagination and the separate empty/error states. |
| `notification.test.ts` | Initially **5 failed, 45 passed** for the newly introduced APIs; paired with the existing-page red evidence above. Final API tests also cover 1,001 type rows, exact bounds, missing counts and incomplete pages. |

Baseline replays used temporary in-memory/file snapshots or temporary shadow modules from `git show`.
The current implementation was restored automatically and temporary test modules were removed. No checkout,
reset, stash or other git mutation was used. Early harness attempts that froze `Date.now` caused timeouts;
those attempts are excluded from red evidence. Final tests keep harness deadlines on a real advancing clock.

Temporary logs for this session include `/tmp/tg141-funnel-red-final.log`, `/tmp/tg141-reports-red.log`,
`/tmp/tg141-reports-extra-red.log`, `/tmp/tg141-earnings-red.log`,
`/tmp/tg141-earnings-ranking-red.log`, `/tmp/tg141-pulse-measurements-red.log` and
`/tmp/tg141-platform-earnings-red.log`. They are local working artifacts, not repository deliverables.

## Final executed validation

From `packages/utils`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/__tests__/date.test.ts
```

Result: `Test Files 1 passed (1)`; `Tests 60 passed (60)`.
Skipped midnight, repeated midnight including 04:30Z, ordinary winter/summer dates, the extension and
existing date/time behaviors pass.

From `packages/api`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/panel-metrics.test.ts src/services/__tests__/admin.test.ts src/services/__tests__/launch-pulse.test.ts src/services/__tests__/panel-read.test.ts src/services/__tests__/panelPaging.test.ts src/services/__tests__/notification.test.ts
```

Result: `Test Files 6 passed (6)`; `Tests 334 passed (334)`.
This includes the existing callers of `havanaDayRangeUtc` through admin and shared panel-list filtering.
New period tests cover winter 05:00Z, summer/extension 04:00Z, month/year rollover, exact start/end edges,
old creations with in-range acceptances, canceled and open acceptances, driver-only non-evidence,
1,001-row paging, exactly 5,000 rows, 5,001-row refusal and failed later pages.

From `apps/admin`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelMetrics.screen.test.tsx src/screens/__tests__/reportsMetrics.screen.test.tsx src/screens/__tests__/earningsMetrics.screen.test.tsx src/screens/__tests__/notificationHistory.screen.test.tsx src/screens/__tests__/panelHome.screen.test.tsx src/screens/__tests__/panelLabels.screen.test.tsx src/screens/__tests__/panelPeople.screen.test.tsx src/screens/__tests__/massSends.screen.test.tsx src/screens/__tests__/panelPagination.screen.test.tsx
```

Result: `Test Files 9 passed (9)`; `Tests 167 passed (167)`.
Real pages cover Spanish, English and Portuguese, the role matrix, stale responses, errors/retries,
independent snapshot failures, same-bounds CSV with numeric final CUP, all three bar layouts, future-only
forecasting, signup siblings and pagination. Existing Home, labels, people and send-confirmation tests pass.
The existing Reviews page still passes its panel-label screen coverage; calendar boundary behavior is
asserted directly in the date helper tests.

From the worktree root:

```sh
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p packages/utils
git diff --check
```

All returned exit code 0. No full-repository suite, lint or global i18n command was run; those remain
with the coordinator as instructed. Final local logs: `/tmp/tg141-utils-final.log`,
`/tmp/tg141-api-final.log`, `/tmp/tg141-admin-final.log` and `/tmp/tg141-tsc-*-final.log`.

## Browser measurement: blocked, to run outside the sandbox

```sh
node apps/admin/src/screens/__tests__/reportBars.browser.mjs
```

The offline rehearsal imports the actual `ReportBars`, compiles admin Tailwind styles, prepares old/new
fixture HTML and checks positive, smaller, maximum and zero heights at 360 and 1280 px. It also checks seven
future labels and horizontal overflow, and would save screenshots and `measurements.json` in
`/tmp/tg141-report-bars/`. Remote font imports are removed and browser requests are blocked.

The installed Chromium failed to start at `reportBars.browser.mjs:44`:
`FATAL:base/apple/mach_port_rendezvous_mac.cc:159 ... bootstrap_check_in ... Permission denied (1100)`;
cleanup also reported `kill EPERM`. This permissions failure was not retried. Only `before.html` and
`after.html` were prepared. No screenshots, real heights or browser visual approval are claimed.

## Changed files

| File | Purpose |
| --- | --- |
| `apps/admin/src/app/funnel/page.tsx` | One typed cohort model, independent recorded acceptances, consistent ratios and guarded loading/retries. |
| `apps/admin/src/app/reports/page.tsx` | Coherent bounded reports/export, independent snapshots, removed duplicate Home/ranking/city sections. |
| `apps/admin/src/app/earnings/page.tsx` | Shared daily commission, eight-date since label, CUP and independent lifetime ranking. |
| `apps/admin/src/app/launch-pulse/page.tsx` | Signup siblings, operational online, shared reach and honest creation/acceptance scope. |
| `apps/admin/src/app/notifications/page.tsx` | Authorized paginated saved inbox, exact statistics and distinct manual log. |
| `apps/admin/src/components/panel/MetricPeriod.tsx` | Shared accessible selector and whole-selection midnight/focus refresh. |
| `apps/admin/src/components/panel/ReportBars.tsx` | Definite-height proportional vertical plots with actual zero heights and accessible values. |
| `apps/admin/src/components/panel/PushReach.tsx` | Shared current registered-device fraction rendering. |
| `apps/admin/src/components/panel/ProductFailuresSection.tsx` | Parent period, rolling caption, explicit missing-RPC state and removed conflicting reach fractions. |
| `packages/api/src/services/panel-metrics.service.ts` | Havana period contract, exact recorded-cohort counts, capped/paged report aggregation and forecast. |
| `packages/api/src/services/admin.service.ts` | Reject fabricated earnings/utilization zeros and support utilization cancellation. |
| `packages/api/src/services/launch-pulse.service.ts` | Shared validated device-registration selector. |
| `packages/api/src/services/notification.service.ts` | Projected inbox paging/public recipients and exact fully paged type statistics. |
| `packages/api/src/index.ts` | Export the new shared contracts and selectors. |
| `packages/utils/src/date.ts` | Find the first real instant of each Havana calendar date at the candidate's effective zone. |
| `packages/i18n/src/locales/es/admin.json` | Cuban Spanish scope, dates, amounts, controls, unavailable states and history copy. |
| `packages/i18n/src/locales/en/admin.json` | Matching English copy. |
| `packages/i18n/src/locales/pt/admin.json` | Matching Portuguese copy. |
| `packages/utils/src/__tests__/date.test.ts` | Correct skipped/repeated-midnight regressions and existing offset coverage. |
| `packages/api/src/services/__tests__/panel-metrics.test.ts` | Period/cohort, boundary, aggregation, paging, cap and error regressions using a real HTTP client. |
| `packages/api/src/services/__tests__/admin.test.ts` | Preserve RPC values and reject absent earnings/utilization metrics. |
| `packages/api/src/services/__tests__/launch-pulse.test.ts` | Shared push fraction, precision and unavailable population tests. |
| `packages/api/src/services/__tests__/notification.test.ts` | Inbox projection, recipients, paging and exact/complete statistics tests. |
| `apps/admin/src/screens/__tests__/panelMetrics.screen.test.tsx` | Real Funnel ratios, bounds, retries, stale selection, zero creations and translated labels. |
| `apps/admin/src/screens/__tests__/reportsMetrics.screen.test.tsx` | Real Reports layout/data/export/snapshots/role/translation regressions. |
| `apps/admin/src/screens/__tests__/earningsMetrics.screen.test.tsx` | Real Earnings/Pulse amounts, scopes, roles, midnight transition, ranking and translations. |
| `apps/admin/src/screens/__tests__/notificationHistory.screen.test.tsx` | Real inbox paging, role changes, retries, recipient fallback, send refresh and translations. |
| `apps/admin/src/screens/__tests__/panelHome.screen.test.tsx` | Preserve Home definitions while asserting Reports no longer repeats them. |
| `apps/admin/src/screens/__tests__/panelLabels.screen.test.tsx` | Keep existing service/payment label coverage on the new counted projection. |
| `apps/admin/src/screens/__tests__/massSends.screen.test.tsx` | Scope compose-control assertions after adding inbox pagination; preserve send behavior coverage. |
| `apps/admin/src/screens/__tests__/reportBars.browser.mjs` | Reproducible offline browser geometry and screenshot rehearsal. |
| `docs/superpowers/plans/2026-12-15-tg141-implementation-evidence.md` | This evidence and remaining external validation. |

## Remaining limitations and coordinator checks

- Recorded acceptance history is deliberately limited to the retained `accepted_at` field
  (`panel-metrics.service.ts:109`); Funnel explicitly marks non-test Pulse parity unavailable
  (`funnel/page.tsx:83`). No inference from driver IDs or offer rows fabricates this history.
- Reads across report pages are not a transactional database snapshot
  (`panel-metrics.service.ts:145`). Exact counts, row counts and duplicate-ID guards detect several forms
  of drift; a status change with unchanged population can still occur during paging. This is the approved
  no-migration alternative, not proof of a historical immutable snapshot.
- Real browser geometry/screenshots remain blocked as described above. Run the exact offline command
  outside the sandbox. Lint, repository-wide dependent tests and i18n checks remain with the orchestra.
- Internal read-only peer review found no actionable introduced issue in the root-owned period, date,
  Funnel and aggregation code. This is not the formal opposite-model code review; the coordinator owns
  that review and any PR/commit steps.

## Verification retry 1: 2026-12-17

The coordinator's external verification passed types, admin lint, related admin/client/driver/web/
screen-test/utils tests, copy guards, scripts and i18n. Its API run reported one ride-test timeout and
four failures to start fork workers. A subsequent run reached a fare assertion in `ride.test.ts:590`
(actual 55,191 versus expected 30,750) after unusually long import/test durations.

No runtime or test-source correction was made for this retry. The following seven files are byte-for-byte
identical to the specified comparison base `origin/claude/tg141-panel-metrics` (`54eddfe7`), verified by
comparing `git show <base>:<file>` with the current file bytes:

- `packages/api/src/services/__tests__/ride.test.ts`
- `packages/api/src/services/ride.service.ts`
- `packages/utils/src/geo.ts`
- `packages/utils/src/fareCalculator.ts`
- `packages/api/src/serverClock.ts`
- `packages/api/vitest.config.ts`
- `tools/vitest/isolate-env.setup.ts`

The ride fixture explicitly delegates route lookups to the real implementation
(`ride.test.ts:59-69`). Even without credentials, `fetchRouteOSRM` can perform external HTTP
(`geo.ts:1395-1404`). The test assumes an offline environment; it does not enforce one. Its two quotes
also have different pickup coordinates (`ride.test.ts:580-588`), so real route answers/fallbacks need
not provide the same pricing inputs. This pre-existing environmental dependency is outside TG-141.
The exact external values 55,191/30,750 were not reproduced or independently attributed to a specific
provider response. The Havana midnight fix is not used by the fare clock: `pricingClock` uses Intl
calendar/clock parts directly (`fareCalculator.ts:263-278`), and `cubaTimeZone` is unchanged.

Only the two reported ride cases were rerun. To comply with the task's prohibition on service/network
access, a temporary Node preload failed closed with HTTP 503 for every fetch before any network call
could leave the process. It changed no repository source or configuration. Reproduce from the worktree
root by preparing this temporary file:

```sh
cat > /private/tmp/tg141-retry-offline.mjs <<'JS'
// Offline verification only. Fail closed before any real HTTP request can leave the process.
globalThis.fetch = async () => new Response(null, { status: 503, statusText: 'TG-141 offline verification' });
JS
```

Then, from `packages/api`:

```sh
NODE_OPTIONS='--import=/private/tmp/tg141-retry-offline.mjs' node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/ride.test.ts -t 'calculates fare for triciclo between Capitolio and Hotel Nacional|a variant under 1 that takes a fare above the minimum under it stops at the minimum, and names the zone'
```

Executed result: `Test Files 1 passed (1)`; `Tests 2 passed | 245 skipped (247)`; test execution 90 ms,
whole command 2.32 s. The skips are the explicit test-name filter, not disabled tests. Output is recorded
in `/private/tmp/tg141-retry1-ride-offline.log`. This is a focused offline diagnostic, not a claim that
the coordinator's unmodified full API command passed.

The worker-start failures (`Timeout waiting for worker to respond`) are process-start/environment
failures, not assertion failures in those files. They were not retried here, and pool settings,
timeouts, routing code and unrelated tests were not changed. Only this evidence file was updated.
The coordinator retains the full-suite/type checks and investigation of its worker environment or a
separate task to isolate the pre-existing ride fixture's routing dependency. No commit was made.

## Code review round 1

Date: 2026-12-17. Findings B1 (P1), R1 (P2) and R2 (P2) are corrected. This pass does not
modify the coordinator's master merge or `docs/review/areas.json`. No migration, new user copy,
production access, dependency installation or commit was made.

### B1: daily commission cache and mounted midnight transition

`dashboardMetrics.ts` now partitions its shared cache by Havana midnight at `serverNowMs()`, using
`havanaMidnightUtc` and preserving the 20-second sharing contract within each calendar date. A result or
pending promise from the preceding Havana date cannot satisfy a read for the new date.

`useMetricPeriod` now schedules the next actual Havana day boundary, in addition to its existing
30-second clock/focus checks. A mounted Earnings card advances its selection at midnight. Earnings'
existing period/identity guards then discard the previous selection's response, including a response
that remains in flight until after the newer result is displayed. Day boundaries use the shared date
helpers and their skipped/repeated-midnight behavior; no UTC offset is hardcoded.

New `dashboardMetrics.screen.test.tsx` imports the **real** dashboard cache module and renders the real
Earnings page with a fake HTTP backend. The module is not mocked. Four B1 cases cover:

- A warmed cache at 2026-01-15T04:59:59Z, then mounting two seconds later (winter midnight).
- The reviewer's warmed-cache scenario at 2026-12-15T03:59:59Z, then mounting at 04:00:01Z.
- Earnings already mounted before midnight, refreshing within two seconds rather than waiting for
  the 30-second poll.
- A previous-day dashboard response still pending while the new day's zero commission is fetched
  and displayed; releasing the old 235 CUP response cannot overwrite either the card or the new cache.

### R1: operational online count follows Pulse reloads

Pulse now shares one reload revision between its growth payload and `usePanelMetadata` for operational
online counts. Selecting another period, selecting the current period again, or using the existing error
retry triggers both reads. The operational read explicitly requests fresh dashboard data with
`getDashboardMetricsShared(0)`, so the normal 20-second cache lifetime cannot freeze a requested reload.
Existing metadata identity/cancellation guards continue to reject older responses.

Two real-cache Pulse cases in the new screen file verify a reload from 19 to 27 inside the cache lifetime
and recovery from a failed first online read by selecting the same period again. They assert both the
new HTTP read and the displayed operational count, independently of the Pulse payload's legacy 97.

### R2: open acceptances are explicitly active states

`panelMetricsService.getFunnel` now makes a separate exact HEAD count for accepted rides whose current
status is one of `accepted`, `driver_en_route`, `arrived_at_pickup`, `in_progress` or
`arrived_at_destination`. It no longer derives open rides by subtracting completed and canceled counts.
The same acceptance-date bounds apply. Disputed, searching and unknown statuses cannot be inferred as
open. Existing completed/canceled metrics and their labels are unchanged; no new disputed tile or copy
is needed for this correction. The consistency check includes the open subset.

The API HTTP fixture applies the real `in` predicate. The existing stale-Funnel fixture now waits for
eight HEAD reads, including the new active-state count. Two service regressions prove that one completed
ride under dispute gives `accepted: 1, completed: 0, canceled: 0, open: 0`, and that a mixed ten-ride
cohort gives exactly five open acceptances across the five explicit active states.

### Red runs before the corrections

From `apps/admin`, before changing production code:

```sh
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/dashboardMetrics.screen.test.tsx
```

Result: `Test Files 1 failed (1)`; `Tests 6 failed (6)`. Four B1 and two R1 regression assertions failed:
the cached/mounted daily card still showed 235 CUP instead of 0 CUP, the pending old request prevented
a fresh next-day read, and Pulse failed to issue the expected operational reload/retry. An initial
pending-response fixture was corrected to explicitly discard earlier tests' cache entries, then the
whole six-case red run was repeated on unchanged production code. The recorded run contains assertion
failures, not startup errors or missing imports. Log: `/private/tmp/tg141-review1-dashboard-red.log`.

From `packages/api`, before changing production code:

```sh
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/panel-metrics.test.ts -t 'completed ride in dispute'
```

Result: `Test Files 1 failed (1)`; `Tests 1 failed | 11 skipped (12)`. Expected open 0, received open 1.
Log: `/private/tmp/tg141-review1-acceptances-red.log`.

The additional explicit-state regression was also checked against the pre-fix service body from HEAD,
with automatic restoration of the working implementation and no git mutation:

```sh
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/panel-metrics.test.ts -t 'explicitly active acceptance states'
```

Result: `Test Files 1 failed (1)`; `Tests 1 failed | 12 skipped (13)`. Expected open 5, received open 8.
Log: `/private/tmp/tg141-review1-open-states-red.log`.

### Final validation for this correction pass

From `apps/admin`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/dashboardMetrics.screen.test.tsx src/screens/__tests__/earningsMetrics.screen.test.tsx src/screens/__tests__/panelMetrics.screen.test.tsx src/screens/__tests__/reportsMetrics.screen.test.tsx
```

Result: `Test Files 4 passed (4)`; `Tests 37 passed (37)`. This includes the existing Earnings and Pulse
screen cases in `earningsMetrics.screen.test.tsx`, all Reports cases, and the touched Funnel fixture.
Log: `/private/tmp/tg141-review1-admin-green.log`.

From `packages/api`:

```sh
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/panel-metrics.test.ts
```

Result: `Test Files 1 passed (1)`; `Tests 13 passed (13)`.
Log: `/private/tmp/tg141-review1-api-green.log`.

From the worktree root:

```sh
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node node_modules/typescript/bin/tsc --noEmit -p packages/api
git diff --check
```

All returned exit code 0. Type logs: `/private/tmp/tg141-review1-tsc-admin.log` and
`/private/tmp/tg141-review1-tsc-api.log`. These are focused correction checks, not a replacement for the
coordinator's final opposite-model review or repository-wide verification.

Files changed in this pass:

| File | Reason |
| --- | --- |
| `apps/admin/src/lib/dashboardMetrics.ts` | Separate shared reads by their actual Havana calendar date. |
| `apps/admin/src/components/panel/MetricPeriod.tsx` | Refresh mounted consumers at the actual midnight boundary. |
| `apps/admin/src/app/launch-pulse/page.tsx` | Reload operational online data with period changes and retries. |
| `apps/admin/src/screens/__tests__/dashboardMetrics.screen.test.tsx` | Six real-cache B1/R1 screen regressions with HTTP fixtures and controlled timers. |
| `apps/admin/src/screens/__tests__/panelMetrics.screen.test.tsx` | Preserve stale-response coverage with the additional active-state count. |
| `packages/api/src/services/panel-metrics.service.ts` | Count open acceptances by an explicit active-state predicate. |
| `packages/api/src/services/__tests__/panel-metrics.test.ts` | Disputed/unknown-state regressions and actual predicate filtering. |
| `docs/superpowers/plans/2026-12-15-tg141-implementation-evidence.md` | Record the fixes, red evidence and final validation. |
