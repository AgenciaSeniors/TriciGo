# TG-15 · Last complete week in the panel funnel

## Goal and scope

Cover point 3 of TG-15 in a new admin screen test. Keep the real period picker,
funnel page, panel metrics service and Supabase client. Supply a synthetic clock
and HTTP responses. Do not change those dependencies, production reads,
permissions, schema or the existing Launch Pulse tests. This cannot establish
authorization for any role or replace the desktop and phone rounds.

## Cases and acceptance

- Select the previous complete week on Sunday 8 March 2026 in Havana. The
  requests and recorded acceptances must use the same Monday boundaries.
- Hold a count until Monday. The result must follow the new complete week
  without waiting for a poll, even though this interval contains 167 hours.
  Confirm both the conversion chart and the table.
- If focus returns in the same week, keep the data. After the boundary, refresh
  on focus and keep the selection.
- Fail one count. No partial totals may remain. Retry must fetch the selected
  week again and replace the error with the measured conversion.
- Check failures with disposable copies that drop the response-time period
  check, skip focus refresh or break retry. Keep those copies out of Git.

The main risks are mistaking the zero-row schema probe for a count, coupling
the fixture to request order and using browser-local dates. Inspect only HEAD
counts and compare the UTC bounds to independent literals.

## Verification commands for the reviewer

Run from the repository root with dependencies available.

```sh
(cd apps/admin && ../../node_modules/.bin/vitest run --maxWorkers=1 panelMetrics.screen funnelPeriod.screen testAccounts.screen)
(cd packages/api && ../../node_modules/.bin/vitest run --maxWorkers=1 panel-metrics.test)
(cd apps/admin && ../../node_modules/.bin/tsc --noEmit --incremental false)
node scripts/check-i18n-parity.mjs
node scripts/review-areas.mjs --base origin/master
```
