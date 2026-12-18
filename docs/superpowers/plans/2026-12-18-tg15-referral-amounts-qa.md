# TG-15 · Referral amounts in the panel

Section 9 covers the four CUP amounts on the referrals page. Service tests
already cover mapping and error codes. Exercise the actual card mounted by
the page, using the screen harness, real capability checks and services,
a synthetic panel role and intercepted HTTP.

## Plan

1. Check that the operator can read all four amounts without editing. Marketing
   can edit the amounts independently of paying referrals. Check both admin roles.
2. Confirm the first save includes only changed keys. Test driver fallback and
   welcome zeros, leading zeros, discard and the values returned by the server.
3. Reject a blank, negative, fractional or out-of-range amount before any save,
   even alongside a valid edit. Accept the largest supported integer.
4. Retry a failed load, retain a draft after a refusal, and prevent duplicate
   submissions while saving. Exercise the optional read after an incomplete
   success response. Investigate missing configuration separately.
5. Run against isolated copies of master, with deliberate regressions in one
   copy only. Check the full panel suite, types, lint, translations and areas.

## Boundaries

The page, card and service involve money. Role checks involve access.
Only tests and documentation change. All values and requests are synthetic.
No live configuration, rewards or account balances are touched. The tests
cannot establish database authorization, audit history or actual payouts.

## Verification

Run `pnpm --filter @tricigo/admin exec vitest run referralAmounts.screen`.

- All 14 cases failed against a disposable copy of `97b084b7` with regressions
  introduced together in the card. The copy allowed operator edits, submitted
  unchanged amounts, accepted invalid numbers, ignored discard, hid read
  failures and left fields enabled during save.
- The same 14 cases passed against a second copy of `97b084b7` with the
  original card and against this branch.
- `pnpm --filter @tricigo/admin exec vitest run --maxWorkers=2` passed all
  814 tests across 54 files on the branch.
- Admin type checking passed. Admin lint reported 16 warnings in untouched
  files and zero errors. Translation checks passed across five namespaces and
  two locales. The review area check reported no sensitive changes.

## [TG-190](https://edua56621636.atlassian.net/browse/TG-190) · Missing passenger bonus after a driver edit

Open, low priority. With no `referral_bonus_cup` row, edit only the driver
bonus from 100 to 200 CUP. The passenger field should keep showing the
500 CUP default. Instead, it shows 0 immediately after saving and 500 again
after reload. The request only contained the driver key.

| Passenger configuration | Marketing, admin and super admin (before → saved → reload) | Operator |
| --- | --- | --- |
| Missing | 500 → 0 → 500 (three failures) | 500, read only |
| Explicit zero | 0 → 0 → 0 | 0, read only |
| Explicit 500 | 500 → 500 → 500 | 500, read only |

The 12 synthetic cases ran separately from the regular suite. Nine controls
passed. The three failures reproduced the display inconsistency. The image
shows the marketing case. Chromium rendered three snapshots of the test DOM
offline with the panel stylesheet. This did not involve a deployed panel.

![Synthetic marketing test showing a passenger bonus of 500, then 0, then 500 after a driver-only edit](2026-12-18-tg15-referral-amounts.png)

### Why these simulated responses differ

The read in `packages/api/src/services/referral.service.ts` applies the
500 CUP default to a missing passenger bonus. Migration 00666 defines
`set_referral_amounts`. Its result uses `COALESCE(pc.value, '0'::jsonb)` for
every missing key. None of the later migrations through 00775 redefines the
function. The service treats the returned zero as explicit, and the card
uses the returned amounts as its new draft. We modeled that SQL response
without executing SQL. Whether a deployed environment has a missing key is
unknown. No payout behavior was tested.

For independent money and database review, consider returning the same
defaults as the read for missing keys while preserving explicit zero.
Recheck all three configurations after any fix.

### Standalone failing reproduction

In a disposable copy of `97b084b7`, save the snippet as
`apps/admin/src/screens/__tests__/tg15MissingAmount.screen.test.tsx`. Run
`pnpm --filter @tricigo/admin exec vitest run tg15MissingAmount.screen`.
The observed assertion was
`expected [ '0', '500' ] to deeply equal [ '500', '500' ]`.
Use `admin` or `super_admin` in the role mock to repeat with the other editors.

```tsx
import { expect, it, vi } from 'vitest';
import { getByText, getButton, press, renderScreen, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import Referrals from '@/app/referrals/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'marketing', loading: false }) }));

it('keeps the missing passenger bonus fallback when saving another amount', async () => {
  const backend = installFakeSupabase();
  const amounts = {
    referral_bonus_driver_cup: 100, referral_welcome_bonus_cup: 0, referral_welcome_bonus_driver_cup: 0,
  };
  backend.onPath('/rest/v1/referrals', () => json([]));
  backend.onPath('/rest/v1/platform_config', () =>
    json(Object.entries(amounts).map(([key, value]) => ({ key, value }))));
  backend.onPath('/rest/v1/rpc/set_referral_amounts', () => {
    amounts.referral_bonus_driver_cup = 200;
    return json({ success: true, amounts: { referral_bonus_cup: 0, ...amounts } });
  });
  const render = () => renderScreen(() => <AdminToastProvider><Referrals /></AdminToastProvider>);
  const field = (name: string) => (getByText(name) as HTMLLabelElement).control as HTMLInputElement;
  const passenger = () => field('Por traer un pasajero').value;
  const page = await render();
  expect(passenger()).toBe('500');
  await typeInto(field('Por traer un chofer'), '200');
  await press(getButton('Guardar montos'));
  expect(backend.requests.find(r => r.method === 'POST')?.body).toEqual({
    p_amounts: { referral_bonus_driver_cup: 200 },
  });
  const afterSave = passenger();
  await page.unmount();
  await render();
  expect([afterSave, passenger()]).toEqual(['500', '500']);
});
```
