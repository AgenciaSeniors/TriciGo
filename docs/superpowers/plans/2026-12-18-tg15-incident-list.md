# TG-15 · Incident list reads

Section 7 includes incidents. Existing screen coverage checks the home link,
labels, actions and detail. This pass tests the list at `/incidents` with
synthetic HTTP reads. The real screen, capabilities and both read services
run locally. It does not test database permissions or deployed sessions.

1. Check the data source and visible actions for each role. Marketing reads
   the panel view. Operations and administrators read the incident table.
   No actions are submitted.
2. Exercise open, investigating and resolved tabs, pagination, resetting
   the page, a retry on page two and a late success or failure after
   switching tabs. Compare the table and compact cards.
3. In a separate reproduction, check whether the last full page offers
   another page without any results. Compare exact multiples of 20 with
   neighboring sizes on both read paths. Record the first and last visible
   rows and whether Previous restores the last real page.
4. Confirm the new tests detect regressions in a disposable copy, then run
   them against the clean base and the branch. Run the admin suite, type
   checking, lint, translation parity, area detection and PR checks.

The page imports services in the access and money review areas. Limit this
branch to screen tests and QA evidence. Any production change to the page
or those services needs a separate plan review.

## [TG-225](https://edua56621636.atlassian.net/browse/TG-225) · Next leads to a false all-clear

Medium priority, open. On Linux, panel 0.0.1, Vitest and jsdom on
`87c81bfd`, 2026-12-18 at 15:42 UTC, load 20 open reports plus one
resolved report. Choose **Abiertos**. With all 20 reports visible, Next
is still enabled. Select it. The screen says there are no open incidents.
Previous brings back all 20. The same problem occurs on page two with
40 open reports. Staff should reach the last report and stop there.

![Synthetic operator test with twenty open reports followed by the empty page](2026-12-18-tg15-incident-list.png)

Chromium rendered two test DOM snapshots offline. The capture shows the
operator path. The following table covers both request paths. No action
was submitted.

| Simulated role | Read source | 19, 21, 41 open reports | 20, 40 open reports |
| --- | --- | --- | --- |
| operator, admin, super_admin | `incident_reports` | 9 passed | 6 failed |
| marketing | `panel_incident_reports` | 3 passed | 2 failed |

### Cause and correction for review

- In `apps/admin/src/app/incidents/page.tsx` the screen enables Next
  whenever the current page contains exactly 20 rows. Both `getIncidents`
  implementations fetch at most 20 rows, so a complete final page and
  a page with more reports look identical to the screen.
- Introduce paged incident reads in `packages/api/src/services/admin.service.ts`
  and `packages/api/src/services/panel-read.service.ts`. Keep each source,
  role decision and status predicate, and use the existing `readPage` in
  `packages/api/src/pagination.ts` on each filtered query. Preserve the
  existing array-returning methods for callers that expect arrays.
- With a page size of 20 and `['created_at']` as the sort keys, the helper
  orders by creation time descending then ID ascending. It reads inclusive
  ranges 0–20, 20–40, 40–60. The extra row determines whether Next is enabled
  and never appears twice. Passing 21 as the page size to the old methods
  would also move the next offset and skip a report.
- Publish the visible rows and `hasMore` together only after the latest
  request succeeds. Clear both on a current error. Retain the role-ready
  check, tab reset, retry, action refresh and stale response guard.
- Verify both services with 20, 21, 40 and 41 matches, including equal
  creation times. Check that only the intended source is read. Rerun the
  screen regression below and the existing action and home-link cases.
  Coordinate access and money review before changing the route or services.

A separate in-memory check of the unmodified helper verified order arguments,
inclusive ranges, row continuity and the last-page flag for 0, 1, 19, 20,
21, 39, 40, 41, 60 and 61 reports. The screen still uses the old reads.

### Reusable regression

Append this block to `apps/admin/src/screens/__tests__/incidentList.screen.test.tsx`
in a disposable copy of this branch. Run
`pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2 incidentList.screen`.
The eight permanent cases and twelve controls pass. The eight full-page
cases fail with `expected true to be false`. After a fix, all 28 should pass.

```tsx
for (const role of roles) {
  it.each([19, 20, 21, 40, 41])('stops after the last open report for ' + role + ' with %i matches', async count => {
    panel.role = role;
    const rows = reports(count);
    const api = serve(backend, source(), [...rows, report(42, 'resolved')]);
    await open();
    await tab('open');
    for (let offset = 0; offset < count; offset += 20) {
      if (offset > 0) await press(next());
      expectPage(rows.slice(offset, offset + 20));
      expect(Number(api.lastPage().get('offset'))).toBe(offset);
      expect(api.lastPage().get('status')).toBe('eq.open');
    }
    const enabled = !isDisabled(next());
    if (enabled) {
      await press(next());
      expect(api.lastPage().get('offset')).toBe(String(count));
      expect(screenText()).toContain(tr('admin:incidents.empty_calm_title'));
      await press(previous());
      expectPage(rows.slice(-20));
    }
    expect(enabled).toBe(false);
  });
}
```

## QA verification

In a disposable copy the eight permanent tests failed after reversing
the action check, removing the page reset and allowing late responses.
All eight passed on an unmodified copy of `87c81bfd` with the new tests,
and again on the branch. The register updates from #1584, #1594, #1612
and this change merged to identical content in all 24 orders.

The complete admin run with two workers passed 904 tests in 62 files.
Admin type checking passed. Lint reported 16 warnings in unchanged files
and no errors. Translation checks passed for five namespaces and two
locales. The branch has no changes in sensitive review areas.
