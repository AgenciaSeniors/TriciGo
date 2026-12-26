import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

// addTip against a real supabase-js client and a server that charges as add_tip does since 00818: one
// tip per ride. What matters is what the wallet ends up paying, and what the screen gets to know.
type Body = { p_ride_id: string; p_from_user_id: string; p_amount: number };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const server = {
  charged: [] as Body[],
  calls: [] as Array<{ name: string; body: Body }>,
  /** What happens to the next call: its answer gets lost, or it is another one. */
  next: undefined as 'lost' | (() => Response) | undefined,
};

async function answer(url: string, init: RequestInit): Promise<Response> {
  const body = JSON.parse(String(init.body)) as Body;
  server.calls.push({ name: url.split('/rpc/')[1]!, body });
  const next = server.next;
  server.next = undefined;
  if (typeof next === 'function') return next();
  let index = server.charged.findIndex((tip) => tip.p_ride_id === body.p_ride_id);
  if (index < 0) index = server.charged.push(body) - 1;
  if (next === 'lost') throw new TypeError('Failed to fetch');
  const had = server.charged[index]!.p_amount;
  return had === body.p_amount ? json(`tip-${index + 1}`) : json({
    code: 'P0001', message: `Este viaje ya tiene tu propina de ${had} TriciCoin. No te cobramos otra.`, details: 'tip_already_sent', hint: String(had),
  }, 400);
}

const client = createClient('https://example.supabase.co', 'sb_publishable_test', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: (input, init) => answer(String(input), init ?? {}) },
});
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { rideService } from '../ride.service';

const ANA = '00000000-0000-4000-8000-00000000000a';
const RIDE = '00000000-0000-4000-8000-100000000001';
const tip = (amount: number, ride = RIDE) => rideService.addTip(ride, ANA, amount);
const refused = (error: Record<string, unknown>) => () => json({ code: 'P0001', details: null, hint: null, ...error }, 400);

beforeEach(() => { Object.assign(server, { charged: [], calls: [], next: undefined }); });

describe('rideService.addTip', () => {
  it('sends the ride, the rider and the amount, and nothing that an installed app would not', async () => {
    await expect(tip(100)).resolves.toBe('tip-1');
    expect(server.calls).toEqual([{ name: 'add_tip', body: { p_ride_id: RIDE, p_from_user_id: ANA, p_amount: 100 } }]);
  });

  it('sent again after a lost answer, it is the same tip', async () => {
    server.next = 'lost';
    await expect(tip(100)).rejects.toBeTruthy();
    await expect(tip(100)).resolves.toBe('tip-1');
    expect(server.charged.map((t) => t.p_amount)).toEqual([100]);
  });

  it('with another amount after a lost answer, it says what was charged', async () => {
    server.next = 'lost';
    await expect(tip(100)).rejects.toBeTruthy();
    await expect(tip(250)).rejects.toMatchObject({ code: 'TIP_ALREADY_SENT', details: { amount: 100 } });
    // A screen that does not know the code shows the text of the server, in Spanish and with the amount.
    await expect(tip(250)).rejects.toMatchObject({ message: 'Este viaje ya tiene tu propina de 100 TriciCoin. No te cobramos otra.' });
    expect(server.charged.map((t) => t.p_amount)).toEqual([100]);
  });

  it('without balance, the screen can say so in its language', async () => {
    server.next = refused({ message: 'Insufficient balance for tip' });
    await expect(tip(100)).rejects.toMatchObject({ code: 'TIP_NO_BALANCE', message: 'No tienes saldo para esa propina.' });
    await expect(tip(100)).resolves.toBe('tip-1');
  });

  it('any other refusal goes through as it comes', async () => {
    server.next = refused({ message: 'Ride not found or not completed' });
    await expect(tip(100)).rejects.toMatchObject({ code: 'P0001', message: 'Ride not found or not completed' });
  });

  // Before 00818 the function does not exist. Without a yes, nothing is sent twice.
  it.each([
    ['yes', () => json(true), true],
    ['that it does not know the question', () => json({ code: 'PGRST202', message: 'no function' }, 404), false],
    ['nothing', () => json(null), false],
    ['no answer at all', () => { throw new TypeError('Failed to fetch'); }, false],
  ])('one tip per ride: the server says %s', async (_what, response, once) => {
    server.next = response as () => Response;
    await expect(rideService.takesOneTipPerRide()).resolves.toBe(once);
  });

  // An answer without the id of the tip was shown as a tip that went out.
  it.each([['null', () => json(null)], ['nothing', () => new Response(null, { status: 204 })]])('an answer with %s says nothing about the tip', async (_what, response) => {
    server.next = response;
    await expect(tip(100)).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
});
