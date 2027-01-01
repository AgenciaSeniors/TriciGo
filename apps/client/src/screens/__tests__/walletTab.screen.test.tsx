// ============================================================
// The TriciCoin tab on an iPhone (TG-150).
//
// Opened without internet it said "0 TriciCoin" and "No hay movimientos aún" to a rider with 2,251, and
// stayed like that after the connection came back, until the rider left the tab and opened it again
// (the rest of TG-91: the home card was fixed, this tab was not). And in "Este mes" the third-wide cards
// broke "TriciCoin" into "TriciCoi" and "n" (the rest of TG-81).
// ============================================================

import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Dimensions, Linking, Platform } from 'react-native';
import Toast from 'react-native-toast-message';
import { router } from 'expo-router';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { flush, getButton, getByText, press, queryAllButtons, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { exchangeRateService, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { clearLastBalances, loadLastBalance, saveLastBalance } from '@/hooks/useHomeBalance';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import WalletScreen from '../../../app/(tabs)/wallet';
import { overGradients, textElement } from './renderedContrast';
import { contrast, over } from './colour';

// TG-100 round 2 (R3): each gradient writes the colours it received, so the
// hero test measures the text on the gradients the screen really draws.
vi.mock('expo-linear-gradient', async () => {
  const { createElement: h } = await import('react');
  return {
    LinearGradient: ({ colors, children }: { colors: string[]; children?: ReactNode }) =>
      h('div', { 'data-gradient': JSON.stringify(colors) }, children),
  };
});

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
const MOVEMENTS = '/rest/v1/rpc/get_my_wallet_movements';
const MONTH = '/rest/v1/rpc/get_my_month_ride_value';
/** The reader from before 00778. */
const OLD_HISTORY = '/rest/v1/rpc/get_my_wallet_transactions';
/** A row of get_my_wallet_movements (00778). */
const RIDE_PAYMENT = {
  account_id: ACCOUNT_ID, account_type: 'customer_cash', transaction_id: '33333333-3333-4333-8333-333333333333',
  created_at: new Date().toISOString(), txn_type: 'ride_payment', txn_status: 'posted', reference_category: 'ride',
  kind: 'ride', net_amount: -2463, leg_amounts: [-2463], ride_id: null as string | null, payment_intent_id: null,
  gift_note: null as string | null, gift_reversed: null as boolean | null, has_more: false,
};
const gift = (id: string, note: string, net = 200) => ({
  ...RIDE_PAYMENT, transaction_id: id, txn_type: 'transfer_out', reference_category: 'wallet_transfer', kind: 'gift',
  net_amount: net, leg_amounts: [net], gift_note: note, gift_reversed: false,
});

const LAST_KNOWN = 'Último saldo conocido. No pudimos actualizarlo.';
const MOVEMENTS_FAILED = 'No pudimos cargar tus movimientos';
const EMPTY_HISTORY = 'No hay movimientos aún';

let backend: FakeSupabase;
let network: 'up' | 'down';

describe('ride payments in the wallet', { timeout: 30_000 }, () => {
  it('opens a readable ride and keeps unreadable and unrelated movements unlinked', async () => {
    const rideId = '44444444-4444-4444-8444-444444444444';
    backend.onPath(MOVEMENTS, () => json([
      { ...RIDE_PAYMENT, ride_id: rideId },
      { ...RIDE_PAYMENT, transaction_id: 'missing', ride_id: '55555555-5555-4555-8555-555555555555' },
      gift('gift', 'Regalo de prueba'),
    ]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
      { id: rideId, payment_method: 'mixed', final_fare_cup: 4568, is_split: false },
    ]));
    await renderScreen(WalletScreen);
    const label = 'Tu parte (TriciCoin) de un viaje de 4,568 CUP';
    await waitFor(() => expect(screenText()).toContain(label));
    const link = getByText(label).closest<HTMLElement>('[role="link"]');
    expect(link?.textContent).toContain('−2,463 TriciCoin');
    expect(getByText('Pago de viaje').closest('[role="link"]')).toBeNull();
    expect(getByText('Regalo de prueba').closest('[role="link"]')).toBeNull();
    await press(link!);
    expect(router.push).toHaveBeenCalledWith(`/ride/${rideId}`);
  });

  it('explains which movements appear and opens cash ride history', async () => {
    backend.onPath(MOVEMENTS, () => json([]));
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
  backend.onPath(MOVEMENTS, () => json([RIDE_PAYMENT]));
  setSearchParams({});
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
    if (req.path.includes('get_my_wallet_movements')) return json([RIDE_PAYMENT]);
    if (req.path.includes('ensure_wallet_account')) return json(ACCOUNT_ID);
    if (req.path.includes('wallet_accounts')) return restRowsResponse(req, [ACCOUNT]);
    return json(null);
  });
}

describe('TG-450 returning to a mounted wallet', { timeout: 30_000 }, () => {
  const history = MOVEMENTS;
  const failure = () => json({ code: '57014', message: 'unavailable' }, { status: 503 });
  const testGift = gift('gift', 'Regalo de prueba');
  /** 20 gifts, and more after them. */
  const firstPage = () => Array.from({ length: 20 }, (_, i) => ({ ...testGift, transaction_id: String(i), has_more: true }));
  const isNextPage = (req: FakeRequest) => !!(req.body as { p_before_id?: string }).p_before_id;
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
    backend.onPath(history, () => json([testGift]));
    if (via === 'button') await press(retry);
    else await focus();
    await waitFor(() => expect(screenText()).toContain('Regalo de prueba'));
    expect(screenText()).not.toContain(MOVEMENTS_FAILED);
    expect(reads()).toHaveLength(3);
    const newPosts = backend.requests.slice(before).filter(req => req.method !== 'GET' && req.path !== MONTH).map(req => req.path);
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
    await act(async () => { release(late === 'empty' ? json([]) : late === 'rows' ? json([testGift]) : failure()); });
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

  it('an empty filter offers "Mostrar todos", and a filter that could not be read says so instead', async () => {
    await empty();
    await press(getByText('Recargas'));
    await waitFor(() => expect(screenText()).toContain('Sin resultados'));
    backend.onPath(history, failure);
    await press(getButton('Mostrar todos'));
    await press(getByText('Bonos'));
    await waitFor(() => expect(screenText()).toContain(MOVEMENTS_FAILED));
    expect(screenText()).not.toContain('Sin resultados');
    expect(screenText()).not.toContain(EMPTY_HISTORY);
  });

  it('keeps the later page when an earlier one-page refresh finishes last', async () => {
    backend.onPath(history, () => json(firstPage()));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Regalo de prueba'));
    let release!: (response: Response) => void;
    const held = new Promise<Response>(resolve => { release = resolve; });
    backend.onPath(history, req => isNextPage(req) ? json([gift('later', 'Otra página')]) : held);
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
    backend.onPath(history, req => json(isNextPage(req) ? [gift('last', 'Segundo bloque')] : firstPage()));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Regalo de prueba'));
    await act(async () => list.onEndReached?.());
    await waitFor(() => expect(screenText()).toContain('Segundo bloque'));
    backend.onPath(history, failure);
    await focus();
    expect(reads().at(-1)?.body).toMatchObject({ p_limit: 40 });
    expect(isNextPage(reads().at(-1)!)).toBe(false);
    expect(screenText()).toContain('Segundo bloque');
    expect(screenText()).not.toContain(MOVEMENTS_FAILED);
    backend.onPath('/rest/v1/wallet_receipts', failure);
    backend.onPath(history, () => json([]));
    await focus();
    expect(screenText()).toContain(EMPTY_HISTORY);
    expect(screenText()).not.toContain(MOVEMENTS_FAILED);
  });
});

// Seen on an iPhone 17: the large coin has «TriciCoin» written on it, and nobody can read that at 26 points.
it('the header draws the coin without letters: the name is beside it', async () => {
  await renderScreen(WalletScreen);
  await waitFor(() => {
    const title = queryAllByText('TriciCoin').find((el) => getComputedStyle(el).fontSize === '28px');
    expect(title?.parentElement?.querySelector('img')?.getAttribute('src')).toMatch(/tricoin-small\.png$/);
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
    backend.onPath(MOVEMENTS, (req) =>
      (req.body as { p_before_id?: string }).p_before_id ? json([]) : firstPage,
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
    backend.onPath(MOVEMENTS, () => json({ code: '57014', message: 'canceling statement' }, { status: 500 }));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(MOVEMENTS_FAILED));
    expect(screenText()).toMatch(/2[.,]?251 TriciCoin/);
    expect(screenText()).not.toContain(LAST_KNOWN);
  }, 30000);

  it('a wallet with no movements still says so', async () => {
    backend.onPath(MOVEMENTS, () => json([]));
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

// D43 (Eduardo, 2026-12-18): every completed ride of the month in Cuban time, cash included, with its value.
describe('"Este mes"', { timeout: 30_000 }, () => {
  const month = (ride_count: number, total_fare_cup: number | null) =>
    backend.onPath(MONTH, () => json([{ month_start: '2026-12-01T04:00:00Z', ride_count, total_fare_cup }]));
  /** Each line of the card: its label and its figure. */
  const lines = () => Array.from(getByText('Este mes').parentElement!.querySelectorAll('[data-testid="month-line"]'))
    .map((line) => Array.from(line.children).map((el) => el.textContent));

  it('counts the rides paid in cash too, which leave no movement in the wallet', async () => {
    month(12, 41851);
    backend.onPath(MOVEMENTS, () => json([RIDE_PAYMENT]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(lines()).toEqual([
      ['Viajes', '12'], ['Valor de los viajes', '41,851 CUP'], ['Promedio por viaje', '3,488 CUP'],
    ]));
    expect(screenText()).not.toContain('Total gastado');
  });

  it('a ride with no stored fare leaves the total unknown: only the count', async () => {
    month(3, null);
    await renderScreen(WalletScreen);
    await waitFor(() => expect(lines()).toEqual([['Viajes', '3']]));
  });

  it('says nothing without rides, or when they cannot be read', async () => {
    month(0, 0);
    const first = await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Pago de viaje'));
    expect(screenText()).not.toContain('Este mes');
    await first.unmount();
    backend.onPath(MONTH, () => json({ code: '57014', message: 'timeout' }, { status: 500 }));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Pago de viaje'));
    expect(screenText()).not.toContain('Este mes');
    expect(screenText()).not.toContain(MOVEMENTS_FAILED);
  });
});

// On a 360 x 800 phone the big empty state left "Reintentar" under the tab bar: with "Este mes" above it, a
// whole card further down (emulator, 2026-12-23). jsdom has no layout, so these read what makes it fit: what
// is above the button, and the picture that alone took 88 points.
describe('a history that could not be read', { timeout: 30_000 }, () => {
  const failure = () => json({ code: '57014', message: 'unavailable' }, { status: 503 });
  const isBefore = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const bigPictures = () => Array.from(document.querySelectorAll('*')).filter((el) => getComputedStyle(el).height === '88px');

  beforeEach(() => {
    backend.onPath(MONTH, () => json([{ month_start: '2026-12-01T04:00:00Z', ride_count: 12, total_fare_cup: 41851 }]));
  });

  it('offers "Reintentar" above "Este mes", which goes back up when it is read', async () => {
    backend.onPath(MOVEMENTS, failure);
    await renderScreen(WalletScreen);
    await waitFor(() => { getByText('Este mes'); getButton('Reintentar'); });
    expect(isBefore(getButton('Reintentar'), getByText('Este mes'))).toBe(true);
    backend.onPath(MOVEMENTS, () => json([RIDE_PAYMENT]));
    await press(getButton('Reintentar'));
    await waitFor(() => getByText('Pago de viaje'));
    expect(queryAllByText('Este mes')).toHaveLength(1);
    expect(isBefore(getByText('Este mes'), getByText('Pago de viaje'))).toBe(true);
  });

  it('says it in a card, without the big picture of an empty history', async () => {
    backend.onPath(MOVEMENTS, () => json([]));
    const empty = await renderScreen(WalletScreen);
    await waitFor(() => getByText(EMPTY_HISTORY));
    expect(bigPictures()).not.toHaveLength(0);
    await empty.unmount();
    backend.onPath(MOVEMENTS, failure);
    await renderScreen(WalletScreen);
    await waitFor(() => getByText(MOVEMENTS_FAILED));
    expect(bigPictures()).toHaveLength(0);
  });

  it('a chip that fails leaves "Este mes" where it was, above the chips', async () => {
    await renderScreen(WalletScreen);
    await waitFor(() => { getByText('Este mes'); getByText('Pago de viaje'); });
    backend.onPath(MOVEMENTS, failure);
    await press(getByText('Regalos'));
    await waitFor(() => getByText(MOVEMENTS_FAILED));
    expect(isBefore(getByText('Este mes'), getByText('Regalos'))).toBe(true);
  });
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


// TG-489: elTOQUE's terms ask to be named as the source of its rate. Once, under the dollars it prices.
describe('TG-489: the rate says it is from elTOQUE', { timeout: 30_000 }, () => {
  const SOURCE = 'Tasa informal de elTOQUE';
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  const serve = (source: string | undefined, balance = 5371) => {
    exchangeRateService.invalidateCache();
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 980, is_current: true, source }]));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ ...ACCOUNT, balance, anchor_usd_cents: null, unbacked_cup: balance }]));
  };

  it('once in the balance card, right under the dollars', async () => {
    serve('eltoque_api');
    await renderScreen(WalletScreen);
    await waitFor(() => getByText(SOURCE));
    expect(queryAllByText(SOURCE)).toHaveLength(1);
    expect(getByText('≈ $5.48').parentElement!.nextElementSibling).toBe(getByText(SOURCE));
  });

  it.each([['an admin typed the rate', 'manual', 5371], ['the card shows no dollars', 'eltoque_api', 0]])(
    'not when %s', async (_why, source, balance) => {
      serve(source, balance);
      await renderScreen(WalletScreen);
      await waitFor(() => getByText(balance ? '≈ $5.48' : '0 TriciCoin'));
      await settle();
      expect(screenText()).not.toContain(SOURCE);
    },
  );

  // The trips tab can read the same number later from somebody else (review of #2159, v3).
  it.each([['manual', 'eltoque_api', 0], ['eltoque_api', 'manual', 1]])(
    'a rate of %s stays so when another screen reads the same number of %s', async (mine, theirs, times) => {
      serve(mine);
      await renderScreen(WalletScreen);
      await waitFor(() => getByText('≈ $5.48'));
      await settle();
      serve(theirs);
      expect(await exchangeRateService.getConfirmedRate()).toEqual({ rate: 980, fromElToque: theirs === 'eltoque_api' });
      // The sheet makes the page draw again, with the rate it already had.
      await press(getButton('Recargar'));
      await waitFor(() => expect(screenText()).toContain('980 CUP/USD'));
      expect(queryAllByText(SOURCE)).toHaveLength(times * 2);
    },
  );

  // The balance shows no dollars, and something else in the page does (review of #2159, B2).
  const serveNoBalance = (held: number, rows: object[], source = 'eltoque_api') => {
    serve(source, 0);
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [
      { ...ACCOUNT, balance: 0, held_balance: held, balance_usd_cents: 0, held_balance_usd_cents: 0 },
    ]));
    backend.onPath(MOVEMENTS, () => json(rows));
  };
  const row = (id: string, net: number, kind = 'gift') => ({ ...gift(id, 'Para Ana', net), kind });

  it('under the held balance, when only that one shows dollars', async () => {
    serveNoBalance(700, [row('m1', 970)]);
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('700 TriciCoin ≈ $0.71'));
    await waitFor(() => getByText(SOURCE));
    expect(queryAllByText(SOURCE)).toHaveLength(1);
    expect(screenText().slice(0, screenText().indexOf(SOURCE))).toMatch(/≈ \$0\.71$/);
  });

  it('over the movements, when only they show dollars', async () => {
    serveNoBalance(0, [row('m1', 980)]);
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('≈ +$1.00'));
    expect(queryAllByText(SOURCE)).toHaveLength(1);
    expect(screenText().indexOf(SOURCE)).toBeLessThan(screenText().indexOf('≈ +$1.00'));
  });

  it.each([['of a revaluation', [row('m1', 970, 'fx')]], ['worth less than a cent', [row('m1', 4)]]])(
    'not over movements %s: they say no dollars', async (_what, rows) => {
      serveNoBalance(0, rows);
      await renderScreen(WalletScreen);
      await waitFor(() => expect(screenText()).toContain(rows[0]!.kind === 'fx' ? '970 TriciCoin' : '+4 TriciCoin'));
      await settle();
      expect(screenText()).not.toContain(SOURCE);
    },
  );

  it('in the recharge sheet, under what the amount gives', async () => {
    serve('eltoque_api', 0);
    await renderScreen(WalletScreen);
    await waitFor(() => getByText('0 TriciCoin'));
    await settle();
    await press(getButton('Recargar'));
    await waitFor(() => expect(screenText()).toContain('980 CUP/USD'));
    expect(queryAllByText(SOURCE)).toHaveLength(1);
    expect(getByText(SOURCE).previousElementSibling!.textContent).toContain('980 CUP/USD');
  });

  it('the recharge sheet sends whoever wants to pay in person to support, with the message written (TG-35)', async () => {
    backend.onPath('/rest/v1/rpc/get_support_contact', () => json({ phone: '+5350000099' }));
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    serve('eltoque_api', 0);
    await renderScreen(WalletScreen);
    await waitFor(() => getByText('0 TriciCoin'));
    await settle();
    await press(getButton('Recargar'));
    await waitFor(() => getByText(tr('wallet.recharge_in_person')));
    await settle();
    await press(getByText(tr('wallet.recharge_support_link')));
    expect(open).toHaveBeenLastCalledWith(
      `https://wa.me/5350000099?text=${encodeURIComponent(tr('wallet.recharge_in_person_message'))}`);
  });

  it('the recharge sheet does not name elTOQUE for a rate typed by an admin', async () => {
    serve('manual', 0);
    await renderScreen(WalletScreen);
    await waitFor(() => getByText('0 TriciCoin'));
    await settle();
    await press(getButton('Recargar'));
    await waitFor(() => expect(screenText()).toContain('980 CUP/USD'));
    expect(screenText()).not.toContain(SOURCE);
  });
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

  // TG-122 (D34): "≈ $0.00" says nothing.
  it.each([0, 4])('says nothing in dollars of a balance of %s', async (balance) => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ ...ACCOUNT, balance, anchor_usd_cents: 148, unbacked_cup: 0 }]));
    await renderScreen(WalletScreen);
    await waitFor(() => getByText(`${balance} TriciCoin`));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screenText()).not.toContain('≈');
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

  // Amber on the white card was 1.7:1 (emulator, 2026-12-23). The card runs from white to cream, with an
  // orange light over its right corner: the line has to be readable on the darkest of the three.
  it.each([
    ['light', ['#FFFFFF', '#FFFBF5'], 'rgba(255, 77, 0, 0.18)'],
    ['dark', ['#11172A', '#18203A'], 'rgba(255, 77, 0, 0.25)'],
  ] as const)('the dollars have 4.5:1 or more on the %s card', async (scheme, card, light) => {
    setThemeMode(scheme);
    try {
      await renderScreen(WalletScreen);
      const dollars = await waitFor(() => getByText(/^≈ \$2\.30/));
      const { color } = getComputedStyle(dollars);
      for (const background of card.flatMap((c) => [c, over(light, c)])) {
        expect(contrast(color, background), background).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      await act(async () => setThemeMode('light'));
    }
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

  // The figure counts up for a second after a recharge: «4,900 TriciCoin ≈ $5.00 · $20.00 con valor protegido».
  it('while the balance counts up, no protected part larger than it is said', async () => {
    const row = (balance: number, anchor_usd_cents: number) => backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [
      { ...ACCOUNT, balance, held_balance: 0, balance_usd_cents: anchor_usd_cents, migration_rate: 980, anchor_usd_cents, unbacked_cup: 980 },
    ]));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 980 }]));
    row(980, 0);
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('980 TriciCoin'));
    row(20580, 2000);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const reads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/wallet_accounts')).length;
      const before = reads();
      await act(async () => { refocusScreens(); });
      await waitFor(() => expect(reads()).toBeGreaterThan(before));
      await flush();
      await act(async () => { vi.advanceTimersByTime(250); });
      expect(screenText()).toContain('5,880 TriciCoin');
      expect(screenText()).toContain('≈ $6.00');
      expect(screenText()).not.toContain('con valor protegido');
      await act(async () => { vi.advanceTimersByTime(2000); });
      expect(screenText()).toContain('20,580 TriciCoin');
      expect(screenText()).toContain('$20.00 con valor protegido');
    } finally {
      vi.useRealTimers();
    }
  });
});

// TG-100 round 2 (R3): the dollar line on the hero, measured on what renders:
// its painted colour over every stop of the card's gradient, alone and under
// the orange glow at its strongest.
describe.each(['light', 'dark'] as const)('the hero dollar line, %s theme', (mode) => {
  beforeEach(() => {
    exchangeRateService.invalidateCache();
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 980, is_current: true }]));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
      ...ACCOUNT, balance: 5371, anchor_usd_cents: 148, unbacked_cup: 3925,
    }]));
  });

  it('reads at 4.5:1 or more on the card and under its glow', async () => {
    themeStore.setState({ resolvedScheme: mode } as never);
    try {
      await renderScreen(WalletScreen);
      await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
      const line = await waitFor(() => textElement('≈ $5.48 · $1.48 con valor protegido'));
      const { ratio, detail, gradients } = overGradients(line);
      expect(gradients.length, JSON.stringify(gradients)).toBe(2);
      expect(ratio, `${mode}: ${detail}`).toBeGreaterThanOrEqual(4.5);
    } finally {
      themeStore.setState({ resolvedScheme: 'light' } as never);
    }
  });
});

// ============================================================
// TG-122: the history comes from get_my_wallet_movements (00778): the signed net of each movement on this
// wallet, filtered by the server. The tab read the older function: it showed rows of 0, and its chips only
// looked at the rows already loaded, so a gift behind the daily exchange rate rows was not under any of them.
// ============================================================
describe.each(['android', 'web'])('TG-122: every movement, with its sign (%s)', { timeout: 30_000 }, (os) => {
  const initial = Platform.OS;
  beforeEach(() => { (Platform as { OS: string }).OS = os; });
  afterEach(() => { (Platform as { OS: string }).OS = initial; });
  const reads = (path = MOVEMENTS) => backend.requests.filter((req) => req.path === path);
  const filters = () => reads().map((req) => (req.body as { p_filter: string }).p_filter);
  const row = (id: string, kind: string, net: number) =>
    ({ ...RIDE_PAYMENT, transaction_id: id, kind, txn_type: kind, reference_category: null, net_amount: net, leg_amounts: [net] });

  it('names each kind of movement, with the amount that came in or went out', async () => {
    backend.onPath(MOVEMENTS, () => json([
      row('1', 'recharge', 13600), row('2', 'ride', -2463), gift('3', 'Feliz cumple', 600), gift('4', 'Para el taxi', -400),
      row('5', 'gift_reversal', -600), row('6', 'transfer', 150), row('7', 'transfer', -150), row('8', 'other', 80),
      { ...row('9', 'ride', 250), leg_amounts: [400, -150] },
    ]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Recarga de saldo'));
    for (const title of ['Pago de viaje', 'Regalo recibido', 'Regalo enviado', 'Regalo revertido', 'Transferencia recibida',
      'Transferencia enviada', 'Movimiento', 'Ingreso por viaje']) expect(queryAllByText(title), title).toHaveLength(1);
    expect(screenText()).toMatch(/\+13[.,]?600 TriciCoin/);
    expect(screenText()).toMatch(/−2[.,]?463 TriciCoin/);
    // A movement with two parts of its own (a mixed ride) is one amount: its net.
    expect(screenText()).toContain('+250 TriciCoin');
    // The note of a gift goes under what it is.
    expect(screenText()).toContain('Feliz cumple');
    expect(reads(OLD_HISTORY)).toHaveLength(0);
  });

  it('"Regalos" is asked to the server, so a gift behind the first page shows', async () => {
    backend.onPath(MOVEMENTS, (req) => json((req.body as { p_filter: string }).p_filter === 'gifts'
      ? [gift('old', 'Feliz cumple')]
      : Array.from({ length: 20 }, (_, i) => ({ ...row(`fx${i}`, 'fx', 9), has_more: true }))));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Ajuste por tipo de cambio'));
    expect(screenText()).not.toContain('Feliz cumple');
    const wallets = reads('/rest/v1/rpc/ensure_wallet_account').length;
    await press(getByText('Regalos'));
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    expect(screenText()).not.toContain('Ajuste por tipo de cambio');
    expect(filters().at(-1)).toBe('gifts');
    // A chip reads the history, not the whole wallet.
    expect(reads('/rest/v1/rpc/ensure_wallet_account')).toHaveLength(wallets);
  });

  it('a chip being read is not an empty one, and a late answer of the previous chip does not replace it', async () => {
    const answers: Record<string, (rows: unknown[]) => void> = {};
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Pago de viaje'));
    backend.onPath(MOVEMENTS, (req) => new Promise<Response>((resolve) => {
      answers[(req.body as { p_filter: string }).p_filter] = (rows) => resolve(json(rows));
    }));
    await press(getByText('Recargas'));
    await press(getByText('Regalos'));
    expect(screenText()).not.toContain('Sin resultados');
    expect(screenText()).not.toContain('Pago de viaje');
    await act(async () => { answers.gifts!([gift('g', 'Feliz cumple')]); });
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    await act(async () => { answers.recharges!([row('r', 'recharge', 900)]); });
    await flush();
    expect(screenText()).toContain('Feliz cumple');
    expect(screenText()).not.toContain('Recarga de saldo');
  });

  it('a chip that cannot be read says so, and "Reintentar" reads it again', async () => {
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Pago de viaje'));
    backend.onPath(MOVEMENTS, () => json({ code: '57014', message: 'timeout' }, { status: 500 }));
    await press(getByText('Regalos'));
    await waitFor(() => expect(screenText()).toContain(MOVEMENTS_FAILED));
    backend.onPath(MOVEMENTS, () => json([gift('g', 'Feliz cumple')]));
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    expect(filters().at(-1)).toBe('gifts');
    expect(screenText()).not.toContain(MOVEMENTS_FAILED);
  });

  it('without 00778 it lists the older history, skips its pages of movements of 0 and offers no chip it cannot apply', async () => {
    const amounts = [...Array<number>(20).fill(0), 900];
    backend.onPath(MOVEMENTS, () => json({ code: 'PGRST202', message: 'no function' }, { status: 404 }));
    backend.onPath(OLD_HISTORY, (req) => {
      const { p_limit, p_offset } = req.body as { p_limit: number; p_offset: number };
      return json(amounts.slice(p_offset, p_offset + p_limit).map((amount, i) => ({
        id: `t${p_offset + i}`, type: 'recharge', status: 'posted', created_at: '2026-12-10T12:00:00Z', ledger_entries: [{ account_id: ACCOUNT_ID, amount }],
      })));
    });
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('+900 TriciCoin'));
    expect(queryAllByText('Recarga de saldo')).toHaveLength(1);
    expect(screenText()).not.toContain(EMPTY_HISTORY);
    expect(queryAllByText('Regalos')).toHaveLength(0);
  });

  it('a history that is all 0 so far offers to go on, not "No hay movimientos aún"', async () => {
    backend.onPath(MOVEMENTS, () => json({ code: 'PGRST202', message: 'no function' }, { status: 404 }));
    backend.onPath(OLD_HISTORY, (req) => {
      const { p_offset } = req.body as { p_offset: number };
      return json(Array.from({ length: p_offset < 120 ? 20 : 1 }, (_, i) => ({
        id: `t${p_offset + i}`, type: 'recharge', status: 'posted', created_at: '2026-12-10T12:00:00Z',
        ledger_entries: [{ account_id: ACCOUNT_ID, amount: p_offset < 120 ? 0 : 900 }],
      })));
    });
    await renderScreen(WalletScreen);
    const more = await waitFor(() => getButton('Cargar más'));
    // Six pages in a row, and it stops there.
    expect(Math.max(...reads(OLD_HISTORY).map((req) => (req.body as { p_offset: number }).p_offset))).toBe(100);
    expect(screenText()).not.toContain(EMPTY_HISTORY);
    await press(more);
    await waitFor(() => expect(screenText()).toContain('+900 TriciCoin'));
    expect(queryAllButtons('Cargar más')).toHaveLength(0);
  });
});

describe('TG-122: the chips on the phone', { timeout: 30_000 }, () => {
  it('going back to "Todos" shows at once what was loaded, also without internet', async () => {
    backend.onPath(MOVEMENTS, (req) => json((req.body as { p_filter: string }).p_filter === 'gifts' ? [] : [RIDE_PAYMENT]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Pago de viaje'));
    await press(getByText('Regalos'));
    await waitFor(() => expect(screenText()).toContain('Sin resultados'));
    goOffline();
    await press(getByText('Todos'));
    expect(screenText()).toContain('Pago de viaje');
    // One never read has nothing to show: it says why.
    await press(getByText('Bonos'));
    expect(screenText()).toContain(MOVEMENTS_FAILED);
    expect(screenText()).not.toContain('Sin resultados');
  });

  it('a page asked for one chip does not land in another', async () => {
    let answer!: (rows: unknown[]) => void;
    backend.onPath(MOVEMENTS, (req) => {
      const { p_filter, p_before_id } = req.body as { p_filter: string; p_before_id?: string };
      if (p_filter === 'gifts') return json([gift('g', 'Feliz cumple')]);
      if (!p_before_id) return json([{ ...RIDE_PAYMENT, has_more: true }]);
      return new Promise<Response>((resolve) => { answer = (rows) => resolve(json(rows)); });
    });
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Pago de viaje'));
    await act(async () => { list.onEndReached?.(); });
    await press(getByText('Regalos'));
    await waitFor(() => expect(screenText()).toContain('Feliz cumple'));
    await act(async () => { answer([gift('late', 'Otra página')]); });
    await flush();
    expect(screenText()).not.toContain('Otra página');
  });
});

describe('TG-122: a row with a long title or large text', { timeout: 30_000 }, () => {
  it('is not cut, and its amount can go under it', async () => {
    // Measured in Chromium at 360 px: beside the amount this title was always cut, and at 200 % the text of
    // a row was one letter wide.
    backend.onPath(MOVEMENTS, () => json([{ ...RIDE_PAYMENT, kind: 'fx', net_amount: 14, leg_amounts: [14] }]));
    await renderScreen(WalletScreen);
    const title = await waitFor(() => getByText('Ajuste por tipo de cambio'));
    expect(getComputedStyle(title).whiteSpace).not.toBe('nowrap');
    const amount = getByText('+14 TriciCoin');
    const row = title.parentElement!.parentElement!;
    expect(row.contains(amount)).toBe(true);
    expect(getComputedStyle(row).flexWrap).toBe('wrap');
  });

  // Seen on an iPhone 17 at 160 % and over: the amount stayed beside the words, and the title came out one
  // letter wide. Yoga, the layout engine of the phone, gives a base of 0 to the only child of a row that
  // grows and shrinks (computeFlexBasisForChildren, singleFlexChild), whatever its `flexBasis`: everything
  // "fits" and nothing wraps. A browser does not do that, so Chromium never showed it. Only a minimum
  // width counts there, and it grows with the text because it has to hold the longest word of a title.
  describe('keeps a minimum width for its words, which is what makes the amount go under them', () => {
    const textAt = (fontScale: number) => vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 402, height: 874, scale: 3, fontScale });
    const minWidthOf = (title: HTMLElement) => getComputedStyle(title.parentElement!).minWidth;
    afterEach(() => { vi.restoreAllMocks(); });

    // The text stops growing at 200 % (maxFontSizeMultiplier of Text).
    it.each([[1, '100px'], [1.6, '160px'], [2.14, '200px']])('a movement, with the text at %s', async (scale, width) => {
      textAt(scale);
      backend.onPath(MOVEMENTS, () => json([{ ...RIDE_PAYMENT, kind: 'fx', net_amount: 14, leg_amounts: [14] }]));
      await renderScreen(WalletScreen);
      expect(minWidthOf(await waitFor(() => getByText('Ajuste por tipo de cambio')))).toBe(width);
    });

    it('the opened gift too', async () => {
      textAt(1.6);
      const gift = 'a0000000-0000-4000-8000-000000000001';
      backend.onPath(MOVEMENTS, (req) => json((req.body as { p_gift_transfer_id?: string }).p_gift_transfer_id === gift
        ? [{ ...RIDE_PAYMENT, transaction_id: 'gift', kind: 'gift', net_amount: 500, leg_amounts: [500], transfer_id: gift }] : []));
      setSearchParams({ gift, opened: '1' });
      await renderScreen(WalletScreen);
      expect(minWidthOf(await waitFor(() => getByText('Te regalaron TriciCoin')))).toBe('160px');
    });
  });
});

describe('TG-122: the amount that came in can be read', { timeout: 30_000 }, () => {
  it('has 4.5:1 or more on its white card', async () => {
    setThemeMode('light');
    backend.onPath(MOVEMENTS, () => json([{ ...RIDE_PAYMENT, kind: 'recharge', net_amount: 13600, leg_amounts: [13600] }]));
    await renderScreen(WalletScreen);
    const amount = await waitFor(() => getByText('+13,600 TriciCoin'));
    expect(contrast(getComputedStyle(amount).color, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  });
});

// The rider app had what the cross-review found in the web wallet (R1-02 of #2043).
describe('an old balance that answers after a newer read failed', { timeout: 30_000 }, () => {
  it('is the last one known, and says so', async () => {
    const open: Array<() => void> = [];
    backend.onPath('/rest/v1/wallet_accounts', (req) => new Promise<Response>((resolve) => {
      open.push(() => resolve(restRowsResponse(req, [ACCOUNT])));
    }));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(open.length).toBeGreaterThan(1));
    const first = open.splice(0);
    backend.onPath('/rest/v1/wallet_accounts', () => json({ code: '57014', message: 'timeout' }, { status: 500 }));
    await act(async () => { refocusScreens(); });
    await flush();
    await act(async () => first.forEach((answer) => answer()));
    await waitFor(() => expect(screenText()).toMatch(/2[.,]?251 TriciCoin/));
    expect(screenText()).toContain(LAST_KNOWN);

    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [ACCOUNT]));
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(screenText()).not.toContain(LAST_KNOWN));
  });
});

describe('TG-122: a gift opened from its notification', { timeout: 30_000 }, () => {
  const TRANSFER = 'a0000000-0000-4000-8000-000000000001';
  const TITLE = 'Te regalaron TriciCoin';
  function serveGift(row: unknown) {
    const fx = Array.from({ length: 3 }, (_, i) => ({ ...RIDE_PAYMENT, transaction_id: `fx${i}`, kind: 'fx', net_amount: 9, leg_amounts: [9] }));
    backend.onPath(MOVEMENTS, (req) => json((req.body as { p_gift_transfer_id?: string }).p_gift_transfer_id === TRANSFER ? (row ? [row] : []) : fx));
    setSearchParams({ gift: TRANSFER, opened: '1' });
  }

  it('shows it above the history, however old it is', async () => {
    serveGift(gift('g', 'Feliz cumple', 600));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(TITLE));
    expect(screenText()).toContain('Feliz cumple');
    expect(screenText()).toContain('+600 TriciCoin');
    expect(screenText().indexOf(TITLE)).toBeLessThan(screenText().indexOf('Ajuste por tipo de cambio'));
  });

  it.each([
    ['reversed later', { ...gift('g', 'Feliz cumple', 600), gift_reversed: true }, 'Este regalo se revirtió después.'],
    ['in the balance of the driver', { ...gift('g', 'Feliz cumple', 600), account_id: 'other', account_type: 'tricicoin' }, 'Este regalo está en tu saldo de conductor'],
  ])('one %s says so', async (_what, row, text) => {
    serveGift(row);
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain(text));
  });

  it('an id that is not a gift of this person shows nothing', async () => {
    serveGift(null);
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Ajuste por tipo de cambio'));
    expect(screenText()).not.toContain(TITLE);
  });

  describe.each(['android', 'web'])('when it cannot be read, on %s', (os) => {
    const FAILED = 'No pudimos mostrar el regalo que abriste';
    const before = Platform.OS;
    /** Answers the question about the gift; the history always answers. */
    let answer: () => Response | Promise<Response>;
    const found = () => json([gift('g', 'Feliz cumple', 600)]);
    const down = () => json({ message: 'upstream unavailable' }, { status: 503 });
    const questions = () => backend.requests.filter((r) => (r.body as { p_gift_transfer_id?: string } | undefined)?.p_gift_transfer_id).length;
    beforeEach(() => {
      Object.assign(Platform, { OS: os });
      answer = down;
      backend.onPath(MOVEMENTS, (req) => ((req.body as { p_gift_transfer_id?: string }).p_gift_transfer_id ? answer() : json([RIDE_PAYMENT])));
      setSearchParams({ gift: TRANSFER, opened: '1' });
    });
    afterEach(() => { Object.assign(Platform, { OS: before }); });

    it('shows it at once when the server answers', async () => {
      answer = found;
      await renderScreen(WalletScreen);
      await waitFor(() => expect(screenText()).toContain('+600 TriciCoin'));
      expect(screenText()).toContain('Feliz cumple');
      expect(screenText()).not.toContain(FAILED);
      expect(questions()).toBe(1);
    });

    it('says so, and Reintentar brings it with one question for two taps', async () => {
      await renderScreen(WalletScreen);
      await waitFor(() => expect(screenText()).toContain(FAILED));
      let release!: (r: Response) => void;
      answer = () => new Promise((resolve) => { release = resolve; });
      const retry = getButton('Reintentar');
      expect(parseFloat(getComputedStyle(retry).minHeight)).toBeGreaterThanOrEqual(44);
      await press(retry);
      await press(retry);
      expect(questions()).toBe(2);
      await act(async () => release(found()));
      await waitFor(() => expect(screenText()).toContain(TITLE));
      expect(screenText()).not.toContain(FAILED);
    });

    it('with the history failing too, the retry of the history brings both', async () => {
      backend.onPath(MOVEMENTS, () => answer());
      await renderScreen(WalletScreen);
      await waitFor(() => expect(screenText()).toContain(FAILED));
      await waitFor(() => expect(queryAllButtons('Reintentar')).toHaveLength(2));
      backend.onPath(MOVEMENTS, (req) => ((req.body as { p_gift_transfer_id?: string }).p_gift_transfer_id ? found() : json([RIDE_PAYMENT])));
      await press(queryAllButtons('Reintentar')[1]!);
      await waitFor(() => expect(screenText()).toContain('Pago de viaje'));
      await waitFor(() => expect(screenText()).toContain(TITLE));
      expect(screenText()).not.toContain(FAILED);
    });

    it('asks again on coming back to the tab, and not once it was seen', async () => {
      await renderScreen(WalletScreen);
      await waitFor(() => expect(screenText()).toContain(FAILED));
      answer = found;
      await act(async () => { refocusScreens(); });
      await waitFor(() => expect(screenText()).toContain(TITLE));
      expect(questions()).toBe(2);
      await act(async () => { refocusScreens(); });
      await flush();
      expect(questions()).toBe(2);
    });

    it('asks again when the connection returns', async () => {
      await renderScreen(WalletScreen);
      await waitFor(() => expect(screenText()).toContain(FAILED));
      answer = found;
      await connectionDropsAndReturns();
      await waitFor(() => expect(screenText()).toContain(TITLE));
      expect(questions()).toBe(2);
    });

    it('asks again by itself when the connection returned while the question was failing', async () => {
      let fail!: (r: Response) => void;
      answer = () => new Promise((resolve) => { fail = resolve; });
      await renderScreen(WalletScreen);
      await waitFor(() => expect(questions()).toBe(1));
      await connectionDropsAndReturns();
      answer = found;
      await act(async () => fail(down()));
      await waitFor(() => expect(screenText()).toContain(TITLE));
      expect(questions()).toBe(2);
    });

    it('is only of the account that opened it: the next one gets neither its answer nor its error', async () => {
      let release!: (r: Response) => void;
      answer = () => new Promise((resolve) => { release = resolve; });
      await renderScreen(WalletScreen);
      await waitFor(() => expect(questions()).toBe(1));
      const reads = () => backend.requests.filter((r) => r.path.startsWith(MOVEMENTS)).length;
      const before = reads();
      answer = down;
      await act(async () => { useAuthStore.getState().setUser({ ...RIDER, id: '99999999-9999-4999-8999-999999999999' } as never); });
      await waitFor(() => expect(reads()).toBeGreaterThan(before));
      await act(async () => release(found()));
      await flush();
      expect(screenText()).not.toContain(TITLE);
      expect(screenText()).not.toContain(FAILED);
      expect(questions()).toBe(1);
    });

    it.each([
      ['repeats the gift', { gift: [TRANSFER, TRANSFER], opened: '1' }],
      ['carries an id that is not one', { gift: 'otro', opened: '1' }],
    ])('a link that %s asks for no gift, and blames nothing', async (_what, params) => {
      setSearchParams(params);
      await renderScreen(WalletScreen);
      await waitFor(() => expect(screenText()).toContain('Pago de viaje'));
      await flush();
      expect(questions()).toBe(0);
      expect(screenText()).not.toContain(FAILED);
    });

    it('a link that repeats the tap asks once', async () => {
      setSearchParams({ gift: TRANSFER, opened: ['1', '2'] });
      await renderScreen(WalletScreen);
      await waitFor(() => expect(screenText()).toContain(FAILED));
      await flush();
      expect(questions()).toBe(1);
    });
  });
});
