// ============================================================
// Driver Ganancias tab (app/(tabs)/earnings.tsx): the "Movimientos" list.
//
// It reads 10 movements at a time, and the tab refreshes on every return
// (useRefreshOnFocus). The refresh emptied the list and asked for the first
// page through the same `txLoading` as "Ver más": with a page pending, the
// first page was never read and the pending one landed alone. A tap on "Ver
// más" with a page pending, or after one that failed, moved the page counter
// on without reading it, and that page was skipped. Same class as the Mis
// viajes finding of the #1274 cross-review.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, press, queryAllButtons, queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens, router } from '@tricigo/screen-test/expo-router';
import { useEarningsData, type UseEarningsDataResult } from '@/hooks/useEarningsData';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import EarningsScreen from '../../../app/(tabs)/earnings';
import WalletScreen from '../../../app/(tabs)/wallet';

// react-native-svg is native code. The day view, which this file opens, has no bar chart.
vi.mock('@/components/EarningsBarChart', () => ({ EarningsBarChart: () => null }));

const DRIVER = 'd0000000-0000-4000-8000-000000000002';
const PROFILE = 'p0000000-0000-4000-8000-000000000002';
const ACCOUNT = 'a0000000-0000-4000-8000-000000000002';
/** Movement i credits BASE + i CUP: its amount on screen says which one it is. */
const BASE = 900000;

function movement(i: number) {
  return {
    id: `m${i}`,
    type: 'adjustment',
    status: 'posted',
    reference_type: null,
    metadata: null,
    description: null,
    created_at: '2026-12-01T15:00:00Z',
    ledger_entries: [{ account_id: ACCOUNT, amount: BASE + i }],
  };
}
const movements = (from: number, count: number) => Array.from({ length: count }, (_, k) => movement(from + k));
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);

function trip() {
  const at = new Date().toISOString();
  return {
    id: 't1', status: 'completed', created_at: at, completed_at: at,
    final_fare_cup: 5000, estimated_fare_cup: 5000, final_fare_trc: 5000, tip_amount: 0,
    actual_distance_m: 4000, actual_duration_s: 1800, service_type: 'triciclo_basico', payment_method: 'cash',
    pickup_address: 'El Capitolio', dropoff_address: 'Hotel Nacional',
    ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 750 }],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const failed = () => json({ code: 'XX000', message: 'Network request failed' }, { status: 500 });

let backend: FakeSupabase;
/** Each read of the movements, as `offset x limit`. */
let reads: string[];
/** The answers to the next reads, in order. */
let answers: (() => Response | Promise<Response>)[];
let serverMovements: ReturnType<typeof movements> | undefined;

beforeEach(async () => {
  reads = [];
  answers = [];
  serverMovements = undefined;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rides', (req: FakeRequest) =>
    req.method === 'GET' && req.path.includes('completed_at=gte.') ? restRowsResponse(req, [trip()]) : emptyRestResponse(req));
  backend.onPath('/rest/v1/wallet_accounts', (req) =>
    restRowsResponse(req, [{ id: ACCOUNT, user_id: DRIVER, account_type: 'tricicoin', balance: 5000, held_balance: 0 }]));
  backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json({ code: 'PGRST202' }, { status: 404 }));
  backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', (req) => {
    const body = req.body as { p_limit: number; p_offset: number };
    reads.push(`${body.p_offset}x${body.p_limit}`);
    const next = answers.shift();
    if (next) return next();
    if (!serverMovements) throw new Error(`unexpected read of the movements: ${body.p_offset}x${body.p_limit}`);
    // Match get_my_wallet_transactions: the cap affects the limit, not the offset.
    return json(serverMovements.slice(body.p_offset, body.p_offset + Math.min(body.p_limit, 1000)));
  });
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER, total_rides_completed: 1 } as never });
});

/** The movements on screen, by number, in order. */
function shown(): number[] {
  return queryAllByText(/^\+[\d.,\s]+CUP$/)
    .map((el) => Number((el.textContent ?? '').replace(/\D/g, '')) - BASE)
    .filter((n) => n >= 0);
}

async function openMovements() {
  const screen = await renderScreen(EarningsScreen);
  const header = await waitFor(() => getButton('Movimientos'));
  await press(header);
  return screen;
}

const viewMore = () => getButton('Ver más');

/** Under the 5 s test timeout, so a failure shows what was on screen. */
const soon = <T,>(check: () => T) => waitFor(check, 2000);

async function comeBack(): Promise<void> {
  await act(async () => { refocusScreens(); });
  await flush();
}

// Exercise the real hook and wallet RPC without rendering the entire list
// on each of the 100+ page loads needed to reach the server cap.
async function openDeepHistory() {
  serverMovements = movements(0, 1100);
  let earnings!: UseEarningsDataResult;
  function HistoryHarness() {
    earnings = useEarningsData({ userId: DRIVER, driverProfileId: PROFILE, period: 'day', txExpanded: true });
    return null;
  }
  await renderScreen(HistoryHarness);
  await soon(() => expect(earnings.transactions).toHaveLength(10));

  const ids = () => earnings.transactions.map(({ id }) => id);
  const loadThrough = async (count: number) => {
    for (let loaded = earnings.transactions.length; loaded < count; loaded += 10) {
      await act(async () => { earnings.loadMoreTransactions(); });
      expect(earnings.transactions).toHaveLength(loaded + 10);
    }
    expect(ids()).toEqual(upTo(count).map((id) => `m${id}`));
  };
  await loadThrough(1010);
  reads.length = 0;
  return {
    ids,
    loadThrough,
    hasMore: () => earnings.txHasMore,
    refresh: () => act(async () => { earnings.refetch(); }),
  };
}

describe('driver Ganancias: Movimientos, one page after the other', () => {
  // Allow time to render both screens and resolve the deferred ride read under CI load.
  it('shows the same Cuba commission time on Earnings and Credit even when its ride ended earlier', async () => {
    const rideId = 'ride-tg111-cash';
    const commissionAt = '2026-12-06T16:22:00Z';
    const rideRead = deferred<Response>();
    const rideLookups: string[] = [];
    const commission = {
      ...movement(1), created_by: DRIVER, type: 'commission', reference_type: 'ride', reference_id: rideId,
      created_at: commissionAt, ledger_entries: [{ account_id: ACCOUNT, amount: -123 }],
    };
    answers.push(() => json([
      commission,
      { ...commission, id: 'unlinked-commission', reference_id: null, ledger_entries: [{ account_id: ACCOUNT, amount: -99 }] },
      { ...movement(2), reference_type: 'ride', reference_id: rideId },
      ...movements(3, 7),
    ]));
    answers.push(() => json(movements(10, 1)));
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.path.includes('completed_at=gte.')) return restRowsResponse(req, [trip()]);
      const filter = new URL(`http://x${req.path}`).searchParams.get('id');
      if (!filter) return emptyRestResponse(req);
      rideLookups.push(filter);
      return rideRead.promise.then((response) => response.clone());
    });

    const earnings = await openMovements();
    await soon(() => expect(screenText()).toContain('−123 CUP'));
    expect(getByText('−123 CUP').parentElement!.textContent).toContain('12:22');
    expect(queryAllButtons(/123 CUP/)).toHaveLength(0);
    await press(viewMore());
    await soon(() => expect(shown()).toContain(10));
    await act(async () => rideRead.resolve(json([{
      id: rideId, created_at: '2026-12-06T14:55:00Z', completed_at: '2026-12-06T15:22:00Z',
      dropoff_address: 'Parque Central', final_fare_cup: 820, payment_method: 'cash',
    }])));
    const button = await soon(() => getButton(/Comisión.*Viaje a Parque Central.*6 dic.*12:22/));
    expect(rideLookups).toEqual([`in.(${rideId})`]);
    expect(button.textContent).toContain('Cobrado en efectivo 820 CUP');
    expect(button.textContent).toContain('−123 CUP');
    const unlinkedRow = getByText('−99 CUP').parentElement!;
    expect(queryAllByText('Comisión').filter((label) => unlinkedRow.contains(label))).toHaveLength(1);
    expect(queryAllButtons(/99 CUP/)).toHaveLength(0);
    expect(screenText()).not.toMatch(/[$↗]/);
    await press(button);
    expect(router.push).toHaveBeenCalledWith(`/trip/${rideId}`);

    await earnings.unmount();
    backend.onPath('/rest/v1/rpc/get_wallet_summary', () => json([{
      available_balance: 5000, held_balance: 0, total_earned: 5123, total_spent: 123,
      currency: 'TRC', account_id: ACCOUNT,
    }]));
    answers.push(() => json([commission]));
    await renderScreen(WalletScreen);
    const creditRow = await soon(() => getButton(/Comisión.*Viaje a Parque Central.*6 dic.*12:22/));
    expect(creditRow.textContent).toContain('−123 CUP');
  }, 30_000);

  it('HIST-1 keeps all 1,010 movements on refresh and lets Ver más reach 1,100', async () => {
    const history = await openDeepHistory();
    const before = history.ids();

    await history.refresh();

    expect(history.ids()).toHaveLength(1010);
    expect(history.ids()).toEqual(before);
    expect(history.hasMore()).toBe(true);
    expect(reads).toEqual(['0x505', '505x505']);
    await history.loadThrough(1100);
    expect(reads[2]).toBe('1010x10');
  });

  it('HIST-1 keeps the previous rows and next page when a later refresh batch fails', async () => {
    const history = await openDeepHistory();
    const before = history.ids();
    answers.push(() => json(movements(1, 505)), failed);

    await history.refresh();

    expect(history.ids()).toEqual(before);
    expect(history.hasMore()).toBe(true);
    expect(reads).toEqual(['0x505', '505x505']);
    await history.loadThrough(1020);
    expect(reads.at(-1)).toBe('1010x10');
  });

  it('a return to the tab that fails with a page pending does not let the next one skip it', async () => {
    answers.push(() => json(movements(0, 10)));
    await openMovements();
    await soon(() => expect(shown()).toEqual(upTo(10)));

    const second = deferred<Response>();
    answers.push(() => second.promise);
    await press(viewMore());
    answers.push(failed);
    await comeBack();
    // The list stays, and another tap does not ask for the page after the pending one.
    expect(shown()).toEqual(upTo(10));
    await press(viewMore());
    expect(reads).toEqual(['0x10', '10x10', '0x20']);

    second.resolve(json(movements(10, 10)));
    await soon(() => expect(shown()).toEqual(upTo(20)));

    answers.push(() => json(movements(20, 5)));
    await press(viewMore());
    await soon(() => expect(shown()).toEqual(upTo(25)));
    expect(reads.at(-1)).toBe('20x10');
    expect(queryAllButtons('Ver más')).toHaveLength(0);
  });

  it('a return to the tab that answers with the pending page in it lets the list go on', async () => {
    answers.push(() => json(movements(0, 10)));
    await openMovements();
    await soon(() => expect(shown()).toEqual(upTo(10)));

    const second = deferred<Response>();
    answers.push(() => second.promise);
    await press(viewMore());
    answers.push(() => json(movements(0, 20)));
    await comeBack();
    await soon(() => expect(shown()).toEqual(upTo(20)));

    answers.push(() => json(movements(20, 5)));
    await press(viewMore());
    await soon(() => expect(shown()).toEqual(upTo(25)));
    second.resolve(failed());
    await flush();
    expect(shown()).toEqual(upTo(25));
    expect(reads).toEqual(['0x10', '10x10', '0x20', '20x10']);
  });

  it('two taps in the same frame ask for one page', async () => {
    answers.push(() => json(movements(0, 10)));
    await openMovements();
    await soon(() => expect(shown()).toEqual(upTo(10)));

    answers.push(() => json(movements(10, 10)));
    const button = viewMore();
    await act(async () => { button.click(); button.click(); });
    await flush();
    await soon(() => expect(shown()).toEqual(upTo(20)));
    expect(reads).toEqual(['0x10', '10x10']);
  });

  it('a page that failed is asked for again, not skipped', async () => {
    answers.push(() => json(movements(0, 10)));
    await openMovements();
    await soon(() => expect(shown()).toEqual(upTo(10)));

    answers.push(failed);
    await press(viewMore());
    await soon(() => expect(reads).toHaveLength(2));
    await flush();
    answers.push(() => json(movements(10, 10)));
    await press(viewMore());
    await soon(() => expect(shown()).toEqual(upTo(20)));
    expect(reads).toEqual(['0x10', '10x10', '10x10']);
  });

  it('a return to the tab reads the movements again and keeps them on screen', async () => {
    answers.push(() => json(movements(0, 10)));
    await openMovements();
    await soon(() => expect(shown()).toEqual(upTo(10)));

    // A movement that landed meanwhile comes first.
    answers.push(() => json([movement(50), ...movements(0, 9)]));
    await comeBack();
    await soon(() => expect(shown()).toEqual([50, ...upTo(9)]));
    expect(screenText()).not.toContain('Sin transacciones');
    expect(reads).toEqual(['0x10', '0x10']);
  });
});

it('TG-122 keeps zero-net entries out of recent earnings activity', async () => {
  const zero = { ...movement(4), ledger_entries: [{ account_id: ACCOUNT, amount: 80 }, { account_id: ACCOUNT, amount: -80 }] };
  answers.push(() => json([zero, movement(2)]));
  await openMovements();
  await soon(() => expect(shown()).toEqual([2]));
  expect(queryAllByText('0 CUP')).toHaveLength(0);
});
