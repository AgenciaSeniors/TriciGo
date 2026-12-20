# TG-186 · A promotion changes between the editor save and its compatibility retry

## Plan for independent review

The [TG-15 QA matrix](2026-12-18-tg15-promotions-qa.md) compares a stale
editor with another edit before the first request. Here the first request
still has a current row. Return a schema error for a tolerated field, then
simulate a change by another editor **between attempts**. Verify both the
saved terms and the notification prompt. Include an unchanged control and
an unrelated rejection. Use the real page and service, a synthetic backend
and a modal observer. Never confirm or send a notification. Keep TG-187
and the separate notify timestamp update out of this reproduction.

## Evidence on `757db753`

In the three simulated roles (marketing, admin, super_admin), open an
active public promotion at revision 7, with a 10% discount and no usage
cap. Set the cap to 8. Respond to the first PATCH with a synthetic
PGRST204 schema-cache error for `first_ride_only`. Change the backing row
before the retry. Check the stored terms, success toast and whether the
page passes a notice to the confirmation modal. The modal observer only
records that the prompt would be requested.

| Change between PATCH attempts | Result with the existing service | Expected |
| --- | --- | --- |
| None | Caps at 8 and requests confirmation | Same |
| Revision 8, discount 20% | Restores 10%, sets cap 8 and announces success | Keep 20%, no cap, report conflict |
| Pause only, still revision 7 | Reactivates, sets cap 8 and announces success | Keep paused, no cap, report conflict |
| First response is an unrelated validation error | One attempt, no confirmation | Same |

All six stale cases also requested a notification prompt. The six
controls passed. The existing 13 lifecycle tests passed. The mock models
the two filters a guarded edit would need. It cannot establish that an
older production schema exists or that any real notification was sent.

## Proposed change after independent review

1. In `apps/admin/src/app/promotions/page.tsx`, capture the original ID,
   revision and active flag at editor open. Keep this immutable snapshot
   separate from editable fields and the list, which can refresh later.
2. Add a guarded editor operation in
   `packages/api/src/services/promotion.service.ts`. Use the original
   ID, revision and active flag in the same conditional write. A preliminary
   read leaves a race. Migration 00666 allows a pause without advancing
   the revision, so both original values matter. Do not change the generic
   update used to mark a sent notification.
3. Construct both attempts from the same predicate and request a returned
   row on each. Strip only tolerated payload columns for a confirmed
   compatibility error. Never drop a condition. A missing revision column
   cannot justify retrying by ID alone. Do not retry ordinary errors,
   connection failures or ambiguous acknowledgements as schema errors.
4. Confirm success only on one matching returned row. Use that row for
   subsequent eligibility checks. For zero matches, avoid the success toast
   and notification prompt, discard the stale editor and reload the list.
   Show a localized conflict message across all three languages. Coordinate
   the zero-row response with TG-187. Keep genuine failures distinct.
5. With the implementation, assert the exact predicates on both attempts
   and add fresh, stale, deleted and unsupported-schema cases. Repeat with
   two isolated panel sessions and synthetic data under the intended roles.
   Do not send a broadcast. A screen fixture does not validate database
   triggers, RLS, privileges or real concurrency.

## Plan review

Work ID `tg186-promo-retry-plan`. Requires independent **money and access**
review. The promotions route imports the promotion and notification
services. The runner is unavailable. No implementation or schema change
is included, and no approval has been recorded.

## Verification commands for the reviewer

Save the following block in a disposable checkout as
`apps/admin/src/screens/__tests__/tg186Retry.screen.test.tsx`.
The isolated diagnostic intentionally fails on the baseline.

```sh
pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 promotionLifecycle.screen
pnpm --filter @tricigo/admin exec vitest run --maxWorkers=1 tg186Retry --reporter=verbose
```

```tsx
import { expect, it, vi } from 'vitest';
import { getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import Promotions from '@/app/promotions/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const role = vi.hoisted(() => ({ current: 'marketing' }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: role.current, loading: false }) }));
vi.mock('@/components/ui/NotifyAllModal', () => ({
  NotifyAllModal: ({ notice }: { notice: unknown }) => notice ? <div>OFFER_SEEN</div> : null,
}));

for (const scenario of ['unchanged', 'new terms', 'paused', 'unrelated rejection']) {
  it.each(['marketing', 'admin', 'super_admin'])(scenario + ' during retry as %s', async current => {
    role.current = current;
    const backend = installFakeSupabase();
    let attempts = 0;
    const row = {
      id: 'synthetic', code: 'DEMO', revision: 7, type: 'percentage_discount',
      discount_percent: 10, is_active: true, max_uses: null, current_uses: 0,
      created_at: '2026-01-01T00:00:00Z', valid_from: '2026-01-01T00:00:00Z',
      valid_until: null, is_public: true, notify_on_publish: true, notified_at: null,
    };
    backend.onPath('/rest/v1/promotions', req => {
      if (req.method === 'GET') return json([row]);
      if (req.method !== 'PATCH') return json({}, { status: 400 });
      attempts++;
      if (attempts === 1) {
        if (scenario === 'unrelated rejection') return json({ message: 'Invalid value' }, { status: 400 });
        if (scenario === 'new terms') Object.assign(row, { revision: 8, discount_percent: 20 });
        if (scenario === 'paused') row.is_active = false;
        return json({ code: 'PGRST204', message: "Could not find 'first_ride_only' in the schema cache" }, { status: 400 });
      }
      const q = new URLSearchParams(req.path.split('?')[1]);
      const match = q.get('id') === 'eq.synthetic'
        && (!q.has('revision') || q.get('revision') === 'eq.' + row.revision)
        && (!q.has('is_active') || q.get('is_active') === 'eq.' + row.is_active);
      if (match) Object.assign(row, req.body);
      return q.has('select') ? restRowsResponse(req, match ? [row] : []) : new Response(null, { status: 204 });
    });
    await renderScreen(() => <AdminToastProvider><Promotions /></AdminToastProvider>);
    await press(queryAllButtons('Editar')[0]!);
    await typeInto(getField('∞'), '8');
    await press(getButton('Guardar'));
    const patches = backend.requests.filter(req => req.method === 'PATCH');
    expect(attempts).toBe(scenario === 'unrelated rejection' ? 1 : 2);
    expect(patches[0]?.body).toMatchObject({ max_uses: 8, is_active: true, first_ride_only: false });
    if (attempts === 2) {
      expect(patches[1]?.body).not.toHaveProperty('first_ride_only');
      expect(patches[1]?.body).not.toHaveProperty('is_public');
    }
    expect({
      discount: row.discount_percent, active: row.is_active, cap: row.max_uses,
      success: screenText().includes('Promoción actualizada'), offer: screenText().includes('OFFER_SEEN'),
    }).toEqual({
      discount: scenario === 'new terms' ? 20 : 10, active: scenario !== 'paused',
      cap: scenario === 'unchanged' ? 8 : null, success: scenario === 'unchanged', offer: scenario === 'unchanged',
    });
  });
}
```
