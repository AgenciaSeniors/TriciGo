// ============================================================
// Panel: money that enters or leaves a wallet reads in TriciCoin (TG-470).
//
// A gift and a referral prize move wallet_accounts rows (customer_cash or tricicoin), and the
// approval and signup code bonuses are paid into the driver's tricicoin wallet (00691, 00666), so
// their amounts carry the wallet's unit. The amounts someone sets for the next ones stay in CUP.
// ============================================================

import type { ComponentProps, ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { i18n } from '@tricigo/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'admin-1', loading: false }) }));

import CodePerformancePage from '@/app/code-performance/page';
import GiftsPage from '@/app/wallet/gifts/page';
import ReferralsPage from '@/app/referrals/page';
import WalletPage from '@/app/wallet/page';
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

/** Keeps the file that an export downloads. The returned function reads it, line by line. */
function csvLines() {
  let file: Blob | undefined;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { file = blob as Blob; return 'blob:x'; });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  return async () => (await new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(file!);
  })).split('\n').map((line) => line.split(','));
}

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
    // What rewarding pays now comes from the server (admin_referral_review).
    const review = (referral_id: string, referrer_cup: number | null) => ({
      referral_id, referrer_cup, crossed_referral_id: null, crossed_status: null, pending_days: referral_id === 'PEND' ? 3 : null,
      invitee_cup: 0, phone_rewarded: false, invitee_rides: 1,
    });
    backend.onPath('/rest/v1/rpc/admin_referral_review', () => json([review('PEND', 500), review('PAGO', 1000), review('CERO', 0)]));
    await open(ReferralsPage);
    expect(cells('PEND')).toContain('500 TriciCoin');
    expect(cells('PAGO')).toContain('1,000 TriciCoin');
    expect(cells('CERO')).toContain('0 TriciCoin');
    expect(kpi('Pagado total')).toEqual(['1,000', 'TriciCoin']);

    await press(queryAllButtons(tr('referrals.action_reward', { ns: 'admin' }))[0]!);
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('recibe 500 TriciCoin.');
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

describe('Rendimiento de códigos', () => {
  const tab = (label: string) => press(getButton(new RegExp(`^${label}`)));

  it('writes what the referral codes paid in TriciCoin, and the discount of a promotion in CUP', async () => {
    const referral = (code: string, referrer_id: string, status: string, bonus_amount: number) => ({ code, referrer_id, status, bonus_amount });
    table('/rest/v1/referrals', [
      referral('ANA', 'r-1', 'rewarded', 1000), referral('ANA', 'r-1', 'rewarded', 500), referral('BETO', 'r-2', 'pending', 500),
    ]);
    await open(CodePerformancePage);
    expect(screenText()).toMatch(/Descuento entregado0CUP/);
    await tab('Códigos de referido');
    expect(cells('ANA')).toContain('1,500 TriciCoin');
    expect(cells('BETO')).toContain('0 TriciCoin');
    expect(kpi('Bono pagado')).toEqual(['1,500', 'TriciCoin']);
    expect(screenText()).not.toMatch(/\bCUP\b/);
  });

  it('writes the bonuses paid to drivers in TriciCoin, on screen and in the CSV, and the amount someone sets in CUP', async () => {
    const code = (name: string, driver_bonus_cup: number, drivers_bonus_paid: number, driver_bonus_paid_cup: number) => ({
      code: name, label: name, channel: 'otro', audience: 'ambos', is_active: true, created_at: at, signups: 3, rider_signups: 1,
      driver_signups: 2, drivers_approved: 2, riders_with_ride: 0, drivers_with_ride: 2, promotion_id: null, promotion_code: null,
      promo_rides: 0, driver_bonus_cup, drivers_bonus_paid, driver_bonus_paid_cup,
    });
    backend.onPath('/rest/v1/rpc/admin_signup_code_stats', () => json([code('VIGO', 1000, 2, 2000), code('NADA', 0, 0, 0)]));
    const csv = csvLines();
    await open(CodePerformancePage);
    await tab('Códigos de origen');
    expect(cells('VIGO')).toContain('2 · 2,000 TriciCoin');
    expect(cells('NADA')).toContain('0');

    const input = Array.from(document.querySelectorAll('tbody tr')).find((r) => r.textContent!.includes('VIGO'))!
      .querySelector<HTMLInputElement>('[data-bonus-cell] input')!;
    await typeInto(input, '1500');
    expect(screenText()).toContain('1,000 CUP → 1,500 CUP');

    await press(getButton(/CSV/));
    const [header, ...lines] = await csv();
    expect(header!.slice(13, 16)).toEqual(['Saldo para choferes (CUP)', 'Choferes con bono', 'Bonos pagados (TriciCoin)']);
    expect(lines.find(([name]) => name === 'VIGO')!.slice(13, 16)).toEqual(['1000', '2', '2000']);
  });

  it('names the unit of the CSV column in the three languages', () => {
    for (const lng of ['es', 'en', 'pt']) {
      expect(i18n.t('code_performance.csv_driver_bonus_paid_cup', { ns: 'admin', lng })).toMatch(/ \(TriciCoin\)$/);
    }
  });
});

describe('Movimientos de la billetera', () => {
  // Cross-review of this task, c4 R1-03: the texts stopped saying the unit, and the column of the file said only «Monto».
  it.each([['es', 'Monto (TriciCoin)'], ['en', 'Amount (TriciCoin)'], ['pt', 'Valor (TriciCoin)']])('in %s, the CSV names the unit of its amounts', async (lng, amount) => {
    const movement = (id: string, type: string, description: string, value: number) => ({
      id, type, status: 'posted', description, reference_type: null, reference_id: null, created_at: at, metadata: null, ledger_entries: [{ amount: value }],
    });
    table('/rest/v1/ledger_transactions', [
      movement('m-1', 'recharge', 'Wallet recharge: $20.00 USD', 13501), movement('m-2', 'refund', 'Refund of wallet recharge: -350 CUP (~-$0.50 USD)', -350),
    ]);
    await i18n.changeLanguage(lng);
    try {
      const csv = csvLines();
      await open(WalletPage);
      await press(getButton(/CSV/));
      const [header, ...lines] = await csv();
      expect(header![2]).toBe(amount);
      expect(lines.map((line) => line[2])).toEqual(['13501', '-350']);
    } finally {
      await i18n.changeLanguage('es');
    }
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
