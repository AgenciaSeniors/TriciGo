// ============================================================
// TG-109: the close says "Cobras en efectivo" with the amount the server
// charged, the commission it charged and what stays, and then how they add up
// line by line (TG-36). Only what the server recorded: never a "~" here.
//
// The real advanceStatus of useDriverRideActions finishes a ride at the
// destination against the fake backend, and the real TripCompleteView shows
// what complete_ride_and_pay answered.
// ============================================================

import { Pressable, Text } from 'react-native';
import { act } from 'react';
import { i18n } from '@tricigo/i18n';
import Toast from 'react-native-toast-message';
import type { Ride } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP, formatTRC } from '@tricigo/utils';

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    configure: vi.fn(), refresh: vi.fn(async () => ({})),
    addEventListener: () => () => {},
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));
vi.mock('@/services/locationBackgroundTask', () => ({
  demoteBgLocationToOnline: vi.fn(async () => {}),
  stopBgLocationTracking: vi.fn(async () => {}),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { useDriverRideActions } from '@/hooks/useDriverRide';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';

const RIDE_ID = '00000000-0000-4000-8000-00000000a109';
const D = { ns: 'driver' };
let backend: FakeSupabase;

function Trip() {
  const { advanceStatus } = useDriverRideActions();
  const trip = useDriverRideStore((s) => s.activeTrip);
  if (trip?.status === 'completed') return <TripCompleteView />;
  return (
    <Pressable accessibilityRole="button" onPress={() => { void advanceStatus(); }}>
      <Text>Finalizar viaje</Text>
    </Pressable>
  );
}

function atDestination(payment_method: string, extra: Record<string, unknown> = {}): Ride {
  return {
    id: RIDE_ID,
    customer_id: '00000000-0000-4000-8000-00000000c001',
    driver_id: 'drv-1',
    status: 'arrived_at_destination',
    service_type: 'moto_standard',
    estimated_fare_cup: 4071,
    estimated_distance_m: 16000,
    payment_method,
    discount_amount_cup: 0,
    pickup_at: new Date(Date.now() - 25 * 60_000).toISOString(),
    tip_amount: 0,
    wait_time_minutes: 0,
    wait_time_charge_cup: 0,
    ...extra,
  } as unknown as Ride;
}

/** What complete_ride_and_pay answers. The commission is the server's, not the live 15 %. */
function completed(over: Record<string, unknown> = {}) {
  return {
    final_fare_cup: 6271,
    final_fare_trc: 6271,
    final_fare_usd: 0,
    exchange_rate_usd_cup: 1,
    commission_amount: 627,
    driver_earnings: 5644,
    payment_method: 'cash',
    share_token: '',
    surge_multiplier: 1,
    driver_custom_rate_cup: null,
    payment_status: 'not_applicable',
    quota_deduction_amount: 627,
    quota_balance_after: 0,
    wait_time_charge_cup: 2200,
    wallet_amount_cup: 0,
    cash_amount_cup: 0,
    excess_distance_uncharged_m: 0,
    actual_distance_m: 16400,
    ...over,
  };
}

const cell = (figure: 'cash' | 'commission' | 'net') =>
  document.querySelector<HTMLElement>(`[data-testid="driver-payment-${figure}"]`)?.textContent ?? '';

async function finish(payment_method: string, answer: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  useDriverRideStore.setState({ activeTrip: atDestination(payment_method, extra), isAdvancing: false });
  backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () => json(answer));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
    ...atDestination(payment_method, extra),
    status: 'completed',
    final_fare_cup: answer.final_fare_cup ?? 6271,
    wait_time_minutes: 45,
    wait_time_charge_cup: answer.wait_time_charge_cup ?? 2200,
  }]));
  await renderScreen(Trip);
  await press(getButton('Finalizar viaje'));
  await waitFor(() => expect(document.querySelector('[data-testid="trip-complete-payment"]')).toBeTruthy());
}

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/calculate_ride_distance', () => json([{ distance_m: 16400, point_count: 60 }]));
  useDriverStore.setState({ profile: { id: 'drv-1', user_id: 'usr-1' } as never });
});

describe('the close says what to collect and what stays', () => {
  it.each([
    ['es', true, '1,700 CUP del saldo de los pasajeros'],
    ['es', false, '1,700 CUP del saldo del pasajero'],
    ['en', true, "1,700 CUP from the passengers' balances"],
    ['en', false, "1,700 CUP from the passenger's balance"],
    ['pt', true, '1,700 CUP do saldo dos passageiros'],
    ['pt', false, '1,700 CUP do saldo do passageiro'],
  ] as const)('%s, split %s: says whose balances paid, keeping every amount', async (language, isSplit, expected) => {
    try {
      await act(async () => { await i18n.changeLanguage(language); });
      await finish('mixed', completed({
        payment_method: 'mixed', final_fare_cup: 2600, final_fare_trc: 2600,
        wallet_amount_cup: 1700, cash_amount_cup: 900,
        commission_amount: 390, driver_earnings: 2210, wait_time_charge_cup: 0,
      }), { is_split: isSplit });
      expect(screenText()).toContain(expected);
      expect(cell('cash')).toContain('900 CUP');
      expect(cell('commission')).toContain('390 CUP');
      expect(cell('net')).toContain('2,210 CUP');
    } finally { await act(async () => { await i18n.changeLanguage('es'); }); }
  });

  it('a cash ride: collect the charged fare, with the commission the server took', async () => {
    await finish('cash', completed());
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D).toUpperCase()}${formatCUP(6271)}`);
    expect(cell('commission')).toBe(`${tr('trip_payment.commission', D)}${formatCUP(627)}`);
    expect(cell('net')).toBe(`${tr('trip_payment.net', D)}${formatCUP(5644)}`);
    // The cash leads: how it adds up comes after it.
    const [money, lines] = ['trip-complete-money', 'trip-complete-lines'].map((id) => document.querySelector(`[data-testid="${id}"]`)!);
    expect(money!.compareDocumentPosition(lines!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lines!.textContent).toContain(`${tr('trip.total_fare', D)}${formatCUP(6271)}`);
    expect(lines!.textContent).toContain(`${tr('trip.you_keep', D)}${formatCUP(5644)}`);
    expect(screenText()).not.toContain('~');
  });

  it('a TriciCoin ride the balance could not cover: collect only the cash part', async () => {
    await finish('tricicoin', completed({ payment_method: 'mixed', wallet_amount_cup: 2000, cash_amount_cup: 4271 }));
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D).toUpperCase()}${formatCUP(4271)}`);
    expect(screenText()).toContain(tr('trip.wallet_portion', { ...D, amount: formatCUP(2000) }));
  });

  it('a TriciCoin ride: nothing to collect, what stays leads', async () => {
    await finish('tricicoin', completed({ payment_method: 'tricicoin' }));
    expect(cell('net')).toBe(`${tr('trip_payment.net', D).toUpperCase()}${formatTRC(5644)}`);
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D)}${formatCUP(0)}`);
    expect(screenText()).toContain(tr('trip.no_cash_tricicoin', D));
  });

  // For every way of paying the three figures close: the cash and the balance make the fare, and the
  // fare less the commission, plus what TriciGo paid for a discount, is what stays. None is a guess.
  const promo = { discount_amount_cup: 1000 };
  const partner = { discount_amount_cup: 400 };
  it.each([
    ['cash', 'cash', {}, { fare: 6271, cash: 6271, wallet: 0, commission: 627, cover: 0 }],
    ['TriciCoin', 'tricicoin', {}, { fare: 6271, cash: 0, wallet: 6271, commission: 627, cover: 0 }],
    ['mixed', 'mixed', { wallet_ratio: 0.5 }, { fare: 6271, cash: 3135, wallet: 3136, commission: 627, cover: 0 }],
    ['a promo code', 'cash', promo, { fare: 3071, cash: 3071, wallet: 0, commission: 461, cover: 850 }],
    ['a partner place', 'cash', partner, { fare: 3671, cash: 3671, wallet: 0, commission: 551, cover: 340 }],
    ['a company with its own rate', 'corporate', { corporate_account_id: '00000000-0000-4000-8000-0000000000c0' }, { fare: 4071, cash: 0, wallet: 0, commission: 407, cover: 0 }],
  ] as const)('%s: the figures close and carry no "~"', async (_name, method, extra, want) => {
    backend.onPath('/rest/v1/ledger_transactions', () =>
      json(want.cover ? [{ idempotency_key: `promo_subsidy:${RIDE_ID}`, ledger_entries: [{ amount: want.cover }] }] : []),
    );
    await finish(method, completed({
      payment_method: method, final_fare_cup: want.fare, final_fare_trc: want.fare, commission_amount: want.commission,
      driver_earnings: want.fare - want.commission, wait_time_charge_cup: 0,
      wallet_amount_cup: method === 'mixed' ? want.wallet : 0, cash_amount_cup: method === 'mixed' ? want.cash : 0,
    }), extra);
    const amount = (figure: 'cash' | 'commission' | 'net') => Number((cell(figure).match(/\d[\d.,]*/)?.[0] ?? 'NaN').replace(/[^0-9]/g, ''));
    await waitFor(() => expect(amount('net')).toBe(want.fare - want.commission + want.cover));
    expect(amount('cash')).toBe(want.cash);
    expect(amount('commission')).toBe(want.commission);
    if (method !== 'corporate') expect(want.cash + want.wallet).toBe(want.fare);
    for (const figure of ['cash', 'commission', 'net'] as const) expect(cell(figure)).not.toContain('~');
  });
});

describe("a rider's discount: what TriciGo pays for it", () => {
  it('reads what the server paid; until it arrives, what stays is not said', async () => {
    // A 4,071 ride with a 1,000 promo: the rider pays 3,071 and the commission is 461. The live
    // rate would give a subsidy of 850; the server paid 900 (it used the rate of the ride's creation).
    let release!: () => void;
    const ledgerAnswered = new Promise<void>((resolve) => { release = resolve; });
    backend.onPath('/rest/v1/ledger_transactions', async () => {
      await ledgerAnswered;
      return json([{ idempotency_key: `promo_subsidy:${RIDE_ID}`, ledger_entries: [{ amount: 900 }] }]);
    });
    await finish(
      'cash',
      completed({ final_fare_cup: 3071, final_fare_trc: 3071, commission_amount: 461, driver_earnings: 2610, wait_time_charge_cup: 0 }),
      { discount_amount_cup: 1000 },
    );

    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D).toUpperCase()}${formatCUP(3071)}`);
    expect(cell('commission')).toBe(`${tr('trip_payment.commission', D)}${formatCUP(461)}`);
    // 2,610 would be a smaller amount passed off as the real one, and 3,460 one worked out here.
    expect(cell('net')).toBe('');
    expect(screenText()).not.toContain(tr('trip.you_keep', D));

    release();
    await waitFor(() => expect(cell('net')).toBe(`${tr('trip_payment.net', D)}${formatCUP(2610 + 900)}`));
    expect(screenText()).toContain(`${tr('trip.promo_subsidy', D)}+${formatCUP(900)}`);
    expect(screenText()).toContain(`${tr('trip.you_keep', D)}${formatCUP(2610 + 900)}`);
  }, 15000);

  // R1-05 (Codex, second round on #1474): it said nothing at all about what stays.
  it('could not be read: a dash and "Reintentar", as the history, and it also asks on its own', async () => {
    let failing = true;
    let asked = 0;
    backend.onPath('/rest/v1/ledger_transactions', () => {
      asked += 1;
      return failing ? json({ message: 'timeout' }, { status: 500 })
        : json([{ idempotency_key: `promo_subsidy:${RIDE_ID}`, ledger_entries: [{ amount: 850 }] }]);
    });
    await finish(
      'cash',
      completed({ final_fare_cup: 3071, final_fare_trc: 3071, commission_amount: 461, driver_earnings: 2610, wait_time_charge_cup: 0 }),
      { discount_amount_cup: 1000 },
    );
    const keeps = tr('trip.you_keep', D);
    await waitFor(() => expect(screenText()).toContain(`${keeps}—`));
    expect(document.querySelector(`[aria-label="${keeps}: ${tr('earnings.amount_unread', D)}"]`)).toBeTruthy();
    expect(screenText()).toContain(tr('earnings.subsidy_unread', D));
    expect(cell('commission')).toContain(formatCUP(461));
    expect(screenText()).not.toContain(formatCUP(2610));

    // On its own, without a tap.
    const before = asked;
    await waitFor(() => expect(asked).toBeGreaterThan(before), 8000);
    expect(screenText()).toContain(`${keeps}—`);

    failing = false;
    await press(getButton(tr('common.retry', D)));
    await waitFor(() => expect(screenText()).toContain(`${keeps}${formatCUP(2610 + 850)}`), 1500);
    expect(document.querySelector('[data-testid="subsidy-unread"]')).toBeNull();
  }, 20000);
});

describe('an answer lost on the way', () => {
  it('the commission that could not be read is not said, never "Comisión 0" nor one worked out here', async () => {
    useDriverRideStore.setState({ activeTrip: atDestination('cash'), isAdvancing: false });
    backend.onPath('/rest/v1/rpc/complete_ride_and_pay', () =>
      json({ message: 'Ride cannot be completed (current: completed)', code: 'P0001' }, { status: 400 }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
      ...atDestination('cash'), status: 'completed', final_fare_cup: 6271, wait_time_minutes: 45, wait_time_charge_cup: 2200,
    }]));
    backend.onPath('/rest/v1/ride_pricing_snapshots', () => json({ message: 'unavailable' }, { status: 503 }));
    await renderScreen(Trip);
    await press(getButton('Finalizar viaje'));
    await waitFor(() => expect(document.querySelector('[data-testid="trip-complete-payment"]')).toBeTruthy());
    expect(cell('cash')).toBe(`${tr('trip_payment.cash', D).toUpperCase()}${formatCUP(6271)}`);
    expect(cell('commission')).toBe('');
    expect(cell('net')).toBe('');
    expect(screenText()).not.toMatch(/~|941|5[.,\s]?330/);
  });
});

// Codex, third round on #1474 (R1-06): "Cargando…" for as long as the screen was open.
describe('the commission is not on the server yet', () => {
  const closed = () => useDriverRideStore.setState({
    activeTrip: { ...atDestination('cash'), status: 'completed', final_fare_cup: 4071 } as unknown as Ride,
  });
  const commission = tr('trip.platform_commission', D);
  const keeps = tr('trip.you_keep', D);

  it('while it is read it says it is loading; read without one, a dash and "Reintentar"', async () => {
    let release!: () => void;
    const answered = new Promise<void>((resolve) => { release = resolve; });
    let ready = false;
    backend.onPath('/rest/v1/ride_pricing_snapshots', async () => {
      await answered;
      return json(ready ? [{ ride_id: RIDE_ID, snapshot_type: 'final', commission_rate: 0.15, commission_amount: 611 }]
        : [{ ride_id: RIDE_ID, snapshot_type: 'estimate', commission_rate: 0.15, commission_amount: 611 }]);
    });
    closed();
    await renderScreen(() => <TripCompleteView />);
    await waitFor(() => expect(screenText()).toContain(`${commission}${tr('loading', { ns: 'common' })}`));
    expect(screenText()).not.toContain(tr('trip.commission_unread', D));

    release();
    await waitFor(() => expect(screenText()).toContain(`${commission}—`));
    expect(screenText()).toContain(`${keeps}—`);
    expect(screenText()).toContain(tr('trip.commission_unread', D));
    // Said as what is missing, not as a promotion, and never the one of the estimate.
    expect(screenText()).not.toContain(tr('earnings.subsidy_unread', D));
    expect(screenText()).not.toContain(tr('loading', { ns: 'common' }));
    expect(screenText()).not.toContain(formatCUP(611));
    expect(cell('cash')).toContain(formatCUP(4071));
    expect(cell('commission')).toBe('');
    expect(cell('net')).toBe('');

    ready = true;
    await press(getButton(tr('common.retry', D)));
    await waitFor(() => expect(cell('commission')).toContain(formatCUP(611)));
    expect(cell('net')).toContain(formatCUP(3460));
    expect(screenText()).not.toContain(tr('trip.commission_unread', D));
  }, 15_000);
});

describe('a tip', () => {
  it('adds to what stays and says so', async () => {
    // Closed by support or "Ya terminé": the commission comes from the charge the server recorded.
    backend.onPath('/rest/v1/ride_pricing_snapshots', () =>
      json([{ ride_id: RIDE_ID, snapshot_type: 'final', commission_rate: 0.15, commission_amount: 611 }]));
    useDriverRideStore.setState({
      activeTrip: {
        ...atDestination('cash'), status: 'completed', final_fare_cup: 4071, tip_amount: 200,
      } as unknown as Ride,
    });
    await renderScreen(() => <TripCompleteView />);
    await waitFor(() => expect(cell('net')).toContain(formatCUP(4071 - 611 + 200)));
    expect(cell('commission')).toContain(formatCUP(611));
    expect(cell('cash')).toContain(formatCUP(4071));
    expect(screenText()).not.toContain('~');
    expect(screenText()).toContain(`${tr('trip.tip', D)}+${formatCUP(200)}`);
  });
});

describe('"GPS limitado"', () => {
  const lowGpsToasts = () => vi.mocked(Toast.show).mock.calls
    .map(([options]) => options as { text1?: string; text2?: string })
    .filter((o) => o.text1 === tr('trip.low_gps_title', D));

  beforeEach(() => {
    vi.mocked(Toast.show).mockClear();
    // A sparse trail: 2 points over 1 km on a 16 km ride.
    backend.onPath('/rest/v1/rpc/calculate_ride_distance', () => json([{ distance_m: 1000, point_count: 2 }]));
  });

  it('a ride with the agreed price: nothing about the GPS, the fare does not depend on it', async () => {
    await finish('cash', completed({ strict_parity_applied: true }));
    expect(lowGpsToasts()).toEqual([]);
    expect(JSON.stringify(vi.mocked(Toast.show).mock.calls)).not.toContain('se ajustará');
  });

  it('a ride charged from the trail: the notice says the fare it came to, whole', async () => {
    await finish('cash', completed({ strict_parity_applied: false }));
    expect(lowGpsToasts()).toEqual([
      expect.objectContaining({ text2: tr('trip.low_gps_fare', { ...D, amount: formatCUP(6271) }) }),
    ]);
  });
});
