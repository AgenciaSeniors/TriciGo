// ============================================================
// While the app searches for a driver, the rider already sees how much the
// ride costs and how it is paid (TG-109). The trip summary card said
// "Tarifa estimada" and nothing about the method.
//
// SearchingView (app/(tabs)/index.tsx) renders for real against a fake
// backend; only the Mapbox map is left out: it needs a device.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { advance, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { formatCUP, formatTRC } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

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

const RIDE = {
  id: '33333333-3333-4333-8333-333333333333',
  customer_id: RIDER.id,
  driver_id: null,
  service_type: 'moto_standard',
  status: 'searching',
  payment_method: 'cash',
  ride_mode: 'passenger',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 },
  pickup_address: 'Prado e/ Dragones y San José, Centro Habana',
  dropoff_location: { latitude: 23.1436, longitude: -82.3829 },
  dropoff_address: 'Hotel Nacional, Calle O, Vedado',
  estimated_fare_cup: 1544,
  estimated_fare_trc: 1544,
  discount_amount_cup: 0,
  estimated_distance_m: 3200,
  estimated_duration_s: 720,
  final_fare_cup: null,
  wallet_ratio: null,
  scheduled_at: null,
  is_scheduled: false,
  accepted_at: null,
  created_at: new Date().toISOString(),
};

const rt = (key: string, values: Record<string, unknown> = {}) => tr(key, { ns: 'rider', ...values });

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function showSearching(overrides: Record<string, unknown>) {
  useRideStore.setState({ activeRide: { ...RIDE, ...overrides } as never, flowStep: 'searching' });
  await renderScreen(HomeScreen);
  const line = document.querySelector<HTMLElement>('[data-testid="ride-payment-line"]');
  if (!line) throw new Error('no payment line on the searching screen');
  return line.textContent ?? '';
}

describe('the searching screen says the amount and the method', () => {
  it('cash', async () => {
    const text = await showSearching({});
    expect(text).toContain(rt('ride_payment.before_cash', { amount: `~${formatCUP(1544)}` }));
    expect(text).toContain(rt('ride_payment.note_estimate'));
  });

  it('TriciCoin', async () => {
    const text = await showSearching({ payment_method: 'tricicoin' });
    expect(text).toContain(rt('ride_payment.before_tricicoin', { amount: `~${formatTRC(1544)}` }));
    expect(text).toContain(rt('ride_payment.note_wallet_short'));
  });

  it('mixed', async () => {
    const text = await showSearching({ payment_method: 'mixed', wallet_ratio: 0.5 });
    expect(text).toContain(rt('ride_payment.before_mixed', { wallet: `~${formatTRC(772)}`, cash: `~${formatCUP(772)}` }));
  });

  it('a company ride', async () => {
    const text = await showSearching({ payment_method: 'corporate' });
    expect(text).toContain(rt('ride_payment.before_corporate', { amount: `~${formatCUP(1544)}` }));
  });

  // The summary card said "Tarifa estimada 1,544 CUP" right above a line that said "~1,544 CUP".
  it.each([
    ['cash', {}, `~${formatCUP(1544)}`],
    ['with a discount', { discount_amount_cup: 200 }, `${formatCUP(1544)}~${formatCUP(1344)}`],
    ['TriciCoin', { payment_method: 'tricicoin' }, `~${formatTRC(1544)}`],
  ])('the summary card says it is an estimate too: %s', async (_name, over, fare) => {
    await showSearching(over);
    expect(screenText()).toContain(`${rt('ride.estimated_fare')}${fare}`);
  });

  it('the rider\'s raise is in the figure (00708 puts it in estimated_fare_cup)', async () => {
    const text = await showSearching({ estimated_fare_cup: 1698, estimated_fare_trc: 1698, fare_raise_cup: 154 });
    expect(text).toContain(rt('ride_payment.before_cash', { amount: `~${formatCUP(1698)}` }));
  });
});

describe('a split ride back in the search', () => {
  // A driver canceled after an invitee accepted 50 %: the server charges the rider 772.
  const splits = [
    { id: 's1', ride_id: RIDE.id, user_id: 'u1', share_pct: 50, amount_trc: null, payment_status: 'pending', accepted_at: new Date().toISOString(), created_at: new Date().toISOString() },
  ];
  const line = () => document.querySelector<HTMLElement>('[data-testid="ride-payment-line"]');

  it('says the rider\'s own part, read from the splits', async () => {
    backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, splits));
    useRideStore.setState({ activeRide: { ...RIDE, payment_method: 'tricicoin', is_split: true } as never, flowStep: 'searching' });
    await renderScreen(HomeScreen);
    await waitFor(() => expect(line()?.textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${formatTRC(772)}` })));
  });

  it('shows no line while the splits could not be read, and the part once a retry lands', async () => {
    let failing = true;
    backend.onPath('/rest/v1/ride_splits', (req) =>
      failing ? json({ message: 'upstream timeout' }, { status: 503 }) : restRowsResponse(req, splits));
    useRideStore.setState({ activeRide: { ...RIDE, payment_method: 'tricicoin', is_split: true } as never, flowStep: 'searching' });
    await renderScreen(HomeScreen);
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/ride_splits'))).toBe(true));
    expect(line()).toBeNull();
    failing = false;
    await waitFor(() => expect(line()?.textContent).toContain(rt('ride_payment.before_tricicoin', { amount: `~${formatTRC(772)}` })), 8000);
  }, 15_000);
});

// R1-04: an invitee can accept or decline while the ride is searched again (00616).
describe('a split ride being searched: the part follows the invites', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('one accepts, then declines', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const invite = (accepted_at: string | null) => ({ id: 's1', ride_id: RIDE.id, user_id: 'u1', share_pct: 50, amount_trc: null, payment_status: 'pending', accepted_at, created_at: RIDE.created_at });
    let rows = [invite(null)];
    backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, rows));
    const says = (amount: number) => waitFor(() => expect(document.querySelector('[data-testid="ride-payment-line"]')?.textContent)
      .toContain(rt('ride_payment.before_tricicoin', { amount: `~${formatTRC(amount)}` })));
    useRideStore.setState({ activeRide: { ...RIDE, payment_method: 'tricicoin', is_split: true } as never, flowStep: 'searching' });
    await renderScreen(HomeScreen);
    await says(1544);
    rows = [invite(new Date().toISOString())];
    await advance(20_000);
    await says(772);
    rows = [];
    await advance(20_000);
    await says(1544);
  }, 30_000);
});
