// Reads that used to turn a lost connection into "there is nothing", and what a refusal says.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { setSupabaseClient } from '../../client';
import { rideService } from '../ride.service';

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
let answer: (path: string) => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  setSupabaseClient(createClient('https://fake.supabase.co', 'sb_publishable_x', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input) => answer(new URL(String(input instanceof Request ? input.url : input)).pathname.split('/').pop()!) },
  }) as never);
});
afterEach(() => vi.restoreAllMocks());

describe('getRideGuestDetails', () => {
  it('throws when the read did not get through: nobody said that the ride has no passenger', async () => {
    answer = () => json({ code: 'PGRST003', message: 'Timed out' }, 504);
    await expect(rideService.getRideGuestDetails(RIDE_ID)).rejects.toMatchObject({ code: 'PGRST003' });
    answer = () => { throw new TypeError('Failed to fetch'); };
    await expect(rideService.getRideGuestDetails(RIDE_ID)).rejects.toBeTruthy();
  });

  it('is null when the server says no, or says nothing', async () => {
    answer = () => json({ code: '42501', message: 'forbidden' }, 403);
    await expect(rideService.getRideGuestDetails(RIDE_ID)).resolves.toBeNull();
    // No row, as PostgREST says it.
    answer = () => json({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' }, 406);
    await expect(rideService.getRideGuestDetails(RIDE_ID)).resolves.toBeNull();
  });
});

describe('the stops of a shared ride', () => {
  const ROW = { id: 'w1', sort_order: 1, latitude: 23.12, longitude: -82.39, arrived_at: null, departed_at: null };

  it('are read on their own, and a read that fails throws', async () => {
    answer = () => json([{ ...ROW, address: 'Calle 23' }]);
    // The address of a stop is not for whoever has the link.
    await expect(rideService.getSharedRideWaypoints('t')).resolves.toEqual([ROW]);
    answer = () => json({ message: 'down' }, 503);
    await expect(rideService.getSharedRideWaypoints('t')).rejects.toBeTruthy();
  });

  it('do not keep the ride from opening', async () => {
    answer = (rpc) => (rpc === 'get_shared_ride_by_token' ? json([{ id: RIDE_ID, status: 'in_progress' }]) : json({ message: 'down' }, 503));
    await expect(rideService.getPublicRideByShareToken('t')).resolves.toMatchObject({ id: RIDE_ID, waypoints: [] });
  });
});
