// ============================================================
// Panel: money that enters or leaves a wallet reads in TriciCoin (TG-470).
//
// A gift and a referral prize move wallet_accounts rows (customer_cash or tricicoin), and the
// approval bonus is paid into the driver's tricicoin wallet (00691), so their amounts carry the
// wallet's unit. The amounts someone sets for the next referrals stay in CUP.
// ============================================================

import type { ComponentProps, ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'admin-1', loading: false }) }));

import GiftsPage from '@/app/wallet/gifts/page';
import ReferralsPage from '@/app/referrals/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { approvalToast } from '@/lib/approvalBonus';

const at = '2026-12-01T00:00:00Z';
let backend: FakeSupabase;
const table = (path: string, rows: unknown[]) => backend.onPath(path, (req) => restRowsResponse(req, rows));
const open = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
/** The cells of the table row that contains `text` (the phone cards repeat the row). */
const cells = (text: string) => {
  const row = Array.from(document.querySelectorAll('tbody tr')).find((r) => r.textContent!.includes(text));
  if (!row) throw new Error(`no row with ${text}: ${document.body.textContent}`);
  return Array.from(row.querySelectorAll('td')).map((cell) => cell.textContent);
};
/** The number of a KPI card, and the unit: under it, because next to it the card cuts "TriciCoin" at 1366 px. */
const kpi = (label: string) => {
  const card = Array.from(document.querySelectorAll('.admin-card')).find((c) => c.querySelector('p')?.textContent === label);
  if (!card) throw new Error(`no card ${label}: ${document.body.textContent}`);
  const value = card.querySelector('[data-tabular]')!;
  expect(value.nextElementSibling).toBeNull();
  return [value.textContent, card.querySelectorAll('p')[1]?.textContent];
};

beforeEach(async () => {
  backend = installFakeSupabase();
  table('/rest/v1/', []);
  await backend.signIn({ id: 'admin-1' });
});

describe('Regalos', () => {
  const gift = (id: string, over: Record<string, unknown> = {}) => ({
    id, from_user_id: 's-1', to_user_id: 'r-1', amount: 1500, kind: 'gift', reversed_at: null, created_at: at,
    from_user: { id: 's-1', full_name: `De ${id}`, phone: null }, to_user: { id: 'r-1', full_name: `Para ${id}`, phone: null },
    ...over,
  });

  it('writes the amount of a gift, a platform gift and a reversal in TriciCoin', async () => {
    table('/rest/v1/wallet_transfers', [
      gift('normal'),
      gift('plataforma', { from_user_id: null, from_user: null, amount: 250 }),
      gift('reversion', { kind: 'gift_reversal', amount: 1 }),
    ]);
    backend.onPath('/rest/v1/rpc/get_gift_stats', () => json({ total_gifts: 2, reversed: 0, volume_cup: 1234567, gifts_7d: 2 }));
    await open(GiftsPage);
    expect(cells('Para normal')).toContain('1,500 TriciCoin');
    expect(cells('Para plataforma')).toContain('250 TriciCoin');
    expect(cells('Para reversion')).toContain('1 TriciCoin');
    expect(kpi('Volumen activo')).toEqual(['1,234,567', 'TriciCoin']);
    expect(screenText()).not.toMatch(/\bCUP\b/);
  });

  it('writes a 0 when nothing was given, and no unit when the total could not be read', async () => {
    backend.onPath('/rest/v1/rpc/get_gift_stats', () => json({ total_gifts: 0, reversed: 0, volume_cup: 0, gifts_7d: 0 }));
    const { unmount } = await open(GiftsPage);
    expect(kpi('Volumen activo')).toEqual(['0', 'TriciCoin']);
    await unmount();

    backend.onPath('/rest/v1/rpc/get_gift_stats', () => json({ message: 'x' }, { status: 400 }));
    await open(GiftsPage);
    expect(kpi('Volumen activo')).toEqual([tr('pagination.total_unavailable', { ns: 'admin' }), undefined]);
  });
});

describe('Referidos', () => {
  const referral = (code: string, status: string, bonus_amount: number) => ({
    id: code, code, status, bonus_amount, referrer_id: 'aaaaaaaa-1', referee_id: 'bbbbbbbb-1', created_at: at,
  });

  it('writes the prize, the total paid and the question before paying in TriciCoin', async () => {
    table('/rest/v1/referrals', [referral('PEND', 'pending', 500), referral('PAGO', 'rewarded', 1000), referral('CERO', 'invalidated', 0)]);
    await open(ReferralsPage);
    expect(cells('PEND')).toContain('500 TriciCoin');
    expect(cells('PAGO')).toContain('1,000 TriciCoin');
    expect(cells('CERO')).toContain('0 TriciCoin');
    expect(kpi('Pagado total')).toEqual(['1,000', 'TriciCoin']);

    await press(queryAllButtons(tr('referrals.action_reward', { ns: 'admin' }))[0]!);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('¿Confirmas premiar a este referido con 500 TriciCoin?');
  });

  it('writes a 0 with no referrals, and leaves the amounts people set in CUP', async () => {
    table('/rest/v1/platform_config', [{ key: 'referral_bonus_cup', value: 500 }]);
    await open(ReferralsPage);
    expect(kpi('Pagado total')).toEqual(['0', 'TriciCoin']);
    expect(screenText()).toContain('Montos de referidos (CUP)');
    await typeInto(document.querySelector<HTMLInputElement>('input')!, '700');
    expect(screenText()).toContain('500 CUP → 700 CUP');
  });
});

describe('approving a driver', () => {
  const paid = (amountCup: number | null) => approvalToast({ status: 'paid', amountCup });
  const text = (toast: ReturnType<typeof approvalToast>) => tr(toast.key, { ns: 'admin', ...toast.values });

  it('says the bonus credited in TriciCoin', () => {
    expect(text(paid(5000))).toBe('Conductor aprobado. Se le acreditaron 5,000 TriciCoin de bono.');
    expect(text(paid(null))).toBe('Conductor aprobado. Se le acreditaron 0 TriciCoin de bono.');
  });

  it('names no amount when nothing was paid', () => {
    for (const toast of [approvalToast(null), approvalToast({ status: 'no_phone', amountCup: null })]) {
      expect(text(toast)).not.toMatch(/\d|TriciCoin|CUP/);
    }
  });
});
