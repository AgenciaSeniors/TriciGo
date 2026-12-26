// ============================================================
// The detail of a ride when a read failed, and when the screen moves to another ride (TG-8).
// ============================================================
import { act, createElement, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import RideDetailScreen from '../../../app/ride/[id]';

const map = vi.hoisted(() => ({ props: null as null | { routeCoordinates?: Array<{ latitude: number; longitude: number }> | null; pickupLocation?: unknown } }));
vi.mock('@/components/RideMapView', () => ({ RideMapView: (props: never) => { map.props = props; return null; } }));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null };
const A = '33333333-3333-4333-8333-333333333333';
const B = '77777777-7777-4777-8777-777777777777';
const DRIVER = '44444444-4444-4444-8444-444444444444';
const HEX = ['0101000020E6100000C2172653059754C0516B9A779C223740', '0101000020E610000048E17A14AE9754C017D9CEF753233740', '0101000020E6100000E3361AC05B9854C0A3923A014D243740'];
const base = {
  customer_id: RIDER.id, driver_id: DRIVER, status: 'completed', ride_mode: 'passenger', service_type: 'triciclo_basico', payment_method: 'cash',
  pickup_address: 'El Capitolio', dropoff_address: '23 y 12, Vedado', pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1418, dropoff_lng: -82.3806,
  pickup_location: HEX[0], dropoff_location: HEX[2], estimated_fare_cup: 2240, final_fare_cup: 2240, final_fare_trc: 2240, discount_amount_cup: 0,
  estimated_distance_m: 3200, estimated_duration_s: 1920, actual_duration_s: 889, created_at: '2026-12-06T14:30:00Z', accepted_at: '2026-12-06T14:31:00Z',
  pickup_at: '2026-12-06T14:40:00Z', completed_at: '2026-12-06T14:55:00Z', canceled_at: null, share_token: null, vehicle_id: null,
};
// Ride B went elsewhere (Playa) and has no trail of its own.
const rides: Record<string, unknown> = { [A]: { ...base, id: A }, [B]: { ...base, id: B, status: 'searching', driver_id: null, completed_at: null, dropoff_address: 'Miramar', pickup_lat: 23.118, pickup_lng: -82.427, dropoff_lat: 23.09, dropoff_lng: -82.45, pickup_location: null, dropoff_location: null } };
const trail = (id: string) => HEX.map((location, i) => ({ id: `e${i}`, ride_id: id, driver_id: DRIVER, location, heading: null, speed: null, accuracy: null, recorded_at: `2026-12-06T14:${40 + i}:00Z` }));

let backend: FakeSupabase; let down = { rides: false, trail: false }; let rerender = () => undefined as void;
const Host = () => { const [, set] = useState(0); rerender = () => set((n) => n + 1); return createElement(RideDetailScreen); };
const asked = (path: string) => backend.requests.filter((r) => r.path.startsWith(path)).length;
const settle = (ms = 300) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
beforeEach(async () => {
  map.props = null; down = { rides: false, trail: false };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => { if (down.rides) throw new TypeError('Network request failed'); return restRowsResponse(req, [rides[/id=eq\.([0-9a-f-]+)/.exec(req.path)?.[1] ?? A] as never]); });
  backend.onPath('/rest/v1/ride_location_events', (req) => { if (down.trail) throw new TypeError('Network request failed'); return restRowsResponse(req, trail(A)); });
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([{ user_id: '55555555-5555-4555-8555-555555555555', rating_avg: 4.8, total_rides_completed: 120 }]));
  setSearchParams({ id: A });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER as never);
});
const signalBack = () => act(async () => { setOnlineStatus(false); setOnlineStatus(true); });

it('the trail that could not be read is asked again when the signal is back, and drawn', async () => {
  down.trail = true;
  await renderScreen(Host);
  await waitFor(() => expect(asked('/rest/v1/ride_location_events')).toBeGreaterThan(0), 5000);
  await settle();
  expect(map.props?.routeCoordinates ?? null).toBeNull();
  down.trail = false;
  await signalBack();
  await waitFor(() => expect(map.props?.routeCoordinates?.length ?? 0).toBeGreaterThan(2), 5000);
}, 30_000);

it('a ride that could not be read is not "not found": it says so and reads it again', async () => {
  down.rides = true;
  await renderScreen(Host);
  await waitFor(() => getByText(tr('errors.ride_load_failed')), 8000);
  expect(screenText()).not.toContain(tr('ride.not_found', { ns: 'rider' }));
  down.rides = false;
  await press(getButton(tr('retry')));
  await waitFor(() => getByText('23 y 12, Vedado'), 5000);
}, 30_000);

it('and also when the rider comes back to the screen', async () => {
  down.rides = true;
  await renderScreen(Host);
  await waitFor(() => getByText(tr('errors.ride_load_failed')), 8000);
  down.rides = false;
  await act(async () => { refocusScreens(); });
  await waitFor(() => getByText('23 y 12, Vedado'), 5000);
}, 30_000);

it('a second read of a ride that answers when the screen is already on another one changes nothing', async () => {
  // Who drove is missing, so coming back to the screen reads the ride again.
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json(null));
  let hold = false;
  const held: Array<() => void> = [];
  backend.onPath('/rest/v1/rides', async (req) => {
    const id = /id=eq\.([0-9a-f-]+)/.exec(req.path)?.[1] ?? A;
    if (hold && id === A) await new Promise<void>((resolve) => { held.push(resolve); });
    return restRowsResponse(req, [rides[id] as never]);
  });
  await renderScreen(Host);
  await waitFor(() => getByText('23 y 12, Vedado'), 5000);
  await settle();
  hold = true;
  await act(async () => { refocusScreens(); });
  await waitFor(() => expect(held.length).toBeGreaterThan(0), 3000);
  setSearchParams({ id: B });
  rerender();
  await waitFor(() => getByText('Miramar'), 5000);
  for (const release of held) release();
  await settle();
  expect(screenText()).toContain('Miramar');
  expect(map.props!.pickupLocation).toEqual({ latitude: 23.118, longitude: -82.427 });
}, 30_000);

it('the detail that moves to another ride leaves the line of the one before', async () => {
  await renderScreen(Host);
  await waitFor(() => expect(map.props?.routeCoordinates?.length ?? 0).toBeGreaterThan(1), 5000);
  setSearchParams({ id: B });
  await act(async () => { rerender(); });
  await waitFor(() => getByText('Miramar'), 5000);
  await settle();
  expect({ pickup: map.props!.pickupLocation, line: map.props!.routeCoordinates ?? null }).toEqual({ pickup: { latitude: 23.118, longitude: -82.427 }, line: null });
}, 30_000);

it('a ride asked for again does not leave its turning button on the next ride', async () => {
  let answered = false;
  backend.onPath('/rest/v1/rides', async (req) => {
    const id = /id=eq\.([0-9a-f-]+)/.exec(req.path)?.[1] ?? A;
    if (id === A && !answered) throw new TypeError('Network request failed');
    if (id === A) await new Promise<void>(() => {});
    return restRowsResponse(req, [rides[id] as never]);
  });
  await renderScreen(Host);
  await waitFor(() => getByText(tr('errors.ride_load_failed')), 8000);
  answered = true;
  await press(getButton(tr('retry')));
  expect(screenText()).toContain(tr('errors.ride_load_failed'));
  setSearchParams({ id: B });
  await act(async () => { rerender(); });
  await waitFor(() => getByText('Miramar'), 5000);
  expect(screenText()).not.toContain(tr('errors.ride_load_failed'));
}, 30_000);
