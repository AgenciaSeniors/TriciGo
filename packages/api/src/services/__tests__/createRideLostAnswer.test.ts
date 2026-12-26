// TG-117: a delivery must never exist without its package details.
//
// dispatch_ride does not offer a delivery until its delivery_details row exists
// (00512). createRide used to write the ride and the details in two requests:
// when the answer to the first one was lost (bad network, the app closed), the
// second was never sent, and the delivery searched forever with no offer.
//
// The double below plays the server: it keeps what each request commits and,
// for the requests the test chooses, loses the answer on the way back, the way
// postgrest-js reports a failed fetch (status 0, no data). Like the database, it
// adds a stop's surcharge to the ride when the stop is inserted
// (trg_recalc_fare_on_waypoint_change) and offers a delivery when its details
// land (trg_dispatch_on_delivery_details), keeping what the offer carried. The
// real ride.service and delivery.service run against it.
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;

const server = {
  rides: new Map<string, Row>(),
  rate: null as number | null,
  snapshots: [] as Row[],
  details: new Map<string, Row>(),
  stops: new Map<string, Row[]>(),
  /** What each delivery's offer carried when it went out. */
  offers: new Map<string, { fare: number; stops: number }>(),
  /** create_ride_with_delivery (00733) is deployed. */
  hasAtomicFunction: true,
  /** create_ride_with_stops (00773) is deployed. */
  hasStopsFunction: true,
  hasGuestColumn: true,
  hasRedispatchColumn: true,
  /** Requests whose answer is lost after the server committed them. */
  loseAnswerOf: new Set<string>(),
  /** Requests that arrive twice: the first copy is saved, and the app hears the answer to the second. */
  secondCopy: new Map<string, Row>(),
  /** Requests the server answers with this error, saving nothing. */
  refuseWith: new Map<string, Row>(),
  refusalStatus: 400,
  /** Requests the network refuses before the server saves anything. */
  refuse: new Set<string>(),
  requests: [] as string[],
  /** rides has the 00578 note columns. */
  hasNotesColumn: true,
  /** Runs before the server answers a request (the rider edits the draft meanwhile). */
  beforeAnswer: null as ((request: string) => void) | null,
  /** The promotion of the rider's sign-up code: the server puts it on a ride that carries none (00665). */
  signupPromo: null as string | null,
};

const LOST = { data: null, error: { code: '', message: 'TypeError: Network request failed', details: '', hint: '' }, status: 0 };

function answer(request: string, data: Row | Row[]) {
  const second = server.secondCopy.get(request);
  if (second) return { data: null, error: second, status: 409 };
  return server.loseAnswerOf.has(request) ? LOST : { data, error: null, status: 201 };
}

function insertRide(row: Row): Row {
  const ride = { ...row, exchange_rate_usd_cup: server.rate, id: row.id ?? crypto.randomUUID(), status: 'searching', dispatch_round: 0, promo_code_id: row.promo_code_id ?? server.signupPromo };
  server.rides.set(ride.id as string, ride);
  return ride;
}

const STOP_SURCHARGE_CUP = 500;

function insertStops(rideId: string, rows: Row[]) {
  const ride = server.rides.get(rideId);
  if (!ride) return;
  server.stops.set(rideId, [...(server.stops.get(rideId) ?? []), ...rows]);
  ride.estimated_fare_cup = (ride.estimated_fare_cup as number) + STOP_SURCHARGE_CUP * rows.length;
}

function insertDetails(row: Row): Row | null {
  const ride = server.rides.get(row.ride_id as string);
  if (!ride) return null;
  const details = { ...row, id: crypto.randomUUID() };
  server.details.set(row.ride_id as string, details);
  // The details dispatch the delivery: the offer carries the fare and stops of this moment.
  server.offers.set(ride.id as string, {
    fare: ride.estimated_fare_cup as number,
    stops: (server.stops.get(ride.id as string) ?? []).length,
  });
  return details;
}

const fakeSupabase = {
  auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) },
  from(table: string) {
    return {
      select(columns: string) {
        const filters: Row = {};
        const query = {
          eq(field: string, value: unknown) {
            filters[field] = value;
            return query;
          },
          async maybeSingle() {
            server.requests.push('read:' + table);
            if (columns.includes('requester_rides_along') && !server.hasGuestColumn) {
              return { data: null, error: { code: '42703', message: 'column rides.requester_rides_along does not exist' } };
            }
            if (columns.includes('driver_redispatch_at') && !server.hasRedispatchColumn) {
              return { data: null, error: { code: '42703', message: 'column rides.driver_redispatch_at does not exist' } };
            }
            if (server.loseAnswerOf.has('read:' + table)) return LOST;
            const row = server.rides.get(filters.id as string);
            return { data: row && (!filters.customer_id || row.customer_id === filters.customer_id) ? row : null, error: null };
          },
        };
        return query;
      },
      insert(row: Row | Row[]) {
        if (table === 'ride_pricing_snapshots') { server.snapshots.push(row as Row); return Promise.resolve({ data: null, error: null }); }
        if (table === 'ride_waypoints') {
          const rows = row as Row[];
          server.requests.push('insert:ride_waypoints');
          const rideId = rows[0]!.ride_id as string;
          if (rows.some((row) => row.id && server.stops.get(rideId)?.some((stop) => stop.id === row.id))) {
            return Promise.resolve({ data: null, error: { code: '23505', message: 'violates "ride_waypoints_pkey"' } });
          }
          insertStops(rideId, rows);
          return Promise.resolve(answer('insert:ride_waypoints', {}));
        }
        return {
          select() {
            return {
              async single() {
                const request = `insert:${table}`;
                server.requests.push(request);
                if (table === 'rides') {
                  server.beforeAnswer?.(request);
                  if (server.refuse.has(request)) return LOST;
                  if (server.refuseWith.has(request)) return { data: null, error: server.refuseWith.get(request), status: server.refusalStatus };
                  const candidate = row as Row;
                  if (!server.hasNotesColumn && ('pickup_notes' in candidate || 'dropoff_notes' in candidate)) {
                    return { data: null, error: { code: 'PGRST204', message: "Could not find the 'pickup_notes' column of 'rides' in the schema cache" } };
                  }
                  if (candidate.id && server.rides.has(candidate.id as string)) {
                    return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "rides_pkey"' } };
                  }
                  if ([...server.rides.values()].some((ride) => ride.customer_id === candidate.customer_id
                    && ride.requester_rides_along === false && candidate.requester_rides_along === false)) {
                    return { data: null, error: { code: '23505', message: 'violates "rides_one_active_per_customer_slot"' } };
                  }
                  return answer(request, insertRide(candidate));
                }
                if (table === 'delivery_details') {
                  const details = insertDetails(row as Row);
                  if (!details) return { data: null, error: { code: '23503', message: 'violates foreign key constraint' }, status: 409 };
                  return answer(request, details);
                }
                throw new Error(`unexpected insert into ${table}`);
              },
            };
          },
        };
      },
    };
  },
  async rpc(name: string, args: Row) {
    const request = `rpc:${name}`;
    server.requests.push(request);
    if (name === 'create_ride_with_delivery' || name === 'create_ride_with_stops') server.beforeAnswer?.(request);
    if (name === 'create_ride_with_delivery') {
      if (!server.hasAtomicFunction) {
        return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.create_ride_with_delivery' }, status: 404 };
      }
      if (server.refuse.has(request)) return LOST;
      // The ride's primary key (a caller id is a column of rides, 00733).
      const candidate = args.p_ride as Row;
      if (candidate.id && server.rides.has(candidate.id as string)) {
        return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "rides_pkey"' } };
      }
      // One transaction: the ride, its stops and its details, or nothing. The
      // stops go in before the details, as in 00733.
      const ride = insertRide(candidate);
      const stops = (args.p_waypoints as Row[] | undefined) ?? [];
      if (stops.length > 0) insertStops(ride.id as string, stops.map((s) => ({ ...s, ride_id: ride.id })));
      insertDetails({ ...(args.p_delivery as Row), ride_id: ride.id });
      return answer(request, ride);
    }
    if (name === 'create_ride_with_stops') {
      if (!server.hasStopsFunction) {
        return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.create_ride_with_stops' }, status: 404 };
      }
      if (server.refuse.has(request)) return LOST;
      const candidate = args.p_ride as Row;
      if (candidate.id && server.rides.has(candidate.id as string)) {
        return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "rides_pkey"' } };
      }
      if ([...server.rides.values()].some((ride) => ride.customer_id === candidate.customer_id
        && ride.requester_rides_along === false && candidate.requester_rides_along === false)) {
        return { data: null, error: { code: '23505', message: 'violates "rides_one_active_per_customer_slot"' } };
      }
      // One transaction (00773): the ride and its stops, or nothing.
      const ride = insertRide(candidate);
      insertStops(ride.id as string, (args.p_waypoints as Row[]).map((s) => ({ ...s, ride_id: ride.id })));
      return answer(request, ride);
    }
    if (name === 'get_ride_waypoints_with_coords') {
      return answer(request, server.stops.get(args.p_ride_id as string) ?? []);
    }
    if (name === 'cancel_ride') {
      const ride = server.rides.get(args.p_ride_id as string);
      if (ride) ride.status = 'canceled';
      return answer(request, { success: true });
    }
    throw new Error(`unexpected rpc ${name}`);
  },
};

vi.mock('../../client', () => ({ getSupabaseClient: () => fakeSupabase }));
vi.mock('../exchange-rate.service', () => ({ exchangeRateService: { getUsdCupRate: vi.fn().mockResolvedValue(300) } }));
vi.mock('../corporate.service', () => ({ corporateService: { validateCorporateRide: vi.fn().mockResolvedValue({ valid: true }) } }));
vi.mock('../notification.service', () => ({ notificationService: { notifyUser: vi.fn(), sendToMultipleUsers: vi.fn() } }));

import { rideService } from '../ride.service';
import { resetRideProjectionSchemaCache } from '../_ride-projection';

const DELIVERY = {
  service_type: 'moto_standard' as const,
  payment_method: 'cash' as const,
  pickup_latitude: 23.1352,
  pickup_longitude: -82.3599,
  pickup_address: 'Capitolio',
  dropoff_latitude: 23.1375,
  dropoff_longitude: -82.3964,
  dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 2000,
  ride_mode: 'cargo' as const,
  delivery_details: {
    package_description: 'Sobre',
    recipient_name: 'Ana',
    recipient_phone: '+5355551234',
    client_accompanies: false,
  },
};

/** The deliveries the server holds that dispatch_ride would never offer. */
function deliveriesWithoutDetails(): string[] {
  return [...server.rides.values()]
    .filter((r) => r.ride_mode === 'cargo' && r.status === 'searching' && !server.details.has(r.id as string))
    .map((r) => r.id as string);
}

beforeEach(() => {
  server.rides.clear();
  server.rate = null;
  server.snapshots = [];
  server.details.clear();
  server.stops.clear();
  server.offers.clear();
  server.loseAnswerOf.clear();
  server.secondCopy.clear();
  server.refuseWith.clear();
  server.refusalStatus = 400;
  server.refuse.clear();
  server.requests = [];
  server.hasAtomicFunction = true;
  server.hasStopsFunction = true;
  server.hasRedispatchColumn = true;
  server.hasNotesColumn = true;
  server.beforeAnswer = null;
  server.signupPromo = null;
  resetRideProjectionSchemaCache();
});

describe('the booking choice is returned only after a definitive rejection (TG-355)', () => {
  const { delivery_details: _details, ...base } = DELIVERY;
  const params = { ...base, ride_mode: 'passenger' as const };

  it.each<[string, number]>([['P0001', 400], ['XX000', 500]])('tells the caller when a write was refused (%s) and no earlier copy exists', async (code, status) => {
    const onSend = vi.fn();
    const onRejected = vi.fn();
    server.refusalStatus = status;
    server.refuseWith.set('insert:rides', { code, message: 'city_not_active' });
    await expect(rideService.createRide(params, { onSend, onRejected })).rejects.toThrow('city_not_active');
    expect(onSend).toHaveBeenCalled();
    expect(onRejected).toHaveBeenCalledTimes(1);
    expect(server.rides.size).toBe(0);
  });

  it.each([false, true])('a lost answer never returns the choice, saved on the server: %s', async (saved) => {
    const onRejected = vi.fn();
    (saved ? server.loseAnswerOf : server.refuse).add('insert:rides');
    await expect(rideService.createRide(params, { onRejected })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(onRejected).not.toHaveBeenCalled();
    expect(server.rides.size).toBe(saved ? 1 : 0);
  });

  it('a refusal of the second copy that recovers its ride never returns the choice', async () => {
    const onRejected = vi.fn();
    server.secondCopy.set('insert:rides', { code: 'P0001', message: 'ride_rate_limited' });
    const ride = await rideService.createRide(params, { onRejected });
    expect(server.rides.has(ride.id)).toBe(true);
    expect(onRejected).not.toHaveBeenCalled();
  });

  it('a refusal whose earlier copy cannot be read is still uncertain', async () => {
    const onRejected = vi.fn();
    server.refuseWith.set('insert:rides', { code: 'P0001', message: 'ride_rate_limited' });
    server.loseAnswerOf.add('read:rides');
    await expect(rideService.createRide(params, { onRejected })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(onRejected).not.toHaveBeenCalled();
  });

  it('a recovered request still tells the caller which booking consumed its choice', async () => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(rideService.createRide(params, { recoverResponse: true })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    const id = [...server.rides.keys()][0]!;
    server.loseAnswerOf.clear();
    const onSend = vi.fn();
    const ride = await rideService.createRide(params, { recoverResponse: true, onSend });
    expect(ride.id).toBe(id);
    expect(onSend).toHaveBeenCalledExactlyOnceWith(id);
    expect(server.rides.size).toBe(1);
  });

  it('recovering a different earlier pickup never credits it with the new pickup choice', async () => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(rideService.createRide(params, { recoverResponse: true })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    server.loseAnswerOf.clear();
    const onSend = vi.fn();
    await expect(rideService.createRide({ ...params, pickup_latitude: 23.14 }, { recoverResponse: true, onSend }))
      .rejects.toMatchObject({ code: 'CUSTOMER_HAS_ACTIVE_RIDE' });
    expect(onSend).not.toHaveBeenCalled();
    expect(server.rides.size).toBe(1);
  });

  it.each<[string, number]>([['57014', 400], ['PGRST003', 503], ['', 503], ['', 500]])('unavailability (%s, HTTP %s) does not return the choice', async (code, status) => {
    const onRejected = vi.fn();
    server.refusalStatus = status;
    server.refuseWith.set('insert:rides', { code, message: 'unavailable' });
    await expect(rideService.createRide(params, { onRejected })).rejects.toThrow();
    expect(onRejected).not.toHaveBeenCalled();
  });
});

describe('createRide for a delivery when an answer is lost (TG-117)', () => {
  it('a lost answer never leaves a delivery without its package details', async () => {
    // Every answer from the server is lost: the first request is the one that matters.
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('rpc:create_ride_with_delivery');

    await expect(rideService.createRide(DELIVERY)).rejects.toThrow();

    // The rider sees an error, but what the server holds is a whole delivery
    // (the app finds it as the active ride), never a ride without details.
    expect(deliveriesWithoutDetails()).toEqual([]);
    expect(server.rides.size).toBe(1);
    expect(server.details.size).toBe(1);
  });

  it('control: with the two-request path a lost first answer leaves the delivery without details', async () => {
    // Without 00733 the old path runs. This is the bug the function removes, and
    // it shows the double can see it: the test above is not passing by accident.
    server.hasAtomicFunction = false;
    server.loseAnswerOf.add('insert:rides');

    await expect(rideService.createRide(DELIVERY)).rejects.toThrow();

    expect(deliveriesWithoutDetails()).toHaveLength(1);
  });

  it('a delivery with a stop is offered with the stop and its surcharge (cross-review R1)', async () => {
    // The rider saw 2500 CUP: 2000 for the trip and 500 for the stop, which the
    // server adds when the stop is inserted (00633).
    const ride = await rideService.createRide({
      ...DELIVERY,
      estimated_fare_cup: 2500,
      stops_surcharge_cup: 500,
      waypoints: [{ sort_order: 0, latitude: 23.136, longitude: -82.37, address: 'Parada 0' }],
    });

    expect(server.offers.get(ride.id)).toEqual({ fare: 2500, stops: 1 });
    expect(server.requests).toEqual(['rpc:create_ride_with_delivery']);
  });

  it('a lost answer leaves a delivery with its stops, its details and its full price', async () => {
    server.loseAnswerOf.add('rpc:create_ride_with_delivery');
    server.loseAnswerOf.add('insert:rides');

    await expect(rideService.createRide({
      ...DELIVERY,
      estimated_fare_cup: 2500,
      stops_surcharge_cup: 500,
      waypoints: [{ sort_order: 0, latitude: 23.136, longitude: -82.37, address: 'Parada 0' }],
    })).rejects.toThrow();

    const [rideId] = [...server.rides.keys()];
    expect(server.offers.get(rideId!)).toEqual({ fare: 2500, stops: 1 });
  });

  it('with the answers delivered, one request creates the ride and its details', async () => {
    const ride = await rideService.createRide(DELIVERY);

    expect(server.requests).toEqual(['rpc:create_ride_with_delivery']);
    expect(server.rides.has(ride.id)).toBe(true);
    expect(server.details.get(ride.id)).toEqual(expect.objectContaining({
      recipient_name: 'Ana',
      recipient_phone: '+5355551234',
      package_description: 'Sobre',
    }));
  });
});

describe('guest booking and narrowly scoped recovery', () => {
  it('recovers the exact guest ride when its insert commits but the answer is lost', async () => {
    const { delivery_details: _details, ...base } = DELIVERY;
    server.hasGuestColumn = true;
    server.loseAnswerOf.add('insert:rides');
    const guest = await rideService.createRide({
      ...base, ride_mode: 'passenger', requester_rides_along: false,
      passenger_name: '  Mara   Prueba ', passenger_phone: '5 000 0100',
    });
    expect(guest.requester_rides_along).toBe(false);
    expect(guest).not.toHaveProperty('passenger_phone');
    expect(server.rides.get(guest.id)).toMatchObject({ passenger_name: 'Mara Prueba', passenger_phone: '+5350000100' });
    expect(server.requests.filter((request) => request === 'insert:rides')).toHaveLength(1);
    expect(server.requests).toContain('read:rides');
  });

  it.each([false, true])('without 00773, recovers booking stops and fare after a lost insert and read (also lose stop reply: %s)', async (loseStopReply) => {
    server.hasStopsFunction = false;
    const { delivery_details: _details, ...base } = DELIVERY;
    const booking = {
      ...base, ride_mode: 'passenger' as const, requester_rides_along: false,
      passenger_name: 'Mara Prueba', passenger_phone: '+5350000100',
      estimated_fare_cup: 2500, stops_surcharge_cup: 500,
      waypoints: [{ sort_order: 0, latitude: 23.137, longitude: -82.37, address: 'Parada' }],
    };
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(rideService.createRide(booking)).rejects.toThrow();
    server.loseAnswerOf.clear();

    // The stop also commits before a lost response. Fail the confirmation read
    // so the next attempt must reconcile the exact same waypoint ID.
    if (loseStopReply) {
      server.loseAnswerOf.add('insert:ride_waypoints');
      server.loseAnswerOf.add('rpc:get_ride_waypoints_with_coords');
      await expect(rideService.createRide(booking)).rejects.toThrow();
      server.loseAnswerOf.clear();
    }
    const recovered = await rideService.createRide(booking);
    expect(server.rides.size).toBe(1);
    expect(server.stops.get(recovered.id)).toHaveLength(1);
    expect(recovered.estimated_fare_cup).toBe(2500);
    expect(server.rides.get(recovered.id)?.estimated_fare_cup).toBe(2500);
    await expect(rideService.createRide(booking)).rejects.toMatchObject({ code: 'CUSTOMER_HAS_ACTIVE_RIDE' });
    expect(server.rides.size).toBe(1);
    expect(server.stops.get(recovered.id)).toHaveLength(1);
  });

  it('reads a guest ride in a deployment without the redispatch column', async () => {
    server.hasRedispatchColumn = false;
    const row = insertRide({ id: 'legacy-redispatch', customer_id: 'user-1', requester_rides_along: false });
    expect(await rideService.getRideById(row.id as string, 'user-1')).toMatchObject({
      id: row.id, requester_rides_along: false,
    });
    expect(server.requests.filter((request) => request === 'read:rides')).toHaveLength(2);
    // The apps read the ride every few seconds: the missing column is remembered, one request each.
    await rideService.getRideById(row.id as string, 'user-1');
    expect(server.requests.filter((request) => request === 'read:rides')).toHaveLength(3);
  });

  it('reads the old projection when 00769 has not been applied', async () => {
    server.hasGuestColumn = false;
    const row = insertRide({ id: 'old-ride', customer_id: 'user-1' });
    try {
      expect(await rideService.getRideById(row.id as string, 'user-1')).toMatchObject({ id: row.id });
      expect(server.requests.filter((request) => request === 'read:rides')).toHaveLength(2);
    } finally {
      server.hasGuestColumn = true;
    }
  });
});

// Cross-review of PR #1502, B1: the stops lived in this process's memory between the two
// requests, so a lost answer could leave a ride searching without its stop (2000 CUP of a
// 2500 CUP quote), and an app that restarted followed that half booking. With 00773 the ride
// and its stops are one call: what the server holds is whole whatever answer is lost.
describe('a ride with stops when an answer is lost (00773, TG-10 cross-review B1)', () => {
  const { delivery_details: _details, ...base } = DELIVERY;
  const GUEST_WITH_STOP = {
    ...base, ride_mode: 'passenger' as const, requester_rides_along: false,
    passenger_name: 'Mara Prueba', passenger_phone: '+5350000100',
    estimated_fare_cup: 2500, stops_surcharge_cup: 500,
    waypoints: [{ sort_order: 0, latitude: 23.137, longitude: -82.37, address: 'Parada' }],
  };

  // createRide remembers an interrupted booking for this process: each test starts a new one.
  let svc: typeof rideService;
  beforeEach(async () => {
    vi.resetModules();
    ({ rideService: svc } = await import('../ride.service'));
  });

  /** What any reader of the server sees: the app's active ride after a restart included. */
  function heldRides() {
    return [...server.rides.values()].map((ride) => ({
      fare: ride.estimated_fare_cup,
      stops: (server.stops.get(ride.id as string) ?? []).length,
    }));
  }

  it('one request creates the ride with its stop, at the quoted price', async () => {
    const ride = await svc.createRide(GUEST_WITH_STOP);

    expect(server.requests.filter((r) => r.startsWith('insert:') || r.startsWith('rpc:create'))).toEqual(['rpc:create_ride_with_stops']);
    expect(ride.estimated_fare_cup).toBe(2500);
    expect(heldRides()).toEqual([{ fare: 2500, stops: 1 }]);
  });

  it('losing the answer and the next read leaves a whole booking, and the retry recovers it', async () => {
    // The answer to whichever request creates the ride is lost, and so is the next read.
    server.loseAnswerOf.add('rpc:create_ride_with_stops');
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(GUEST_WITH_STOP)).rejects.toThrow();

    // Before any retry: the server holds the ride with its stop and its full fare.
    expect(heldRides()).toEqual([{ fare: 2500, stops: 1 }]);

    server.loseAnswerOf.clear();
    const recovered = await svc.createRide(GUEST_WITH_STOP);
    expect(recovered.estimated_fare_cup).toBe(2500);
    expect(heldRides()).toEqual([{ fare: 2500, stops: 1 }]);
    expect(server.stops.get(recovered.id)).toHaveLength(1);
  });

  it('control: on the two-request path the same losses leave the ride without its stop', async () => {
    // Without 00773: the bug the function removes, so the tests above do not pass by accident.
    server.hasStopsFunction = false;
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(GUEST_WITH_STOP)).rejects.toThrow();

    expect(heldRides()).toEqual([{ fare: 2000, stops: 0 }]);
  });

  it('after the app restarts (no memory of the booking) the server still holds one whole booking', async () => {
    // The answer to whichever request creates the ride is lost, and so is the next read.
    server.loseAnswerOf.add('rpc:create_ride_with_stops');
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(GUEST_WITH_STOP)).rejects.toThrow();
    server.loseAnswerOf.clear();

    // A new process: createRide's memory of the interrupted booking is gone.
    vi.resetModules();
    const { rideService: restarted } = await import('../ride.service');
    await expect(restarted.createRide(GUEST_WITH_STOP)).rejects.toMatchObject({ code: 'CUSTOMER_HAS_ACTIVE_RIDE' });

    expect(heldRides()).toEqual([{ fare: 2500, stops: 1 }]);
    const [rideId] = [...server.rides.keys()];
    expect(await restarted.getRideById(rideId!, 'user-1')).toMatchObject({ estimated_fare_cup: 2500 });
  });
});

// Cross-review of PR #1502 v4, B1: the interrupted request was found by account and slot
// alone, so after a request refused before anything was saved, the next confirmation took the
// earlier draft's place: the rider confirmed a new destination and the ride went to the old one.
describe('a draft changed after an interrupted request (TG-10 review v4, B1)', () => {
  const { delivery_details: _details, ...base } = DELIVERY;
  const GUEST = {
    ...base, ride_mode: 'passenger' as const, requester_rides_along: false,
    passenger_name: 'Mara Prueba', passenger_phone: '+5350000100',
    dropoff_address: 'Old destination', dropoff_longitude: -82.3964,
  };
  const NEW_DESTINATION = { dropoff_address: 'New destination', dropoff_longitude: -82.42 };
  const STOP = {
    estimated_fare_cup: 2500, stops_surcharge_cup: 500,
    waypoints: [{ sort_order: 0, latitude: 23.137, longitude: -82.37, address: 'Parada' }],
  };

  let svc: typeof rideService;
  beforeEach(async () => {
    vi.resetModules();
    ({ rideService: svc } = await import('../ride.service'));
  });

  function heldDestinations() {
    return [...server.rides.values()].map((ride) => ({ to: ride.dropoff_address, stops: (server.stops.get(ride.id as string) ?? []).length }));
  }

  it.each([
    ['without stops', {}, 'insert:rides', 0],
    ['with a stop', STOP, 'rpc:create_ride_with_stops', 1],
  ] as const)('a request refused before anything is saved, then a new destination: the ride goes there (%s)', async (_case, extra, request, stops) => {
    server.refuse.add(request);
    await expect(svc.createRide({ ...GUEST, ...extra })).rejects.toThrow();
    expect(server.rides.size).toBe(0);
    server.refuse.clear();

    const ride = await svc.createRide({ ...GUEST, ...extra, ...NEW_DESTINATION });
    expect(ride.dropoff_address).toBe('New destination');
    expect(heldDestinations()).toEqual([{ to: 'New destination', stops }]);
  });

  it('the same confirmation after a refused request books it once, as confirmed', async () => {
    server.refuse.add('insert:rides');
    await expect(svc.createRide(GUEST)).rejects.toThrow();
    server.refuse.clear();

    const ride = await svc.createRide(GUEST);
    expect(ride.dropoff_address).toBe('Old destination');
    expect(heldDestinations()).toEqual([{ to: 'Old destination', stops: 0 }]);
  });

  it('an earlier request that was saved: a new destination is told a ride is active, never booked as the old ride', async () => {
    server.loseAnswerOf.add('rpc:create_ride_with_stops');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide({ ...GUEST, ...STOP })).rejects.toThrow();
    server.loseAnswerOf.clear();

    await expect(svc.createRide({ ...GUEST, ...STOP, ...NEW_DESTINATION })).rejects.toMatchObject({ code: 'CUSTOMER_HAS_ACTIVE_RIDE' });
    // The earlier booking stays whole, and nothing went to the new destination behind the rider's back.
    expect(heldDestinations()).toEqual([{ to: 'Old destination', stops: 1 }]);
  });
});


describe('TG-167 recovered booking rate is immutable', () => {
  it.each([970, null])('preserves stored %s after transport recovery and a later rate change', async (rate) => {
    vi.resetModules();
    const { rideService: service } = await import('../ride.service');
    const { exchangeRateService } = await import('../exchange-rate.service');
    vi.mocked(exchangeRateService.getUsdCupRate).mockClear();
    server.rate = rate;
    server.loseAnswerOf.add('rpc:create_ride_with_stops');
    server.loseAnswerOf.add('read:rides');
    const booking = { ...DELIVERY, ride_mode: 'passenger' as const, delivery_details: undefined,
      estimated_fare_cup: 2500, stops_surcharge_cup: 500,
      base_fare_cup: 1000, per_km_rate_cup: 200, per_minute_rate_cup: 10,
      waypoints: [{ sort_order: 0, latitude: 23.137, longitude: -82.37, address: 'Parada' }] };
    await expect(service.createRide(booking, { recoverResponse: true })).rejects.toThrow();
    server.rate = 800;
    server.loseAnswerOf.clear();
    const recovered = await service.createRide(booking, { recoverResponse: true });
    expect(server.rides.size).toBe(1);
    expect(server.stops.get(recovered.id)).toHaveLength(1);
    expect(recovered).toMatchObject({ exchange_rate_usd_cup: rate, estimated_fare_cup: 2500 });
    expect(server.snapshots).toHaveLength(1);
    expect(server.snapshots[0]).toMatchObject({ exchange_rate_usd_cup: rate });
    expect(exchangeRateService.getUsdCupRate).not.toHaveBeenCalled();
  });
});

// Cross-review of PR #1434 (pr1434-tg90-v5), B3: a scheduled ride was never recoverable.
// getActiveRide skips scheduled rides and the one-active-ride index (00739) lets a rider keep
// several, so when the INSERT committed but its answer was lost, the next tap on "Confirmar"
// booked a second ride for the same time.
describe('a scheduled ride when the answer is lost (TG-90 B3)', () => {
  const { delivery_details: _details, ...base } = DELIVERY;
  const AT = '2027-01-10T15:00:00.000Z';
  const SCHEDULED = { ...base, ride_mode: 'passenger' as const, scheduled_at: AT };

  let svc: typeof rideService;
  beforeEach(async () => {
    vi.resetModules();
    ({ rideService: svc } = await import('../ride.service'));
  });

  const scheduledRides = () => [...server.rides.values()].filter((r) => r.scheduled_at);

  it('the retry of one confirmation finds the committed ride: exactly one ride, same id', async () => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(SCHEDULED)).rejects.toThrow();
    expect(scheduledRides()).toHaveLength(1);
    const [committed] = scheduledRides();

    server.loseAnswerOf.clear();
    const retried = await svc.createRide(SCHEDULED);

    expect(scheduledRides()).toHaveLength(1);
    expect(retried.id).toBe(committed!.id);
    expect(server.requests.filter((r) => r === 'insert:rides')).toHaveLength(1);
  });

  it('the committed ride is returned though the draft changed while it was looked for: the next request does not book it again', async () => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(SCHEDULED)).rejects.toThrow();
    const [committed] = scheduledRides();

    server.loseAnswerOf.clear();
    const retried = await svc.createRide(SCHEDULED, { stillConfirmed: () => false });

    expect(retried.id).toBe(committed!.id);
    expect(scheduledRides()).toHaveLength(1);
  });

  it('a lost answer alone is recovered inside the same call', async () => {
    server.loseAnswerOf.add('insert:rides');
    const ride = await svc.createRide(SCHEDULED);
    expect(scheduledRides()).toHaveLength(1);
    expect(ride.id).toBe(scheduledRides()[0]!.id);
  });

  it('an intentional booking for another time is a new ride', async () => {
    const first = await svc.createRide(SCHEDULED);
    const second = await svc.createRide({ ...SCHEDULED, scheduled_at: '2027-01-10T18:00:00.000Z' });
    expect(second.id).not.toBe(first.id);
    expect(scheduledRides()).toHaveLength(2);
  });

  // Cross-review pr1434 round 2, B3: the booking sheet refreshes its price every 60 s. A
  // retry with the refreshed fare was taken for another draft: the recovery was dropped,
  // the rider read "Ya tienes un viaje activo", and the next tap booked a second ride.
  const REFRESHED = { ...SCHEDULED, estimated_fare_cup: 2500, estimated_distance_m: 4100, estimated_duration_s: 700 };

  it('a refreshed fare, then two retries: one ride, with the id of the committed one', async () => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(SCHEDULED)).rejects.toThrow();
    const [committed] = scheduledRides();

    // First retry, with the refreshed fare: the read is lost again.
    await expect(svc.createRide(REFRESHED)).rejects.toThrow();
    expect(scheduledRides()).toHaveLength(1);

    server.loseAnswerOf.clear();
    const retried = await svc.createRide(REFRESHED);
    expect(retried.id).toBe(committed!.id);
    expect(scheduledRides()).toHaveLength(1);
    expect(scheduledRides()[0]!.estimated_fare_cup).toBe(2000);
  });

  it('a refreshed fare with the read answered returns the committed ride, never "a ride is active"', async () => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(SCHEDULED)).rejects.toThrow();
    const [committed] = scheduledRides();
    server.loseAnswerOf.clear();

    const retried = await svc.createRide(REFRESHED);
    expect(retried.id).toBe(committed!.id);
    expect(scheduledRides()).toHaveLength(1);
  });

  it('a refreshed fare after a refused request books one ride, at the refreshed fare', async () => {
    server.refuse.add('insert:rides');
    await expect(svc.createRide(SCHEDULED)).rejects.toThrow();
    server.refuse.clear();
    const ride = await svc.createRide(REFRESHED);
    expect(scheduledRides()).toHaveLength(1);
    expect(ride.estimated_fare_cup).toBe(2500);
  });

  // TG-84, round c5 B1: the sheet decides by itself whether the home's code goes. It stops going when a
  // partner place gives more, and it is refused as used once the ride whose answer was lost is saved.
  // As part of what identifies the confirmation, either booked a second ride for the same hour.
  const PROMO_A = '44444444-4444-4444-8444-444444444444';
  const PROMO_B = '77777777-7777-4777-8777-777777777777';

  it.each([
    ['goes and then does not', PROMO_A, undefined],
    ['did not go and then does', undefined, PROMO_A],
    ['is another one', PROMO_A, PROMO_B],
  ])('the promotion %s: one ride, the committed one, and the caller knows', async (_, first, second) => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide({ ...SCHEDULED, promo_code_id: first })).rejects.toThrow();
    const [committed] = scheduledRides();
    server.loseAnswerOf.clear();

    const kept = vi.fn();
    const retried = await svc.createRide({ ...REFRESHED, promo_code_id: second }, { onEarlierBookingKept: kept });
    expect(retried.id).toBe(committed!.id);
    expect(scheduledRides()).toHaveLength(1);
    expect(scheduledRides()[0]!.promo_code_id ?? undefined).toBe(first);
    expect(kept).toHaveBeenCalledTimes(1);
  });

  it('the first request lands while the retry is on its way: the retry meets its own id, one ride, and the caller knows', async () => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide({ ...SCHEDULED, promo_code_id: PROMO_A })).rejects.toThrow();
    const [committed] = scheduledRides();
    server.loseAnswerOf.clear();
    // Not there yet when the retry reads it.
    server.rides.delete(committed!.id as string);
    server.beforeAnswer = (request) => { if (request === 'insert:rides') server.rides.set(committed!.id as string, committed!); };

    const kept = vi.fn();
    const retried = await svc.createRide({ ...SCHEDULED, promo_code_id: undefined }, { onEarlierBookingKept: kept });
    expect(retried.id).toBe(committed!.id);
    expect(scheduledRides()).toHaveLength(1);
    expect(kept).toHaveBeenCalledTimes(1);
  });

  // Codex, b6f181807, B2: the retry gets "Failed to fetch" too, so nothing says which of the two was saved.
  describe('the answer to the retry is lost too', () => {
    /** The first request is sent with A and nobody knows what became of it. */
    async function firstWithA() {
      server.loseAnswerOf.add('insert:rides');
      server.loseAnswerOf.add('read:rides');
      await expect(svc.createRide({ ...SCHEDULED, promo_code_id: PROMO_A })).rejects.toThrow();
      const [committed] = scheduledRides();
      server.loseAnswerOf.clear();
      server.rides.clear();
      return committed!;
    }

    it.each([['another promotion', PROMO_B], ['none', undefined]])('the first one was saved and the retry carried %s: the caller knows', async (_, second) => {
      const committed = await firstWithA();
      // It lands while the retry, which never gets through, is on its way.
      server.refuse.add('insert:rides');
      server.beforeAnswer = () => { server.rides.set(committed.id as string, committed); };
      const kept = vi.fn();
      const ride = await svc.createRide({ ...SCHEDULED, promo_code_id: second }, { onEarlierBookingKept: kept });
      expect(ride.promo_code_id).toBe(PROMO_A);
      expect(scheduledRides()).toHaveLength(1);
      expect(kept).toHaveBeenCalledTimes(1);
    });

    it.each([['another promotion', PROMO_B], ['none', undefined]])('the retry itself was saved, with %s: nothing to tell', async (_, second) => {
      await firstWithA();
      server.loseAnswerOf.add('insert:rides');
      const kept = vi.fn();
      const ride = await svc.createRide({ ...SCHEDULED, promo_code_id: second }, { onEarlierBookingKept: kept });
      expect(ride.promo_code_id ?? undefined).toBe(second);
      expect(kept).not.toHaveBeenCalled();
    });

    it('and the third request finds the first one: it is told, though the second carried the same as the third', async () => {
      const committed = await firstWithA();
      server.refuse.add('insert:rides');
      await expect(svc.createRide({ ...SCHEDULED, promo_code_id: PROMO_B })).rejects.toThrow();
      server.rides.set(committed.id as string, committed);
      const kept = vi.fn();
      const ride = await svc.createRide({ ...SCHEDULED, promo_code_id: PROMO_B }, { onEarlierBookingKept: kept });
      expect(ride.promo_code_id).toBe(PROMO_A);
      expect(kept).toHaveBeenCalledTimes(1);
    });
  });

  it('the retry is answered and the server puts the sign-up promotion back on it: it is not the first one', async () => {
    server.signupPromo = PROMO_A;
    server.refuse.add('insert:rides');
    await expect(svc.createRide({ ...SCHEDULED, promo_code_id: PROMO_A })).rejects.toThrow();
    server.refuse.clear();
    const kept = vi.fn();
    const ride = await svc.createRide({ ...SCHEDULED, promo_code_id: undefined }, { onEarlierBookingKept: kept });
    expect(ride.promo_code_id).toBe(PROMO_A);
    expect(kept).not.toHaveBeenCalled();
  });

  it('the same promotion on the retry: nothing to tell', async () => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide({ ...SCHEDULED, promo_code_id: PROMO_A })).rejects.toThrow();
    server.loseAnswerOf.clear();
    const kept = vi.fn();
    await svc.createRide({ ...SCHEDULED, promo_code_id: PROMO_A }, { onEarlierBookingKept: kept });
    expect(scheduledRides()).toHaveLength(1);
    expect(kept).not.toHaveBeenCalled();
  });

  it('nothing was saved the first time: the retry books with the promotion of now', async () => {
    server.refuse.add('insert:rides');
    await expect(svc.createRide({ ...SCHEDULED, promo_code_id: PROMO_A })).rejects.toThrow();
    server.refuse.clear();
    const kept = vi.fn();
    const ride = await svc.createRide({ ...SCHEDULED, promo_code_id: PROMO_B }, { onEarlierBookingKept: kept });
    expect(scheduledRides()).toHaveLength(1);
    expect(ride.promo_code_id).toBe(PROMO_B);
    expect(kept).not.toHaveBeenCalled();
  });

  it('other addresses at the same time, after a lost answer, are another ride', async () => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(SCHEDULED)).rejects.toThrow();
    const [committed] = scheduledRides();
    server.loseAnswerOf.clear();

    const other = await svc.createRide({ ...SCHEDULED, dropoff_address: 'Coppelia', dropoff_latitude: 23.1395, dropoff_longitude: -82.3836 });
    expect(other.id).not.toBe(committed!.id);
    expect(other.dropoff_address).toBe('Coppelia');
    expect(scheduledRides()).toHaveLength(2);
  });

  it('another passenger never takes the pending confirmation', async () => {
    server.loseAnswerOf.add('insert:rides');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(SCHEDULED)).rejects.toThrow();
    const [committed] = scheduledRides();
    server.loseAnswerOf.clear();

    const getUser = fakeSupabase.auth.getUser;
    fakeSupabase.auth.getUser = async () => ({ data: { user: { id: 'user-2' } }, error: null });
    try {
      const theirs = await svc.createRide(REFRESHED);
      expect(theirs.id).not.toBe(committed!.id);
      expect(theirs.customer_id).toBe('user-2');
    } finally {
      fakeSupabase.auth.getUser = getUser;
    }
  });

  it('the same time again after the first one was booked and canceled is a new ride', async () => {
    const first = await svc.createRide(SCHEDULED);
    server.rides.get(first.id)!.status = 'canceled';
    const again = await svc.createRide(SCHEDULED);
    expect(again.id).not.toBe(first.id);
    expect(scheduledRides()).toHaveLength(2);
  });
});

// Cross-review pr1434-tg90-v6, B2: createRide asked stillConfirmed once, before its first
// request. When create_ride_with_delivery or create_ride_with_stops is missing (PGRST202), or
// the notes columns are (PGRST204), the next write followed an await without asking again,
// and a schedule changed meanwhile was saved.
describe('a draft changed while a write that saved nothing is answered (TG-90 v6 B2)', () => {
  const AT = '2027-01-10T15:00:00.000Z';
  const { delivery_details: _details, ...base } = DELIVERY;
  const STOP = [{ sort_order: 1, latitude: 23.136, longitude: -82.37, address: 'Parada 1' }];
  const CASES = {
    'create_ride_with_delivery missing': {
      setup: () => { server.hasAtomicFunction = false; },
      request: 'rpc:create_ride_with_delivery',
      params: { ...DELIVERY, scheduled_at: AT },
    },
    'create_ride_with_stops missing': {
      setup: () => { server.hasStopsFunction = false; },
      request: 'rpc:create_ride_with_stops',
      params: { ...base, ride_mode: 'passenger' as const, scheduled_at: AT, waypoints: STOP },
    },
    'the notes columns missing': {
      setup: () => { server.hasNotesColumn = false; },
      request: 'insert:rides',
      params: { ...base, ride_mode: 'passenger' as const, scheduled_at: AT, pickup_notes: 'Portón azul' },
    },
  } as const;

  it.each(Object.keys(CASES) as Array<keyof typeof CASES>)('%s: a schedule changed meanwhile saves nothing', async (name) => {
    const { setup, request, params } = CASES[name];
    setup();
    let confirmed = true;
    server.beforeAnswer = (r) => { if (r === request) confirmed = false; };
    await expect(rideService.createRide(params, { stillConfirmed: () => confirmed }))
      .rejects.toMatchObject({ code: 'BOOKING_CHANGED' });
    expect(server.rides.size).toBe(0);
    expect(server.details.size).toBe(0);
  });

  it.each(Object.keys(CASES) as Array<keyof typeof CASES>)('control, %s: unchanged, it still books', async (name) => {
    const { setup, params } = CASES[name];
    setup();
    const ride = await rideService.createRide(params, { stillConfirmed: () => true });
    expect(server.rides.has(ride.id)).toBe(true);
    expect(server.rides.size).toBe(1);
  });
});

// Cross-review pr1434-tg90-v6, B3: a scheduled delivery had no stable id. A lost answer
// after create_ride_with_delivery committed, and the same confirmation again, booked two.
describe('a scheduled delivery when the answer is lost (TG-90 v6 B3)', () => {
  const AT = '2027-01-10T15:00:00.000Z';
  const STOP = [{ sort_order: 1, latitude: 23.136, longitude: -82.37, address: 'Parada 1' }];
  const SCHEDULED_DELIVERY = { ...DELIVERY, scheduled_at: AT, estimated_fare_cup: 2500, stops_surcharge_cup: 500, waypoints: STOP };

  let svc: typeof rideService;
  beforeEach(async () => {
    vi.resetModules();
    ({ rideService: svc } = await import('../ride.service'));
  });

  const deliveries = () => [...server.rides.values()].filter((r) => r.ride_mode === 'cargo');

  it('the same confirmation after a lost answer returns the original id: one whole delivery', async () => {
    server.loseAnswerOf.add('rpc:create_ride_with_delivery');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(SCHEDULED_DELIVERY)).rejects.toThrow();
    expect(deliveries()).toHaveLength(1);
    const [committed] = deliveries();

    server.loseAnswerOf.clear();
    const retried = await svc.createRide(SCHEDULED_DELIVERY);

    expect(retried.id).toBe(committed!.id);
    expect(deliveries()).toHaveLength(1);
    expect(server.details.size).toBe(1);
    expect(server.details.get(committed!.id as string)).toEqual(expect.objectContaining({ recipient_name: 'Ana' }));
    expect(server.stops.get(committed!.id as string)).toHaveLength(1);
    expect(server.requests.filter((r) => r === 'rpc:create_ride_with_delivery')).toHaveLength(1);
  });

  it('a lost answer alone is recovered inside the same call', async () => {
    server.loseAnswerOf.add('rpc:create_ride_with_delivery');
    const ride = await svc.createRide(SCHEDULED_DELIVERY);
    expect(deliveries()).toHaveLength(1);
    expect(ride.id).toBe(deliveries()[0]!.id);
    expect(server.details.size).toBe(1);
  });

  it('a refreshed fare on the retry is the same confirmation', async () => {
    server.loseAnswerOf.add('rpc:create_ride_with_delivery');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(SCHEDULED_DELIVERY)).rejects.toThrow();
    const [committed] = deliveries();
    server.loseAnswerOf.clear();
    const retried = await svc.createRide({ ...SCHEDULED_DELIVERY, estimated_fare_cup: 2700 });
    expect(retried.id).toBe(committed!.id);
    expect(deliveries()).toHaveLength(1);
  });

  it('an intentionally different confirmation (another recipient) is another delivery', async () => {
    server.loseAnswerOf.add('rpc:create_ride_with_delivery');
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(SCHEDULED_DELIVERY)).rejects.toThrow();
    const [committed] = deliveries();
    server.loseAnswerOf.clear();
    const other = await svc.createRide({
      ...SCHEDULED_DELIVERY,
      delivery_details: { ...SCHEDULED_DELIVERY.delivery_details, recipient_name: 'Berta' },
    });
    expect(other.id).not.toBe(committed!.id);
    expect(deliveries()).toHaveLength(2);
    expect(server.details.size).toBe(2);
  });

  it('a delivery for now is still not recovered by id (unchanged)', async () => {
    const { scheduled_at: _at, ...now } = SCHEDULED_DELIVERY;
    const ride = await svc.createRide(now);
    expect(deliveries()).toHaveLength(1);
    expect(ride.id).toBe(deliveries()[0]!.id);
  });
});

describe('how many people travel (TG-478)', () => {
  const { delivery_details: _details, ...trip } = DELIVERY;
  const TRIP = { ...trip, ride_mode: 'passenger' as const };
  const stored = async (params: Parameters<typeof rideService.createRide>[0]) => {
    const ride = await rideService.createRide(params);
    return server.rides.get(ride.id)!;
  };

  it('a passenger ride stores the number the rider picked, and 1 when nobody asked', async () => {
    expect(await stored({ ...TRIP, passenger_count: 3 })).toMatchObject({ passenger_count: 3 });
    expect(await stored(TRIP)).toMatchObject({ passenger_count: 1 });
  });

  it('a ride with stops stores it too', async () => {
    const row = await stored({
      ...TRIP, passenger_count: 2,
      waypoints: [{ sort_order: 1, latitude: 23.136, longitude: -82.37, address: 'Parada' }],
    });
    expect(row).toMatchObject({ passenger_count: 2 });
  });

  it('a shared ride stores the seats the rider takes', async () => {
    const shared = { ...TRIP, service_type: 'triciclo_basico' as const, share_ride: true };
    expect(await stored({ ...shared, declared_passengers: 2 })).toMatchObject({ passenger_count: 2, shared_ride_seats_occupied: 2 });
    expect(await stored({ ...shared, declared_passengers: 2, passenger_count: 4 })).toMatchObject({ passenger_count: 2 });
  });

  it('a delivery has no passengers: the column keeps its default', async () => {
    expect(await stored({ ...DELIVERY, passenger_count: 3 })).not.toHaveProperty('passenger_count');
  });
});

// TG-499: on Android, OkHttp sends a request again by itself when the connection drops. The first copy
// books the ride and the app hears only the answer to the second one, which is refused.
describe('a booking that reaches the server twice (TG-499)', () => {
  const { delivery_details: _details, ...base } = DELIVERY;
  const NOW = { ...base, ride_mode: 'passenger' as const };
  const STOP = { estimated_fare_cup: 2500, stops_surcharge_cup: 500, waypoints: [{ sort_order: 0, latitude: 23.137, longitude: -82.37, address: 'Parada' }] };
  const BOOKED = { code: '23505', message: 'duplicate key value violates unique constraint "rides_pkey"', details: '' };
  const ACTIVE = { code: 'P0001', message: 'customer_has_active_ride', details: '' };
  const SLOT = { code: '23505', message: 'duplicate key value violates unique constraint "rides_one_active_per_customer_slot"', details: '' };

  let svc: typeof rideService;
  beforeEach(async () => {
    vi.resetModules();
    ({ rideService: svc } = await import('../ride.service'));
  });

  it.each([
    ['a ride for now', NOW, 'insert:rides', ACTIVE],
    ['a ride for now, refused by the index', NOW, 'insert:rides', SLOT],
    ['a ride for now, refused by its id', NOW, 'insert:rides', BOOKED],
    ['a ride for now, one request too many', NOW, 'insert:rides', { code: 'P0001', message: 'ride_rate_limited', details: '' }],
    ['a ride with the influencer, busy with this same ride', NOW, 'insert:rides', { code: 'P0001', message: 'No disponible', details: 'moto_deportiva_unavailable' }],
    ['a delivery for now', DELIVERY, 'rpc:create_ride_with_delivery', ACTIVE],
    ['a ride with a stop', { ...NOW, ...STOP }, 'rpc:create_ride_with_stops', BOOKED],
    ['a scheduled ride', { ...NOW, scheduled_at: '2027-01-10T15:00:00.000Z' }, 'insert:rides', BOOKED],
    ['a scheduled delivery', { ...DELIVERY, scheduled_at: '2027-01-10T15:00:00.000Z' }, 'rpc:create_ride_with_delivery', BOOKED],
  ])('%s: the app gets the ride that was booked', async (_case, booking, request, second) => {
    // The screens ask for the recovery of a lost answer only with the rides for somebody else on.
    for (const recoverResponse of [true, false]) {
      server.rides.clear();
      server.requests = [];
      server.secondCopy.set(request, second);
      const ride = await svc.createRide(booking, { recoverResponse });
      expect(server.rides.size).toBe(1);
      expect(ride.id).toBe([...server.rides.keys()][0]);
      expect(server.requests.filter((r) => r === request)).toHaveLength(1);
    }
  });

  it('a rider who does have another ride is told so, and nothing stays pending from it', async () => {
    server.refuseWith.set('insert:rides', ACTIVE);
    await expect(svc.createRide(NOW, { recoverResponse: true })).rejects.toThrow('customer_has_active_ride');
    expect(server.rides.size).toBe(0);
    server.refuseWith.clear();
    const ride = await svc.createRide({ ...NOW, dropoff_address: 'Otro destino' }, { recoverResponse: true });
    expect(ride.dropoff_address).toBe('Otro destino');
  });

  it('when the ride cannot be read back it is "no connection", and the next tap finds it', async () => {
    server.secondCopy.set('insert:rides', ACTIVE);
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(NOW, { recoverResponse: true })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    server.secondCopy.clear();
    server.loseAnswerOf.clear();
    const ride = await svc.createRide(NOW, { recoverResponse: true });
    expect(server.rides.size).toBe(1);
    expect(ride.id).toBe([...server.rides.keys()][0]);
  });

  it('a scheduled ride refused for too many in a row, that cannot be read back, is not booked twice', async () => {
    const later = { ...NOW, scheduled_at: '2027-01-10T15:00:00.000Z' };
    server.secondCopy.set('insert:rides', { code: 'P0001', message: 'ride_rate_limited', details: '' });
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide(later)).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    server.secondCopy.clear();
    server.loseAnswerOf.clear();
    const ride = await svc.createRide(later);
    expect(server.rides.size).toBe(1);
    expect(ride.id).toBe([...server.rides.keys()][0]);
  });

  it.each(['Hotel Nacional', 'Otro destino'])('once that ride is over, the next booking is another ride (%s)', async (dropoff_address) => {
    server.secondCopy.set('insert:rides', ACTIVE);
    server.loseAnswerOf.add('read:rides');
    await expect(svc.createRide({ ...NOW, dropoff_address: 'Hotel Nacional' }, { recoverResponse: true })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    server.secondCopy.clear();
    server.loseAnswerOf.clear();
    // The app followed it, as the active ride, and it ended.
    [...server.rides.values()][0]!.status = 'completed';
    const next = await svc.createRide({ ...NOW, dropoff_address }, { recoverResponse: true });
    expect(next).toMatchObject({ status: 'searching', dropoff_address });
    expect(server.rides.size).toBe(2);
  });
});
