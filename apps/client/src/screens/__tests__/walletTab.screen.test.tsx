// ============================================================
// The TriciCoin tab on an iPhone (TG-150).
//
// Opened without internet it said "0 TriciCoin" and "No hay movimientos aún" to a rider with 2,251, and
// stayed like that after the connection came back, until the rider left the tab and opened it again
// (the rest of TG-91: the home card was fixed, this tab was not). And in "Este mes" the third-wide cards
// broke "TriciCoin" into "TriciCoi" and "n" (the rest of TG-81).
// ============================================================

import { act, createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Linking } from 'react-native';
import Toast from 'react-native-toast-message';
import { router } from 'expo-router';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { flush, getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { exchangeRateService, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { clearLastBalances, loadLastBalance, saveLastBalance } from '@/hooks/useHomeBalance';
import WalletScreen from '../../../app/(tabs)/wallet';

// The list as iOS plays it: it asks for the next page (onEndReached) as soon as it has nothing to show.
// react-native-web needs a layout for that, and jsdom has none, so the test calls it.
type ListProps = {
  data: unknown[]; keyExtractor: (item: unknown) => string; renderItem: (info: { item: unknown; index: number }) => ReactNode;
  ListHeaderComponent?: ReactNode; ListEmptyComponent?: ReactNode; onEndReached?: () => void;
};
const list = vi.hoisted(() => ({ onEndReached: undefined as undefined | (() => void) }));
vi.mock('react-native', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  FlatList: ({ data, keyExtractor, renderItem, ListHeaderComponent, ListEmptyComponent, onEndReached }: ListProps) => {
    list.onEndReached = onEndReached;
    return createElement('div', null, ListHeaderComponent,
      data.length ? data.map((item, index) => createElement('div', { key: keyExtractor(item) }, renderItem({ item, index }))) : ListEmptyComponent);
  },
}));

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

describe('ride payments in the wallet', { timeout: 30_000 }, () => {
  it('opens a readable ride and keeps unreadable and unrelated movements unlinked', async () => {
    const rideId = '44444444-4444-4444-8444-444444444444';
    backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([
      { ...RIDE_PAYMENT, reference_id: rideId },
      { ...RIDE_PAYMENT, id: 'missing', reference_id: '55555555-5555-4555-8555-555555555555', description: 'Pago de viaje no disponible' },
      { ...RIDE_PAYMENT, id: 'gift', type: 'gift', reference_type: 'wallet_transfer', reference_id: rideId, description: 'Regalo de prueba' },
    ]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
      { id: rideId, payment_method: 'mixed', final_fare_cup: 4568, is_split: false },
    ]));
    await renderScreen(WalletScreen);
    const label = 'Tu parte (TriciCoin) de un viaje de 4,568 CUP';
    await waitFor(() => expect(screenText()).toContain(label));
    const link = getByText(label).closest<HTMLElement>('[role="link"]');
    expect(link?.textContent).toContain('−2,463 TriciCoin');
    expect(getByText('Pago de viaje no disponible').closest('[role="link"]')).toBeNull();
    expect(getByText('Regalo de prueba').closest('[role="link"]')).toBeNull();
    await press(link!);
    expect(router.push).toHaveBeenCalledWith(`/ride/${rideId}`);
  });

  it('explains which movements appear and opens cash ride history', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Los viajes en efectivo se ven en Mis viajes.'));
    expect(screenText()).toContain('recargas, regalos y pagos con TriciCoin');
    await press(getButton('Mis viajes'));
    expect(router.push).toHaveBeenCalledWith('/(tabs)/rides');
  });
});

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

/** Long enough for the screen to see both: it looks every 2 s. */
async function connectionDropsAndReturns() {
  for (const online of [false, true]) {
    setOnlineStatus(online);
    await act(() => new Promise((resolve) => setTimeout(resolve, 2200)));
  }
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

describe('TG-450 returning to a mounted wallet', { timeout: 30_000 }, () => {
  const history = '/rest/v1/rpc/get_my_wallet_transactions';
  const failure = () => json({ code: '57014', message: 'unavailable' }, { status: 503 });
  const gift = {
    ...RIDE_PAYMENT, type: 'gift', reference_type: 'wallet_transfer', description: 'Regalo de prueba',
    ledger_entries: [{ account_id: ACCOUNT_ID, amount: 200 }],
  };
  const reads = () => backend.requests.filter(req => req.path === history);
  async function focus() {
    await act(async () => { refocusScreens(); });
    await flush();
  }
  async function empty() {
    backend.onPath(history, () => json([]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(EMPTY_HISTORY));
  }

  it.each(['button', 'focus'])('keeps the live balance and recovers via %s', async via => {
    let balance = 0;
    backend.onPath('/rest/v1/wallet_accounts', req => restRowsResponse(req, [{ ...ACCOUNT, balance }]));
    await empty();
    balance = 200;
    backend.onPath(history, failure);
    await focus();
    await waitFor(() => expect(screenText()).toContain('200 TriciCoin'));
    expect(screenText()).not.toContain(LAST_KNOWN);
    expect(screenText()).toContain(MOVEMENTS_FAILED);
    expect(screenText()).not.toContain(EMPTY_HISTORY);
    const retry = getButton('Reintentar');
    const before = backend.requests.length;
    backend.onPath(history, () => json([gift]));
    if (via === 'button') await press(retry);
    else await focus();
    await waitFor(() => expect(screenText()).toContain('Regalo de prueba'));
    expect(screenText()).not.toContain(MOVEMENTS_FAILED);
    expect(reads()).toHaveLength(3);
    const newPosts = backend.requests.slice(before).filter(req => req.method !== 'GET').map(req => req.path);
    expect(newPosts).toEqual(['/rest/v1/rpc/ensure_wallet_account', history]);
  });

  it.each(['empty', 'rows', 'failure', 'another user'])('orders a late %s separately from the newest history result', async late => {
    await empty();
    let release!: (response: Response) => void;
    const held = new Promise<Response>(resolve => { release = resolve; });
    backend.onPath(history, () => held);
    await focus();
    expect(reads()).toHaveLength(2);
    const latestFailed = late === 'empty' || late === 'rows';
    backend.onPath(history, () => latestFailed ? failure() : json([]));
    if (late === 'another user') {
      await act(async () => useAuthStore.getState().setUser({ ...RIDER, id: '99999999-9999-4999-8999-999999999999' } as never));
    } else await focus();
    await waitFor(() => expect(reads()).toHaveLength(3));
    await act(async () => { release(late === 'empty' ? json([]) : late === 'rows' ? json([gift]) : failure()); });
    await flush();
    if (late === 'rows') {
      expect(screenText()).toContain('Regalo de prueba');
    } else {
      expect(screenText().includes(MOVEMENTS_FAILED)).toBe(latestFailed);
      expect(screenText().includes(EMPTY_HISTORY)).toBe(!latestFailed);
    }
  });

  it('does not clear a failure on balance alone, or when a later retry fails', async () => {
    await empty();
    backend.onPath(history, failure);
    await focus();
    expect(screenText()).toContain(MOVEMENTS_FAILED);
    let release!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { release = resolve; });
    backend.onPath(history, () => pending);
    await focus();
    expect(screenText()).toContain(MOVEMENTS_FAILED);
    await act(async () => { release(failure()); });
    await flush();
    expect(screenText()).toContain(MOVEMENTS_FAILED);
    expect(screenText()).not.toContain(EMPTY_HISTORY);
  });

  it('preserves the filter action and reveals the error when the filter is cleared', async () => {
    await empty();
    await press(getByText('Recargas'));
    backend.onPath(history, failure);
    await focus();
    expect(screenText()).toContain('Sin resultados');
    await press(getButton('Mostrar todos'));
    expect(screenText()).toContain(MOVEMENTS_FAILED);
    expect(screenText()).not.toContain(EMPTY_HISTORY);
  });

  it('keeps the later page when an earlier one-page refresh finishes last', async () => {
    backend.onPath(history, () => json(Array.from({ length: 20 }, (_, i) => ({ ...gift, id: String(i) }))));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Regalo de prueba'));
    let release!: (response: Response) => void;
    const held = new Promise<Response>(resolve => { release = resolve; });
    backend.onPath(history, req => (req.body as { p_offset: number }).p_offset === 0
      ? held : json([{ ...gift, id: 'later', description: 'Otra página' }]));
    await focus();
    expect(reads()).toHaveLength(2);
    await act(async () => list.onEndReached?.());
    await waitFor(() => expect(screenText()).toContain('Otra página'));
    await act(async () => { release(json([])); });
    await flush();
    expect(screenText()).toContain('Otra página');
    expect(screenText()).not.toContain(EMPTY_HISTORY);
  });

  it('keeps loaded pages on a failed quiet read and ignores receipt failures', async () => {
    backend.onPath(history, req => json((req.body as { p_offset: number }).p_offset
      ? [{ ...gift, id: 'last', description: 'Segundo bloque' }]
      : Array.from({ length: 20 }, (_, i) => ({ ...gift, id: String(i) }))));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Regalo de prueba'));
    await act(async () => list.onEndReached?.());
    await waitFor(() => expect(screenText()).toContain('Segundo bloque'));
    backend.onPath(history, failure);
    await focus();
    expect(reads().at(-1)?.body).toMatchObject({ p_limit: 40, p_offset: 0 });
    expect(screenText()).toContain('Segundo bloque');
    expect(screenText()).not.toContain(MOVEMENTS_FAILED);
    backend.onPath('/rest/v1/wallet_receipts', failure);
    backend.onPath(history, () => json([]));
    await focus();
    expect(screenText()).toContain(EMPTY_HISTORY);
    expect(screenText()).not.toContain(MOVEMENTS_FAILED);
  });
});

describe('the TriciCoin tab without internet', () => {
  it('shows the last balance read on this phone and says so, never an empty history', async () => {
    await AsyncStorage.setItem(`@tricigo/last_balance:${RIDER.id}`, JSON.stringify({ available: 2251, anchorUsdCents: null }));
    goOffline();
    // Every text that was replaced by another one.
    const replaced: string[] = [];
    const watcher = new MutationObserver((records) => records.forEach((r) => replaced.push(r.oldValue ?? '')));
    watcher.observe(document.body, { subtree: true, characterData: true, characterDataOldValue: true });

    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(LAST_KNOWN));
    watcher.disconnect();
    expect(replaced).not.toContain('0 TriciCoin');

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

    const replaced: string[] = [];
    const watcher = new MutationObserver((records) => records.forEach((r) => replaced.push(r.oldValue ?? '')));
    watcher.observe(document.body, { subtree: true, characterData: true, characterDataOldValue: true });
    network = 'up';
    await act(async () => setOnlineStatus(true));

    await waitFor(() => expect(screenText()).toMatch(/2[.,]?251 TriciCoin/), 5000);
    watcher.disconnect();
    expect(replaced).toContain('—');
    expect(replaced).not.toContain('0 TriciCoin');
    await waitFor(() => expect(screenText()).not.toContain(MOVEMENTS_FAILED));
    expect(screenText()).toMatch(/2[.,]?463 TriciCoin/);
    expect(screenText()).not.toContain('Sin datos de saldo');
    expect(screenText()).not.toContain(LAST_KNOWN);
  }, 30000);

  // Seen on the simulator: the list, empty while the first page was on its way, asked for the second one.
  // The second came back empty and the first was dropped as older: "No hay movimientos aún".
  it('a next page asked for before the first one arrives does not hide the movements', async () => {
    goOffline();
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(MOVEMENTS_FAILED));

    let answer: (r: Response) => void = () => undefined;
    const firstPage = new Promise<Response>((resolve) => { answer = resolve; });
    backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', (req) =>
      (req.body as { p_offset: number }).p_offset > 0 ? json([]) : firstPage,
    );
    network = 'up';
    await act(async () => setOnlineStatus(true));
    await waitFor(() => expect(screenText()).not.toContain('Sin datos de saldo'), 5000);
    await act(async () => list.onEndReached?.());
    await act(async () => answer(json([RIDE_PAYMENT])));

    await waitFor(() => expect(screenText()).toMatch(/2[.,]?463 TriciCoin/));
    expect(screenText()).not.toContain(EMPTY_HISTORY);
  }, 30000);

  // The connection went and came back while the first read was still waiting: when that read failed, the
  // return had already passed and nothing asked again (cross-review R1).
  it('a read that fails after the connection came back is asked again, once', async () => {
    let fail: () => void = () => undefined;
    let reads = 0;
    backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => {
      reads += 1;
      return reads === 1
        ? new Promise<Response>((_resolve, reject) => { fail = () => reject(new TypeError('Network request failed')); })
        : json(ACCOUNT_ID);
    });
    await renderScreen(WalletScreen);
    await connectionDropsAndReturns();

    await act(async () => fail());
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?251 TriciCoin/));
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?463 TriciCoin/));
    expect(screenText()).not.toContain(MOVEMENTS_FAILED);
    expect(reads).toBe(2);
  }, 30000);

  it('if the second one fails too it stops there, with "Reintentar"', async () => {
    let fail: () => void = () => undefined;
    let reads = 0;
    backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => {
      reads += 1;
      if (reads > 1) throw new TypeError('Network request failed');
      return new Promise<Response>((_resolve, reject) => { fail = () => reject(new TypeError('Network request failed')); });
    });
    await renderScreen(WalletScreen);
    await connectionDropsAndReturns();

    await act(async () => fail());
    await waitFor(() => expect(getButton('Reintentar')).toBeTruthy());
    await act(() => new Promise((resolve) => setTimeout(resolve, 2500)));
    expect(reads).toBe(2);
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

  it('nor the dollars and the held amount of the previous one under its own last balance', async () => {
    const other = '99999999-9999-4999-8999-999999999999';
    await saveLastBalance(other, { available: 1250, anchorUsdCents: null });
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 980, is_current: true }]));
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      restRowsResponse(req, [{ ...ACCOUNT, balance_usd_cents: 8300, held_balance: 700, held_balance_usd_cents: 140 }]));
    await renderScreen(WalletScreen);
    // TG-102 R1-01: the dollars are the CUP amounts at today's rate (2,251 and 700 at 980).
    await waitFor(() => expect(screenText()).toContain('700 TriciCoin ≈ $0.71'));
    expect(screenText()).toContain('≈ $2.30');

    goOffline();
    await act(async () => useAuthStore.getState().setUser({ ...RIDER, id: other } as never));

    await waitFor(() => expect(screenText()).toMatch(/1[.,]?250 TriciCoin/));
    expect(screenText()).not.toContain('$2.30');
    expect(screenText()).not.toContain('700 TriciCoin');
    expect(screenText()).not.toContain('$0.71');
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

// Only the home card kept the last balance: a recharge seen on this tab was missing from the "last known"
// one when the app opened offline (cross-review R2).
describe('the balance read on this tab', () => {
  it('is the last one known the next time, without internet', async () => {
    await saveLastBalance(RIDER.id, { available: 100, anchorUsdCents: null });
    const first = await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?251 TriciCoin/));
    await first.unmount();

    goOffline();
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(LAST_KNOWN));
    expect(screenText()).toMatch(/2[.,]?251 TriciCoin/);
  }, 30000);

  it.each([
    ['signing out', () => clearLastBalances()],
    ['another account', async () => useAuthStore.getState().setUser({ ...RIDER, id: '99999999-9999-4999-8999-999999999999' } as never)],
  ])('is not stored when it answers after %s', async (_what, happens) => {
    let answer: () => void = () => undefined;
    backend.onPath('/rest/v1/wallet_accounts', (req) => new Promise<Response>((resolve) => {
      const before = answer;
      answer = () => { before(); resolve(restRowsResponse(req, [ACCOUNT])); };
    }));
    await renderScreen(WalletScreen);
    await act(async () => { await happens(); });
    await act(async () => answer());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(await loadLastBalance(RIDER.id)).toBeNull();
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

// TG-133: the payment functions refuse a card paid from Cuba (cf-ipcountry), and the tab only said so
// after "Pagar con tarjeta", with the function's English text.
describe('buying TriciCoin by card', () => {
  const NOTICE = 'El pago con tarjeta solo funciona desde fuera de Cuba. Si estás en Cuba, un familiar en el exterior puede recargarte en tricigo.com/recargar.';

  it('says before paying that a card is paid from outside Cuba, and the refusal from Cuba reads in Spanish', async () => {
    // create-netopia-payment-intent for a card paid from Cuba, as it answers.
    backend.onFunction('create-netopia-payment-intent', () => json({
      ok: false,
      error: 'region_unsupported',
      detail: 'Card payments are not available from this region. Ask a contact abroad to top-up the wallet on your behalf.',
    }, { status: 451 }));
    const openURL = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?251 TriciCoin/));
    expect(screenText()).not.toContain(NOTICE);

    await press(getButton('Recargar'));
    await waitFor(() => expect(screenText()).toContain(NOTICE));
    expect(screenText().indexOf(NOTICE)).toBeLessThan(screenText().lastIndexOf('Pagar con tarjeta'));
    const relatives = Array.from(document.querySelectorAll<HTMLElement>('[role="link"]'))
      .find((el) => el.textContent === 'Abrir la página para familiares');
    await press(relatives!);
    expect(openURL).toHaveBeenCalledWith('https://tricigo.com/recargar');

    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith(
      'El pago no se completó',
      'No se puede pagar con tarjeta desde tu país. Si estás en Cuba, un familiar en el exterior puede recargarte en tricigo.com/recargar.',
    ));
    expect(backend.calls('create-netopia-payment-intent')).toHaveLength(1);
    for (const [shown] of vi.mocked(Toast.show).mock.calls) expect(JSON.stringify(shown)).not.toMatch(/not available|contact abroad/i);
  }, 30000);
});


describe('TG-111: TriciCoin dollars and protected value', { timeout: 30_000 }, () => {
  beforeEach(() => {
    exchangeRateService.invalidateCache();
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 980, is_current: true }]));
  });

  it.each([
    [5371, 148, 3925, '≈ $5.48 · $1.48 con valor protegido'],
    [1446, 148, 0, '≈ $1.48 · con valor protegido'],
    [5371, 148, null, '≈ $5.48 · $1.48 con valor protegido'],
    [5371, null, 5371, '≈ $5.48'],
    [0, 148, 0, '≈ $0.00'],
  ])('shows balance %s, anchor %s and unbacked %s as %s', async (balance, anchor, unbacked, expected) => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      ...ACCOUNT, balance, anchor_usd_cents: anchor, unbacked_cup: unbacked,
      // Legacy migration rates must not price a CUP wallet's current dollar value.
      migration_rate: 500,
    }]));
    await renderScreen(WalletScreen);
    await waitFor(() => getByText(expected));
    if (!expected.includes('protegido')) expect(screenText()).not.toContain('con valor protegido');
    if (unbacked === 0) expect(screenText()).not.toContain('$1.48 con valor protegido');
  });

  it('shows no dollars when no rate could be read, not the built-in constant (review v1, R2)', async () => {
    backend.onPath('/rest/v1/exchange_rates', () => json({ message: 'unavailable' }, { status: 503 }));
    backend.onPath('/rest/v1/platform_config', () => json({ message: 'unavailable' }, { status: 503 }));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      ...ACCOUNT, balance: 9700, anchor_usd_cents: 1000, unbacked_cup: 0,
    }]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toMatch(/9[.,]?700/));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screenText()).not.toMatch(/≈ \$\d/);
  });

  // TG-102 R1-01: a migrated wallet (stored USD cents) shows its CUP balance too, never the
  // cents computed at the migration rate nor those cents converted back at today's rate.
  it('a migrated wallet shows its CUP balance valued at today\'s rate', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      ...ACCOUNT, balance_usd_cents: 148, migration_rate: 500, anchor_usd_cents: 148, unbacked_cup: 0,
    }]));
    await renderScreen(WalletScreen);
    await waitFor(() => getByText('≈ $2.30 · con valor protegido'));
    expect(screenText()).toContain('2,251 TriciCoin');
    expect(screenText()).not.toContain('1,450 CUP');
    expect(screenText()).not.toContain('740 CUP');
  });
});
