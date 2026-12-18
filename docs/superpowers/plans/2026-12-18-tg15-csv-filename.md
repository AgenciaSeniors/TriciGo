# TG-15 · Date on CSV downloads

[Reservation 12325](https://edua56621636.atlassian.net/browse/TG-15?focusedCommentId=12325) covers only the date suffix of CSV files exported from the admin panel. The panel shows Cuba dates. Using the UTC day for the download name can label a late evening report with tomorrow's date, including next year on December 31.

1. Freeze the clock around midnight in Cuba in ordinary winter, summer and the 2026–27 extended summer period. Exercise the real CSV formatter, capture the download attribute in jsdom and prevent file or network access.
2. Run the tests against `435897fa` before changing the writer. Confirm that evening exports use tomorrow's date and midnight controls already pass.
3. Use the existing `utcIsoToHavanaLocal` conversion for the download date. Keep the prefix, ISO date shape, cell escaping, row data and all callers unchanged.
4. Repeat with different browser host zones, run the existing segment export and admin suite, types, lint, translations and PR checks. Record the failing and corrected examples.

The export helper only uses local utilities. No account, backend, amount, rate, entitlement or API change is involved. The writer, date and cell helpers, tests and plan match no sensitive paths in the review map. The local cross-review runner is unavailable.

## TG-275

[Low priority · TG-275](https://edua56621636.atlassian.net/browse/TG-275). Reproduced on December 18, 2026 at 21:04 UTC. The test calls the real export helper in jsdom with a synthetic row and intercepts the anchor click. No file was downloaded and no browser session or API was used.

At `2027-01-01T03:59:59Z`, it was still December 31 at 23:59:59 in Cuba. On `435897fa`, the download name was `segment_by_city-2027-01-01.csv`. With `b9c13743` it is `segment_by_city-2026-12-31.csv` and changes to January 1 one second later. The same boundary holds in January and July 2026.

![Three synthetic exports before and after the fix, from Vitest results](2026-12-18-tg15-csv-filename.png)

To reproduce the failure in a disposable checkout of `435897fa`, copy only `apps/admin/src/lib/__tests__/exportCsv.test.ts` from this branch, then run the first command. Repeat both on the branch.

```sh
TZ=UTC pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 src/lib/__tests__/exportCsv.test.ts
TZ=Pacific/Auckland pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 src/lib/__tests__/exportCsv.test.ts segmentExport.screen
```

Before the fix, the three evening cases failed and all three midnight controls passed. After the fix, 6 of 6 passed in UTC and 18 of 18 passed with the segment screen tests in Auckland. A manual download in the panel remains pending.
