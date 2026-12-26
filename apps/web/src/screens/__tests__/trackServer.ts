// A ride of /track/[id] on the fake backend, for its screen tests.

import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

export const RIDER_ID = '11111111-1111-4111-8111-111111111111';
export const DRIVER_PROFILE_ID = '22222222-2222-4222-8222-222222222222';
export const DRIVER_USER_ID = '55555555-5555-4555-8555-555555555555';
export const RIDE_ID = '33333333-3333-4333-8333-333333333333';
export const TOKEN = 'a1b2c3d4e5f6a1b2c3d4e5f6';

export const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
export const DROPOFF = { latitude: 23.1437, longitude: -82.3816 };

export function trackedRide(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: RIDE_ID,
    customer_id: RIDER_ID,
    driver_id: DRIVER_PROFILE_ID,
    status: 'driver_en_route',
    service_type: 'moto_standard',
    ride_mode: 'passenger',
    payment_method: 'cash',
    pickup_address: 'Capitolio, Centro Habana',
    dropoff_address: 'Hotel Nacional, Vedado',
    pickup_lat: PICKUP.latitude,
    pickup_lng: PICKUP.longitude,
    dropoff_lat: DROPOFF.latitude,
    dropoff_lng: DROPOFF.longitude,
    estimated_fare_cup: 1250,
    estimated_fare_trc: 1250,
    discount_amount_cup: 0,
    estimated_distance_m: 2600,
    estimated_duration_s: 1380,
    surge_multiplier: 1,
    created_at: new Date().toISOString(),
    canceled_at: null,
    share_token: TOKEN,
    is_scheduled: false,
    scheduled_at: null,
    ...extra,
  };
}

export interface TrackServer {
  backend: FakeSupabase;
  /** The row the server has now: change it to move the ride. */
  ride: Record<string, unknown>;
  /** Where the driver is, or null while there is no position. */
  driverAt: { latitude: number; longitude: number } | null;
  posts: (path: string) => unknown[];
}

/** Signed in as the rider, with `extra` on the ride. The rest answers empty, as a new account's. */
export async function serveRide(extra: Record<string, unknown> = {}): Promise<TrackServer> {
  const backend = installFakeSupabase();
  const server: TrackServer = {
    backend,
    ride: trackedRide(extra),
    driverAt: null,
    posts: (path) => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith(path)).map((r) => r.body),
  };
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method === 'PATCH') server.ride = { ...server.ride, ...(req.body as object) };
    return restRowsResponse(req, [server.ride]);
  });
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () =>
    json([{ user_id: DRIVER_USER_ID, rating_avg: 4.8, total_rides_completed: 10, vehicle_plate: 'P987654' }]));
  backend.onPath('/rest/v1/rpc/get_ride_party_profiles', () => json({ driver_name: 'Carlos Pérez', driver_avatar_url: null, driver_rating: 4.8 }));
  backend.onPath('/rest/v1/rpc/get_driver_position', () => json(server.driverAt
    ? [{ ...server.driverAt, heading: 0, speed: 5, age_s: 1, recorded_at: new Date().toISOString() }]
    : []));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
  return server;
}
