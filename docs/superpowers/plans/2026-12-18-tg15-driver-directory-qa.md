# TG-15 · Driver directory filters and recovery

Section 4 covers the `/drivers` list. Existing screen tests check links from
the home page, server sorting, page size and the pending queue. This pass
covers how the additional controls combine and how the screen recovers
when its independent reads disagree or fail.

1. Compare the visible driver links and the filters sent for the list and
   counts after choosing province, vehicle, minimum rating, activity, trips
   and registration date. Check the time boundaries with a fixed clock.
2. Clear the combined controls and verify that a pending search cannot
   reapply an old filter. Check a rapid change with a delayed first reply.
3. Fail a counter independently of the page. Fail the page independently
   of the counters and retry with the same filters. Compare the result
   with a successful read that genuinely found no matching drivers.
4. Run deliberate regressions in an isolated copy and pass the same tests
   on the original source. Check the full admin suite, types, lint,
   translations, changed areas and the PR gate.

The route and read service fall under access review. Change tests and
evidence only. Use the real screen, list hooks and services, a synthetic
panel role and intercepted HTTP. No real profiles, exports, account actions,
live authorization checks or database access.

## Verification

Run `pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2 driverDirectory.screen`.

All 12 cases failed in an isolated copy of `f2cdfe01` with regressions
introduced together. That copy ignored province, connection, trips and
registration filters, left the search in place after clearing, replaced a
failed pending count with zero and dismissed the error on retry.

In a separate mutation, the page remained intact and the metadata hook lost
its cancellation and query identity checks. Both late province tests failed.
A delayed count and a delayed failure could each replace the current zero.

The same 12 cases passed on a second copy of `f2cdfe01` with the original
source and on the branch. The clock is fixed to test the 7 and 30 day
boundaries and the first millisecond outside each range. All requests in
the suite must be GET or HEAD reads of `panel_driver_profiles`.

The full panel suite passed 866 tests across 60 files with two workers.
Type and translation checks passed. Lint reported 16 warnings in unchanged
files and no errors. The branch has no sensitive area changes. The patches
to the shared QA register from PRs #1584 and #1594 and this change produced
the same document in all six application orders in disposable copies.

## [TG-216](https://edua56621636.atlassian.net/browse/TG-216) · Failed read presented as an empty directory

Open, medium priority. On `/drivers`, let the count requests succeed with
one driver pending review and none online. Return HTTP 400 for the row
request. The page reports the error and still claims there are no registered
drivers. Pagination also says there are no results. Retrying with a successful
response shows the pending driver without changing the filters.

The independent reproduction ran on Linux in Vitest and jsdom at 13:42 UTC
on 2026-12-18, on `f2cdfe01`. The same assertion failed for operator,
marketing, admin and super admin. All four controls with a successful empty
response passed. The role provider was simulated. No live accounts were used.

![Synthetic operator test showing an error and an empty state together, then one driver after retry](2026-12-18-tg15-driver-directory.png)

Chromium rendered two snapshots of the test DOM offline with the panel
stylesheet. The table and compact cards in `apps/admin/src/app/drivers/page.tsx`
both check for zero rows once loading ends. In `apps/admin/src/hooks/usePanelList.ts`
a rejected page read supplies an empty array alongside the error. The
pagination receives a row count of zero. A follow-up should retain the
failure state until a successful read, including if the alert is dismissed.
Only a successful empty response should produce an empty list message.

### Plan review (Claude Code, 2026-12-18)

Independent check of this section against `apps/admin/src/app/drivers/page.tsx`
and `apps/admin/src/hooks/usePanelList.ts` on `origin/master`:

- Confirmed: a rejected `getPage` stores `rows: []` with the error, and the
  table and compact cards only check `drivers.length === 0` after loading, so the
  empty texts appear. Pagination gets `rowCount: 0` and says "Sin resultados".
- Confirmed: `dismissError` drops the error text and keeps `rows: []`, so after
  dismissing the alert the page looked like a successful empty read.
- Also found: the header said "0 en esta página" during the failure.

What was adapted:

- The hook got an explicit `failed` flag instead of changing defaults. It is
  set only by a rejected read, survives `dismissError`, and is cleared by the
  next result. The other seven pages using `usePanelList` (notifications, rides,
  settings/pricing, users, wallet, wallet/gifts, wallet/receipts) do not read
  it, so nothing changes for them on a successful read or on a failure.
- The drivers page shows `drivers.load_error` in the table and the compact
  cards, hides the pagination and shows "Total no disponible" in the header
  while `failed`. The retry stays in the alert; after the alert is dismissed it
  moves into the table and cards, so there is always a way back.
- The reproduction lives as tests in `driverDirectory.screen.test.tsx` (four
  roles failing, four roles with a successful empty read, retry recovery and
  dismissal) instead of the throwaway `tg15DriverDoc` file.

### Standalone reproduction

Save the following file as `apps/admin/src/screens/__tests__/tg15DriverDoc.screen.test.tsx`
in a disposable copy of `f2cdfe01`. Run
`pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2 tg15DriverDoc.screen`.
The last assertion fails with `expected true to be false` for each failed
GET. It checks the empty message captured before retry.

```tsx
import type { ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import Drivers from '@/app/drivers/page';
import { countResponse, params } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));

for (const role of ['operator', 'marketing', 'admin', 'super_admin']) {
  it.each(['empty', 'failed'])('driver list ' + role + ' %s', async state => {
    panel.role = role;
    const backend = installFakeSupabase();
    const path = '/rest/v1/panel_driver_profiles';
    const empty = 'No hay conductores registrados aún';
    backend.onPath(path, req => {
      if (req.method === 'HEAD') return countResponse(state === 'empty' || params(req).has('is_online') ? 0 : 1);
      return state === 'empty' ? json([]) : json({ message: 'No se pudo consultar la lista' }, { status: 400 });
    });
    await renderScreen(Drivers);
    if (state === 'empty') {
      expect(document.querySelector('[role=alert]')).toBeNull();
      expect(screenText()).toContain(empty);
      return;
    }
    expect(document.querySelector('[role=alert]')).not.toBeNull();
    expect(screenText()).toContain('1 por aprobar');
    const message = screenText().includes(empty);
    backend.onPath(path, req => req.method === 'HEAD' ? countResponse(params(req).has('is_online') ? 0 : 1)
      : json([{ id: 'sample', full_name: 'Sample One', status: 'under_review', created_at: '2026-12-18T12:00:00Z' }]));
    await press(getButton('Reintentar'));
    expect(screenText()).toContain('Sample One');
    expect(message).toBe(false);
  });
}
```
