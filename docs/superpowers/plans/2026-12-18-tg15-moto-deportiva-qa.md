# TG-15 · Moto Deportiva panel reads

Section 11 covers the overview, pilots, waitlist and period metrics. The
existing risky actions tests cover notice confirmations. This pass exercises
only reads, through the real screen and API with intercepted HTTP.

## Plan

1. Verify the four operating statuses separately from the card visibility
   flag, including the earlier overview shape. Check pilots with different
   connection states, the last notice, and empty lists.
2. Search the synthetic waitlist by partial name and phone. Verify missing
   values and local filtering, and keep the overview count independent.
3. Check the 30-day default, 7 and 90-day requests, selected button, metric
   values and the pilot hours retention note. Deliver responses in both
   orders, including an error, using controlled promises.
4. Exercise a rejected read and missing RPCs. Verify that changing the
   metrics period can recover independently of the other sections.
5. Reproduce any real discrepancy outside the passing suite. Run isolated
   mutations and a clean baseline, the admin suite, types, lint, translation
   checks and review areas.

## Boundaries

The page and service fall under dispatch, the route guards under access,
and the reference migrations under schema. Only tests and evidence change.
The three read RPCs use POST. Verify their paths, methods and period bodies.
Do not toggle the service, alter any roster, send notices or touch rides or
fares. This screen harness does not exercise middleware or a live database.

## Verification

Run `pnpm --filter @tricigo/admin exec vitest run motoDeportiva.screen`.

- In a disposable copy of `97b084b7`, all 14 tests failed when the page
  displayed raw status codes, reversed pilot connectivity, assumed the card
  switch always existed, mishandled overview errors and search terms, showed
  completed trips in place of requests and kept old totals on failure.
- All 14 passed with the original page on a clean copy of `97b084b7` and on
  the branch. These include a slow waitlist and rapid period changes with
  metrics replies arriving in request order.
- `pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2` passed all
  828 tests across 55 files. Admin type checking and translation checks
  passed. Admin lint reported 16 warnings in untouched files and zero errors.
  The review area check reported no sensitive changes.

## [TG-197](https://edua56621636.atlassian.net/browse/TG-197) · Late metrics replace the selected period

Open, medium priority. Start on the 30-day overview. Select 7 days and then
90 days before the first response arrives. Deliver the 90-day reply first.
The 90-day button stays selected even when the 7-day result arrives last and
replaces the totals. This also affects the displayed revenue. No fares or
payments changed in this test.

| 90-day result | Late 7-day reply | Expected final requests | Observed final requests |
| --- | --- | --- | --- |
| 180 requests | 14 requests | 180 | 14 |
| 180 requests | Error | 180 | Unavailable |
| Error | 14 requests | Unavailable | 14 |

The two controls delivered the 7-day response first, once with success
and once with an error. Both kept the final 90-day result. The three rows
above failed in a separate run against `97b084b7`.

An additional isolated test held the initial 30-day reply, switched to 7
days, then back to 30. The new 30-day reply displayed 60 requests. Releasing
the first 30-day reply changed that to 58. Both replies had `days: 30`, so a
period comparison alone would miss this case.

![Synthetic test showing 90 days still selected as requests go from 180 to 14](2026-12-18-tg15-moto-deportiva.png)

Chromium rendered two snapshots of the metrics section from the test DOM
offline with the panel stylesheet. All figures are synthetic.

The effect in `apps/admin/src/app/moto-deportiva/page.tsx:90-104` calls
`loadMetrics` for each period. Both success and failure update the same
state unconditionally. A follow-up should ignore superseded requests in
both paths, including when someone revisits the same period, and avoid
showing previous totals as the new period while it loads.

### Standalone failing reproduction

In a disposable copy of `97b084b7`, save the following test alongside
`pagingFixture.ts` as `apps/admin/src/screens/__tests__/tg15MotoRace.screen.test.tsx`.
Run `pnpm --filter @tricigo/admin exec vitest run tg15MotoRace.screen`.
Expected output before a fix includes `expected '14' to be '180'`,
`expected 'unavailable' to be '180'`, and `expected '14' to be 'unavailable'`.

```tsx
import { expect, it } from 'vitest';
import { flush, getButton, getByText, press, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import Moto from '@/app/moto-deportiva/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { deferred } from './pagingFixture';

function reply(days: number, failed = false) {
  if (failed) return json({ message: 'Unavailable' }, { status: 400 });
  return json({
    days, subscribers_now: 0, subscribers_new: 0, notices_sent: 0, people_notified: 0,
    requests: days * 2, completed: days, canceled: days, switched_to_moto: 1,
    revenue_cup: days * 500, first_ride_people: 2, pilot_hours_online: Math.min(days, 30),
  });
}

it.each([
  ['ordered', false, false], ['ordered', true, false], ['late', false, false],
  ['late', true, false], ['late', false, true],
] as const)('%s replies with 7-day error %s and 90-day error %s', async (order, err7, err90) => {
  const backend = installFakeSupabase();
  const path = '/rest/v1/rpc/admin_moto_deportiva_';
  backend.onPath(path + 'overview', () => json({
    active: false, status: 'off', visible: true, waitlist_count: 0, last_notice_at: null, pilots: [],
  }));
  backend.onPath(path + 'subscribers', () => json({ subscribers: [] }));
  const seven = deferred(), ninety = deferred();
  backend.onPath(path + 'metrics', req => {
    const days = (req.body as { p_days: number }).p_days;
    if (days === 7) return seven.promise;
    if (days === 90) return ninety.promise;
    return reply(30);
  });
  await renderScreen(() => <AdminToastProvider><Moto /></AdminToastProvider>);
  await press(getButton('7 días'));
  await press(getButton('90 días'));
  expect(backend.requests.filter(r => r.path === path + 'metrics').map(r => r.body))
    .toEqual([{ p_days: 30 }, { p_days: 7 }, { p_days: 90 }]);
  const read = () => {
    expect(getButton('90 días').getAttribute('aria-pressed')).toBe('true');
    const section = getByText('Métricas').closest('section')!;
    return Array.from(section.querySelectorAll('p')).find(p => p.textContent === 'Pedidos')
      ?.nextElementSibling?.textContent ?? 'unavailable';
  };
  if (order === 'ordered') {
    seven.release(reply(7, err7));
    await flush();
  }
  ninety.release(reply(90, err90));
  await flush();
  const expected = err90 ? 'unavailable' : '180';
  expect(read()).toBe(expected);
  if (order === 'late') {
    seven.release(reply(7, err7));
    await flush();
  }
  expect(read()).toBe(expected);
});
```
