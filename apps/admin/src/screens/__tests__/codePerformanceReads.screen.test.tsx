// TG-250. /code-performance must tell a read that failed from a measured
// zero: the real marketingStatsService pages /rest/v1/referrals and
// /rest/v1/panel_rides with offset/limit, and a 403 on any page is an error,
// never a partial total or an empty table.
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import CodePerformancePage from '@/app/code-performance/page';

vi.mock('@/lib/exportCsv', () => ({ exportToCsv: vi.fn() }));

const admin = (key: string, opts: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...opts });
const forbidden = () => json({ code: '42501', message: 'permission denied' }, { status: 403 });
const loadError = () => admin('common.load_error');
// The page only has defaultValues for these (the admin panel is Spanish only).
const REFERRAL_TAB = 'Códigos de referido';
const EMPTY_PROMOS = 'Sin códigos promo';
const EMPTY_REFERRALS = 'Sin referidos todavía';
const PROMO_ID = '11111111-1111-4111-8111-111111111111';

let backend: FakeSupabase;

function offsetOf(req: FakeRequest): number {
  return Number(new URL(`http://x${req.path}`).searchParams.get('offset') ?? '0');
}

function referralRows(n: number, start = 0) {
  return Array.from({ length: n }, (_, k) => start + k).map((i) => ({ referrer_id: `ref-${i}`, code: `C${i}`, status: 'pending', bonus_amount: 0 }));
}

function rideRows(n: number, start = 0) {
  return Array.from({ length: n }, (_, k) => start + k).map((i) => ({
    promo_code_id: PROMO_ID, status: 'completed', discount_amount_cup: 0, shared_ride_discount_cup: 0, final_fare_cup: 100, customer_id: `c-${i}`,
  }));
}

const promoRow = {
  id: PROMO_ID, code: 'PRUEBA', type: 'percentage_discount', discount_percent: 10, discount_fixed_cup: null,
  is_active: true, valid_from: '2026-01-01T00:00:00Z', valid_until: null, current_uses: 0,
};

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/rpc/admin_signup_code_stats', () => json([]));
  backend.onPath('/rest/v1/promotions', () => json([promoRow]));
  backend.onPath('/rest/v1/referrals', (req) => json(offsetOf(req) === 0 ? referralRows(1000) : referralRows(1, 1000)));
  backend.onPath('/rest/v1/panel_rides', (req) => json(offsetOf(req) === 0 ? rideRows(1000) : rideRows(1, 1000)));
});

const render = () => renderScreen(() => <AdminToastProvider><CodePerformancePage /></AdminToastProvider>);
const openReferrals = () => press(getButton(new RegExp(REFERRAL_TAB)));

it('counts every referral page: 1000 at offset 0 and 1 at offset 1000 shows 1,001', async () => {
  await render();
  await openReferrals();
  await waitFor(() => expect(screenText()).toContain('1,001'), 3000);
});

it('shows an error, not 1000, when the referral page at offset 1000 fails', async () => {
  backend.onPath('/rest/v1/referrals', (req) => (offsetOf(req) === 0 ? json(referralRows(1000)) : forbidden()));
  await render();
  await openReferrals();
  await waitFor(() => expect(screenText()).toContain(loadError()), 3000);
  expect(screenText()).not.toContain('1,000');
  expect(screenText()).not.toContain(EMPTY_REFERRALS);
});

it('shows an error, not an empty tab, when the first referral page fails, and retries from the start', async () => {
  backend.onPath('/rest/v1/referrals', forbidden);
  await render();
  await openReferrals();
  await waitFor(() => expect(screenText()).toContain(loadError()), 3000);
  expect(screenText()).not.toContain(EMPTY_REFERRALS);

  backend.onPath('/rest/v1/referrals', () => json([]));
  await press(getButton(admin('common.retry')));
  await waitFor(() => expect(screenText()).toContain(EMPTY_REFERRALS), 3000);
  expect(screenText()).not.toContain(loadError());
});

it('counts every ride page for a promo: 1001 completed rides', async () => {
  await render();
  await waitFor(() => expect(screenText()).toContain('1,001'), 3000);
});

it('shows an error, not 1000, when the ride page at offset 1000 fails, and keeps the referral tab', async () => {
  backend.onPath('/rest/v1/panel_rides', (req) => (offsetOf(req) === 0 ? json(rideRows(1000)) : forbidden()));
  await render();
  await waitFor(() => expect(screenText()).toContain(loadError()), 3000);
  expect(screenText()).not.toContain('1,000');
  expect(screenText()).not.toContain(EMPTY_PROMOS);

  await openReferrals();
  await waitFor(() => expect(screenText()).toContain('1,001'), 3000);
  expect(screenText()).not.toContain(loadError());
});

it('shows an error, not 0, when the first ride page fails', async () => {
  backend.onPath('/rest/v1/panel_rides', forbidden);
  await render();
  await waitFor(() => expect(screenText()).toContain(loadError()), 3000);
  expect(screenText()).not.toContain('PRUEBA');
});

it('shows an error, not «Sin códigos promo», when the promotions list fails', async () => {
  backend.onPath('/rest/v1/promotions', forbidden);
  await render();
  await waitFor(() => expect(screenText()).toContain(loadError()), 3000);
  expect(screenText()).not.toContain(EMPTY_PROMOS);
});

it('still shows the empty state for a real empty answer', async () => {
  backend.onPath('/rest/v1/promotions', () => json([]));
  backend.onPath('/rest/v1/panel_rides', () => json([]));
  backend.onPath('/rest/v1/referrals', () => json([]));
  await render();
  await waitFor(() => expect(screenText()).toContain(EMPTY_PROMOS), 3000);
  expect(screenText()).not.toContain(loadError());
  await openReferrals();
  await waitFor(() => expect(screenText()).toContain(EMPTY_REFERRALS), 3000);
});
