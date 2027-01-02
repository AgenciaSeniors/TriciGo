# TG-15 · Panel promotion lifecycle

Section 9 covers promotion creation, activation, pausing and deletion refusal.
Existing tests cover service query building and the notification dialog. Exercise
the page using real capability checks, translations and services with synthetic
auth and intercepted HTTP. Keep campaign, date-window and visual changes out.

## Plan

1. Check invalid input, code normalization, discount fields, maximum uses and
   the recorded author. Reject a duplicate and retry without losing the draft.
2. Activate the displayed revision and pause the same promotion from the row
   actions. Test marketing and both administrator roles. Simulate a concurrent
   change or pause and check that the UI follows the refreshed state.
3. Cancel a deletion and then simulate the marketing refusal from migration
   00666 for a used promotion. Verify no success message or history rewrite.
   Exercise a separate foreign key refusal without assuming all roles share
   marketing's deletion policy.
4. Check edit-form activation separately for stale overwrites. Document any
   independent failure without changing runtime behavior.
5. Compare the same test file against two isolated archives of master with
   deliberate regressions in one only. Run the full admin suite, types, lint,
   i18n and review area checks.

## Scope and limits

The page and its promotion and notification dependencies involve money and
access review. Changes are limited to the test, this plan and the QA findings table.
Local responses cannot
prove server enforcement, discount redemption, audit persistence or device
behavior. No live codes, campaigns, broadcasts or payments are involved.

## TG-186 and TG-187 · Editing a changed or deleted promotion

The row's Activate action calls `promotionService.approve` with the displayed
revision. The edit form uses a different path. In `apps/admin/src/app/promotions/page.tsx`,
`handleSave` calls `promotionService.update(editingId, payload)` with the old
content and the selected active state. In `packages/api/src/services/promotion.service.ts`,
the update filters only on the ID and does not request the affected row.

| Case | Simulated change while the editor is open | Observed result | Expected result |
| --- | --- | --- | --- |
| Control | None | The code activates at 10% and the UI reports success. | Same. |
| TG-186 | The discount changes from 10% to 20% and the revision advances from 7 to 8. | The old form sends 10% with activation enabled and overwrites the newer terms. | Preserve the new terms and request review before activation. |
| TG-187 | The row is deleted. | The PATCH matches no rows. The UI still reports a successful update. | Explain the record is no longer available and refresh the list. |

### Isolated reproduction

Save this file as `apps/admin/src/screens/__tests__/tg15PromoMatrix.screen.test.tsx`
in a disposable checkout at `97b084b7` and run
`pnpm --filter @tricigo/admin exec vitest run tg15PromoMatrix.screen`. The
fixture applies ID and revision predicates and returns HTTP 204 for a PATCH
without a returned representation. It does not emulate database triggers.

```tsx
import { expect, it, vi } from 'vitest';
import { getByText, getButton, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import Promotions from '@/app/promotions/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const role = vi.hoisted(() => ({ current: 'marketing' }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: role.current, loading: false }) }));

for (const scenario of ['normal', 'edited', 'deleted']) {
  it.each(['marketing', 'admin', 'super_admin'])(scenario + ' row as %s', async current => {
    role.current = current;
    const backend = installFakeSupabase();
    let deleted = false;
    const row = {
      id: 'promo', code: 'DEMO', revision: 7, type: 'percentage_discount', discount_percent: 10,
      is_active: false, current_uses: 0, max_uses: null, valid_until: null, valid_from: '2026-01-05T12:00:00Z',
      created_at: '2026-01-05T12:00:00Z', is_public: true, notify_on_publish: false, notified_at: null,
    };
    backend.onPath('/rest/v1/promotions', req => {
      if (req.method === 'GET') return json(deleted ? [] : [row]);
      const query = new URL(req.path, 'https://example.invalid').searchParams;
      const matches = !deleted && query.get('id') === 'eq.promo' &&
        (!query.has('revision') || query.get('revision') === 'eq.' + row.revision);
      if (req.method === 'PATCH' && matches) Object.assign(row, req.body);
      return new Response(null, { status: 204 });
    });
    await renderScreen(() => <AdminToastProvider><Promotions /></AdminToastProvider>);
    await press(queryAllButtons('Editar')[0]!);
    deleted = scenario === 'deleted';
    if (scenario === 'edited') Object.assign(row, { revision: 8, discount_percent: 20 });
    await press(getByText('El código se puede canjear').querySelector('input')!);
    await press(getButton('Guardar'));
    const patch = backend.requests.find(r => r.method === 'PATCH');
    expect(patch?.path).toContain('id=eq.promo');
    expect(patch?.body).toMatchObject({ is_active: true });
    if (scenario === 'edited') expect(row.discount_percent).toBe(20);
    if (scenario === 'normal') expect(row.is_active).toBe(true);
    expect(screenText().includes('Promoción actualizada')).toBe(scenario === 'normal');
  });
}
```

The isolated run produced these results.

```text
PATCH /rest/v1/promotions?id=eq.promo
TG-186  expected 10 to be 20
TG-187  expected true to be false
Tests 6 failed | 3 passed (9)
```

The same two failures occurred for marketing, admin and super_admin.
No actual redemption or financial impact was measured. The failing matrix
stays outside the passing suite. A fix needs independent money and access
review. Filter editor saves by ID and the displayed revision, including any
compatibility retry that strips unsupported columns. Require a returned row
before reporting success or offering notifications. Refresh on a missing
match and check how a stale edit handles a concurrent pause.

## Local evidence for the passing suite

Run `pnpm --filter @tricigo/admin exec vitest run promotionLifecycle.screen`.
The same 13 cases passed on the branch and in an archive of `97b084b7` and
failed in a second archive with these deliberate regressions applied together.

| Cases | Regression detected |
| ---: | --- |
| 6 | Skip uppercase normalization on three discount types and a duplicate retry, accept zero uses, or hide the warning when the server leaves a code paused. |
| 5 | Send revision zero for row activation by three roles and after a concurrent change, or report success after another user already paused the code. |
| 2 | Attempt deletion against the wrong record, tested with a marketing refusal and a separate foreign key refusal. |

The tests check the proposed discount and author, inspect the revision and
state filters, cancel before confirming deletion and capture the entire write
sequence. The marketing refusal uses `P0001` and `promo_delete_blocked` from
00666. The simulated `23503` response exercises a separate UI fallback.

The full admin suite passed 800 tests in 53 files with
`pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2`.
Admin type checking and `pnpm check:i18n` passed. Admin lint reported
zero errors and 16 warnings in unchanged files.
