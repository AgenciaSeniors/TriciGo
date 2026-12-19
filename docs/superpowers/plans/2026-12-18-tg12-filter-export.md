# TG-312 · Exporting driver trips after switching filters

## Goal and boundaries

Reproduce the report that a CSV can contain trips hidden by the current filter.
Observe the driver tab and the final text delivered to the file writer in a
local screen test. Keep the network, native file writer and share sheet simulated.
Do not edit the product, the CSV format, the query, any amounts, or shared filters.

## Cases

Load a completed trip, select canceled trips and hold the next read. Check whether
export remains actionable during the wait and after an error. Verify that a
successful read exports only its own row, an empty result hides the button and
retrying a failed read restores export for the new results. Confirm both filters
and read-only requests. Record the current behavior before proposing a fix.

## Plan review

Independent review of the proposed product change is pending. The runner is absent.

Work ID `tg312-driver-filter-export-plan`. No verdict has been issued. Review
the following proposal with the access, dispatch and money checklists before
changing runtime code. This PR contains only QA evidence and test cases.

## Evidence

On 2026-12-18 at 23:52 UTC the driver 1.8.1 screen at `0665fa4c` sent
`in.(completed,disputed)` and then `in.(canceled)` to the local fake service.
The Alpha card disappeared, but pressing Exportar CSV still sent the Alpha
row to the mocked writer while the second read was held and after a 503.
The successful and retry paths exported only Bravo. An empty result removed
the action. The screenshot combines DOM and intercepted rows in Chromium.
Native icons and styles are incomplete and the screenshot does not establish
behavior on a physical phone.

![Synthetic driver screen and both intercepted rows](2026-12-18-tg12-filter-export.png)

In `apps/driver/app/(tabs)/trips.tsx`, the first-page read keeps the previous
array until a successful replacement. Loading and error states hide the
list. The header still checks only `trips.length` and `handleExportCSV`
serializes that old array. Guarding stale responses in TG-208 does not cover
the array already present before a filter switch. The format change in #1565
and the pagination and profile removal checks in #1619 are independent.

## Proposed follow-up, pending review

1. In the driver tab, derive one export eligibility condition used by both
   the header and the handler. Require visible results for the active driver
   and filters. Prevent exporting old rows across a filter change, including
   the render before the read effect starts. Bind the accepted first page to
   its driver and filter selection. Do not rely on loading alone.
2. Keep replacement and pagination semantics separate. Preserve existing
   deduplication, CSV columns and pricing. Verify that an ordinary refresh or
   append cannot silently select an older filter or another driver.
3. Enable the two conditional regression cases permanently once corrected.
   Repeat with quick filter changes, a late answer, clearing filters, empty
   results, changing driver and a retry. Preserve the existing history tests.
4. On test devices, throttle the second read and separately interrupt it.
   Check that export is unavailable until the correct cards appear. Inspect
   only synthetic trip identifiers locally and dismiss the share sheet.
   Repeat on Android and iOS. No physical device was used here.

## Verification commands for the reviewer

Run from the checkout root after installing the workspace dependencies.

```sh
rg -n 'setTrips|handleExportCSV|trips.length|setLoading|setError' 'apps/driver/app/(tabs)/trips.tsx'
cd apps/driver
pnpm exec vitest run --maxWorkers=2 driverFilteredExport driverTripPages tripHistoryStatus
DRIVER_FILTER_EXPORT_REPLAY=1 pnpm exec vitest run --maxWorkers=1 driverFilteredExport
```

The ordinary run includes three passing export controls. The explicit replay
is expected to fail in the two unsafe states on this revision. It does not
write a real CSV or open a share sheet. No reviewer approval is implied.
