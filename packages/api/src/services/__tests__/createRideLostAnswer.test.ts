// TG-117: a delivery must never exist without its package details.
//
// dispatch_ride does not offer a delivery until its delivery_details row exists
// (00512). createRide used to write the ride and the details in two requests:
// when the answer to the first one was lost (bad network, the app closed), the
// second was never sent, and the delivery searched forever with no offer.
//
// The double below plays the server: it keeps what each request commits and,
// for the requests the test chooses, loses the answer on the way back, the way
// postgrest-js reports a failed fetch (status 0, no data). The real
// ride.service and delivery.service run against it.
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;

const server = {
  rides: new Map<string, Row>(),
  details: new Map<string, Row>(),
  /** create_ride_with_delivery (00733) is deployed. */
  hasAtomicFunction: true,
  /** Requests whose answer is lost after the server committed them. */
  loseAnswerOf: new Set<string>(),
  requests: [] as string[],
};

const LOST = { data: null, error: { code: '', message: 'TypeError: Network request failed', details: '', hint: '' }, status: 0 };

function answer(request: string, data: Row) {
  return server.loseAnswerOf.has(request) ? LOST : { data, error: null, status: 201 };
}

function insertRide(row: Row): Row {
  const ride = { ...row, id: crypto.randomUUID(), status: 'searching', dispatch_round: 0 };
  server.rides.set(ride.id as string, ride);
  return ride;
}

function insertDetails(row: Row): Row | null {
  if (!server.rides.has(row.ride_id as string)) return null;
  const details = { ...row, id: crypto.randomUUID() };
  server.details.set(row.ride_id as string, details);
  return details;
}

const fakeSupabase = {
  auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) },
  from(table: string) {
    return {
      insert(row: Row) {
        return {
          select() {
            return {
              async single() {
                const request = `insert:${table}`;
                server.requests.push(request);
                if (table === 'rides') return answer(request, insertRide(row));
                if (table === 'delivery_details') {
                  const details = insertDetails(row);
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
    if (name === 'create_ride_with_delivery') {
      if (!server.hasAtomicFunction) {
        return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.create_ride_with_delivery' }, status: 404 };
      }
      // One transaction: both rows or none.
      const ride = insertRide(args.p_ride as Row);
      insertDetails({ ...(args.p_delivery as Row), ride_id: ride.id });
      return answer(request, ride);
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
  server.details.clear();
  server.loseAnswerOf.clear();
  server.requests = [];
  server.hasAtomicFunction = true;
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
