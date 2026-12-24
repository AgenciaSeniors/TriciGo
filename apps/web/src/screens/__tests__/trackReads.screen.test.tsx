// What /track/[id] and the shared page keep up to date during a ride, and what they do with a read that
// fails (repo reviewers of TG-18): the driver's card, how old the position is, the stops, the ride itself
// and a question to cancel that was open when the ride moved on.
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, queryAllByText, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const h = vi.hoisted(() => ({
  params: { id: '33333333-3333-4333-8333-333333333333', token: 'a1b2c3d4e5f6a1b2c3d4e5f6' },
  map: { props: null as Record<string, unknown> | null },
  way: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => h.params,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/dynamic', () => ({ default: () => (props: Record<string, unknown>) => { h.map.props = props; return null; } }));
// The points a route is asked for, and one kilometer and two minutes for each leg.
vi.mock('@tricigo/utils', async (original) => {
  const ask = async (points: { lat: number; lng: number }[]) => {
    h.way(points.map((p) => [p.lat, p.lng]));
    return { coordinates: points.map((p) => [p.lat, p.lng]), distance_m: 1000 * (points.length - 1), duration_s: 120 * (points.length - 1) };
  };
  return {
    ...(await original<typeof import('@tricigo/utils')>()),
    fetchRoute: (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => ask([a, b]),
    fetchMultiStopRoute: ask,
  };
});

import TrackRidePage from '@/app/track/[id]/page';
import SharedTrackingPage from '@/app/track/share/[token]/page';
import { DRIVER_USER_ID, DROPOFF, PICKUP, RIDE_ID, serveRide, trackedRide, type TrackServer } from './trackServer';

vi.setConfig({ testTimeout: 30_000 });
const web = (key: string, vars?: Record<string, unknown>) => tr(key, { ns: 'web', ...vars });
const rider = (key: string, vars?: Record<string, unknown>) => tr(key, { ns: 'rider', ...vars });
const DOWN = () => json({ message: 'down' }, { status: 503 });
const STOP = { id: 'wp-1', ride_id: RIDE_ID, address: 'Cementerio de Colón', sort_order: 1, latitude: 23.1254, longitude: -82.3972, arrived_at: null as string | null, departed_at: null as string | null, created_at: '2026-12-10T12:05:00Z' };
const DRIVER = { latitude: 23.12, longitude: -82.37 };

let server: TrackServer;
const ticking = () => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
beforeEach(() => { h.map.props = null; h.way.mockClear(); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the card of the driver', () => {
  const VEHICLE = '/rest/v1/vehicles';
  const CONTACT = '/rest/v1/rpc/get_ride_contact_info';
  const open = async () => {
    server = await serveRide({ vehicle_id: 'v-1' });
    server.backend.onPath(VEHICLE, (req) => restRowsResponse(req, [{ make: 'Suzuki', model: 'GN', color: 'Roja', plate_number: 'P987654', photo_url: null, year: 2020 }]));
    server.backend.onPath(CONTACT, () => json({ rider_phone: null, driver_phone: '+5351234567' }));
    ticking();
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('P987654'));
    expect(document.querySelector('a[href="tel:+5351234567"]')).toBeTruthy();
  };

  it('one lost read of the plate, the name or the phone takes none of them away', async () => {
    await open();
    server.backend.onPath(VEHICLE, DOWN);
    server.backend.onPath(CONTACT, DOWN);
    server.backend.onPath('/rest/v1/rpc/get_ride_party_profiles', DOWN);
    await advance(6_100);
    expect(screenText()).toContain('P987654');
    expect(screenText()).toContain('Carlos Pérez');
    expect(document.querySelector('a[href="tel:+5351234567"]')).toBeTruthy();
  });

  it('comes back by itself after the end of the ride, and the ride can be rated', async () => {
    server = await serveRide({ status: 'completed', completed_at: new Date().toISOString() });
    server.backend.onPath('/rest/v1/rpc/get_assigned_driver_info', DOWN);
    server.backend.onPath('/rest/v1/rpc/get_finished_ride_driver', DOWN);
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('Hotel Nacional'));
    expect(screenText()).not.toContain('Carlos Pérez');
    server.backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([{ user_id: DRIVER_USER_ID, rating_avg: 4.8, total_rides_completed: 10 }]));
    await waitFor(() => expect(screenText()).toContain('Carlos Pérez'), 9_000);
  });
});

describe('where the driver is', () => {
  const at = (extra: Record<string, unknown>) => server.backend.onPath('/rest/v1/rpc/get_driver_position_v2', () => json([{ ...DRIVER, heading: 0, speed: 0, recorded_at: new Date().toISOString(), ...extra }]));

  it('a point the server got minutes ago is old, however often it answers', async () => {
    server = await serveRide({ status: 'in_progress' });
    at({ age_s: 180 });
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain(web('track.signal_stale')));
    expect(screenText()).toContain(web('track.last_seen', { time: web('track.seen_minutes_ago', { minutes: 3 }) }));
  });

  it('a phone an hour ahead does not make it old, nor one behind make it new', async () => {
    server = await serveRide({ status: 'in_progress' });
    at({ age_s: 2, recorded_at: new Date(Date.now() - 3_600_000).toISOString() });
    ticking();
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(h.map.props?.driverLat).toBe(DRIVER.latitude));
    await advance(2_100);
    expect(screenText()).not.toContain(web('track.signal_stale'));
  });

  it('with a server that does not know the age, asks as before', async () => {
    server = await serveRide({ status: 'in_progress' });
    server.backend.onPath('/rest/v1/rpc/get_driver_position_v2', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }));
    server.backend.onPath('/rest/v1/rpc/get_driver_position?', () => json(null));
    const calls = () => server.backend.requests.filter((r) => r.path === '/rest/v1/rpc/get_driver_position').length;
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(calls()).toBeGreaterThan(0));
  });
});

describe('the stops of the trip', () => {
  const stops = (rows: unknown[]) => server.backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json(rows));
  const asked = () => h.way.mock.calls.map(([points]) => points as number[][]);

  it('the minutes and the kilometers go by the ones that are left', async () => {
    server = await serveRide({ status: 'in_progress' });
    server.driverAt = DRIVER;
    stops([STOP]);
    ticking();
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(asked()).toContainEqual([[DRIVER.latitude, DRIVER.longitude], [STOP.latitude, STOP.longitude], [DROPOFF.latitude, DROPOFF.longitude]]));
    // The planned trip, for the bar.
    expect(asked()).toContainEqual([[PICKUP.latitude, PICKUP.longitude], [STOP.latitude, STOP.longitude], [DROPOFF.latitude, DROPOFF.longitude]]);
    // The driver left it behind, and Realtime said nothing.
    stops([{ ...STOP, arrived_at: '2026-12-10T12:09:00Z', departed_at: '2026-12-10T12:10:00Z' }]);
    await advance(16_000);
    await waitFor(() => expect(asked()).toContainEqual([[DRIVER.latitude, DRIVER.longitude], [DROPOFF.latitude, DROPOFF.longitude]]));
  });

  it('the way to the pickup goes by none', async () => {
    server = await serveRide({ status: 'driver_en_route' });
    server.driverAt = DRIVER;
    stops([STOP]);
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('Cementerio de Colón'));
    await waitFor(() => expect(asked().length).toBeGreaterThan(0));
    expect(asked()).toEqual([[[DRIVER.latitude, DRIVER.longitude], [PICKUP.latitude, PICKUP.longitude]]]);
  });

  it('the same stops read again ask for no route again', async () => {
    server = await serveRide({ status: 'in_progress' });
    server.driverAt = DRIVER;
    stops([STOP]);
    ticking();
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(asked().filter((way) => way.length === 3).length).toBeGreaterThanOrEqual(2));
    const before = asked().filter((way) => way[0]![0] === PICKUP.latitude).length;
    await advance(16_000);
    expect(asked().filter((way) => way[0]![0] === PICKUP.latitude)).toHaveLength(before);
  });

  it('a stop added from the app gets to whoever follows the shared link', async () => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    const row = { id: RIDE_ID, status: 'in_progress', service_type: 'triciclo_basico', pickup_lat: PICKUP.latitude, pickup_lng: PICKUP.longitude, dropoff_lat: DROPOFF.latitude, dropoff_lng: DROPOFF.longitude, pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional', accepted_at: '2026-12-10T12:00:00Z', driver_first_name: 'Carlos' };
    backend.onPath('/rest/v1/rpc/get_shared_ride_by_token', () => json([row]));
    backend.onPath('/rest/v1/rpc/get_shared_trip_state', () => json([{ status: 'in_progress', accepted_at: row.accepted_at }]));
    let shared: unknown[] = [];
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_by_share_token', () => json(shared));
    ticking();
    await renderScreen(SharedTrackingPage);
    await waitFor(() => expect(h.map.props?.waypoints).toEqual([]));
    shared = [{ id: 'wp-1', sort_order: 1, latitude: STOP.latitude, longitude: STOP.longitude, arrived_at: null, departed_at: null }];
    await advance(16_000);
    await waitFor(() => expect(h.map.props?.waypoints).toEqual(shared));
    // A read that fails does not take them away.
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_by_share_token', DOWN);
    await advance(16_000);
    expect(h.map.props?.waypoints).toEqual(shared);
  });
});

describe('a ride that is not there', () => {
  it('and is found on coming back to the tab is followed again', async () => {
    server = await serveRide({ status: 'accepted' });
    server.backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
    ticking();
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain(web('track.not_found')));
    await advance(12_100);
    server.backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [server.ride]));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));
    server.ride = { ...server.ride, status: 'canceled', canceled_at: new Date().toISOString() };
    await advance(3_100);
    await waitFor(() => expect(queryAllByText(web('track.canceled'))).toHaveLength(1));
  });

  it('any more leaves what was on screen, and stops saying that it is live', async () => {
    server = await serveRide();
    ticking();
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain(web('track.live_updates')));
    server.backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, []));
    await advance(6_100);
    await waitFor(() => expect(screenText()).toContain(web('track.live_stale')));
    expect(screenText()).toContain('Capitolio, Centro Habana');
  });
});

describe('the ride moves on with the question to cancel open', () => {
  const dialog = () => document.querySelector('[role="dialog"]');
  const ask = async (extra: Record<string, unknown>) => {
    server = await serveRide({ updated_at: '2026-12-10T12:00:00Z', ...extra });
    ticking();
    await renderScreen(TrackRidePage);
    await press(await waitFor(() => getButton(rider('ride.cancel_ride'))));
  };
  const move = async (extra: Record<string, unknown>) => {
    server.ride = { ...server.ride, updated_at: '2026-12-10T12:01:00Z', ...extra };
    await advance(3_100);
  };

  it('a driver accepts: it says that nothing was canceled, and asks again about the ride as it is', async () => {
    await ask({ status: 'searching', driver_id: null });
    await move({ status: 'accepted', driver_id: trackedRide().driver_id });
    await waitFor(() => expect(dialog()?.textContent).toContain(web('track.cancel_moved_on')));
    expect(document.activeElement).toBe(dialog());
    expect(queryAllButtons(rider('ride.cancel_search_confirm'))).toHaveLength(0);
    await press(getButton(web('track.cancel_ask_again')));
    expect(dialog()?.textContent).toContain(rider('ride.cancel_reason_label'));
    expect(server.posts('/rest/v1/rpc/cancel_ride')).toHaveLength(0);
  });

  it('the trip starts: it says that it is too late, with nothing to confirm', async () => {
    await ask({ status: 'arrived_at_pickup' });
    await move({ status: 'in_progress' });
    await waitFor(() => expect(dialog()?.textContent).toContain(web('track.cancel_too_late')));
    expect(queryAllButtons(web('track.cancel_ask_again'))).toHaveLength(0);
    await press(getButton(rider('ride.cancel_go_back')));
    expect(dialog()).toBeNull();
  });

  it('while it is sending, it waits for the answer of the server', async () => {
    await ask({ status: 'searching', driver_id: null });
    let answer!: (r: Response) => void;
    server.backend.onPath('/rest/v1/rpc/cancel_ride', () => new Promise<Response>((resolve) => { answer = resolve; }));
    await press(getButton(rider('ride.cancel_search_confirm')));
    await move({ status: 'accepted', driver_id: trackedRide().driver_id });
    expect(dialog()?.textContent).toContain(web('track.canceling'));
    await act(async () => { answer(json({ error: 'ride_cancel_version_changed', status: 'accepted' })); });
    await waitFor(() => expect(dialog()?.textContent).toContain(web('track.cancel_moved_on')));
  });

  it('the ride ends: the page says how, without the question', async () => {
    await ask({ status: 'driver_en_route' });
    await move({ status: 'canceled', canceled_at: new Date().toISOString() });
    await waitFor(() => expect(dialog()).toBeNull());
  });
});
