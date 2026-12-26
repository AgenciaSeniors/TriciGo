// P34: without internet, the detail of a ride said «Viaje no encontrado», as if it did not exist.
import { act, useState } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { getSupabaseClient } from '@tricigo/api';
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
const NOT_AN_ID = () => json({ code: '22P02', message: 'invalid input syntax for type uuid' }, { status: 400 });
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

  it('is asked for once more when the connection came back while the question waited to fail', async () => {
    let fail!: (err: Error) => void;
    rides = () => new Promise((_resolve, reject) => { fail = reject; });
    await renderScreen(DetailScreen);
    await waitFor(() => expect(reads()).toBe(1));
    await connection(false);
    await connection(true);
    rides = found;
    await act(async () => fail(new TypeError('Network request failed')));
    await waitFor(() => expect(screenText()).toContain('23 y 12, Vedado'));
    expect(reads()).toBe(2);
  });

  it('says that it does not exist when that is what the server answers at last', async () => {
    await renderScreen(DetailScreen);
    await waitFor(() => getByText(FAILED));
    rides = (req) => restRowsResponse(req, []);
    await press(getButton('Reintentar'));
    await waitFor(() => getByText(MISSING));
    expect(screenText()).not.toContain(FAILED);
  });

  it('is not one that does not exist when nobody was signed in to ask', async () => {
    rides = (req) => restRowsResponse(req, []);
    await getSupabaseClient().auth.signOut({ scope: 'local' });
    useAuthStore.getState().setUser(USER as never);
    await renderScreen(DetailScreen);
    await waitFor(() => getByText(FAILED));
    expect(screenText()).not.toContain(MISSING);
  });

  it('comes back whole, as the first time: it does not offer to report a problem before knowing if there is a dispute', async () => {
    await renderScreen(DetailScreen);
    await waitFor(() => getByText(FAILED));
    rides = (req) => restRowsResponse(req, [{ ...RIDE, status: 'completed', final_fare_cup: 2240, canceled_at: null, completed_at: '2026-12-06T15:00:00Z' }]);
    let answer!: (r: Response) => void;
    backend.onPath('/rest/v1/ride_disputes', () => new Promise((resolve) => { answer = resolve; }));
    await press(getButton('Reintentar'));
    await waitFor(() => expect(answer).toBeDefined());
    expect(queryAllButtons('Reportar problema')).toHaveLength(0);
    await act(async () => answer(json({ id: 'd1', ride_id: RIDE_ID, opened_by: USER.id, status: 'resolved_rider', reason: 'wrong_fare', refund_amount_trc: 300 })));
    await waitFor(() => getByText('Tu disputa'));
    expect(queryAllButtons('Reportar problema')).toHaveLength(0);
  });

  // The driver can open one too, and the push brings the rider here (TG-496).
  it('a dispute the driver opened is not "Tu disputa"', async () => {
    rides = (req) => restRowsResponse(req, [{ ...RIDE, status: 'disputed', final_fare_cup: 2240, canceled_at: null, completed_at: '2026-12-06T15:00:00Z' }]);
    backend.onPath('/rest/v1/ride_disputes', () => json({ id: 'd1', ride_id: RIDE_ID, opened_by: '99999999-9999-4999-8999-999999999999', status: 'open', reason: 'wrong_fare' }));
    await renderScreen(DetailScreen);
    await waitFor(() => getByText('Disputa de viaje'));
    expect(screenText()).not.toContain('Tu disputa');
  });

  it('of another id, never shows the one before', async () => {
    rides = found;
    let draw!: () => void;
    await renderScreen(() => {
      const [, setTick] = useState(0);
      draw = () => setTick((n) => n + 1);
      return <DetailScreen />;
    });
    await waitFor(() => expect(screenText()).toContain('23 y 12, Vedado'));
    rides = noInternet;
    setSearchParams({ id: '44444444-4444-4444-8444-444444444444' });
    await act(async () => draw());
    await waitFor(() => getByText(FAILED));
    expect(screenText()).not.toContain('23 y 12, Vedado');
  });
});

it.each([
  ['the server has no such ride', (req: FakeRequest) => restRowsResponse(req, [])],
  ['the link carries an id that is not one', NOT_AN_ID],
])('«Viaje no encontrado» is only for when %s', async (_when, answer) => {
  rides = answer;
  // The server refuses that id in every table, not only in the one of the rides.
  if (answer === NOT_AN_ID) backend.onPath('/rest/v1/ride_', NOT_AN_ID);
  await renderScreen(DetailScreen);
  await waitFor(() => getByText(MISSING));
  expect(screenText()).not.toContain(FAILED);
  expect(queryAllButtons('Reintentar')).toHaveLength(0);
});
