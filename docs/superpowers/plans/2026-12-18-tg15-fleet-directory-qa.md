# TG-15 · Fleet directory reads

Section 12 covers fleets. The dashboard suite already checks the pending
link's status parameter. This pass checks what staff actually see on
`/businesses` after the account, fleet and pending member reads settle.

1. Distinguish companies from fleet applications before approval and from
   existing fleet owners. Check pending review counts and links per account.
2. Check reviewable and closed statuses, an empty filter, and paging across
   the first 20 accounts. Confirm the filter resets the page and scopes the
   fleet reads to the visible accounts.
3. Delay a member lookup across a filter change. Neither old results nor old
   failures should replace the current list. Fail each read independently and
   retry without treating a failed lookup as zero pending members.
4. Exercise the screen against temporary regressions and the original page.
   Run panel tests, types, lint, translation parity and review area checks.

The page imports services classified under access and money. The changes
are tests and documentation only. Use fictional accounts, intercepted reads
and the real service implementations. No map, detail screen, approvals,
messages, money changes, real accounts or live requests. This does not
verify middleware, database authorization or a browser session.

## Verification

Run `pnpm --filter @tricigo/admin exec vitest run fleetDirectory.screen`.
All ten cases failed in an isolated copy of `e98aee66` with regressions
introduced together. The altered page relied on the ownership flag alone,
ignored request order and read errors, retained the old page offset and
lost the empty state heading. All ten passed against a clean copy of the
same commit and on this branch. The fixtures allow only GET requests to
the accounts, fleets and members tables.

The full panel suite passed 842 tests across 57 files with
`pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2`. Type and
translation checks passed. Admin lint reported 16 warnings in unchanged
files and no errors. Review areas reported no sensitive changes.

## [TG-199](https://edua56621636.atlassian.net/browse/TG-199) · Empty page after a full final page

Open, medium priority. The directory offers another page when the final
page contains exactly 20 accounts. Choosing Next then displays the same
empty state as a directory with no accounts. Previous restores the list.

The table summarizes a separate screen test against `e98aee66`, run on
Linux with Vitest and jsdom at 10:55 UTC on 2026-12-18. The directory is
shared by operator, admin and super admin. This test mounts it directly
with no session and no middleware.

| Fictional accounts | Page checked | Expected Next | Actual |
| --- | --- | --- | --- |
| 19 | 1 | Disabled | Disabled |
| 20 | 1 | Disabled | Enabled, page 2 empty |
| 21 | 2 | Disabled | Disabled |
| 40 | 2 | Disabled | Enabled, page 3 empty |
| 41 | 2 | Enabled | Enabled |

![Synthetic test showing the last account and the empty next page](2026-12-18-tg15-fleet-directory.png)

Chromium rendered the bottom of the first table and the subsequent empty
screen from test DOM snapshots offline with the panel stylesheet.

In `apps/admin/src/app/businesses/page.tsx:174`, the page derives
`hasMore` from `accounts.length === PAGE_SIZE`. The service requests exactly
20 rows. These responses cannot distinguish 20 results from 21. TG-146
addressed a similar issue on pricing. A follow-up could request one extra
row while keeping the page stride at 20 and excluding the extra row from
the displayed accounts and the fleet lookups.

### Standalone reproduction

In a disposable checkout of `e98aee66`, save the following test as
`apps/admin/src/screens/__tests__/tg15FleetDoc.screen.test.tsx`.
Run `pnpm --filter @tricigo/admin exec vitest run tg15FleetDoc.screen`.
The 20 and 40 cases fail with `expected true to be false`. The other
three cases pass.

```tsx
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import Businesses from '@/app/businesses/page';
import { serve } from './pagingFixture';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

it.each([19, 20, 21, 40, 41])('stops at the last page with %i accounts', async count => {
  const backend = installFakeSupabase();
  const accounts = Array.from({ length: count }, (_, n) => ({
    id: 'sample-' + n, name: 'Sample ' + (n + 1), status: 'approved', is_fleet_owner: true,
    created_at: new Date(Date.UTC(2026, 10, 30 - n)).toISOString(),
    monthly_budget_trc: 0, current_month_spent: 0,
  }));
  const calls = serve(backend, 'corporate_accounts', accounts);
  backend.onPath('/rest/v1/driver_fleets', () => json(accounts.map(a => ({
    id: 'fleet-' + a.id, corporate_account_id: a.id,
  }))));
  backend.onPath('/rest/v1/fleet_members', () => json([]));
  await renderScreen(Businesses);
  const next = () => getButton('Página siguiente');
  if (count > 20) await press(next());
  const enabled = !isDisabled(next());
  if (enabled) {
    await press(next());
    if (count % 20 === 0) {
      expect(screenText()).toContain('Sin empresas aliadas');
      expect(calls.lastPage().get('offset')).toBe(String(count));
      await press(getButton('Página anterior'));
      expect(screenText()).toContain('Sample ' + count);
    }
  }
  expect(enabled).toBe(count === 41);
});
```
