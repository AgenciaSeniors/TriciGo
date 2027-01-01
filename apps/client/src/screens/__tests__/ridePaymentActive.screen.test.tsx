// ============================================================
// How much the rider pays and how, during the ride and at its end (TG-109).
//
// In a cash ride the money goes from hand to hand. QA found that "Llegaste a
// tu destino" said neither the amount nor "efectivo", that no state of the
// active ride said how the ride is paid, and that the end screen said
// "Pagado en efectivo", which the app cannot know: it only knows the driver
// closed the ride.
//
// Before complete_ride_and_pay writes final_fare_cup the figure can still
// change (the wait at the pickup, a stop, the wallet falling short), so every
// figure before that carries "~" and says it is an estimate.
//
// RideActiveView and RideCompleteView render for real against a fake backend.
// What needs a device or the internet is replaced: the Mapbox map, the
// driver's position, the Mapbox ETA and the ETA hook.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { AppState, Dimensions } from 'react-native';
import Toast from 'react-native-toast-message';
import { advance, flush, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { rideService, setOnlineStatus } from '@tricigo/api';
import { formatCUP, formatTRC } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';
import { RideCompleteView } from '@/components/RideCompleteView';
import { setThemeMode } from '@/stores/theme.store';

vi.mock('@/components/RideMapView', () => ({
  RideMapView: () => createElement('div', { 'data-testid': 'ride-map' }),
}));
vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({ position: null, isCached: false, cachedAt: null }),
  useDriverPosition: () => null,
}));
vi.mock('@/services/mapbox.service', () => ({ getRouteETA: async () => null }));
vi.mock('@/hooks/useETA', () => ({ useETA: () => ({ etaMinutes: null, etaPhase: null, isCalculating: false }) }));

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

const RIDE_ID = '44444444-4444-4444-8444-444444444444';
const PICKUP = { latitude: 23.1357, longitude: -82.3597 };
const DROPOFF = { latitude: 23.1436, longitude: -82.3829 };

/** The QA ride: 1,544 CUP, paid in cash. */
function ride(status: string, overrides: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID,
    customer_id: RIDER.id,
    driver_id: '55555555-5555-4555-8555-555555555555',
    service_type: 'moto_standard',
    status,
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: PICKUP,
    pickup_address: 'El Capitolio, Prado',
    dropoff_location: DROPOFF,
    dropoff_address: 'Hotel Nacional, Calle O',
    estimated_fare_cup: 1544,
    estimated_fare_trc: 1544,
    estimated_distance_m: 3200,
    estimated_duration_s: 720,
    discount_amount_cup: 0,
    final_fare_cup: null,
    final_fare_trc: null,
    tip_amount: 0,
    wallet_ratio: null,
    wallet_amount_cup: null,
    cash_amount_cup: null,
    actual_distance_m: null,
    actual_duration_s: null,
    scheduled_at: null,
    is_scheduled: false,
    is_split: false,
    accepted_at: new Date().toISOString(),
    driver_arrived_at: null,
    pickup_at: null,
    arrived_at_destination_at: null,
    completed_at: null,
    share_token: null,
    corporate_account_id: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function withDriver(r: Record<string, unknown>) {
  return {
    ...r,
    driver_user_id: '66666666-6666-4666-8666-666666666666',
    driver_name: 'QA Moto',
    driver_avatar_url: null,
    driver_rating: 4,
    driver_phone: '+5350000002',
    driver_masked_phone: null,
    driver_total_rides: 9,
    vehicle_make: 'Suzuki',
    vehicle_model: 'GN125',
    vehicle_color: 'Negro',
    vehicle_plate: 'QA-0141',
    vehicle_photo_url: null,
    vehicle_year: 2022,
    vehicle_type: 'moto',
  };
}

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function showActive(r: Record<string, unknown>) {
  useRideStore.setState({ activeRide: r as never, rideWithDriver: withDriver(r) as never, flowStep: 'active' });
  await renderScreen(RideActiveView);
}

async function showComplete(r: Record<string, unknown>) {
  useRideStore.setState({ activeRide: r as never, rideWithDriver: withDriver(r) as never, flowStep: 'completed' });
  await renderScreen(RideCompleteView);
}

function paymentLine(): HTMLElement {
  const line = document.querySelector<HTMLElement>('[data-testid="ride-payment-line"]');
  if (!line) throw new Error('no payment line on screen');
  return line;
}

/** The first element whose own text is exactly `text`. */
function elementWithText(text: string): HTMLElement {
  const all = Array.from(document.querySelectorAll<HTMLElement>('body *'));
  const hit = all.find((el) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim() === text));
  if (!hit) throw new Error(`no element says "${text}"`);
  return hit;
}

/** A rider text in Spanish; throws when the key is missing. */
const rt = (key: string, values: Record<string, unknown> = {}) => tr(key, { ns: 'rider', ...values });
const cup = (n: number) => formatCUP(n);
const trc = (n: number) => formatTRC(n);
const BEFORE_STATUSES = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress'] as const;

it.each(['cash', 'mixed', 'split'].flatMap(method =>
  ['in_progress', 'arrived_at_destination'].flatMap(status =>
    (['light', 'dark'] as const).map(theme => ({ method, status, theme })))),
)('$theme $method $status: a whole label word keeps its room before the amount wraps', async ({ method, status, theme }) => {
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  setThemeMode(theme);
  const split = method === 'split';
  if (split) backend.onPath('/rest/v1/ride_splits', req => restRowsResponse(req, [{
    id: 's1', ride_id: RIDE_ID, user_id: 'u1', share_pct: 50, amount_trc: null,
    payment_status: 'pending', accepted_at: new Date().toISOString(), created_at: new Date().toISOString(),
  }]));
  try {
    await showActive(ride(status, { payment_method: split ? 'tricicoin' : method, is_split: split, estimated_fare_cup: 2600, estimated_fare_trc: 2600, wallet_ratio: method === 'mixed' ? 0.5 : null }));
    const keys = split ? ['ride.estimated_fare', 'ride.split_estimated_share'] : ['ride.estimated_fare'];
    for (const key of keys) {
      const label = elementWithText(rt(key));
      expect(parseFloat(label.style.minWidth)).toBeGreaterThanOrEqual(160);
      expect(label.parentElement!.style.flexWrap).toBe('wrap');
    }
    expect(elementWithText(rt('ride.estimated_fare')).parentElement!.textContent).toContain('~2,600 CUP');
  } finally {
    dimensions.mockRestore();
    setThemeMode('light');
  }
});

it.each(['in_progress', 'arrived_at_destination'])('%s: at 320 dp and 200 percent text keeps CUP with both estimated amounts', async (status) => {
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 800, scale: 2, fontScale: 2 });
  const splits = [{
    id: 's1', ride_id: RIDE_ID, user_id: 'u1', share_pct: 50, amount_trc: null,
    payment_status: 'pending', accepted_at: new Date().toISOString(), created_at: new Date().toISOString(),
  }];
  backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, splits));
  try {
    await showActive(ride(status, { is_split: true, estimated_fare_cup: 2600, estimated_fare_trc: 2600 }));
    await waitFor(() => expect(elementWithText(rt('ride.split_estimated_share')).parentElement!.textContent)
      .toBe(`${rt('ride.split_estimated_share')}~1,300 CUP`));
    for (const [key, amount] of [['ride.estimated_fare', '~2,600 CUP'], ['ride.split_estimated_share', '~1,300 CUP']] as const) {
      const label = elementWithText(rt(key));
      const row = label.parentElement!;
      expect(row.lastElementChild!.textContent).toBe(amount);
      expect(row.style.flexWrap).toBe('wrap');
      expect(label.style.flexBasis).toBe('45%');
      expect((row.lastElementChild as HTMLElement).style.flexShrink).toBe('0');
    }
  } finally { dimensions.mockRestore(); }
});

it('at 320 dp and 200 percent text the label of a ride the company pays keeps the same room (TG-486)', async () => {
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  try {
    await showActive(ride('in_progress', { payment_method: 'corporate', estimated_fare_cup: 2600, estimated_fare_trc: 2600 }));
    const label = elementWithText(rt('corporate.paid_by_company')).parentElement!;
    expect(label.textContent).toBe(`${rt('ride.estimated_fare')}${rt('corporate.paid_by_company')}`);
    expect(parseFloat(label.style.minWidth)).toBeGreaterThanOrEqual(160);
    expect(label.style.flexBasis).toBe('45%');
    const row = label.parentElement!;
    expect(row.style.flexWrap).toBe('wrap');
    expect(row.lastElementChild!.textContent).toContain('2,600');
  } finally { dimensions.mockRestore(); }
});

describe('a cash ride says the amount and "efectivo" in every state', () => {
  it.each(BEFORE_STATUSES)('%s: "Pago en efectivo: ~1,544 CUP", as an estimate', async (status) => {
    await showActive(ride(status));
    const text = paymentLine().textContent ?? '';
    expect(text).toContain(rt('ride_payment.before_cash', { amount: `~${cup(1544)}` }));
    expect(text).toContain(rt('ride_payment.note_estimate'));
  });

  it('arrived: "Paga ~1,544 CUP en efectivo" at the top, before the status title', async () => {
    await showActive(ride('arrived_at_destination', { arrived_at_destination_at: new Date().toISOString() }));
    const line = paymentLine();
    expect(line.textContent).toContain(rt('ride_payment.arrived_cash', { amount: `~${cup(1544)}` }));
    expect(line.textContent).toContain('~1,544');
    // The wait at the pickup is charged only when the ride closes: the figure is not final yet.
    expect(line.textContent).toContain(rt('ride_payment.note_estimate_end'));

    const title = elementWithText(rt('ride.arrived_at_destination_title'));
    expect(line.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Nothing of the panel comes before it but the map and the action bar.
    const stepper = elementWithText(rt('ride.status_arrived_at_destination'));
    expect(line.compareDocumentPosition(stepper) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a discount comes off: the line says what the rider pays, not the gross fare', async () => {
    await showActive(ride('arrived_at_destination', { discount_amount_cup: 200 }));
    expect(paymentLine().textContent).toContain(rt('ride_payment.arrived_cash', { amount: `~${cup(1344)}` }));
  });

  it.each([
    ['a delivery', { ride_mode: 'cargo' }],
    ['a ride for another person', { requester_rides_along: false }],
  ])('%s at the destination keeps the neutral wording: who reads it is usually not in the car', async (_name, over) => {
    await showActive(ride('arrived_at_destination', over));
    const text = paymentLine().textContent ?? '';
    expect(text).toContain(rt('ride_payment.before_cash', { amount: `~${cup(1544)}` }));
    expect(text).not.toContain(rt('ride_payment.arrived_cash', { amount: `~${cup(1544)}` }));
    expect(text).toContain(rt('ride_payment.note_estimate_end'));
  });
});

describe('the other methods', () => {
  it.each([...BEFORE_STATUSES, 'arrived_at_destination'])('TriciCoin, %s: from the balance, and the rest in cash if it falls short', async (status) => {
    await showActive(ride(status, { payment_method: 'tricicoin' }));
    const text = paymentLine().textContent ?? '';
    const key = status === 'arrived_at_destination' ? 'ride_payment.arrived_tricicoin' : 'ride_payment.before_tricicoin';
    expect(text).toContain(rt(key, { amount: `~${trc(1544)}` }));
    expect(text).toContain(rt('ride_payment.note_wallet_short'));
    expect(text).not.toMatch(/efectivo:/);
  });

  it('mixed before the destination: both parts, as complete_ride_and_pay splits them', async () => {
    // wallet = ROUND(1544 × 0.6) = 926, cash = 618.
    await showActive(ride('in_progress', { payment_method: 'mixed', wallet_ratio: 0.6 }));
    expect(paymentLine().textContent).toContain(rt('ride_payment.before_mixed', { wallet: `~${trc(926)}`, cash: `~${cup(618)}` }));
  });

  it('mixed at the destination: only the cash part is paid by hand', async () => {
    await showActive(ride('arrived_at_destination', { payment_method: 'mixed', wallet_ratio: 0.6 }));
    const text = paymentLine().textContent ?? '';
    expect(text).toContain(rt('ride_payment.arrived_mixed', { cash: `~${cup(618)}` }));
    expect(text).toContain(rt('ride_payment.note_mixed_wallet', { wallet: `~${trc(926)}` }));
    expect(text).toContain(rt('ride_payment.note_wallet_short'));
  });

  it.each([...BEFORE_STATUSES, 'arrived_at_destination'])('company, %s: the rider pays nothing', async (status) => {
    await showActive(ride(status, { payment_method: 'corporate', corporate_account_id: '77777777-7777-4777-8777-777777777777' }));
    const text = paymentLine().textContent ?? '';
    const key = status === 'arrived_at_destination' ? 'ride_payment.arrived_corporate' : 'ride_payment.before_corporate';
    expect(text).toContain(rt(key, { amount: `~${cup(1544)}` }));
    expect(text).not.toContain(rt('ride_payment.note_wallet_short'));
  });

  it('a split TriciCoin ride: the rider pays their own part, without the invites nobody answered', async () => {
    // One invitee accepted 50 %, another was invited for 25 % and did not answer:
    // complete_ride_and_pay charges only the accepted one, so the rider pays 772.
    const splits = [
      { id: 's1', ride_id: RIDE_ID, user_id: 'u1', share_pct: 50, amount_trc: null, payment_status: 'pending', accepted_at: new Date().toISOString(), created_at: new Date().toISOString() },
      { id: 's2', ride_id: RIDE_ID, user_id: 'u2', share_pct: 25, amount_trc: null, payment_status: 'pending', accepted_at: null, created_at: new Date().toISOString() },
    ];
    backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, splits));
    await showActive(ride('accepted', { payment_method: 'tricicoin', is_split: true }));
    await waitFor(() => expect(paymentLine().textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${trc(772)}` })));
    // The split card says the same part, and why: the pending part stays the rider's.
    // Its row: master's "Tu parte estimada" and the amount in CUP (TG-84). Before, it took the
    // pending 25 % off too: 386.
    const yourShareRow = elementWithText(rt('ride.split_estimated_share')).parentElement;
    expect(yourShareRow?.textContent).toBe(`${rt('ride.split_estimated_share')}~${formatCUP(772)}`);
    expect(screenText()).toContain(rt('ride.split_pending_note'));
  });

  it('a split ride whose splits could not be read: no line until a read lands, then the rider\'s part', async () => {
    // The app is opened again mid-ride and the first read fails: the server charges the rider
    // 772 (one invitee accepted 50 %), so the whole 1,544 must never show as theirs.
    const splits = [
      { id: 's1', ride_id: RIDE_ID, user_id: 'u1', share_pct: 50, amount_trc: null, payment_status: 'pending', accepted_at: new Date().toISOString(), created_at: new Date().toISOString() },
    ];
    let failing = true;
    backend.onPath('/rest/v1/ride_splits', (req) =>
      failing ? json({ message: 'upstream timeout' }, { status: 503 }) : restRowsResponse(req, splits));
    await showActive(ride('in_progress', { payment_method: 'tricicoin', is_split: true }));
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/ride_splits'))).toBe(true));
    expect(document.querySelector('[data-testid="ride-payment-line"]')).toBeNull();
    expect(screenText()).not.toContain(rt('ride_payment.before_tricicoin', { amount: `~${trc(1544)}` }));

    failing = false;
    await waitFor(() => expect(paymentLine().textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${trc(772)}` })), 8000);
  }, 15_000);

  it('a split ride while its first read is loading: no line yet', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const splits = [
      { id: 's1', ride_id: RIDE_ID, user_id: 'u1', share_pct: 50, amount_trc: null, payment_status: 'pending', accepted_at: new Date().toISOString(), created_at: new Date().toISOString() },
    ];
    backend.onPath('/rest/v1/ride_splits', async (req) => { await gate; return restRowsResponse(req, splits); });
    await showActive(ride('accepted', { payment_method: 'tricicoin', is_split: true }));
    await waitFor(() => expect(backend.inFlight('/rest/v1/ride_splits')).toBe(1));
    expect(document.querySelector('[data-testid="ride-payment-line"]')).toBeNull();
    release();
    await waitFor(() => expect(paymentLine().textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${trc(772)}` })));
  });

  it('a split ride where every invite was accepted: no pending note', async () => {
    const splits = [
      { id: 's1', ride_id: RIDE_ID, user_id: 'u1', share_pct: 50, amount_trc: null, payment_status: 'pending', accepted_at: new Date().toISOString(), created_at: new Date().toISOString() },
    ];
    backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, splits));
    await showActive(ride('accepted', { payment_method: 'tricicoin', is_split: true }));
    await waitFor(() => expect(screenText()).toContain(rt('ride.split_estimated_share')));
    expect(screenText()).not.toContain(rt('ride.split_pending_note'));
  });
});

describe('"¿Llegaste a tu destino?" does not state an unfixed charge as final', () => {
  it('says "unos" and the ride\'s own unit', async () => {
    await showActive(ride('in_progress', {
      payment_method: 'tricicoin',
      finish_requested_at: new Date().toISOString(),
    }));
    await waitFor(() => expect(screenText()).toContain(rt('ride.finish_title')));
    expect(screenText()).toContain(rt('ride.finish_body', { driverName: 'QA Moto', amount: trc(1544) }));
    expect(rt('ride.finish_body', { driverName: 'X', amount: 'Y' })).toMatch(/unos Y/);
    // Without an answer in 60 s the driver may collect a TriciCoin ride in cash (00697).
    expect(screenText()).toContain(rt('ride.finish_cash_fallback'));
  });

  it('a mixed ride gets the same warning', async () => {
    await showActive(ride('in_progress', { payment_method: 'mixed', wallet_ratio: 0.5, finish_requested_at: new Date().toISOString() }));
    await waitFor(() => expect(screenText()).toContain(rt('ride.finish_title')));
    expect(screenText()).toContain(rt('ride.finish_body', { driverName: 'QA Moto', amount: cup(1544) }));
    expect(screenText()).toContain(rt('ride.finish_cash_fallback'));
  });

  it('a company ride has no cash fallback, so no warning', async () => {
    await showActive(ride('in_progress', {
      payment_method: 'corporate',
      corporate_account_id: '77777777-7777-4777-8777-777777777777',
      finish_requested_at: new Date().toISOString(),
    }));
    await waitFor(() => expect(screenText()).toContain(rt('ride.finish_title')));
    expect(screenText()).not.toContain(rt('ride.finish_cash_fallback'));
  });
});

describe('the end of the ride says what the app knows', () => {
  const closed = (overrides: Record<string, unknown>) =>
    ride('completed', { completed_at: new Date().toISOString(), ...overrides });

  it('cash: the amount and that it goes to the driver, never "Pagado"', async () => {
    await showComplete(closed({ final_fare_cup: 1544, final_fare_trc: 1544 }));
    expect(paymentLine().textContent).toBe(rt('ride_payment.closed_cash', { amount: cup(1544) }));
    expect(screenText()).not.toMatch(/Pagado/);
    expect(screenText()).toContain(cup(1544));
    expect(screenText()).not.toContain(`~${cup(1544)}`);
  });

  it('TriciCoin: what the server took from the balance, tip included', async () => {
    await showComplete(closed({ payment_method: 'tricicoin', final_fare_cup: 1544, final_fare_trc: 1544, tip_amount: 100 }));
    expect(paymentLine().textContent).toBe(rt('ride_payment.closed_tricicoin', { amount: trc(1644) }));
  });

  it('mixed: the wallet part the server charged and the cash part for the driver', async () => {
    await showComplete(closed({
      payment_method: 'mixed', wallet_ratio: 0.6, final_fare_cup: 1544, final_fare_trc: 1544,
      wallet_amount_cup: 900, cash_amount_cup: 644,
    }));
    expect(paymentLine().textContent).toBe(rt('ride_payment.closed_mixed', { wallet: trc(900), cash: cup(644) }));
    expect(screenText()).not.toMatch(/Pagado/);
  });

  it('a TriciCoin ride the wallet did not cover ends as mixed (00637)', async () => {
    await showComplete(closed({
      payment_method: 'mixed', wallet_ratio: 0.6477, final_fare_cup: 1544, final_fare_trc: 1544,
      wallet_amount_cup: 1000, cash_amount_cup: 544,
    }));
    expect(paymentLine().textContent).toBe(rt('ride_payment.closed_mixed', { wallet: trc(1000), cash: cup(544) }));
  });

  it('a tip is charged to the balance (add_tip), not added to the cash', async () => {
    await showComplete(closed({ final_fare_cup: 1544, final_fare_trc: 1544, tip_amount: 100 }));
    const text = paymentLine().textContent ?? '';
    expect(text).toContain(rt('ride_payment.closed_cash', { amount: cup(1544) }));
    expect(text).toContain(rt('ride_payment.note_tip_wallet', { amount: trc(100) }));
  });

  it('a ride support moved to disputed before it was charged says nothing about paying', async () => {
    await showActive(ride('disputed'));
    expect(document.querySelector('[data-testid="ride-payment-line"]')).toBeNull();
  });

  // R1-03: 00187 leaves it completed, with no final fare and no completed_at.
  it.each(['cash', 'tricicoin', 'mixed', 'corporate'])('a %s ride closed without a charge asks for nothing', async (payment_method) => {
    await showComplete(closed({ payment_method, completed_at: null }));
    expect(document.querySelector('[data-testid="ride-payment-line"]')).toBeNull();
    expect(screenText()).not.toContain(rt('ride_payment.arrived_cash', { amount: `~${cup(1544)}` }));
  });

  it('company: charged to the company', async () => {
    await showComplete(closed({ payment_method: 'corporate', final_fare_cup: 1544, final_fare_trc: 1544 }));
    expect(paymentLine().textContent).toBe(rt('ride_payment.closed_corporate', { amount: cup(1544) }));
  });

  // Codex, third round on #1474 (R1-01): a business of the pilot is charged what was reserved and the
  // rest waits for its answer (00849); no row the rider can read says which. 1,185 and 300 of wait.
  it("a company's shipment: its price, never that the company was charged it", async () => {
    await showComplete(closed({
      payment_method: 'corporate', ride_mode: 'cargo', corporate_account_id: '77777777-7777-4777-8777-777777777777',
      final_fare_cup: 1485, final_fare_trc: 1485,
    }));
    expect(paymentLine().textContent).toBe('Lo paga tu empresa');
    expect(screenText()).not.toContain(rt('ride_payment.closed_corporate', { amount: cup(1485) }));
    expect(screenText()).toContain(`${rt('ride.split_ride_total')}${cup(1485)}`);
    expect(screenText()).not.toMatch(/cobrado/i);
  });

  // R1-04: the row of a mixed ride starts with its parts at 0; on an old one they are empty.
  it.each([[0, 0], [null, null], [1000, 0]])('mixed parts of %s and %s that do not make the fare are not said', async (wallet, inCash) => {
    await showComplete(closed({
      payment_method: 'mixed', wallet_ratio: 0.6, final_fare_cup: 1544, final_fare_trc: 1544, tip_amount: 100,
      wallet_amount_cup: wallet, cash_amount_cup: inCash,
    }));
    expect(document.querySelector('[data-testid="ride-payment-line"]')).toBeNull();
    expect(screenText()).toContain(cup(1644));
    expect(screenText()).not.toMatch(/\b0 (CUP|TriciCoin)/);
  });

  it('closed before the final figure reached the app: "~" on the amount, and an estimate note', async () => {
    await showComplete(closed({ final_fare_cup: null }));
    const text = paymentLine().textContent ?? '';
    expect(text).toContain(rt('ride_payment.arrived_cash', { amount: `~${cup(1544)}` }));
    expect(text).toContain(rt('ride_payment.note_estimate_closed'));
    expect(screenText()).toContain(`~${cup(1544)}`);
  });
});

// Codex, first round on #1474: an amount of another person must never read as the requester's.
describe('a split ride: which read of the splits counts', { timeout: 20_000 }, () => {
  const invite = (extra: Record<string, unknown> = {}) => ({
    id: 's1', ride_id: RIDE_ID, user_id: 'u1', share_pct: 50, amount_trc: null, payment_status: 'pending',
    accepted_at: null, created_at: new Date().toISOString(), ...extra,
  });
  const ACCEPTED = invite({ accepted_at: new Date().toISOString() });
  const PAID = invite({ accepted_at: new Date().toISOString(), payment_status: 'paid', amount_trc: 772 });
  const SPLIT = { payment_method: 'tricicoin', is_split: true };
  const CHARGED = { ...SPLIT, completed_at: new Date().toISOString(), final_fare_cup: 1544, final_fare_trc: 1544 };
  const line = () => document.querySelector('[data-testid="ride-payment-line"]');
  const reads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/ride_splits')).length;
  const whole = rt('ride_payment.closed_tricicoin', { amount: trc(1544) });
  const held = () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    return { gate, release };
  };

  it('a read dropped for the one of the split sheet, which fails, does not count (R1-02)', async () => {
    const first = held();
    let asked = 0;
    backend.onPath('/rest/v1/ride_splits', async (req) => {
      asked += 1;
      const mine = asked;
      if (mine === 1) await first.gate;
      // The sheet's read fails for good: postgrest-js retries a 503 on its own, not a 500.
      return mine === 2 ? json({ message: 'timeout' }, { status: 500 }) : restRowsResponse(req, [ACCEPTED]);
    });
    await showActive(ride('accepted', SPLIT));
    await waitFor(() => expect(reads()).toBe(1));
    // As FareSplitSheet does when it opens.
    await useRideStore.getState().refreshSplits(RIDE_ID, () => rideService.getSplitsForRide(RIDE_ID)).catch(() => {});
    first.release();
    await waitFor(() => expect(backend.inFlight('/rest/v1/ride_splits')).toBe(0));
    await flush();
    expect(asked).toBe(2);
    expect(line()).toBeNull();
    expect(screenText()).not.toContain(rt('ride_payment.before_tricicoin', { amount: `~${trc(1544)}` }));
    // It reads again on its own.
    await waitFor(() => expect(line()?.textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${trc(772)}` })), 8000);
  });

  it('the ride closes: the list from before does not count, nor a read that started before and answers late (R1-01)', async () => {
    const late = held();
    const after = held();
    let answer: 'pending' | 'late' | 'after' = 'pending';
    backend.onPath('/rest/v1/ride_splits', async (req) => {
      const mine = answer;
      if (mine === 'late') await late.gate;
      if (mine === 'after') await after.gate;
      return restRowsResponse(req, [mine === 'after' ? PAID : invite()]);
    });
    await showActive(ride('in_progress', SPLIT));
    await waitFor(() => expect(line()?.textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${trc(1544)}` })));

    // The invitee accepts, and the driver charges the ride, while a read is on its way.
    answer = 'late';
    void useRideStore.getState().refreshSplits(RIDE_ID, () => rideService.getSplitsForRide(RIDE_ID));
    await waitFor(() => expect(reads()).toBe(2));
    answer = 'after';
    await act(async () => { useRideStore.setState({ activeRide: ride('completed', CHARGED) as never }); });
    expect(line()).toBeNull();
    late.release();
    await flush();
    expect(line()).toBeNull();
    expect(screenText()).not.toContain(whole);
    after.release();
    await waitFor(() => expect(line()?.textContent).toBe(rt('ride_payment.closed_tricicoin', { amount: trc(772) })));
  });

  it('the summary opens with the list from before the close, and the read after it fails first (R1-01)', async () => {
    let failing = true;
    backend.onPath('/rest/v1/ride_splits', (req) =>
      failing ? json({ message: 'timeout' }, { status: 503 }) : restRowsResponse(req, [PAID]));
    useRideStore.setState({ splits: [invite()] as never, splitsRead: { rideId: RIDE_ID, closed: false } });
    await showComplete(ride('completed', CHARGED));
    await waitFor(() => expect(reads()).toBe(1));
    expect(line()).toBeNull();
    expect(screenText()).not.toContain(whole);
    failing = false;
    // With the invitee charged, the summary says each one's part in its own card.
    await waitFor(() => expect(screenText()).toContain(rt('ride.split_your_share')), 8000);
    expect(screenText()).not.toContain(whole);
  });
});

// R1-05: a 100 % discount leaves the fare at 0, and the wait at the pickup can still add to it.
describe('a ride whose discount takes the whole fare', () => {
  it.each([
    ['cash', 'accepted', 'ride_payment.before_cash', { amount: `~${formatCUP(0)}` }],
    ['cash', 'arrived_at_destination', 'ride_payment.arrived_cash', { amount: `~${formatCUP(0)}` }],
    ['tricicoin', 'accepted', 'ride_payment.before_tricicoin', { amount: `~${formatTRC(0)}` }],
    ['mixed', 'accepted', 'ride_payment.before_mixed', { wallet: `~${formatTRC(0)}`, cash: `~${formatCUP(0)}` }],
  ])('%s, %s: the method, "~0" and that it is an estimate', async (payment_method, status, key, values) => {
    await showActive(ride(status, { payment_method, wallet_ratio: 0.5, discount_amount_cup: 1544 }));
    expect(paymentLine().textContent).toContain(rt(key, values));
    expect(paymentLine().textContent).toMatch(/Monto estimado/);
  });
});

// Codex, second round on #1474: what the server knows and no event brings.
describe('the invites change while the live connection says nothing', { timeout: 30_000 }, () => {
  const row = (id: string, share_pct: number, accepted: boolean) => ({
    id, ride_id: RIDE_ID, user_id: `u-${id}`, share_pct, amount_trc: null, payment_status: 'pending',
    accepted_at: accepted ? new Date().toISOString() : null, created_at: new Date().toISOString(),
  });
  const PENDING = [row('s1', 50, false), row('s2', 25, false)];
  const ACCEPTED = [row('s1', 50, true), row('s2', 25, false)];
  let rows: unknown[];
  let failing: boolean;
  let front: Set<(state: string) => void>;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    rows = PENDING;
    failing = false;
    front = new Set();
    backend.onPath('/rest/v1/ride_splits', (req) => failing ? json({ message: 'timeout' }, { status: 500 }) : restRowsResponse(req, rows));
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
      front.add(listener);
      return { remove: () => { front.delete(listener); } };
    }) as never);
  });
  afterEach(() => {
    setOnlineStatus(true);
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** The payment line and "Tu parte" say the same amount. */
  const says = (amount: number) => waitFor(() => {
    expect(paymentLine().textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${trc(amount)}` }));
    expect(elementWithText(rt('ride.split_estimated_share')).parentElement?.textContent)
      .toBe(`${rt('ride.split_estimated_share')}~${formatCUP(amount)}`);
  });

  it('one accepts and then withdraws: the line and the part follow, with the ride quiet (R1-01)', async () => {
    await showActive(ride('in_progress', { payment_method: 'tricicoin', is_split: true }));
    await says(1544);
    rows = ACCEPTED;
    await advance(20_000);
    await says(772);
    rows = [PENDING[1]];
    await advance(20_000);
    await says(1544);
  });

  it('it reads at once when the app comes back to the front and when the connection comes back (R1-01)', async () => {
    await showActive(ride('in_progress', { payment_method: 'tricicoin', is_split: true }));
    await says(1544);
    const start = Date.now();
    rows = ACCEPTED;
    await act(async () => { for (const listener of [...front]) listener('active'); });
    await says(772);

    setOnlineStatus(false);
    await advance(2_000);
    rows = [PENDING[1]];
    setOnlineStatus(true);
    await advance(2_000);
    await says(1544);
    // Before the read that comes every 20 s.
    expect(Date.now() - start).toBeLessThan(18_000);
  });

  // driver_finish_ride answers split_not_supported (00697) once somebody accepted.
  const finishing = () => ride('in_progress', { payment_method: 'tricicoin', is_split: true, finish_requested_at: new Date().toISOString() });
  // A split ride is told in CUP (formatRideAmount).
  const full = rt('ride.finish_body', { driverName: 'QA Moto', amount: cup(1544) });
  const noAmount = rt('ride.finish_body_no_amount', { driverName: 'QA Moto' });

  it('"Ya terminé" with a pending invite that is accepted during the wait: no whole fare and no cash (R1-03)', async () => {
    await showActive(finishing());
    await waitFor(() => expect(screenText()).toContain(full));
    expect(screenText()).toContain(rt('ride.finish_cash_fallback'));
    rows = ACCEPTED;
    await advance(20_000);
    await waitFor(() => expect(screenText()).not.toContain(rt('ride.finish_cash_fallback')));
    expect(screenText()).not.toContain(full);
    expect(screenText()).toContain(noAmount);

    // A yes reaches the driver; it does not close the ride.
    backend.onPath('/rest/v1/rpc/rider_respond_ride_finish', () => json({ status: 'confirmed' }));
    await press(getButton(rt('ride.finish_yes')));
    await waitFor(() => expect(vi.mocked(Toast.show)).toHaveBeenCalled());
    const said = vi.mocked(Toast.show).mock.calls.map(([options]) => (options as { text1?: string }).text1);
    expect(said).toEqual([rt('ride.finish_thanks_no')]);
  });

  it('"Ya terminé" while the invites could not be read promises nothing, and then what they say (R1-03)', async () => {
    failing = true;
    await showActive(finishing());
    await waitFor(() => expect(screenText()).toContain(noAmount));
    await flush();
    expect(screenText()).not.toContain(full);
    expect(screenText()).not.toContain(rt('ride.finish_cash_fallback'));
    failing = false;
    await advance(4_000);
    await waitFor(() => expect(screenText()).toContain(full));
    expect(screenText()).toContain(rt('ride.finish_cash_fallback'));
  });
});
