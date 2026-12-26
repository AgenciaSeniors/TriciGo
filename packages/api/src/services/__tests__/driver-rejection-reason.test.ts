// The reason of a rejected application, through the real supabase-js serializer. Who may read it is
// supabase/tests/00822.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { setSupabaseClient } from '../../client';
import { driverService } from '../driver.service';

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

describe('driverService.getMyRejectionReason', () => {
  it('asks the function that answers for the caller, without naming anyone', async () => {
    fakeFetch.mockResolvedValue(reply('  La licencia está vencida '));
    await expect(driverService.getMyRejectionReason()).resolves.toBe('La licencia está vencida');
    const [input, init] = fakeFetch.mock.calls[0]!;
    expect(new URL(String(input)).pathname).toBe('/rest/v1/rpc/get_my_driver_rejection_reason');
    expect(JSON.parse(String(init?.body ?? '{}'))).toEqual({});
  });

  it.each([[null], [''], ['   ']])('has no reason: %j', async (body) => {
    fakeFetch.mockResolvedValue(reply(body));
    await expect(driverService.getMyRejectionReason()).resolves.toBeNull();
  });

  it.each([
    ['without 00822', 404, { code: 'PGRST202', message: 'Could not find the function' }],
    ['with the server down', 503, { message: 'unavailable' }],
  ])('throws %s, so the screen keeps what it shows', async (_, status, body) => {
    fakeFetch.mockResolvedValue(reply(body, status));
    await expect(driverService.getMyRejectionReason()).rejects.toBeTruthy();
  });
});
