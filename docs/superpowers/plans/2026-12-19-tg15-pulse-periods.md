# TG-15 | Weekly launch pulse reads and export

## Goal

For item 3 of the panel round, verify that the displayed signups and
exported weeks belong to the selected period, even when the previous
request finishes last. A stale CSV could mislead the weekly review.

## Boundaries

Add a screen test under `apps/admin/src/screens/__tests__`. Exercise
`/launch-pulse` and the real weekly service against synthetic HTTP
responses. Supply the current role and intercept the CSV writer.
The role matrix covers the rendered page, not backend authorization.
No product changes, browser downloads, production reads or migrations.

## Checks

1. Run the same checks as admin, super admin, operator and marketing.
   Start at eight weeks with valid data. Hold four weeks open. Check that
   the previous data cannot be exported. Select twelve weeks.
2. A late success or error from four weeks must leave the twelve-week
   result and CSV intact. Differentiate the partial week from the latest
   completed week. Distinguish missing samples from measured zeroes.
3. Fail the current selection. The old success cannot clear the error or
   enable export. Retry must request the failed period and restore export.
4. Remove the stale-response protection and the pending-data reset in
   separate disposable copies to confirm detection. Run the unchanged
   page with adjacent panel suites, type checking, lint and locale checks.

## Verification commands for the reviewer

From `apps/admin`, run
`pnpm exec vitest run launchPulseReads dashboardMetrics earningsMetrics panelMetrics`.
Follow up in the integrated panel on desktop and phone with authorized
test profiles. Verify the CSV file in each case and check the visible
period and the latest complete week's total.
