// ============================================================
// The ride detail of the web draws the route that was really driven
// (TG-18, point 9), like the rider app (TG-82): the GPS trail of an ended ride,
// cut to the trip by buildRideDetailRoute. Without a trail, the planned route
// as before.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useState } from 'react';
import { flush, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

const plannedRoute = {
  coordinates: [[23.1352, -82.3597], [23.14, -82.37], [23.1437, -82.3816]],
  distance_m: 3000,
  duration_s: 600,
};

const map = vi.hoisted(() => ({
  props: [] as Array<Record<string, unknown>>,
  sources: {} as Record<string, { data: { geometry?: { coordinates: number[][] } } }>,
  handlers: [] as [string, () => void][],
  routeRequests: 0,
  pending: null as Promise<typeof plannedRoute | null> | null,
}));
const route = vi.hoisted(() => ({ id: '33333333-3333-4333-8333-333333333333' }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: route.id }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/rides/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
// The page loads TrackingMap with dynamic(): the stub keeps the props it gets.
vi.mock('next/dynamic', () => ({
  default: () => (props: Record<string, unknown>) => {
    map.props.push(props);
    return null;
  },
}));

// TrackingMap itself, on a map whose sources the test can read.
vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: () => {
    map.routeRequests++;
    return map.pending ?? Promise.resolve(plannedRoute);
  },
}));
vi.mock('mapbox-gl', () => {
  class FakeMap {
    addControl() {}
    remove() {}
    fitBounds() {}
    on(event: string, fn: () => void) { map.handlers.push([event, fn]); }
    off() {}
    getStyle() { return { sources: { ...map.sources }, layers: [] }; }
    addSource(id: string, source: { data: never }) { map.sources[id] = { ...source }; }
    addLayer() {}
    getLayer() { return undefined; }
    getSource(id: string) {
      const source = map.sources[id];
      return source && { setData: (data: never) => { source.data = data; } };
    }
    setStyle() {}
  }
  class Marker {
    setLngLat() { return this; }
    getLngLat() { return { lng: 0, lat: 0 }; }
    setRotation() { return this; }
    getRotation() { return 0; }
    addTo() { return this; }
    remove() {}
  }
  class Control {}
  class LngLatBounds { extend() { return this; } }
  return { default: { supported: () => true, accessToken: '', Map: FakeMap, Marker, NavigationControl: Control, AttributionControl: Control, LngLatBounds } };
});

import RideDetailPage from '@/app/rides/[id]/page';
import TrackingMap from '@/app/track/TrackingMap';

const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const DROPOFF = { latitude: 23.1437, longitude: -82.3816 };
const APPROACH = { latitude: 23.085, longitude: -82.65 };
const MIDWAY = { latitude: 23.1395, longitude: -82.372 };

const RIDE = {
  id: RIDE_ID,
  customer_id: RIDER_ID,
  driver_id: null,
  service_type: 'triciclo_basico',
  ride_mode: 'passenger',
  payment_method: 'cash',
  pickup_address: 'Capitolio, Centro Habana',
  dropoff_address: 'Hotel Nacional, Vedado',
  pickup_lat: PICKUP.latitude,
  pickup_lng: PICKUP.longitude,
  dropoff_lat: DROPOFF.latitude,
  dropoff_lng: DROPOFF.longitude,
  estimated_fare_cup: 3000,
  estimated_fare_trc: 3000,
  final_fare_cup: 3000,
  final_fare_trc: 3000,
  discount_amount_cup: 0,
  cancellation_fee_cup: 0,
  wait_time_charge_cup: 0,
  tip_amount: 0,
  surge_multiplier: 1,
  estimated_distance_m: 2600,
  estimated_duration_s: 600,
  created_at: '2026-12-08T15:00:00Z',
  completed_at: '2026-12-08T15:20:00Z',
  status: 'completed',
  is_scheduled: false,
  scheduled_at: null,
};

const event = (p: { latitude: number; longitude: number }, i: number) => ({
  id: `ev-${i}`,
  ride_id: RIDE_ID,
  latitude: p.latitude,
  longitude: p.longitude,
  recorded_at: `2026-12-08T15:0${i}:00Z`,
});

let backend: FakeSupabase;

beforeEach(async () => {
  route.id = RIDE_ID;
  map.props = [];
  map.sources = {};
  map.handlers = [];
  map.routeRequests = 0;
  map.pending = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function openDetail(ride: Record<string, unknown>, trail: Array<{ latitude: number; longitude: number }>) {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...RIDE, ...ride }]));
  backend.onPath('/rest/v1/ride_location_events', () => json(trail.map(event)));
  await renderScreen(RideDetailPage);
  await waitFor(() => expect(screenText()).toContain('Capitolio, Centro Habana'));
}

// Stress the cleanup even when the same component instance receives a new id.
async function renderDetailWithNavigation() {
  let rerender!: () => void;
  function Host() {
    const [, set] = useState(0);
    rerender = () => set((n) => n + 1);
    return <RideDetailPage />;
  }
  await renderScreen(Host);
  return async (id: string) => {
    route.id = id;
    await act(async () => rerender());
  };
}

const lastMapProps = () => map.props[map.props.length - 1] ?? {};
const eventReads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/ride_location_events'));

describe('web /rides/[id]: the route that was driven (TG-18, point 9)', () => {
  it('a late GPS read cannot remove the trail of the newly selected ride', async () => {
    const secondId = '44444444-4444-4444-8444-444444444444';
    const nextPickup = { latitude: 23.136, longitude: -82.36 };
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [
      req.path.includes(secondId)
        ? { ...RIDE, id: secondId, pickup_lat: nextPickup.latitude, pickup_lng: nextPickup.longitude }
        : RIDE,
    ]));
    backend.onPath('/rest/v1/ride_location_events', req => req.path.includes(secondId)
      ? json([nextPickup, MIDWAY, DROPOFF].map((p, i) => ({ ...event(p, i), ride_id: secondId })))
      : pending);
    const navigate = await renderDetailWithNavigation();
    await waitFor(() => expect(eventReads()[0]?.path).toContain(RIDE_ID));
    await navigate(secondId);
    const expected = [nextPickup, nextPickup, MIDWAY, DROPOFF, DROPOFF];
    await waitFor(() => expect(lastMapProps().trail).toEqual(expected));
    const before = map.props.length;
    await act(async () => { finish(json([PICKUP, MIDWAY, DROPOFF].map(event))); });
    await flush();
    expect(eventReads()).toHaveLength(2);
    expect(lastMapProps().trail).toEqual(expected);
    for (const props of map.props.slice(before)) expect(props.trail).toEqual(expected);
  });

  it('R1: never draws the previous ride trail while the next read is pending or after it fails', async () => {
    const secondId = '44444444-4444-4444-8444-444444444444';
    let finishRead: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => { finishRead = resolve; });
    backend.onPath('/rest/v1/rides', (req) => {
      const id = new URL(req.path, 'https://screen.test').searchParams.get('id');
      return restRowsResponse(req, [id === `eq.${secondId}` ? { ...RIDE, id: secondId, pickup_lat: 23.2 } : RIDE]);
    });
    backend.onPath('/rest/v1/ride_location_events', (req) =>
      req.path.includes(secondId) ? pending : json([PICKUP, MIDWAY, DROPOFF].map(event)));
    const navigate = await renderDetailWithNavigation();
    await waitFor(() => expect(lastMapProps().trail).toEqual([PICKUP, PICKUP, MIDWAY, DROPOFF, DROPOFF]));
    const before = map.props.length;
    await navigate(secondId);
    await waitFor(() => expect(lastMapProps().pickupLat).toBe(23.2));
    await waitFor(() => expect(eventReads().some((req) => req.path.includes(secondId))).toBe(true));
    await act(async () => { finishRead(json({ message: 'Trail unavailable' }, { status: 503 })); });
    await flush();
    const secondRideRenders = map.props.slice(before).filter((props) => props.pickupLat === 23.2);
    expect(secondRideRenders.length).toBeGreaterThan(0);
    expect(secondRideRenders.every((props) => props.trail == null)).toBe(true);
    expect(lastMapProps().trail ?? null).toBeNull();
  });

  it.each(['completed', 'canceled'])('a %s ride hands the map its trail, cut to the trip', async (status) => {
    await openDetail({ status }, [APPROACH, PICKUP, MIDWAY, DROPOFF]);
    await waitFor(() => expect(lastMapProps().trail).toEqual([PICKUP, PICKUP, MIDWAY, DROPOFF, DROPOFF]));
    expect(eventReads()[0]?.path).toContain(RIDE_ID);
  });

  it('without points the map keeps the planned route', async () => {
    await openDetail({}, []);
    await waitFor(() => expect(eventReads()).toHaveLength(1));
    expect(lastMapProps().trail ?? null).toBeNull();
  });

  it('a ride still going does not read the trail', async () => {
    await openDetail({ status: 'in_progress', final_fare_cup: null, final_fare_trc: null }, [PICKUP, MIDWAY]);
    expect(eventReads()).toHaveLength(0);
    expect(lastMapProps().trail ?? null).toBeNull();
  });
});

describe('TrackingMap with a trail', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
  });

  const fire = (name: string) => act(async () => { for (const [e, fn] of [...map.handlers]) if (e === name) fn(); });
  const drawn = () => map.sources.route?.data.geometry?.coordinates ?? [];

  it.each(['planned', 'unavailable'])('a late %s route cannot replace a recorded trail', async (outcome) => {
    let finish!: (result: typeof plannedRoute | null) => void;
    map.pending = new Promise(resolve => { finish = resolve; });
    let showTrail!: () => void;
    function Host() {
      const [recorded, setRecorded] = useState(false);
      showTrail = () => setRecorded(true);
      return (
        <TrackingMap
          pickupLat={PICKUP.latitude} pickupLng={PICKUP.longitude}
          dropoffLat={DROPOFF.latitude} dropoffLng={DROPOFF.longitude}
          rideStatus="completed" trail={recorded ? [PICKUP, MIDWAY, DROPOFF] : null}
        />
      );
    }
    await renderScreen(Host);
    await fire('style.load');
    await fire('load');
    await waitFor(() => expect(map.routeRequests).toBe(1));
    await act(async () => showTrail());
    const recorded = [PICKUP, MIDWAY, DROPOFF].map(p => [p.longitude, p.latitude]);
    expect(drawn()).toEqual(recorded);
    await act(async () => {
      finish(outcome === 'unavailable' ? null : plannedRoute);
    });
    await flush();
    expect(drawn()).toEqual(recorded);
    expect(map.routeRequests).toBe(1);
  });

  it('falls back to directions if fewer than two usable trail points remain', async () => {
    await renderScreen(() => (
      <TrackingMap
        pickupLat={PICKUP.latitude} pickupLng={PICKUP.longitude}
        dropoffLat={DROPOFF.latitude} dropoffLng={DROPOFF.longitude}
        rideStatus="completed" trail={[PICKUP, { ...MIDWAY, longitude: NaN }]}
      />
    ));
    await fire('style.load');
    await fire('load');
    await waitFor(() => expect(drawn()).toContainEqual([-82.37, 23.14]));
    expect(map.routeRequests).toBe(1);
  });

  it('draws the trail and asks for no planned route', async () => {
    await renderScreen(() => (
      <TrackingMap
        pickupLat={PICKUP.latitude} pickupLng={PICKUP.longitude}
        dropoffLat={DROPOFF.latitude} dropoffLng={DROPOFF.longitude}
        rideStatus="completed" trail={[PICKUP, MIDWAY, DROPOFF]}
      />
    ));
    await fire('style.load');
    await fire('load');
    expect(drawn()).toEqual([[PICKUP.longitude, PICKUP.latitude], [MIDWAY.longitude, MIDWAY.latitude], [DROPOFF.longitude, DROPOFF.latitude]]);
    expect(map.routeRequests).toBe(0);
  });

  it('without a trail, draws the planned route as before', async () => {
    await renderScreen(() => (
      <TrackingMap
        pickupLat={PICKUP.latitude} pickupLng={PICKUP.longitude}
        dropoffLat={DROPOFF.latitude} dropoffLng={DROPOFF.longitude}
        rideStatus="completed" trail={null}
      />
    ));
    await fire('style.load');
    await fire('load');
    await waitFor(() => expect(drawn()).toContainEqual([-82.37, 23.14]));
    expect(map.routeRequests).toBe(1);
  });
});
