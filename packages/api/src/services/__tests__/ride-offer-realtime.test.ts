import { beforeEach, describe, expect, it, vi } from 'vitest';

type OfferPayload = { new: { ride_id: string; status: string; expires_at: string } };
type OfferHandler = (payload: OfferPayload) => Promise<void>;
const handlers = new Map<string, OfferHandler>();
const query = {
  select: vi.fn((_columns: string) => query),
  eq: vi.fn(() => query),
  maybeSingle: vi.fn(),
};
const channel = {
  on: vi.fn((_type: string, filter: { event: string; schema: string; table: string }, handler: OfferHandler) => {
    if (filter.schema === 'public' && filter.table === 'ride_offers') handlers.set(filter.event, handler);
    return channel;
  }),
  subscribe: vi.fn(() => channel),
};
const supabase = { channel: vi.fn(() => channel), from: vi.fn(() => query) };
vi.mock('../../client', () => ({ getSupabaseClient: () => supabase }));

import { rideService } from '../ride.service';

const expiresAt = '2026-11-28T12:02:00.000Z';
const rawRide = {
  id: 'r1', status: 'searching', estimated_fare_cup: 3190, fare_raise_cup: 290,
  pickup_location: 'raw-geography', dropoff_location: 'raw-geography',
  pickup_lat: 23.1, pickup_lng: -82.3, dropoff_lat: 23.2, dropoff_lng: -82.4,
  offer_expires_at: '2026-11-28T12:00:00.000Z',
};
const emit = (event: string, status: string) => handlers.get(event)!({
  new: { ride_id: 'r1', status, expires_at: expiresAt },
});

beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
  query.maybeSingle.mockResolvedValue({ data: rawRide, error: null });
});

describe('rideService.subscribeToNewRides', () => {
  it('fetches and transforms a pending UPDATE for onRearm with the new offer expiry', async () => {
    const onInsert = vi.fn(), onUpdate = vi.fn(), onRearm = vi.fn();
    rideService.subscribeToNewRides(onInsert, onUpdate, onRearm);
    await emit('UPDATE', 'pending');
    expect(supabase.from).toHaveBeenCalledWith('rides');
    expect(query.select).toHaveBeenCalledWith(expect.stringContaining('pickup_lat'));
    expect(query.select.mock.calls[0]?.[0]).not.toMatch(/\*|passenger_name|passenger_phone/);
    expect(query.eq).toHaveBeenCalledWith('id', 'r1');
    expect(onRearm).toHaveBeenCalledExactlyOnceWith({
      ...rawRide,
      pickup_location: { latitude: 23.1, longitude: -82.3 },
      dropoff_location: { latitude: 23.2, longitude: -82.4 },
      offer_expires_at: expiresAt,
    });
    expect(onInsert).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it.each([['expired', 'canceled'], ['rejected', 'canceled'], ['accepted', 'accepted']])(
    'maps an UPDATE to %s to onUpdate with %s, without fetching the ride', async (status, expected) => {
      const onUpdate = vi.fn(), onRearm = vi.fn();
      rideService.subscribeToNewRides(vi.fn(), onUpdate, onRearm);
      await emit('UPDATE', status);
      expect(onUpdate).toHaveBeenCalledExactlyOnceWith({ id: 'r1', status: expected });
      expect(onRearm).not.toHaveBeenCalled();
      expect(supabase.from).not.toHaveBeenCalled();
    },
  );

  it('does not fetch a pending UPDATE when onRearm is absent', async () => {
    const onUpdate = vi.fn();
    rideService.subscribeToNewRides(vi.fn(), onUpdate);
    await emit('UPDATE', 'pending');
    expect(supabase.from).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it.each([
    { data: null, error: null },
    { data: null, error: { message: 'unavailable' } },
  ])('does not rearm when the ride cannot be read (%j)', async (result) => {
    query.maybeSingle.mockResolvedValue(result);
    const onRearm = vi.fn();
    rideService.subscribeToNewRides(vi.fn(), vi.fn(), onRearm);
    await emit('UPDATE', 'pending');
    expect(query.maybeSingle).toHaveBeenCalledOnce();
    expect(onRearm).not.toHaveBeenCalled();
  });

  it.each([
    { ...rawRide, status: 'accepted', driver_id: 'd2' },
    { ...rawRide, status: 'canceled' },
    { ...rawRide, driver_id: 'd2' },
  ])('does not rearm a ride that is no longer searching or already has a driver (%j)', async (ride) => {
    query.maybeSingle.mockResolvedValue({ data: ride, error: null });
    const onRearm = vi.fn();
    rideService.subscribeToNewRides(vi.fn(), vi.fn(), onRearm);
    await emit('UPDATE', 'pending');
    expect(onRearm).not.toHaveBeenCalled();
  });

  it('still delivers pending INSERTs to onInsert', async () => {
    const onInsert = vi.fn(), onRearm = vi.fn();
    rideService.subscribeToNewRides(onInsert, vi.fn(), onRearm);
    await emit('INSERT', 'pending');
    expect(onInsert).toHaveBeenCalledExactlyOnceWith({
      ...rawRide,
      pickup_location: { latitude: 23.1, longitude: -82.3 },
      dropoff_location: { latitude: 23.2, longitude: -82.4 },
      offer_expires_at: expiresAt,
    });
    expect(onRearm).not.toHaveBeenCalled();
  });
});
