import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

// addTip against a real supabase-js client, with a server that charges as add_tip_once does (00818):
// an attempt id once per ride. What matters is what the wallet ends up paying.
type Body = { p_ride_id: string; p_from_user_id: string; p_amount: number; p_attempt_id?: string };
const server = {
  /** Before 00818 is applied, PostgREST does not know add_tip_once. */
  keyed: true,
  /** The tips of a ride cannot be read. */
  readsDown: false,
  charged: [] as Body[],
  calls: [] as Array<{ name: string; body: Body }>,
  /**
   * What happens to the next calls: the answer is lost after (or before) charging, the call reaches the
   * database only when the test lets it (`late`, the app sees a lost answer at once), or the tip is refused.
   */
  next: [] as Array<'lost-after' | 'lost-before' | 'late' | 'no-balance'>,
  /** The calls still on their way, in order: each one runs on the server when called. */
  late: [] as Array<() => Promise<unknown>>,
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function answer(url: string, init: RequestInit): Promise<Response> {
  if (!url.includes('/rpc/')) {
    if (server.readsDown) throw new TypeError('Failed to fetch');
    const ride = new URL(url).searchParams.get('ride_id')!.slice(3);
    return json(server.charged.flatMap((t, i) => (t.p_ride_id !== ride ? []
      : [{ id: `tip-${i + 1}`, ride_id: ride, from_user_id: t.p_from_user_id, amount: t.p_amount, attempt_id: t.p_attempt_id ?? null }])));
  }
  const name = url.split('/rpc/')[1]!;
  const body = JSON.parse(String(init.body)) as Body;
  server.calls.push({ name, body });
  if (name === 'add_tip_once' && !server.keyed) {
    return json({ code: 'PGRST202', message: 'Could not find the function public.add_tip_once in the schema cache', details: null, hint: null }, 404);
  }
  const what = server.next.shift();
  if (what === 'lost-before') throw new TypeError('Failed to fetch');
  if (what === 'late') {
    server.late.push(async () => { await run(name, body); });
    throw new TypeError('Failed to fetch');
  }
  if (what === 'no-balance') return json({ code: 'P0001', message: 'Insufficient balance for tip', details: null, hint: null }, 400);
  const response = await run(name, body);
  if (what === 'lost-after') throw new TypeError('Failed to fetch');
  return response;
}

/** The call as the database runs it: add_tip charges every time, add_tip_once an attempt once per ride. */
async function run(name: string, body: Body): Promise<Response> {
  const known = name === 'add_tip_once'
    ? server.charged.findIndex((t) => t.p_ride_id === body.p_ride_id && t.p_attempt_id === body.p_attempt_id) : -1;
  if (known >= 0 && server.charged[known]!.p_amount !== body.p_amount) {
    return json({ code: 'P0001', message: 'Tu propina anterior ya se había enviado. No te cobramos otra.', details: 'tip_attempt_conflict', hint: String(server.charged[known]!.p_amount) }, 400);
  }
  if (known < 0) server.charged.push(body);
  return json(`tip-${known < 0 ? server.charged.length : known + 1}`);
}

const client = createClient('https://example.supabase.co', 'sb_publishable_test', {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: (input, init) => answer(String(input), init ?? {}) },
});
vi.mock('../../client', () => ({ getSupabaseClient: () => client }));

import { rideService } from '../ride.service';

const ANA = '00000000-0000-4000-8000-00000000000a';
const EVA = '00000000-0000-4000-8000-00000000000e';
let rides = 0;
/** A ride of its own per test: the service remembers the open attempts for as long as it lives. */
const newRide = () => `00000000-0000-4000-8000-1000000000${String(++rides).padStart(2, '0')}`;
const amounts = () => server.charged.map((t) => t.p_amount);

beforeEach(() => {
  Object.assign(server, { keyed: true, readsDown: false, charged: [], calls: [], next: [], late: [] });
});

describe('rideService.addTip', () => {
  it('sent again after a lost answer, it is charged once', async () => {
    const ride = newRide();
    server.next = ['lost-after'];
    await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
    await expect(rideService.addTip(ride, ANA, 100)).resolves.toBe('tip-1');
    expect(amounts()).toEqual([100]);
  });

  it('with 00818, the first call that reaches the server after its repeat is not charged again', async () => {
    const ride = newRide();
    server.next = ['late'];
    await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
    await expect(rideService.addTip(ride, ANA, 100)).resolves.toBe('tip-1');
    await server.late.shift()!();
    expect(amounts()).toEqual([100]);
  });

  it('sent again when the first one never arrived, it is charged', async () => {
    const ride = newRide();
    server.next = ['lost-before', 'lost-before'];
    await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
    await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
    await rideService.addTip(ride, ANA, 100);
    expect(amounts()).toEqual([100]);
  });

  it('two taps at once are one tip', async () => {
    const ride = newRide();
    await Promise.all([rideService.addTip(ride, ANA, 100), rideService.addTip(ride, ANA, 100)]);
    expect(amounts()).toEqual([100]);
  });

  it('with another amount after a lost answer, it says what was charged and charges nothing', async () => {
    const ride = newRide();
    server.next = ['lost-after'];
    await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
    await expect(rideService.addTip(ride, ANA, 250)).rejects.toMatchObject({ code: 'TIP_ALREADY_SENT', details: { amount: 100 } });
    expect(amounts()).toEqual([100]);
    // That settles the first one: another tip from here is one the person asks for.
    await rideService.addTip(ride, ANA, 50);
    expect(amounts()).toEqual([100, 50]);
  });

  it('a second tip on purpose, on another ride or by another person is its own', async () => {
    const ride = newRide();
    const other = newRide();
    await rideService.addTip(ride, ANA, 100);
    await rideService.addTip(ride, ANA, 100);
    server.next = ['lost-after'];
    await expect(rideService.addTip(ride, ANA, 30)).rejects.toBeTruthy();
    await rideService.addTip(other, ANA, 40);
    await rideService.addTip(ride, EVA, 60);
    expect(amounts()).toEqual([100, 100, 30, 40, 60]);
    expect(new Set(server.charged.map((t) => t.p_attempt_id)).size).toBe(5);
  });

  it('after a refusal, the tip works once there is balance', async () => {
    const ride = newRide();
    server.next = ['no-balance'];
    await expect(rideService.addTip(ride, ANA, 100)).rejects.toMatchObject({ message: 'Insufficient balance for tip' });
    await rideService.addTip(ride, ANA, 100);
    expect(amounts()).toEqual([100]);
  });

  it('works as before while 00818 is not applied', async () => {
    const ride = newRide();
    server.keyed = false;
    await expect(rideService.addTip(ride, ANA, 100)).resolves.toBe('tip-1');
    expect(server.calls.map((c) => c.name)).toEqual(['add_tip_once', 'add_tip']);
    expect(server.calls[1]!.body).toEqual({ p_ride_id: ride, p_from_user_id: ANA, p_amount: 100 });
    server.next = ['no-balance'];
    await expect(rideService.addTip(ride, ANA, 100)).rejects.toMatchObject({ message: 'Insufficient balance for tip' });
    // The server said no: nothing to look for, and it goes at once.
    await rideService.addTip(ride, ANA, 60);
    expect(amounts()).toEqual([100, 60]);
  });

  // Review of #2090: 00818 can be applied, or stop being seen, between a tip and its repeat.
  describe.each([
    ['is applied in between', false, true],
    ['stops being there in between', true, false],
    ['is not there', false, false],
  ])('when 00818 %s', (_what, first, then) => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
    afterEach(() => { vi.useRealTimers(); });

    it('a tip whose answer was lost is charged once, and another one on purpose is its own', async () => {
      const ride = newRide();
      await rideService.addTip(ride, ANA, 30);
      Object.assign(server, { keyed: first, next: ['lost-after'] });
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
      server.keyed = then;
      await expect(rideService.addTip(ride, ANA, 100)).resolves.toBe('tip-2');
      expect(amounts()).toEqual([30, 100]);
      await rideService.addTip(ride, ANA, 100);
      expect(amounts()).toEqual([30, 100, 100]);
    });

    it('with another amount, it says what was charged', async () => {
      const ride = newRide();
      Object.assign(server, { keyed: first, next: ['lost-after'] });
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
      server.keyed = then;
      await expect(rideService.addTip(ride, ANA, 250)).rejects.toMatchObject({ code: 'TIP_ALREADY_SENT', details: { amount: 100 } });
      expect(amounts()).toEqual([100]);
    });

    // Review of #2090, tip-once B1: no wait proves that the first call will not reach the database.
    it('one that is not on the ride is not sent again, however long ago it went', async () => {
      const ride = newRide();
      Object.assign(server, { keyed: first, next: ['lost-before'] });
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
      server.keyed = then;
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toMatchObject({ code: 'TIP_UNCONFIRMED' });
      vi.setSystemTime(Date.now() + 10 * 60_000);
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toMatchObject({ code: 'TIP_UNCONFIRMED' });
      await expect(rideService.addTip(ride, ANA, 250)).rejects.toMatchObject({ code: 'TIP_UNCONFIRMED' });
      expect(amounts()).toEqual([]);
    });

    it('a first call that reaches the database late is the only charge, and then another one on purpose is its own', async () => {
      const ride = newRide();
      Object.assign(server, { keyed: first, next: ['late'] });
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
      vi.setSystemTime(Date.now() + 16_000);
      server.keyed = then;
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toMatchObject({ code: 'TIP_UNCONFIRMED' });
      expect(amounts()).toEqual([]);
      await server.late.shift()!();
      expect(amounts()).toEqual([100]);
      await expect(rideService.addTip(ride, ANA, 100)).resolves.toBe('tip-1');
      expect(amounts()).toEqual([100]);
      await rideService.addTip(ride, ANA, 100);
      expect(amounts()).toEqual([100, 100]);
    });

    it('sends nothing while the tips of the ride cannot be read', async () => {
      const ride = newRide();
      Object.assign(server, { keyed: first, next: ['lost-after'] });
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
      vi.setSystemTime(Date.now() + 60_000);
      Object.assign(server, { keyed: then, readsDown: true });
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
      expect(amounts()).toEqual([100]);
    });
  });

  // Review of #2090, tip-once-v3 B2: a tap that waited on a call that ended in TIP_ALREADY_SENT started an
  // attempt of its own, and the wallet paid [100, 300].
  describe.each([
    ['is there before and after', true, true],
    ['is applied in between', false, true],
    ['stops being there in between', true, false],
    ['is not there', false, false],
  ])('when 00818 %s, retries queued after a lost answer', (_what, first, then) => {
    const attempts = () => new Set(server.calls.filter((c) => c.body.p_attempt_id).map((c) => c.body.p_attempt_id)).size;

    it('all end on the tip that was charged, and none starts another attempt', async () => {
      const ride = newRide();
      Object.assign(server, { keyed: first, next: ['lost-after'] });
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
      server.keyed = then;
      const retries = await Promise.allSettled([
        rideService.addTip(ride, ANA, 200),
        rideService.addTip(ride, ANA, 300),
        rideService.addTip(ride, ANA, 150),
      ]);
      for (const retry of retries) {
        expect(retry).toMatchObject({ status: 'rejected', reason: { code: 'TIP_ALREADY_SENT', details: { amount: 100 } } });
      }
      expect(amounts()).toEqual([100]);
      expect(attempts()).toBeLessThanOrEqual(1);
      expect(server.calls.filter((c) => c.name === 'add_tip')).toHaveLength(first ? 0 : 1);
      // That settles it: a tip asked for afterwards is its own.
      await rideService.addTip(ride, ANA, 50);
      expect(amounts()).toEqual([100, 50]);
    });

    it('the same amount among them is the same tip', async () => {
      const ride = newRide();
      Object.assign(server, { keyed: first, next: ['lost-after'] });
      await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
      server.keyed = then;
      const [same, other] = await Promise.allSettled([rideService.addTip(ride, ANA, 100), rideService.addTip(ride, ANA, 300)]);
      expect(same).toMatchObject({ status: 'fulfilled', value: 'tip-1' });
      expect(other).toMatchObject({ status: 'rejected', reason: { code: 'TIP_ALREADY_SENT', details: { amount: 100 } } });
      expect(amounts()).toEqual([100]);
    });
  });

  it('retries queued while a tip may still arrive send nothing, also with other amounts', async () => {
    const ride = newRide();
    Object.assign(server, { keyed: false, next: ['late'] });
    await expect(rideService.addTip(ride, ANA, 100)).rejects.toBeTruthy();
    const retries = await Promise.allSettled([rideService.addTip(ride, ANA, 200), rideService.addTip(ride, ANA, 300)]);
    for (const retry of retries) expect(retry).toMatchObject({ status: 'rejected', reason: { code: 'TIP_UNCONFIRMED' } });
    expect(server.calls.filter((c) => c.name === 'add_tip')).toHaveLength(1);
    await server.late.shift()!();
    expect(amounts()).toEqual([100]);
    await expect(rideService.addTip(ride, ANA, 300)).rejects.toMatchObject({ code: 'TIP_ALREADY_SENT', details: { amount: 100 } });
    expect(amounts()).toEqual([100]);
  });

  it('two taps at once are one tip also without 00818, and the second amount is not charged', async () => {
    server.keyed = false;
    const ride = newRide();
    await Promise.all([rideService.addTip(ride, ANA, 100), rideService.addTip(ride, ANA, 100)]);
    expect(amounts()).toEqual([100]);
    const other = newRide();
    const [one, two] = await Promise.allSettled([rideService.addTip(other, ANA, 40), rideService.addTip(other, ANA, 70)]);
    expect(one.status).toBe('fulfilled');
    expect(two).toMatchObject({ status: 'rejected', reason: { code: 'TIP_ALREADY_SENT', details: { amount: 40 } } });
    expect(amounts()).toEqual([100, 40]);
  });
});
