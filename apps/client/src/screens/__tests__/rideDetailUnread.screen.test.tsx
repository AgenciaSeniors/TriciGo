// P34: without internet, the detail of a ride said «Viaje no encontrado», as if it did not exist.
import { act } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { useAuthStore } from '@/stores/auth.store';
import DetailScreen from '../../../app/ride/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const USER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Persona Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null };
const RIDE = {
  id: RIDE_ID, customer_id: USER.id, driver_id: null, status: 'canceled', ride_mode: 'passenger', service_type: 'triciclo_basico', payment_method: 'cash',
  pickup_address: 'El Capitolio', dropoff_address: '23 y 12, Vedado', pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1418, dropoff_lng: -82.3806,
  estimated_fare_cup: 2240, final_fare_cup: null, discount_amount_cup: 0, estimated_distance_m: 3200, estimated_duration_s: 1920,
  created_at: '2026-12-06T14:30:00Z', completed_at: null, canceled_at: '2026-12-06T14:33:00Z', share_token: null, vehicle_id: null,
};
const FAILED = 'No pudimos cargar este viaje';
const MISSING = 'Viaje no encontrado';
type NetListener = (state: never) => void;
const listening = (): NetListener[] => vi.mocked(NetInfo.addEventListener).mock.calls.map(([listener]) => listener as NetListener);
/** The driver app listens from its first line, before the mocks are cleared for each test. */
const fromTheStart = listening();
const connection = (up: boolean) => act(async () => {
  for (const listener of new Set([...fromTheStart, ...listening()])) listener({ isConnected: up, isInternetReachable: up } as never);
});
const noInternet = (): never => { throw new TypeError('Network request failed'); };

let backend: FakeSupabase;
let rides: (req: FakeRequest) => Response | Promise<Response>;
const found = (req: FakeRequest) => restRowsResponse(req, [RIDE]);
const reads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides?') && r.path.includes(RIDE_ID)).length;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  rides = noInternet;
  backend.onPath('/rest/v1/rides', (req) => rides(req));
  useAuthStore.getState().setUser(USER as never);
  await backend.signIn(USER);
  setSearchParams({ id: RIDE_ID });
});

describe('a ride that could not be read', () => {
  it.each([
    ['without internet', noInternet],
    ['when the server is down', () => json({ message: 'upstream unavailable' }, { status: 503 })],
  ])('says so %s, and Reintentar brings it', async (_when, failure) => {
    rides = failure;
    await renderScreen(DetailScreen);
    await waitFor(() => getByText(FAILED));
    expect(screenText()).not.toContain(MISSING);
    rides = found;
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('23 y 12, Vedado'));
    expect(screenText()).not.toContain(FAILED);
  });

  it('keeps its page while it is asked for again, with one question for two taps', async () => {
    await renderScreen(DetailScreen);
    await waitFor(() => getByText(FAILED));
    const before = reads();
    let answer!: (r: Response) => void;
    rides = () => new Promise((resolve) => { answer = resolve; });
    const retry = getButton('Reintentar');
    await press(retry);
    await press(retry);
    expect(screenText()).toContain(FAILED);
    expect(reads()).toBe(before + 1);
    await act(async () => answer(json([RIDE])));
    await waitFor(() => expect(screenText()).toContain('23 y 12, Vedado'));
  });

  it('is asked for again on coming back to the screen', async () => {
    await renderScreen(DetailScreen);
    await waitFor(() => getByText(FAILED));
    rides = found;
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(screenText()).toContain('23 y 12, Vedado'));
  });

  it('is asked for again when the connection comes back', async () => {
    await renderScreen(DetailScreen);
    await waitFor(() => getByText(FAILED));
    await connection(false);
    rides = found;
    await connection(true);
    await waitFor(() => expect(screenText()).toContain('23 y 12, Vedado'));
  });
});

it.each([
  ['the server has no such ride', (req: FakeRequest) => restRowsResponse(req, [])],
  ['the link carries an id that is not one', () => json({ code: '22P02', message: 'invalid input syntax for type uuid' }, { status: 400 })],
])('«Viaje no encontrado» is only for when %s', async (_when, answer) => {
  rides = answer;
  await renderScreen(DetailScreen);
  await waitFor(() => getByText(MISSING));
  expect(screenText()).not.toContain(FAILED);
  expect(queryAllButtons('Reintentar')).toHaveLength(0);
});
