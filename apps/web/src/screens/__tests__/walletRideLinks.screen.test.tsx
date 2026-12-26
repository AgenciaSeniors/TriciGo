import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { exchangeRateService } from '@tricigo/api';
import WalletPage from '@/app/wallet/page';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/wallet' }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));

const RIDER = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const RIDE = '33333333-3333-4333-8333-333333333333';
const UNREADABLE = '44444444-4444-4444-8444-444444444444';
// A row of get_my_wallet_movements (00778): the ride id only when the caller created the payment.
const MOVEMENT = {
  account_id: ACCOUNT,
  account_type: 'customer_cash',
  transaction_id: 'payment',
  txn_type: 'ride_payment',
  txn_status: 'posted',
  reference_category: 'ride',
  kind: 'ride',
  net_amount: -2284,
  leg_amounts: [-2284],
  ride_id: RIDE as string | null,
  created_at: '2026-12-10T12:00:00Z',
  has_more: false,
};

let backend: FakeSupabase;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
    id: ACCOUNT, user_id: RIDER, account_type: 'customer_cash', balance: 2500, held_balance: 0,
  }]));
  await backend.signIn({ id: RIDER });
});

describe('web wallet ride movements', { timeout: 30_000 }, () => {
  it('links the readable partial payment and keeps both kinds of unavailable reference unlinked', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([
      MOVEMENT,
      { ...MOVEMENT, transaction_id: 'hidden', ride_id: UNREADABLE, net_amount: -71, leg_amounts: [-71] },
      { ...MOVEMENT, transaction_id: 'redacted', ride_id: null, net_amount: -72, leg_amounts: [-72] },
    ]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
      { id: RIDE, final_fare_cup: 4568, payment_method: 'tricicoin' },
    ]));
    await renderScreen(WalletPage);
    const copy = 'Tu parte (TriciCoin) de un viaje de 4,568 CUP';
    await waitFor(() => expect(screenText()).toContain(copy));
    const link = getByText(copy).closest('a');
    expect(link?.getAttribute('href')).toBe(`/rides/${RIDE}`);
    expect(link?.textContent).toContain('−2,284 TriciCoin');
    expect(getByText('−71 TriciCoin').closest('a')).toBeNull();
    expect(getByText('−72 TriciCoin').closest('a')).toBeNull();
  });

  it('explains the empty wallet and links to cash ride history', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([]));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Los viajes en efectivo se ven en Mis viajes.'));
    expect(screenText()).toContain('recargas, regalos y pagos con TriciCoin');
    expect(document.querySelector('a[href="/rides"]')?.textContent).toBe('Mis viajes');
  });

  it('distinguishes an unavailable history from a genuinely empty wallet', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json({ code: '57014', message: 'Timed out' }, { status: 500 }));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('No pudimos cargar tus movimientos'));
    expect(screenText()).not.toContain('Los viajes en efectivo se ven en Mis viajes.');
  });
});


describe('TG-111: web wallet dollars and protected value', { timeout: 30_000 }, () => {
  beforeEach(() => {
    exchangeRateService.invalidateCache();
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 980, is_current: true }]));
  });

  it.each([
    [5371, 148, 3925, '≈ $5.48 USD · $1.48 con valor protegido'],
    [1446, 148, 0, '≈ $1.48 USD · con valor protegido'],
    [5371, null, 5371, '≈ $5.48 USD'],
    [2251, 0, 2251, '≈ $2.30 USD'],
  ])('shows balance %s, anchor %s and unbacked %s as %s', async (balance, anchor, unbacked, expected) => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      id: ACCOUNT, user_id: RIDER, account_type: 'customer_cash', balance, held_balance: 0,
      anchor_usd_cents: anchor, unbacked_cup: unbacked, migration_rate: 500,
    }]));
    await renderScreen(WalletPage);
    await waitFor(() => getByText(expected));
    if (!expected.includes('protegido')) expect(screenText()).not.toContain('con valor protegido');
    if (unbacked === 0) expect(screenText()).not.toContain('$1.48 con valor protegido');
  });

  it('shows no dollars when no rate could be read, not the built-in constant (review v1, R2)', async () => {
    backend.onPath('/rest/v1/exchange_rates', () => json({ message: 'unavailable' }, { status: 503 }));
    backend.onPath('/rest/v1/platform_config', () => json({ message: 'unavailable' }, { status: 503 }));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      id: ACCOUNT, user_id: RIDER, account_type: 'customer_cash', balance: 9700, held_balance: 0,
      anchor_usd_cents: 1000, unbacked_cup: 0, migration_rate: null,
    }]));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toMatch(/9[.,]?700 TriciCoin/));
    expect(screenText()).not.toMatch(/≈ \$\d+\.\d\d USD/);
  });

  /** The balance and the rate the fake server answers; a test changes them while the page is open. */
  function serveBalanceAndRate(state: { balance: number; rate: number | null }) {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      id: ACCOUNT, user_id: RIDER, account_type: 'customer_cash', balance: state.balance, held_balance: 0,
      anchor_usd_cents: null, unbacked_cup: state.balance, migration_rate: null,
    }]));
    backend.onPath('/rest/v1/exchange_rates', (req) => state.rate === null
      ? json({ message: 'unavailable' }, { status: 503 })
      : restRowsResponse(req, [{ usd_cup_rate: state.rate, is_current: true }]));
  }

  /** Focus the tab a minute later, past the rate cache, as the reviewer did. */
  async function focusAMinuteLater(check: () => void) {
    const realNow = Date.now.bind(Date);
    const now = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + 61_000);
    try {
      window.dispatchEvent(new Event('focus'));
      await waitFor(check);
    } finally {
      now.mockRestore();
    }
  }

  it('reads the rate again with the balance when the tab comes back, so the dollars use today\'s rate (review v2, R1)', async () => {
    const server = { balance: 9700, rate: 970 as number | null };
    serveBalanceAndRate(server);
    await renderScreen(WalletPage);
    await waitFor(() => getByText('≈ $10.00 USD'));

    server.balance = 10000;
    server.rate = 800;
    // 10,000 at the old 970 would read $10.31; at today's 800 it is $12.50.
    await focusAMinuteLater(() => {
      expect(screenText()).toMatch(/10[.,]?000 TriciCoin/);
      getByText('≈ $12.50 USD');
    });
    expect(screenText()).not.toContain('$10.31');
  });

  it('shows the dollars on a later focus when the first rate read failed (review v2, R1)', async () => {
    backend.onPath('/rest/v1/platform_config', () => json({ message: 'unavailable' }, { status: 503 }));
    const server = { balance: 9700, rate: null as number | null };
    serveBalanceAndRate(server);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toMatch(/9[.,]?700 TriciCoin/));
    expect(screenText()).not.toMatch(/≈ \$\d+\.\d\d USD/);

    server.rate = 970;
    await focusAMinuteLater(() => getByText('≈ $10.00 USD'));
  });
});
