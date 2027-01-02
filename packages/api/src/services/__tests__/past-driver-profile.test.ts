// Exercise the service through the real supabase-js HTTP serializer. This is an adapter
// test, not a database authorization test: supabase/tests/00759 owns the latter.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { setSupabaseClient } from '../../client';
import { pastDriverProfileService } from '../past-driver-profile.service';

const DRIVER = '44444444-4444-4444-8444-444444444444';
const PROFILE = {
  driver_display_name: 'Driver E.',
  total_rides_completed: 120,
  vehicle_make: 'Current Make',
  vehicle_model: 'Current Model',
  vehicle_color: 'Blue',
};
const fakeFetch = vi.fn<typeof fetch>();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
});

beforeEach(() => {
  fakeFetch.mockReset();
  setSupabaseClient(createClient('https://adapter.test.invalid', 'test-public-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: fakeFetch },
  }));
});

describe('pastDriverProfileService optional history read', () => {
  it('serializes the profile id to the new RPC and returns only its safe fields', async () => {
    fakeFetch.mockResolvedValue(reply([{ ...PROFILE, plate_number: 'TEST-PRIVATE', driver_phone: '+5350000002', is_verified: true }]));
    await expect(pastDriverProfileService.getProfile(DRIVER)).resolves.toEqual(PROFILE);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    const [input, init] = fakeFetch.mock.calls[0]!;
    expect(new URL(String(input)).pathname).toBe('/rest/v1/rpc/get_past_driver_profile');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ p_driver_id: DRIVER });
  });

  it('retains a real zero and a null vehicle without fabricating fields', async () => {
    const minimal = { ...PROFILE, driver_display_name: null, total_rides_completed: 0,
      vehicle_make: null, vehicle_model: null, vehicle_color: null };
    fakeFetch.mockResolvedValue(reply([minimal]));
    await expect(pastDriverProfileService.getProfile(DRIVER)).resolves.toEqual(minimal);
  });

  it.each([
    ['missing migration', 404, { code: 'PGRST202', message: 'Could not find the function public.get_past_driver_profile' }],
    ['permission denied', 403, { code: '42501', message: 'permission denied for function' }],
    ['server failure', 503, { message: 'unavailable' }],
  ])('returns null without throwing on %s', async (_name, status, body) => {
    fakeFetch.mockResolvedValue(reply(body, status as number));
    await expect(pastDriverProfileService.getProfile(DRIVER)).resolves.toBeNull();
  });

  it('returns null for a transport failure', async () => {
    fakeFetch.mockRejectedValue(new TypeError('Network request failed'));
    await expect(pastDriverProfileService.getProfile(DRIVER)).resolves.toBeNull();
  });

  it.each([
    ['no authorized history', []],
    ['null response', null],
    ['wrong shape', PROFILE],
    ['multiple rows', [PROFILE, PROFILE]],
    ['missing maintained count', [{ driver_display_name: 'Driver E.' }]],
    ['invalid count', [{ ...PROFILE, total_rides_completed: -1 }]],
    ['invalid vehicle', [{ ...PROFILE, vehicle_make: 123 }]],
  ])('returns null for %s instead of passing malformed data to the UI', async (_name, body) => {
    fakeFetch.mockResolvedValue(reply(body));
    await expect(pastDriverProfileService.getProfile(DRIVER)).resolves.toBeNull();
  });
});
