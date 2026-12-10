// ============================================================
// The TriciCoin tab on an iPhone (TG-150).
//
// Opened without internet it said "0 TriciCoin" and "No hay movimientos aún" to a rider with 2,251, and
// stayed like that after the connection came back, until the rider left the tab and opened it again
// (the rest of TG-91: the home card was fixed, this tab was not). And in "Este mes" the third-wide cards
// broke "TriciCoin" into "TriciCoi" and "n" (the rest of TG-81).
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import WalletScreen from '../../../app/(tabs)/wallet';

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;
const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = {
  id: ACCOUNT_ID, user_id: RIDER.id, account_type: 'customer_cash', balance: 2251, held_balance: 0,
  balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null,
};
const RIDE_PAYMENT = {
  id: '33333333-3333-4333-8333-333333333333',
  type: 'ride_payment',
  status: 'posted',
  description: null,
  reference_type: 'ride',
  reference_id: null,
  metadata: {},
  created_at: new Date().toISOString(),
  ledger_entries: [{ account_id: ACCOUNT_ID, amount: -2463 }],
};

const LAST_KNOWN = 'Último saldo conocido. No pudimos actualizarlo.';
const MOVEMENTS_FAILED = 'No pudimos cargar tus movimientos';
const EMPTY_HISTORY = 'No hay movimientos aún';

let backend: FakeSupabase;
let network: 'up' | 'down';

beforeEach(async () => {
  setOnlineStatus(true);
  network = 'up';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT_ID));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [ACCOUNT]));
  backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([RIDE_PAYMENT]));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** A phone without internet, and what app-providers says when NetInfo notices. */
function goOffline() {
  network = 'down';
  setOnlineStatus(false);
  for (const path of ['/rest/v1/wallet_accounts', '/rest/v1/rpc/']) failWhileDown(path);
}

function failWhileDown(path: string) {
  backend.onPath(path, (req) => {
    if (network === 'down') throw new TypeError('Network request failed');
    if (req.path.includes('get_my_wallet_transactions')) return json([RIDE_PAYMENT]);
    if (req.path.includes('ensure_wallet_account')) return json(ACCOUNT_ID);
    if (req.path.includes('wallet_accounts')) return restRowsResponse(req, [ACCOUNT]);
    return json(null);
  });
}

describe('the TriciCoin tab without internet', () => {
  it('shows the last balance read on this phone and says so, never an empty history', async () => {
    await AsyncStorage.setItem(`@tricigo/last_balance:${RIDER.id}`, JSON.stringify({ available: 2251, anchorUsdCents: null }));
    goOffline();

    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(LAST_KNOWN));

    expect(screenText()).toMatch(/2[.,]?251 TriciCoin/);
    expect(screenText()).toContain(MOVEMENTS_FAILED);
    expect(screenText()).not.toContain(EMPTY_HISTORY);
  }, 30000);

  it('never read on this phone: "—", not 0', async () => {
    goOffline();
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Sin datos de saldo. Revisa tu conexión.'));

    expect(getByText('—')).toBeTruthy();
    expect(screenText()).not.toMatch(/\b0 TriciCoin/);
    expect(screenText()).not.toContain(EMPTY_HISTORY);
  }, 30000);

  it('reads the wallet by itself when the connection comes back', async () => {
    goOffline();
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(MOVEMENTS_FAILED));

    network = 'up';
    await act(async () => setOnlineStatus(true));

    await waitFor(() => expect(screenText()).toMatch(/2[.,]?251 TriciCoin/), 5000);
    await waitFor(() => expect(screenText()).not.toContain(MOVEMENTS_FAILED));
    expect(screenText()).not.toContain('Sin datos de saldo');
    expect(screenText()).not.toContain(LAST_KNOWN);
  }, 30000);

  it('"Reintentar" reads it again', async () => {
    goOffline();
    await renderScreen(WalletScreen);
    const retry = await waitFor(() => getButton('Reintentar'));

    network = 'up';
    await press(retry);
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?251 TriciCoin/));
  }, 30000);

  it('another account on the same phone never sees the previous balance', async () => {
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?251 TriciCoin/));

    goOffline();
    await act(async () => useAuthStore.getState().setUser({ ...RIDER, id: '99999999-9999-4999-8999-999999999999' } as never));

    await waitFor(() => expect(screenText()).toContain('Sin datos de saldo. Revisa tu conexión.'));
    expect(screenText()).not.toMatch(/2[.,]?251/);
    expect(screenText()).not.toMatch(/2[.,]?463/);
  }, 30000);

  it('the balance was read and only the movements failed: the balance is not called old', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json({ code: '57014', message: 'canceling statement' }, { status: 500 }));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(MOVEMENTS_FAILED));
    expect(screenText()).toMatch(/2[.,]?251 TriciCoin/);
    expect(screenText()).not.toContain(LAST_KNOWN);
  }, 30000);

  it('a wallet with no movements still says so', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(EMPTY_HISTORY));
    expect(screenText()).not.toContain(MOVEMENTS_FAILED);
  }, 30000);
});

describe('"Este mes"', () => {
  it('the name of the currency goes on its own line, in one piece', async () => {
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Total gastado'));

    const card = getByText('Total gastado').parentElement as HTMLElement;
    const lines = Array.from(card.children);
    expect(lines.map((el) => el.textContent)).toEqual(['Total gastado', expect.stringMatching(/^2[.,]?463$/), 'TriciCoin']);
    for (const line of lines.slice(1)) expect(getComputedStyle(line).whiteSpace).toBe('nowrap');
  }, 30000);
});
