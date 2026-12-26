import { act, type ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { exchangeRateService } from '@tricigo/api';
import WalletPage from '@/app/wallet/page';
import RideDetailPage from '@/app/rides/[id]/page';
import BookPage from '@/app/book/page';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000100', email: null };
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(), usePathname: () => '/wallet',
}));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false }) }));

const account = { id: ACCOUNT, user_id: RIDER.id, account_type: 'customer_cash', balance: 2251, held_balance: 0,
  balance_usd_cents: 0, held_balance_usd_cents: 0, migration_rate: null, anchor_usd_cents: null, unbacked_cup: 2251 };
// A row of get_my_wallet_movements (00778).
const movement = { account_id: ACCOUNT, account_type: 'customer_cash', transaction_id: 'payment', txn_type: 'ride_payment',
  txn_status: 'posted', kind: 'ride', net_amount: -2463, leg_amounts: [-2463], ride_id: null, created_at: new Date().toISOString() };
const ride = { id: RIDE_ID, customer_id: RIDER.id, driver_id: null, status: 'completed', service_type: 'triciclo_basico',
  ride_mode: 'passenger', payment_method: 'cash', pickup_address: 'Origen de prueba', dropoff_address: 'Destino de prueba',
  pickup_lat: 23.1352, pickup_lng: -82.3599, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
  estimated_fare_cup: 1000, final_fare_cup: 1000, final_fare_trc: 1000, tip_amount: 40,
  estimated_distance_m: 3000, estimated_duration_s: 600, created_at: new Date().toISOString(), completed_at: new Date().toISOString() };
let backend: FakeSupabase;
beforeEach(async () => {
  exchangeRateService.invalidateCache();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [account]));
  backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([movement]));
  backend.onPath('/rest/v1/rpc/get_my_month_ride_value', () => json([{ month_start: '2026-12-01T04:00:00Z', ride_count: 1, total_fare_cup: 2463 }]));
  backend.onPath('/rest/v1/exchange_rates', () => json(null));
  backend.onPath('/rest/v1/platform_config', () => json(null));
  await backend.signIn(RIDER);
  localStorage.setItem('tricigo_wallet_migration_ack', '1');
});

describe('TG-167 web wallet optional conversions', () => {
  it('keeps balance, monthly totals and movements without fabricated USD', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('2,463 TriciCoin'));
    expect(screenText()).toContain('2,251 TriciCoin');
    expect(screenText()).toContain('Este mes');
    expect(screenText()).not.toContain('≈');
  });
  it('keeps a stored migration rate for transactions and unchanged-value text for FX rows', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ ...account, migration_rate: 970 }]));
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([
      movement, { ...movement, transaction_id: 'fx', txn_type: 'fx_revaluation', kind: 'fx', net_amount: 300, leg_amounts: [300] },
    ]));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('≈ -$2.54'));
    expect(screenText()).toContain('Valor en USD sin cambios');
    expect(screenText().match(/≈/g)).toHaveLength(1);
  });
  it('loads CUP while FX is pending and applies a confirmed answer without blocking movements', async () => {
    const releases: Array<(r: Response) => void> = [];
    backend.onPath('/rest/v1/exchange_rates', () => new Promise<Response>((resolve) => releases.push(resolve)));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('2,463 TriciCoin'));
    expect(screenText()).not.toContain('≈');
    await act(async () => releases.forEach((resolve) => resolve(json({ usd_cup_rate: 970 }))));
    await waitFor(() => expect(screenText()).toContain('≈ -$2.54'));
    expect(screenText()).toContain('$2.32 USD');
  });
});

// TG-489: elTOQUE's terms ask to be named where its rate is shown, and naming them for another would be false.
describe('TG-489: the rate of a ride', () => {
  const made = '2026-12-20T15:00:00+00:00';
  const paid = '2026-12-20T15:10:00+00:00';
  it.each([
    ['of elTOQUE', { usd_cup_rate: 520, source: 'eltoque_api' }, true],
    ['typed by an admin', { usd_cup_rate: 520, source: 'manual' }, false],
    ['nobody knows whose', { usd_cup_rate: 520 }, false],
    ['that is not the one in force that day', { usd_cup_rate: 970, source: 'eltoque_api' }, false],
    ['of the booking, and typed by an admin with the same number before it was charged', { usd_cup_rate: 520, source: 'eltoque_api' }, false, { usd_cup_rate: 520, source: 'manual' }],
    ['of elTOQUE when it was charged, after an old one of an admin', { usd_cup_rate: 500, source: 'manual' }, true, { usd_cup_rate: 520, source: 'eltoque_api' }],
  ] as const)('%s', async (_whose, row, named, charged: { usd_cup_rate: number; source: string } | undefined = undefined) => {
    const asked: string[] = [];
    backend.onPath('/rest/v1/exchange_rates', (req) => {
      const past = new URL(req.path, 'https://example.invalid').searchParams.get('created_at');
      if (!past) return restRowsResponse(req, [{ usd_cup_rate: 970, source: 'eltoque_api', is_current: true }]);
      asked.push(past);
      return restRowsResponse(req, [past === `lte.${paid}` && charged ? charged : row]);
    });
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ride, created_at: made, completed_at: paid, exchange_rate_usd_cup: 520 }]));
    await renderScreen(RideDetailPage);
    await waitFor(() => expect(asked).toEqual([`lte.${made}`, `lte.${paid}`]));
    await flush();
    expect(screenText()).toContain('1 USD = 520 CUP');
    if (named) expect(getByText('Tasa informal de elTOQUE').previousElementSibling!.textContent).toContain('1 USD = 520 CUP');
    else expect(screenText()).not.toContain('elTOQUE');
  });

  it('says it once the connection is back, when it could not be read at first', async () => {
    let down = true;
    let failed = 0;
    backend.onPath('/rest/v1/exchange_rates', (req) => {
      if (down) { failed++; return json({ message: 'timeout' }, { status: 408 }); }
      return restRowsResponse(req, [{ usd_cup_rate: 520, source: 'eltoque_api' }]);
    });
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ride, created_at: made, completed_at: paid, exchange_rate_usd_cup: 520 }]));
    await renderScreen(RideDetailPage);
    await waitFor(() => expect(failed).toBeGreaterThanOrEqual(2));
    await flush();
    expect(screenText()).toContain('1 USD = 520 CUP');
    expect(screenText()).not.toContain('elTOQUE');
    down = false;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => getByText('Tasa informal de elTOQUE'));
  });
});

describe('TG-167 web historical conversions', () => {
  it.each([null, 0, -970, 520])('uses only the ride rate %s and keeps the original total', async (rate) => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ride, exchange_rate_usd_cup: rate }]));
    await renderScreen(RideDetailPage);
    await waitFor(() => expect(screenText()).toContain('1,040 CUP'));
    if (rate === 520) {
      expect(screenText()).toContain('~$2.00');
      expect(screenText()).toContain('1 USD = 520 CUP');
    } else {
      expect(screenText()).not.toContain('~$');
      expect(screenText()).not.toContain('1 USD =');
      expect(screenText()).not.toMatch(/TriciCoin\s*·\s*$/);
    }
  });
});

it('TG-167 web quote without FX keeps CUP and booking eligibility', async () => {
  backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico')
    ? [{ id: ACCOUNT, slug: 'triciclo_basico', name_es: 'Triciclo', is_active: true, base_fare_cup: 300,
      per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4 }] : []));
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'Capitolio', address: 'Prado', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Hotel Nacional', address: 'Vedado', latitude: 23.1436, longitude: -82.3815 },
  }));
  localStorage.setItem('tricigo_payment_method', 'cash');
  await renderScreen(BookPage);
  await waitFor(() => expect(screenText()).toContain('1,250 CUP'), 15000);
  expect(screenText()).not.toContain('~$');
  expect(queryAllButtons(/^Solicitar/).length).toBeGreaterThan(0);
  expect(queryAllButtons(/^Solicitar/)[0]!.hasAttribute('disabled')).toBe(false);
});


it('TG-167 split totals remain visible without a stored rate', async () => {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ride, is_split: true, payment_method: 'tricicoin', exchange_rate_usd_cup: null }]));
  backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, [{
    id: 'split', ride_id: RIDE_ID, user_id: '55555555-5555-4555-8555-555555555555',
    share_pct: 50, amount_trc: 500, payment_status: 'paid', accepted_at: new Date().toISOString(),
  }]));
  await renderScreen(RideDetailPage);
  await waitFor(() => expect(screenText()).toContain('540 CUP'));
  expect(screenText()).toContain('1,040 CUP');
  expect(screenText()).not.toContain('≈');
  expect(screenText()).not.toContain('~$');
});
