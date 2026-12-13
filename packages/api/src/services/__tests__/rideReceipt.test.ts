import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

// sendRideReceipt against a real supabase-js client whose fetch answers like the
// send-ride-receipt Edge Function: the errors the service sees are the ones
// supabase-js builds from those answers (FunctionsHttpError with the Response on
// `context`, FunctionsFetchError when nothing answered).
// A plain function, not vi.fn: vitest reports a rejection that a vi.fn returned as
// unhandled even when supabase-js handles it.
type Answer = (url: string, init: RequestInit) => Promise<Response>;
const calls: [string, RequestInit][] = [];
let impl: Answer = async () => new Response('{}', { status: 500 });
const answer = {
  mockImplementation(f: Answer) {
    impl = f;
  },
  mockReset() {
    calls.length = 0;
    impl = async () => new Response('{}', { status: 500 });
  },
  mock: { calls },
};

const client = createClient('https://example.supabase.co', 'sb_publishable_test', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: {
    fetch: (input, init) => {
      calls.push([String(input), init ?? {}]);
      return impl(String(input), init ?? {});
    },
  },
});

vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { notificationService, rideReceiptErrorReason } from '../notification.service';
import { AppError } from '../../errors';

const RIDE = '00000000-0000-4000-8000-0000000000b1';

function respond(status: number, body: unknown) {
  answer.mockImplementation(async () =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

async function thrown(): Promise<unknown> {
  try {
    await notificationService.sendRideReceipt(RIDE);
  } catch (err) {
    return err;
  }
  throw new Error('sendRideReceipt resolved');
}

describe('notificationService.sendRideReceipt', () => {
  beforeEach(() => answer.mockReset());

  it('calls send-ride-receipt with only the ride id and resolves when it was sent', async () => {
    respond(200, { sent: true });
    await expect(notificationService.sendRideReceipt(RIDE)).resolves.toBeUndefined();
    const [url, init] = answer.mock.calls[0]!;
    expect(url).toBe('https://example.supabase.co/functions/v1/send-ride-receipt');
    expect(JSON.parse(String(init.body))).toEqual({ ride_id: RIDE });
  });

  it.each(['driver', 'rider'] as const)('sends an explicit %s role', async (role) => {
    respond(200, { sent: true });
    await notificationService.sendRideReceipt(RIDE, role);
    expect(JSON.parse(String(answer.mock.calls[0]![1].body))).toEqual({ ride_id: RIDE, role });
  });

  it.each([
    [409, 'no_proven_email', 'no_proven_email'],
    [429, 'rate_limited', 'rate_limited'],
    [502, 'send_failed', 'failed'],
    [404, 'ride_not_found', 'failed'],
    [401, 'unauthorized', 'failed'],
  ])('throws the function\'s code on a %i %s', async (status, code, reason) => {
    respond(status, { sent: false, error: code });
    const err = await thrown();
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
    expect((err as AppError).statusCode).toBe(status);
    expect(rideReceiptErrorReason(err)).toBe(reason);
  });

  it('throws when the function cannot be reached', async () => {
    answer.mockImplementation(async () => {
      throw new TypeError('Network request failed');
    });
    const err = await thrown();
    expect((err as AppError).code).toBe('network');
    expect(rideReceiptErrorReason(err)).toBe('failed');
  });

  it('throws when the answer does not say it was sent', async () => {
    respond(200, { sent: false });
    expect((await thrown()) as AppError).toMatchObject({ code: 'unknown' });
  });
});
