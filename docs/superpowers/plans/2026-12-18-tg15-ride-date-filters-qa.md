# TG-15 · Ride directory by city and Havana date

Section 5 covers ride list filters. The existing screen tests check the
home link for today, party search, status, payment, service, sorting and
pagination. Date utilities and API tests cover individual conversions.
This pass enters dates in the actual panel and checks the linked rides
and the independent total with the same synthetic responses.

1. Exercise both date controls together and separately. Check the first
   and last included instants and their neighbors for a short Havana day,
   a repeated midnight, and the extended UTC−4 winter at year end.
2. Change city and status, including a switch from page two. Check that
   rows and totals retain the selected dates and restart at the first row.
   Clear filters from an empty combination and from the advanced controls.
3. Delay a previous query and fail a current one. Check recovery with
   filters intact. Check that the date controls work independently of the
   city choices.
4. Verify the new cases against temporary regressions, an unmodified
   baseline and the branch. Run panel tests, types, lint, translation
   checks, area classification and the PR gate.

The route imports access and dispatch code. Only tests and evidence change.
Use synthetic roles and intercepted reads with the real screen and service.
No active trips, live data, exports, ride actions, prices or account changes.
Browser sessions and database authorization are outside this check.

## [TG-222](https://edua56621636.atlassian.net/browse/TG-222) · Failed list announced as empty

Low priority, open. Linux, admin 0.0.1, Vitest and jsdom on `f9456756`,
2026-12-18 at 15:12 UTC. Set **Desde** to December 31, 2026 and select
the synthetic city North. Return one match for the count and HTTP 400
for the page. The table reports a load error while the pagination live
region says there are no results. Restore the row response and retry.
The same filter now shows one trip.

![Synthetic operator snapshots of the failed page and successful retry](2026-12-18-tg15-ride-date-filters.png)

Chromium rendered the two test DOM snapshots offline using the panel
stylesheet. The selected city was restored from the test because the
HTML snapshot omits the live select value.

### Reusable regression

In `apps/admin/src/screens/__tests__/rideDateFilters.screen.test.tsx`,
apply the following assertion to the retry case in a disposable copy.
Run `pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2 rideDateFilters.screen`.
Keep the existing successful empty cases as controls.

```diff
   expect(screenText()).toContain(tr('admin:common.load_error'));
   expect(screenText()).not.toContain(tr('admin:rides.empty_filtered_title'));
+  expect.soft(summary()).not.toBe(tr('admin:pagination.empty'));
   fail = false;
```

A separate run repeated the failure and the successful empty control with
operator, marketing, admin and super admin roles supplied by the test.
The soft assertion allows the same case to check recovery.

```text
AssertionError: expected 'Sin resultados' not to be 'Sin resultados'
Tests  4 failed | 4 passed (8)
```

### Correction proposal for review

`usePanelList` supplies zero rows and an error after a rejected page
request. `DataTable` already withholds the empty panel, but still passes
zero to `DataTablePagination`. TG-216 addressed the separate driver
directory. The rides route imports access code and the shared table
also serves other lists. Coordinate with the panel empty-state work
in TG-155 before changing the component.

1. Test a change in a disposable copy of `apps/admin/src/components/data/DataTable.tsx`.
   Pass `summaryLabel={error ? () => '' : undefined}` to `DataTablePagination`.
   This suppresses the incorrect announcement and keeps Previous available
   on later pages. Leave counts, query identity and retry logic untouched.
2. Require a visible error and a working retry for each role. Check that
   a successful empty response still announces no results and the first
   successful retry restores the count. Check Previous after a later page
   fails and normal paging after recovery.
3. Before shipping, check the other paginated tables, rerun the admin suite,
   verify the live region in a browser and review the chosen paths. Keep
   this PR limited to tests and evidence.

### Isolated results

- With the single added assertion above, the unmodified application
  failed the retry case and passed the other eight. With the proposed
  summary change, all nine passed.
- A separate run in the candidate copy passed 14 tests. That covered the
  four failures, four empty controls, navigating back and retrying a failed
  second page, and five existing panel component tests. The candidate has
  no changes in the delivery branch.
- For the nine permanent cases, using raw dates and breaking reset and
  retry in a temporary copy produced nine failures. Restoring date
  conversion and removing the late-page guard instead left four failures
  covering both clear actions, switched cities and retry.
- All nine passed on the clean base with only the tests added and on the
  branch. Applying the QA register patches from #1584, #1594 and this
  branch in all six orders produced identical files.

### Branch validation

The full admin run with two workers passed 885 tests in 61 files.
Admin type checking passed. Lint reported 16 warnings in unchanged
files and no errors. Translation checks passed for five namespaces
and two locales. The diff contains no sensitive review area.
