// ============================================================
// TG-90 B2: the native confirmation is bound to the schedule the rider saw.
//
// From the booking sheet the rider turns on "Programar viaje", picks the day and
// the hour on Cuba's clock, reads the price of that hour and books. The ride goes
// to "Viajes", not to the search. From its detail it can be canceled.
//
// Real below the screens, over a fake HTTP backend. Only the map and the system's
// date dialog are replaced. The phone is in Madrid: its zone must not matter.
// ============================================================

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { openPicker, pickWallClock } from '@tricigo/screen-test/datetimepicker';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { scheduleToField } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

const realTz = process.env.TZ;
process.env.TZ = 'Europe/Madrid';
afterAll(() => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

// Every hour costs 1,250 CUP, except from 3 to 4 in the morning: 2,000.
const CONFIG = {
  id: '22222222-2222-4222-8222-222222222222', slug: 'triciclo_basico', service_type: 'triciclo_basico', name_es: 'Triciclo', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const DAWN = { ...CONFIG, id: '22222222-2222-4222-8222-222222222223', min_fare_cup: 2000, time_window_start: '03:00:00', time_window_end: '04:00:00', day_of_week: null };

let backend: FakeSupabase;
let flagOn: boolean;

const inserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));

beforeEach(async () => {
  flagOn = true;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
    json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('key=eq.scheduled_rides_enabled') ? [{ value: flagOn }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [CONFIG] : []));
  backend.onPath('/rest/v1/pricing_rules', (req) => restRowsResponse(req, [DAWN]));
  backend.onPath('/rest/v1/rides', (req) =>
    req.method === 'POST'
      ? json({ ...(req.body as object), id: RIDE_ID, is_scheduled: true, scheduled_notified: false, created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function openBookingSheet() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  // The price of now: whichever band the test runs in.
  return waitFor(() => getButton(/^(?:Solicitar viaje Triciclo · |Programar Triciclo · aprox\. )[\d,]+ CUP/));
}

const toggle = () => document.querySelector('[role="switch"][aria-label="Programar viaje"]') as HTMLElement | null;

/** Three days from now, on Cuba's calendar: YYYY-MM-DD. */
const DAY = scheduleToField(new Date(Date.now() + 3 * 86_400_000)).slice(0, 10);
const [year, month, day] = DAY.split('-').map(Number) as [number, number, number];

async function chooseThreeInTheMorning() {
  await waitFor(() => expect(toggle()).not.toBeNull());
  await press(toggle()!);
  await press(getButton(/^Día:/));
  expect(openPicker().mode).toBe('date');
  await pickWallClock(year, month, day, 12, 0);
  await press(getButton(/^Hora:/));
  expect(openPicker().mode).toBe('time');
  await pickWallClock(year, month, day, 3, 30);
}


/** A request the test holds until it calls release(). */
function gate() {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => { release = resolve; });
  let reached = false;
  return {
    hold: async (answer: () => Response) => { reached = true; await opened; return answer(); },
    reached: () => reached,
    release: () => release(),
  };
}

const WALLET = { balance: 1_000_000, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null,
  migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null, unbacked_cup: null };
const ACCOUNT_ID = '55555555-5555-4555-8555-555555555555';

let unseenPoint = 0;

type Step = 'tricicoin balance' | 'mixed balance' | 'company budget' | 'addresses' | 'caller check';

/** Sets the payment and the slow request of one async step of the confirmation. */
function holdStep(step: Step) {
  const g = gate();
  if (step === 'tricicoin balance' || step === 'mixed balance') {
    useRideStore.getState().setPaymentMethod(step === 'mixed balance' ? 'mixed' : 'tricicoin');
    backend.onPath('/rest/v1/wallet_accounts', (req: FakeRequest) => g.hold(() => restRowsResponse(req, [WALLET])));
  } else if (step === 'company budget') {
    useRideStore.getState().setCorporateAccount({ id: ACCOUNT_ID, name: 'Empresa' });
    backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, [{ role: 'employee', corporate_account_id: ACCOUNT_ID, corporate_accounts: { id: ACCOUNT_ID, name: 'Empresa', status: 'approved' } }]));
    backend.onPath('/rest/v1/corporate_accounts', (req: FakeRequest) =>
      g.hold(() => restRowsResponse(req, [{ id: ACCOUNT_ID, status: 'approved', monthly_budget_trc: 0, current_month_spent: 0 }])));
  } else if (step === 'caller check') {
    // Round 2 of the cross-review: createRide asks GoTrue who is booking (requireCallerId)
    // before its INSERT. The confirmation checked the schedule before that call, not after.
    backend.onPath('/auth/v1/user', () => g.hold(() => json({
      id: RIDER.id, aud: 'authenticated', role: 'authenticated', phone: RIDER.phone.replace(/^\+/, ''), email: '',
      app_metadata: { provider: 'phone' }, user_metadata: {}, created_at: new Date(0).toISOString(),
    })));
  } else {
    // The home screen writes this while the reverse geocode runs (00546). A point the
    // screen has not looked up yet (a new one each time: the lookup cache outlives a test).
    unseenPoint += 1;
    useRideStore.setState((s) => ({ draft: { ...s.draft, pickup: {
      ...s.draft.pickup!,
      address: 'Detectando dirección...',
      location: { latitude: s.draft.pickup!.location.latitude + 0.003 * unseenPoint, longitude: s.draft.pickup!.location.longitude },
    } } }));
    // The phone is there too: with the rider somewhere else, the tap asks about the pickup (TG-355).
    const { draft, noteLatestPosition } = useRideStore.getState();
    noteLatestPosition({ ...draft.pickup!.location, askedAt: performance.now() });
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
      g.hold(() => json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }])));
  }
  return g;
}

async function turnOnAtThreeInTheMorning() {
  await waitFor(() => expect(toggle()).not.toBeNull());
  await press(toggle()!);
  await press(getButton(/^Día:/));
  await pickWallClock(year, month, day, 12, 0);
  await press(getButton(/^Hora:/));
  await pickWallClock(year, month, day, 3, 30);
}

const STEPS: Step[] = ['tricicoin balance', 'mixed balance', 'company budget', 'addresses', 'caller check'];

describe('rider app, the schedule changes while the confirmation checks (TG-90 B2)', () => {
  it.each(STEPS)('turning "Programar" on during the %s sends nothing', async (step) => {
    const book = await openBookingSheet();
    const g = holdStep(step);
    await press(book);
    await waitFor(() => expect(g.reached()).toBe(true));

    await turnOnAtThreeInTheMorning();
    g.release();

    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text2: 'Cambiaste la hora del viaje. Revisa y confirma de nuevo.' })));
    expect(inserts()).toHaveLength(0);
    expect(useRideStore.getState().draft.scheduledAt).not.toBeNull();
  }, 30000);

  it.each(STEPS)('turning "Programar" off during the %s sends nothing', async (step) => {
    await openBookingSheet();
    await turnOnAtThreeInTheMorning();
    const book = await waitFor(() => getButton(/^Programar Triciclo · aprox\. [\d,]+ CUP/));
    const g = holdStep(step);
    await press(book);
    await waitFor(() => expect(g.reached()).toBe(true));

    await press(toggle()!);
    g.release();

    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text2: 'Cambiaste la hora del viaje. Revisa y confirma de nuevo.' })));
    expect(inserts()).toHaveLength(0);
    expect(useRideStore.getState().draft.scheduledAt).toBeNull();
  }, 30000);

  it.each(STEPS)('changing the hour during the %s sends nothing', async (step) => {
    await openBookingSheet();
    await turnOnAtThreeInTheMorning();
    const book = await waitFor(() => getButton(/^Programar Triciclo · aprox\. [\d,]+ CUP/));
    const g = holdStep(step);
    await press(book);
    await waitFor(() => expect(g.reached()).toBe(true));

    await press(getButton(/^Hora:/));
    expect(openPicker().mode).toBe('time');
    await pickWallClock(year, month, day, 9, 15);
    g.release();

    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text2: 'Cambiaste la hora del viaje. Revisa y confirma de nuevo.' })));
    expect(inserts()).toHaveLength(0);
  }, 30000);

  it.each(['tricicoin balance', 'company budget', 'caller check'] as Step[])('control: with the schedule unchanged the held %s still books', async (step) => {
    await openBookingSheet();
    await turnOnAtThreeInTheMorning();
    const book = await waitFor(() => getButton(/^Programar Triciclo · aprox\. [\d,]+ CUP/));
    const g = holdStep(step);
    await press(book);
    await waitFor(() => expect(g.reached()).toBe(true));
    g.release();
    await waitFor(() => expect(inserts()).toHaveLength(1));
  }, 30000);
});
