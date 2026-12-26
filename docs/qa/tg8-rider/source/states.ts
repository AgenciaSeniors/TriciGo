// One ride through Havana, and what the rider's phone knows of it in each state.
import type { GeoPoint } from '@tricigo/utils';
import type { Scene } from './stand-ins/scene';
import routes from './route.json';

export type State = 'ask' | 'pick' | 'search' | 'accepted' | 'way' | 'arrived' | 'trip' | 'destination' | 'detail';

/** The prices of the sheet: the shape of the server's rows, with numbers of its own. */
export const SERVICES = [
  ['triciclo_basico', 'Triciclo', 300, 330, 1250, 4], ['moto_standard', 'Moto', 250, 270, 900, 1], ['auto_standard', 'Auto', 500, 480, 1900, 4],
].map(([slug, name_es, base_fare_cup, per_km_rate_cup, min_fare_cup, max_passengers], i) => ({
  id: `22222222-2222-4222-8222-22222222222${i}`, slug, name_es, is_active: true, base_fare_cup, per_km_rate_cup, per_minute_rate_cup: 12, min_fare_cup, max_passengers,
}));

const point = ([longitude, latitude]: number[]): GeoPoint => ({ latitude: latitude!, longitude: longitude! });
const TRIP = routes.trip.map(point);
const APPROACH = routes.approach.map(point);
const PICKUP = TRIP[0]!;
const DROPOFF = TRIP.at(-1)!;
export const SELF: [number, number] = [PICKUP.longitude, PICKUP.latitude];
export const STOPS: unknown[] = [];
/** The stops a rider adds while booking, on the way. */
export const BOOKING_STOPS = [
  { address: 'Galiano y Zanja', location: TRIP[16]! }, { address: 'San Lázaro y Belascoaín', location: TRIP[32]! }, { address: '23 y Malecón', location: TRIP[44]! },
];

/** What the driver's phone sent during the trip. */
export const TRAIL = TRIP.map((p, i) => ({ id: `e${i}`, ...p, recorded_at: new Date(Date.parse('2026-12-23T15:05:00Z') + i * 15_000).toISOString() }));

/** The vehicles around the pickup, as the server answers them. */
export const NEARBY = routes.nearby.map(([longitude, latitude, heading, vehicle_type], i) => ({
  driver_profile_id: `near-${i}`, longitude, latitude, heading, vehicle_type,
}));

const heading = (a: GeoPoint, b: GeoPoint) => {
  const x = (b.longitude - a.longitude) * Math.cos((a.latitude * Math.PI) / 180);
  const y = b.latitude - a.latitude;
  return (Math.atan2(x, y) * 180) / Math.PI;
};
const metres = (a: GeoPoint, b: GeoPoint) =>
  Math.hypot((b.longitude - a.longitude) * Math.cos((a.latitude * Math.PI) / 180), b.latitude - a.latitude) * 111_195;

/** A place at this share of the line, looking along it. */
function along(line: GeoPoint[], share: number) {
  const total = line.slice(1).reduce((sum, p, i) => sum + metres(line[i]!, p), 0);
  let left = total * share;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const length = metres(a, b);
    if (left <= length || i === line.length - 1) {
      const k = length > 0 ? Math.min(1, left / length) : 0;
      const at = { latitude: a.latitude + (b.latitude - a.latitude) * k, longitude: a.longitude + (b.longitude - a.longitude) * k };
      return { driver: { ...at, heading: (heading(a, b) + 360) % 360 }, rest: [at, ...line.slice(i)] };
    }
    left -= length;
  }
  return { driver: { ...line.at(-1)!, heading: 0 }, rest: [line.at(-1)!] };
}

const STATUS: Record<State, string> = {
  ask: 'searching',
  pick: 'searching', search: 'searching', accepted: 'accepted', way: 'driver_en_route', arrived: 'arrived_at_pickup',
  trip: 'in_progress', destination: 'arrived_at_destination', detail: 'completed',
};

export function rideOf(state: State) {
  const at = '2026-12-23T15:00:00Z';
  const status = STATUS[state];
  const after = (...states: string[]) => (states.includes(status) ? at : null);
  return {
    id: '44444444-4444-4444-8444-444444444444', customer_id: '11111111-1111-4111-8111-111111111111',
    driver_id: status === 'searching' ? null : '55555555-5555-4555-8555-555555555555', service_type: 'triciclo_basico', status,
    payment_method: 'cash', ride_mode: 'passenger', pickup_location: PICKUP, pickup_address: 'Prado e/ Dragones y San José',
    dropoff_location: DROPOFF, dropoff_address: 'Hotel Nacional, Calle 21 y O', estimated_fare_cup: 1850, estimated_fare_trc: 1850,
    discount_amount_cup: 0, estimated_distance_m: 3400, estimated_duration_s: 960, final_fare_cup: status === 'completed' ? 1850 : null,
    scheduled_at: null, is_scheduled: false, created_at: at, accepted_at: status === 'searching' ? null : at,
    driver_arrived_at: after('arrived_at_pickup', 'in_progress', 'arrived_at_destination', 'completed'),
    // The detail reads the row of the server, with the places as numbers.
    pickup_lat: PICKUP.latitude, pickup_lng: PICKUP.longitude, dropoff_lat: DROPOFF.latitude, dropoff_lng: DROPOFF.longitude,
    pickup_at: after('in_progress', 'arrived_at_destination', 'completed'), completed_at: after('completed'), canceled_at: null, share_token: null,
  };
}

export function sceneOf(state: State): Scene {
  const base = { trip: TRIP, approach: null, rest: null, eta: 0, km: 0 };
  switch (state) {
    case 'accepted': { const { driver, rest } = along(APPROACH, 0.05); return { ...base, driver, approach: rest, eta: 4, km: 1 }; }
    case 'way': { const { driver, rest } = along(APPROACH, 0.5); return { ...base, driver, approach: rest, eta: 2, km: 0.5 }; }
    case 'arrived': return { ...base, driver: along(APPROACH, 0.99).driver };
    case 'trip': { const { driver, rest } = along(TRIP, 0.42); return { ...base, driver, rest, eta: 8, km: 2.1 }; }
    case 'destination': return { ...base, driver: along(TRIP, 0.995).driver };
    default: return { ...base, driver: null };
  }
}
