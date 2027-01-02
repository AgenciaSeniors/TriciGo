// ============================================================
// TG-334 — what the offline queue promises about a rating or a support ticket:
// it goes out once, for the account that wrote it, and a final failure is told.
//
// The queue, the two services and supabase-js are the real ones; only the
// network is fake. #1826 reproduced the two bugs these cases start from: the
// third rejection looked like a success to whoever listens, and a dropped
// connection, which supabase-js reports as a plain object, used up the attempts.
// ============================================================

import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const ANA = '11111111-1111-4111-8111-111111111111';
const BETO = '22222222-2222-4222-8222-222222222222';
const DRIVER = '33333333-3333-4333-8333-333333333333';
const RIDE = '44444444-4444-4444-8444-444444444444';
const TICK = 30_000;
const TICKET = { user_id: ANA, category: 'other' as const, subject: 'Olvidé un paraguas' };
const RATING = { ride_id: RIDE, reviewer_id: ANA, reviewee_id: DRIVER, rating: 5 as const };

/** What each request to the fake server does. */
let answer: (request: { method: string; table: string; body: Record<string, unknown> }) => Response;
let tickets: Record<string, unknown>[];
let reviews: Record<string, unknown>[];
/** Who GoTrue has a session for, read by the queue before it sends an account's work. */
let session: string | null;
let requests: { method: string; table: string }[];
/** When set, requests get no answer until it resolves. */
let held: Promise<void> | null;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const noNetwork = () => { throw new TypeError('Network request failed'); };

/** Saves rows like the two tables do: the primary key, and one rating per ride and person. */
const save: typeof answer = ({ method, table, body }) => {
  const rows = table === 'support_tickets' ? tickets : reviews;
  if (method !== 'POST') return json(rows.at(-1) ?? null, rows.length ? 200 : 406);
  const repeated = rows.some((r) => (table === 'support_tickets' ? r.id === body.id : r.ride_id === body.ride_id));
  if (repeated) return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409);
  const row = { id: `made-by-the-server-${rows.length}`, ...body };
  rows.push(row);
  return json(row, 201);
};
const reject = () => json({ code: 'P0001', message: 'Ese viaje no es tuyo.' }, 400);

vi.mock('../../client', () => ({ getSupabaseClient: () => client }));
const client = createClient('https://offline.invalid', 'fixture', {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: {
    fetch: async (url, init) => {
      const request = {
        method: init?.method ?? 'GET',
        table: new URL(String(url)).pathname.split('/').pop()!,
        body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {},
      };
      requests.push({ method: request.method, table: request.table });
      await held;
      return answer(request);
    },
  },
});
vi.spyOn(client.auth, 'getSession').mockImplementation(async () =>
  ({ data: { session: session ? { user: { id: session }, access_token: `token-${session}` } : null }, error: null }) as never);

function phone() {
  const data = new Map<string, string>();
  return {
    /** It takes no write. */
    full: false,
    /** It removes nothing. */
    stuck: false,
    data,
    getAllKeys: async () => [...data.keys()],
    getItem: async (key: string) => data.get(key) ?? null,
    async setItem(key: string, value: string) {
      if (this.full) throw new Error('database or disk is full');
      data.set(key, value);
    },
    async removeItem(key: string) {
      if (this.stuck) throw new Error('database is locked');
      data.delete(key);
    },
  };
}

/** A new start of the app over what the phone has stored. */
async function start(storage = phone(), account: string | null = ANA) {
  vi.resetModules();
  const queue = await import('../offlineQueue');
  const mutations = await import('../offlineMutations');
  await queue.initOfflineQueue(storage);
  mutations.registerAllOfflineMutations();
  queue.setOfflineQueueAccount(account);
  return { ...queue, ...mutations };
}

/** What this phone still has written about somebody, in any key. */
const written = (storage: ReturnType<typeof phone>) => [...storage.data.values()].join('\n');

/** Delete the signed-in account, as Eliminar cuenta does after the server did it. */
async function deleteAccount(meanwhile = () => {}) {
  const { authService } = await import('../../services/auth.service');
  vi.spyOn(client, 'functions', 'get').mockReturnValue({ invoke: async () => { meanwhile(); return { data: {}, error: null }; } } as never);
  const deletion = authService.deleteAccount();
  await vi.advanceTimersByTimeAsync(1_000);
  await deletion;
}

const posts = (table: string) => requests.filter((r) => r.method === 'POST' && r.table === table).length;

// The first load of the real services is slow on a busy machine; it is not part of any case.
beforeAll(async () => { await import('../offlineMutations'); }, 240_000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  answer = save;
  tickets = [];
  reviews = [];
  requests = [];
  session = ANA;
  held = null;
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

/** Every request in the review service waits up to 1.5 s between its own attempts. */
async function settle<T>(work: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(2_000);
  return work;
}

describe('a connection that drops', () => {
  it('keeps the ticket through a long outage and opens it once', async () => {
    const app = await start();
    answer = noNetwork;
    expect(await app.sendTicketOrQueue(TICKET)).toBe('queued');

    // The phone still says it is connected, so the queue tries on every tick.
    await vi.advanceTimersByTimeAsync(10 * TICK);
    expect(posts('support_tickets')).toBeGreaterThan(3);
    expect(app.getPendingMutations()).toMatchObject([{ action: 'support.createTicket', retries: 0 }]);
    expect(app.getFailedMutations()).toEqual([]);

    answer = save;
    await vi.advanceTimersByTimeAsync(TICK);
    expect(tickets).toMatchObject([{ user_id: ANA, subject: TICKET.subject }]);
    expect(app.getPendingCount()).toBe(0);
  });

  it.each([
    ['PostgREST without its database', () => json({ code: 'PGRST002', message: 'Could not query the database' }, 503)],
    ['a gateway without an answer', () => new Response('<html>Bad gateway</html>', { status: 502 })],
  ])('does not count %s as a rejection', async (_name, down) => {
    for (const send of ['sendTicketOrQueue', 'sendReviewOrQueue'] as const) {
      const app = await start();
      answer = down;
      const params = (send === 'sendTicketOrQueue' ? TICKET : RATING) as never;
      expect(await settle(app[send](params))).toBe('queued');
      await vi.advanceTimersByTimeAsync(10 * TICK);
      expect(app.getPendingCount()).toBe(1);
      expect(app.getFailedMutations()).toEqual([]);
      app.setOnlineStatus(false);
    }
  });

  // Review of 0649e6178: the ticket was saved, its answer got lost and the phone was full. The form
  // stayed open, and the next touch opened a second ticket.
  it('sending the same form again after nothing could be kept opens one ticket', async () => {
    const storage = phone();
    const app = await start(storage);
    storage.full = true;
    answer = (request) => { save(request); return noNetwork(); };
    await expect(app.sendTicketOrQueue(TICKET)).rejects.toThrow();
    expect([tickets.length, app.getPendingCount()]).toEqual([1, 0]);
    // Again with the same, and it is kept this time: it still is one ticket when it goes out.
    storage.full = false;
    answer = noNetwork;
    expect(await app.sendTicketOrQueue(TICKET)).toBe('queued');
    answer = save;
    await vi.advanceTimersByTimeAsync(TICK);
    expect([tickets.length, app.getPendingCount()]).toEqual([1, 0]);
    // Once it is out, writing the same again is another ticket.
    expect(await app.sendTicketOrQueue(TICKET)).toBe('sent');
    expect(tickets).toHaveLength(2);
  });

  it('a form edited after that failure is another ticket: its text is not lost', async () => {
    const storage = phone();
    const app = await start(storage);
    storage.full = true;
    answer = (request) => { save(request); return noNetwork(); };
    await expect(app.sendTicketOrQueue(TICKET)).rejects.toThrow();
    answer = save;
    expect(await app.sendTicketOrQueue({ ...TICKET, subject: 'Con más detalle' })).toBe('sent');
    expect(tickets.map((ticket) => ticket.subject)).toEqual([TICKET.subject, 'Con más detalle']);
  });

  // Seen in the emulator: a ticket sent again every 4 to 6 seconds. Each failure makes the apps ask
  // NetInfo again, and its answer ("still connected") came back here as news.
  it('waits for the tick when the phone only repeats that it is connected', async () => {
    const app = await start();
    let asked = 0;
    answer = () => {
      // At most every 5 s, like the listener of the two apps.
      if (Date.now() - asked >= 5_000) {
        asked = Date.now();
        setTimeout(() => app.setOnlineStatus(true), 5_000);
      }
      return noNetwork();
    };
    await app.sendTicketOrQueue(TICKET);
    await vi.advanceTimersByTimeAsync(4 * TICK);
    // The person's, one more at the first answer of NetInfo, and one on each tick.
    expect(posts('support_tickets')).toBeLessThanOrEqual(6);

    answer = save;
    app.setOnlineStatus(false);
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(tickets).toHaveLength(1);
  });

  it('keeps a rating too, and it reaches the server after a restart', async () => {
    const storage = phone();
    const app = await start(storage);
    answer = noNetwork;
    expect(await settle(app.sendReviewOrQueue(RATING))).toBe('queued');

    answer = save;
    await start(storage);
    await vi.advanceTimersByTimeAsync(0);
    expect(reviews).toMatchObject([{ ride_id: RIDE, reviewer_id: ANA, rating: 5 }]);
  });
});

// The driver's assistant (TG-38). The server knows the words of a card too, not only its id (00801).
describe('the ticket of a card', () => {
  const CARD = { id: '55555555-5555-4555-8555-555555555555', user_id: ANA, category: 'payment_issue' as const, subject: 'Un cobro', description: 'Me quitaron 450' };
  const ANOTHER = '66666666-6666-4666-8666-666666666666';
  const cards: typeof answer = ({ table, body }) => {
    if (table !== 'send_assistant_ticket') return reject();
    const there = tickets.find((ticket) => ticket.p_id === body.p_id || ticket.p_text === body.p_text);
    if (!there) tickets.push(body);
    return json((there ?? body).p_id);
  };

  it('goes to its own function, and what comes back is the ticket that the server has', async () => {
    answer = cards;
    const app = await start();
    expect(await app.sendCardTicketOrQueue(CARD)).toEqual({ delivery: 'sent', id: CARD.id });
    expect(await app.sendCardTicketOrQueue({ ...CARD, id: ANOTHER })).toEqual({ delivery: 'sent', id: CARD.id });
    expect(tickets).toEqual([{ p_id: CARD.id, p_category: 'payment_issue', p_subject: 'Un cobro', p_text: 'Me quitaron 450' }]);
    expect(app.getPendingCount()).toBe(0);
  });

  it('waits on the phone when its answer is lost, also after a restart, and is one', async () => {
    const storage = phone();
    answer = (request) => { cards(request); return noNetwork(); };
    expect(await (await start(storage)).sendCardTicketOrQueue(CARD)).toEqual({ delivery: 'queued', id: null });
    answer = cards;
    const app = await start(storage);
    const heard = vi.fn();
    app.onQueuedWorkSent('support.createTicket', heard);
    await vi.advanceTimersByTimeAsync(TICK);
    expect(app.getPendingCount()).toBe(0);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(tickets).toHaveLength(1);
    expect(posts('support_tickets')).toBe(0);
  });

  it.each([
    ['a session that had expired', () => json({ code: 'PGRST303', message: 'JWT expired' }, 401)],
    ['a database that ran out of time', () => json({ code: '57014', message: 'canceling statement due to statement timeout' }, 500)],
    ['a gateway with no answer', () => new Response('<html></html>', { status: 503 })],
  ])('%s is not a no', async (_what, reply) => {
    answer = reply;
    const app = await start();
    expect(await app.sendCardTicketOrQueue(CARD)).toEqual({ delivery: 'queued', id: null });
    expect(app.getPendingCount()).toBe(1);
  });

  it('a no reaches the card, which still has the words, and nothing waits', async () => {
    answer = reject;
    const app = await start();
    await expect(app.sendCardTicketOrQueue(CARD)).rejects.toMatchObject({ code: 'P0001' });
    await expect(app.sendCardTicketOrQueue({ ...CARD, id: 'x' })).rejects.toThrow();
    expect(app.getPendingCount()).toBe(0);
    expect(posts('send_assistant_ticket')).toBe(1);
  });
});

// The passenger's (TG-38, 00886). Review of #2238: it was sent straight, and the text and its id were lost with the screen.
describe('the ticket of a card of the passenger app', () => {
  const CARD = { id: '77777777-7777-4777-8777-777777777777', user_id: ANA, category: 'ride_issue' as const, subject: 'Problema con un viaje', description: 'Me cobró 500 de más', ride_id: RIDE };
  const SENT = { p_id: CARD.id, p_category: 'ride_issue', p_subject: 'Problema con un viaje', p_text: 'Me cobró 500 de más', p_ride_id: RIDE };
  const cards: typeof answer = ({ table, body }) => {
    if (table !== 'send_rider_assistant_ticket') return reject();
    const there = tickets.find((ticket) => ticket.p_id === body.p_id || (ticket.p_text === body.p_text && ticket.p_ride_id === body.p_ride_id));
    if (!there) tickets.push(body);
    return json((there ?? body).p_id);
  };
  beforeEach(() => { answer = cards; });

  it('goes to their own function with its trip, and what comes back is the ticket that the server has', async () => {
    const app = await start();
    expect(await app.sendCardTicketOrQueue(CARD, 'rider')).toEqual({ delivery: 'sent', id: CARD.id });
    expect(tickets).toEqual([SENT]);
    expect(await app.sendCardTicketOrQueue({ ...CARD, id: DRIVER, description: 'Otra cosa', ride_id: undefined }, 'rider')).toEqual({ delivery: 'sent', id: DRIVER });
    expect(tickets[1]).toMatchObject({ p_text: 'Otra cosa', p_ride_id: null });
    expect(app.getPendingCount()).toBe(0);
  });

  it('written without a connection, outlives the app, and is one with its trip when the connection is back', async () => {
    const storage = phone();
    const before = await start(storage);
    before.setOnlineStatus(false);
    expect(await before.sendCardTicketOrQueue(CARD, 'rider')).toEqual({ delivery: 'queued', id: null });
    expect(requests).toEqual([]);
    vi.clearAllTimers();

    const app = await start(storage);
    await vi.advanceTimersByTimeAsync(3 * TICK);
    expect(tickets).toEqual([SENT]);
    expect([posts('send_rider_assistant_ticket'), app.getPendingCount(), storage.data.size]).toEqual([1, 0, 0]);
  });

  it('is on the phone before its first request, and is one when the app is closed meanwhile', async () => {
    const storage = phone();
    const before = await start(storage);
    // The server takes it, and the answer never comes.
    answer = (request) => { cards(request); return new Promise(() => {}) as never; };
    void before.sendCardTicketOrQueue(CARD, 'rider');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(written(storage)).toContain('Me cobró 500 de más');
    vi.clearAllTimers();

    answer = cards;
    const app = await start(storage);
    await vi.advanceTimersByTimeAsync(5 * TICK);
    expect(tickets).toEqual([SENT]);
    expect([posts('send_rider_assistant_ticket'), app.getPendingCount(), storage.data.size]).toEqual([2, 0, 0]);
  });

  it('never goes out with the session of somebody else', async () => {
    const storage = phone();
    const before = await start(storage);
    before.setOnlineStatus(false);
    await before.sendCardTicketOrQueue(CARD, 'rider');
    vi.clearAllTimers();

    session = BETO;
    const other = await start(storage, BETO);
    await vi.advanceTimersByTimeAsync(5 * TICK);
    expect([requests, other.getPendingCount(), other.getFailedMutations()]).toEqual([[], 0, []]);
    vi.clearAllTimers();

    session = ANA;
    await start(storage);
    await vi.advanceTimersByTimeAsync(3 * TICK);
    expect(tickets).toEqual([SENT]);
  });

  it('a no reaches the card, which still has the words, and nothing waits', async () => {
    answer = reject;
    const app = await start();
    await expect(app.sendCardTicketOrQueue(CARD, 'rider')).rejects.toMatchObject({ code: 'P0001' });
    await vi.advanceTimersByTimeAsync(5 * TICK);
    expect([app.getPendingCount(), posts('send_rider_assistant_ticket')]).toEqual([0, 1]);
  });

  it('one that waited and is refused for good is told, and can be tried again', async () => {
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendCardTicketOrQueue(CARD, 'rider');
    answer = reject;
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(60 * TICK);
    expect(app.getFailedMutations()).toMatchObject([{ action: 'support.createTicket' }]);
    expect(posts('send_rider_assistant_ticket')).toBe(3);

    answer = cards;
    await app.retryFailedMutation(app.getFailedMutations()[0]!.id);
    await vi.advanceTimersByTimeAsync(3 * TICK);
    expect(tickets).toEqual([SENT]);
    expect(app.getFailedMutations()).toEqual([]);
  });
});

describe('an answer that is lost', () => {
  it('opens one ticket when the first request was saved and only its answer got lost', async () => {
    const app = await start();
    answer = (request) => { save(request); return noNetwork(); };
    expect(await app.sendTicketOrQueue(TICKET)).toBe('queued');
    expect(tickets).toHaveLength(1);

    answer = save;
    await vi.advanceTimersByTimeAsync(TICK);
    expect(posts('support_tickets')).toBe(2);
    expect(tickets).toHaveLength(1);
    expect(app.getPendingCount()).toBe(0);
    expect(app.getFailedMutations()).toEqual([]);
  });

  // Review of #2033, R1: the server has it, and only reading it back fails.
  it.each([
    ['ticket', 'sendTicketOrQueue', TICKET, 'support_tickets'],
    ['rating', 'sendReviewOrQueue', RATING, 'reviews'],
  ] as const)('does not call a saved %s unsent because reading it back fails', async (_what, send, params, table) => {
    const app = await start();
    answer = (request) => { if (request.method === 'POST') save(request); return noNetwork(); };
    expect(await settle(app[send](params as never))).toBe('queued');

    answer = (request) => (request.method === 'POST' ? save(request) : json({ code: 'PGRST002', message: 'Could not query the database' }, 503));
    await vi.advanceTimersByTimeAsync(10 * TICK);
    expect(app.getFailedMutations()).toEqual([]);
    expect(posts(table)).toBeGreaterThan(4);
    expect(app.getPendingMutations()).toMatchObject([{ retries: 0 }]);

    answer = save;
    await vi.advanceTimersByTimeAsync(TICK);
    expect(app.getPendingCount()).toBe(0);
    expect(table === 'reviews' ? reviews : tickets).toHaveLength(1);
  });

  it('keeps one rating per ride, as the server does: the first one', async () => {
    const app = await start();
    app.setOnlineStatus(false);
    expect(await app.sendReviewOrQueue(RATING)).toBe('queued');
    expect(await app.sendReviewOrQueue({ ...RATING, rating: 2 })).toBe('already');
    expect(app.getPendingCount()).toBe(1);

    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(reviews).toMatchObject([{ ride_id: RIDE, rating: 5 }]);
  });

  // Codex, offline-one-queue-v6, R1.
  it('opens one ticket for one that an earlier version kept without an id', async () => {
    const storage = phone();
    await storage.setItem('@tricigo/offline-queue', JSON.stringify([
      { id: 'old-1', action: 'support.createTicket', params: [TICKET], timestamp: Date.now(), retries: 0 },
    ]));
    answer = (request) => { save(request); return noNetwork(); };
    await start(storage);
    await vi.advanceTimersByTimeAsync(0);
    expect(tickets).toHaveLength(1);

    answer = save;
    const app = await start(storage);
    await vi.advanceTimersByTimeAsync(TICK);
    expect(tickets).toHaveLength(1);
    expect([app.getPendingCount(), app.getFailedMutations()]).toEqual([0, []]);
  });

  // R3: kept, it would never go out.
  it('does not keep what the server will never take', async () => {
    const app = await start();
    app.setOnlineStatus(false);
    await expect(app.sendReviewOrQueue({ ...RATING, comment: 'a'.repeat(1001) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(app.sendTicketOrQueue({ ...TICKET, description: 'a'.repeat(5001) })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(app.getPendingCount()).toBe(0);
  });
});

describe('a final failure', () => {
  /** What a banner is told from the third attempt on. */
  async function lastEvents(lastAnswer: typeof answer) {
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    answer = reject;
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(2 * TICK);
    expect(posts('support_tickets')).toBe(2);
    answer = lastAnswer;
    const events: { waiting: number; failed: number }[] = [];
    app.onQueueChange((waiting, _status, failed) => events.push({ waiting: waiting.length, failed: failed.length }));
    await vi.advanceTimersByTimeAsync(TICK);
    expect(posts('support_tickets')).toBe(3);
    requests = [];
    return { app, last: events.at(-1) };
  }

  it('is not the same news as a success', async () => {
    expect((await lastEvents(save)).last).toEqual({ waiting: 0, failed: 0 });
    expect((await lastEvents(reject)).last).toEqual({ waiting: 0, failed: 1 });
  });

  it('stays after a restart, and is not sent again by itself', async () => {
    const storage = phone();
    const app = await start(storage);
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    answer = reject;
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(3 * TICK);
    expect(app.getFailedMutations()).toHaveLength(1);

    answer = save;
    const restarted = await start(storage);
    await vi.advanceTimersByTimeAsync(10 * TICK);
    expect(restarted.getFailedMutations()).toMatchObject([{ action: 'support.createTicket' }]);
    expect(restarted.getPendingCount()).toBe(0);
    expect(tickets).toEqual([]);

    await restarted.retryFailedMutation(restarted.getFailedMutations()[0]!.id);
    await vi.advanceTimersByTimeAsync(0);
    expect(tickets).toMatchObject([{ subject: TICKET.subject }]);
    expect(restarted.getFailedMutations()).toEqual([]);
  });

  it('comes back at once when the person tries again and it is rejected again', async () => {
    const { app } = await lastEvents(reject);
    await app.retryFailedMutation(app.getFailedMutations()[0]!.id);
    await vi.advanceTimersByTimeAsync(0);
    expect(posts('support_tickets')).toBe(1);
    expect(app.getFailedMutations()).toHaveLength(1);

    await app.discardFailedMutation(app.getFailedMutations()[0]!.id);
    expect(app.getFailedMutations()).toEqual([]);
  });

  it('does not hold back the work behind it', async () => {
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    await app.sendReviewOrQueue(RATING);
    answer = (request) => (request.table === 'support_tickets' ? reject() : save(request));
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(reviews).toHaveLength(1);
    expect(app.getPendingMutations()).toMatchObject([{ action: 'support.createTicket', retries: 1 }]);
  });
});

describe('two accounts on one phone', () => {
  it('sends and shows each one only its own work', async () => {
    const storage = phone();
    const app = await start(storage);
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    expect(app.getPendingCount()).toBe(1);

    app.setOfflineQueueAccount(null);
    expect(app.getPendingCount()).toBe(0);
    session = BETO;
    app.setOfflineQueueAccount(BETO);
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(5 * TICK);
    expect(app.getPendingCount()).toBe(0);
    expect(requests).toEqual([]);

    session = ANA;
    app.setOfflineQueueAccount(ANA);
    await vi.advanceTimersByTimeAsync(0);
    expect(tickets).toMatchObject([{ user_id: ANA }]);
  });

  it('waits for the session of the account the app shows', async () => {
    // The app can show the profile it saved while the session is not there: the
    // server would reject the ticket as anonymous and use up its attempts.
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    session = null;
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(5 * TICK);
    expect(requests).toEqual([]);
    expect(app.getPendingMutations()).toMatchObject([{ retries: 0 }]);

    session = ANA;
    await vi.advanceTimersByTimeAsync(TICK);
    expect(tickets).toHaveLength(1);
  });

  it('forgets the work of a deleted account and keeps the other one\'s', async () => {
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    await app.sendTicketOrQueue({ ...TICKET, user_id: BETO });

    await deleteAccount();
    expect(app.getPendingCount()).toBe(0);
    app.setOfflineQueueAccount(BETO);
    expect(app.getPendingCount()).toBe(1);
  });

  // Codex, offline-one-queue-v6, B3: only the later requests looked at the session.
  it.each([
    ['the session of the next account', BETO],
    ['no session', null],
  ])('sends nothing the first time either with %s, and keeps it for its account', async (_what, now) => {
    const storage = phone();
    let ready!: () => void;
    const { getAllKeys } = storage;
    storage.getAllKeys = async () => { await new Promise<void>((resolve) => { ready = resolve; }); return getAllKeys(); };
    vi.resetModules();
    const queue = await import('../offlineQueue');
    const mutations = await import('../offlineMutations');
    void queue.initOfflineQueue(storage);
    mutations.registerAllOfflineMutations();
    queue.setOfflineQueueAccount(ANA);
    const delivery = mutations.sendTicketOrQueue(TICKET);
    await vi.advanceTimersByTimeAsync(0);

    // The account changes while the queue starts.
    session = now;
    queue.setOfflineQueueAccount(now);
    storage.getAllKeys = getAllKeys;
    ready();
    expect(await delivery).toBe('queued');
    await vi.advanceTimersByTimeAsync(3 * TICK);
    expect(requests).toEqual([]);

    session = ANA;
    queue.setOfflineQueueAccount(ANA);
    await vi.advanceTimersByTimeAsync(0);
    expect(tickets).toMatchObject([{ user_id: ANA, subject: TICKET.subject }]);
  });

  it('keeps for its account one rejected because the account had just left', async () => {
    const app = await start();
    answer = () => {
      session = BETO;
      app.setOfflineQueueAccount(BETO);
      return json({ code: '42501', message: 'new row violates row-level security policy' }, 403);
    };
    expect(await app.sendTicketOrQueue(TICKET)).toBe('queued');
    answer = save;
    session = ANA;
    app.setOfflineQueueAccount(ANA);
    await vi.advanceTimersByTimeAsync(0);
    expect(tickets).toHaveLength(1);
  });

  // Review of #2033, B3: the account can change while the queue waits for the session.
  it('sends nothing of one account with the session of the next one', async () => {
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    let answerSession!: () => void;
    vi.spyOn(client.auth, 'getSession').mockImplementationOnce(() => new Promise((resolve) => {
      answerSession = () => resolve({ data: { session: { user: { id: BETO } } }, error: null } as never);
    }));
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);

    session = BETO;
    app.setOfflineQueueAccount(BETO);
    answerSession();
    await vi.advanceTimersByTimeAsync(0);
    expect(posts('support_tickets')).toBe(0);

    session = ANA;
    app.setOfflineQueueAccount(ANA);
    expect(app.getPendingMutations()).toMatchObject([{ retries: 0 }]);
  });

  it('does not hold against one account a rejection that came once it had left', async () => {
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    answer = () => {
      session = BETO;
      app.setOfflineQueueAccount(BETO);
      return json({ code: '42501', message: 'new row violates row-level security policy' }, 403);
    };
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(posts('support_tickets')).toBe(1);

    answer = save;
    session = ANA;
    app.setOfflineQueueAccount(ANA);
    expect(app.getPendingMutations()).toMatchObject([{ retries: 0 }]);
    await vi.advanceTimersByTimeAsync(0);
    expect(tickets).toHaveLength(1);
  });
});

describe('a deleted account', () => {
  /** A ticket on its way when something happens to the account, and the connection that then drops. */
  async function sendingWhen(happens: (app: Awaited<ReturnType<typeof start>>) => Promise<void>) {
    const storage = phone();
    const app = await start(storage);
    let drop!: () => void;
    const dropped = new Promise<void>((resolve) => { drop = resolve; });
    held = dropped;
    answer = noNetwork;
    const delivery = app.sendTicketOrQueue(TICKET).then((d) => d, (err: unknown) => err);
    await vi.advanceTimersByTimeAsync(0);
    await happens(app);
    drop();
    return { app, storage, delivery: await delivery };
  }

  // Review of #2033, B2.
  it('does not get its ticket back from a request that was still out', async () => {
    const { storage, delivery } = await sendingWhen(async () => { await deleteAccount(); });
    expect(delivery).not.toBe('queued');
    expect(written(storage)).not.toContain(TICKET.subject);
    const restarted = await start(storage);
    expect(restarted.getPendingCount()).toBe(0);
  });

  it('is forgotten too when its session ends before the answer to the deletion', async () => {
    const storage = phone();
    const app = await start(storage);
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    await deleteAccount(() => { session = null; app.setOfflineQueueAccount(null); });
    expect(written(storage)).not.toContain(TICKET.subject);
  });

  it('is not the same as signing out: that ticket waits for its account', async () => {
    const { app, storage, delivery } = await sendingWhen(async (running) => { running.setOfflineQueueAccount(null); });
    expect(delivery).toBe('queued');
    expect(app.getPendingCount()).toBe(0);
    expect((await start(storage)).getPendingCount()).toBe(1);
  });

  // Review of #2033, B4: a phone that does not take the change.
  async function deletedOnAPhone(fault: 'full' | 'stuck' | 'both', other: boolean) {
    const storage = phone();
    const app = await start(storage);
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    if (other) await app.sendTicketOrQueue({ ...TICKET, user_id: BETO, subject: 'De Beto' });
    storage.full = fault !== 'stuck';
    storage.stuck = fault !== 'full';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await deleteAccount();
    app.setOfflineQueueAccount(null);
    return storage;
  }

  it('leaves nothing on a full phone, and the work of the other account stays', async () => {
    const storage = await deletedOnAPhone('full', true);
    expect(written(storage)).not.toContain(TICKET.subject);
    expect(written(storage)).toContain('De Beto');
  });

  it('is cleaned at the next start when the phone could not remove its work', async () => {
    const storage = await deletedOnAPhone('stuck', true);
    expect(written(storage)).toContain(TICKET.subject);
    storage.stuck = false;
    session = null;
    await start(storage, null);
    await vi.advanceTimersByTimeAsync(0);
    expect(written(storage)).not.toContain(TICKET.subject);
    expect(written(storage)).toContain('De Beto');
    expect(storage.data.size).toBe(1);
  });

  it('is cleaned as soon as the phone takes changes again', async () => {
    const storage = await deletedOnAPhone('both', true);
    storage.full = false;
    storage.stuck = false;
    await vi.advanceTimersByTimeAsync(TICK);
    expect(written(storage)).not.toContain(TICKET.subject);
    expect(written(storage)).toContain('De Beto');
  });
});

it('does not say something was discarded while the phone still has it', async () => {
  const storage = phone();
  const app = await start(storage);
  app.setOnlineStatus(false);
  await app.sendTicketOrQueue(TICKET);
  answer = reject;
  app.setOnlineStatus(true);
  await vi.advanceTimersByTimeAsync(3 * TICK);
  const { id } = app.getFailedMutations()[0]!;

  storage.stuck = true;
  expect(await app.discardFailedMutation(id)).toBe(false);
  expect(app.getFailedMutations()).toHaveLength(1);

  storage.stuck = false;
  expect(await app.discardFailedMutation(id)).toBe(true);
  expect(app.getFailedMutations()).toEqual([]);
  expect((await start(storage)).getFailedMutations()).toEqual([]);
});

it('does not wait a month when the phone clock was a month ahead at the rejection', async () => {
  const app = await start();
  app.setOnlineStatus(false);
  await app.sendTicketOrQueue(TICKET);
  const now = Date.now();
  vi.setSystemTime(now + 30 * 24 * 60 * 60 * 1000);
  answer = reject;
  app.setOnlineStatus(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(app.getPendingMutations()).toMatchObject([{ retries: 1 }]);

  vi.setSystemTime(now);
  answer = save;
  await vi.advanceTimersByTimeAsync(TICK);
  expect(tickets).toHaveLength(1);
});

it('says it could not keep the work when the phone cannot store it', async () => {
  const storage = phone();
  const app = await start(storage);
  storage.full = true;
  app.setOnlineStatus(false);
  await expect(app.sendTicketOrQueue(TICKET)).rejects.toMatchObject({ code: 'OFFLINE_QUEUE_STORAGE_FAILED' });
  expect(app.getPendingCount()).toBe(0);
});

it('tells the person right away when the server rejects it with a connection', async () => {
  const app = await start();
  answer = reject;
  await expect(app.sendTicketOrQueue(TICKET)).rejects.toMatchObject({ code: 'P0001' });
  expect(app.getPendingCount()).toBe(0);
});

// Reviewers of #2033, 2026-12-24.
describe('the app is closed while the first request is out', () => {
  it.each(['sendReviewOrQueue', 'sendTicketOrQueue'] as const)('%s: it was on the phone before it, and goes out once', async (send) => {
    const storage = phone();
    const app = await start(storage);
    let saved = false;
    // The server takes it, and the answer never comes.
    answer = (request) => { if (request.method === 'POST' && !saved) { saved = true; save(request); } return new Promise(() => {}) as never; };
    void app[send]((send === 'sendTicketOrQueue' ? TICKET : RATING) as never);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(storage.data.size).toBe(1);
    // Its own screen is waiting for the answer: nothing else says that it waits.
    expect(app.getPendingCount()).toBe(0);

    vi.clearAllTimers();
    answer = save;
    const again = await start(storage);
    await vi.advanceTimersByTimeAsync(5 * TICK);
    expect([tickets.length + reviews.length, again.getPendingCount(), again.getFailedMutations().length]).toEqual([1, 0, 0]);
    expect(storage.data.size).toBe(0);
  });
});

describe('a server that is there and could not run one', () => {
  const stalled = () => json({ code: '57014', message: 'canceling statement due to statement timeout' }, 500);

  it.each(['sendTicketOrQueue', 'sendReviewOrQueue'] as const)('%s waits, and is not a failure', async (send) => {
    const app = await start();
    app.setOnlineStatus(false);
    await app[send]((send === 'sendTicketOrQueue' ? TICKET : RATING) as never);
    answer = stalled;
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(10 * TICK);
    expect([app.getPendingCount(), app.getFailedMutations()]).toEqual([1, []]);
    answer = save;
    await vi.advanceTimersByTimeAsync(2 * TICK);
    expect(app.getPendingCount()).toBe(0);
  });

  it.each([
    ['out of time', stalled],
    ['504', () => new Response('<html>', { status: 504 })],
  ])('%s: what is behind it goes out', async (_name, stuck) => {
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendReviewOrQueue(RATING);
    await app.sendTicketOrQueue(TICKET);
    answer = (request) => (request.table !== 'reviews' ? save(request) : request.method === 'POST' ? stuck() : json([], 200));
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(10 * TICK);
    expect(tickets).toHaveLength(1);
    // Once a tick, with the service's own three tries.
    expect(posts('reviews')).toBeLessThanOrEqual(3 * 11);
  });

  it('a token that had expired is not a rejection either', async () => {
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendTicketOrQueue(TICKET);
    answer = () => json({ code: 'PGRST303', message: 'JWT expired' }, 401);
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(10 * TICK);
    expect([app.getPendingCount(), app.getFailedMutations()]).toEqual([1, []]);
  });
});

it('one request without an answer does not put the whole app offline', async () => {
  const app = await start();
  answer = noNetwork;
  expect(await settle(app.sendTicketOrQueue(TICKET))).toBe('queued');
  expect(app.getOnlineStatus()).toBe(true);
  app.setOnlineStatus(false);
  expect(app.getOnlineStatus()).toBe(false);
});

describe('two ratings of a ride at the same moment', () => {
  it('the second counts when the first is rejected', async () => {
    const app = await start();
    answer = (request) => (request.body.rating === 1 ? reject() : save(request));
    const first = app.sendReviewOrQueue({ ...RATING, rating: 1 }).catch(() => 'rejected');
    const second = app.sendReviewOrQueue(RATING);
    await vi.advanceTimersByTimeAsync(5_000);
    expect([await first, await second]).toEqual(['rejected', 'sent']);
    expect(reviews.map((r) => r.rating)).toEqual([5]);
  });

  it('"Reintentar" on the one that failed, while the corrected one is out, does not get ahead of it', async () => {
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendReviewOrQueue({ ...RATING, rating: 1 });
    answer = reject;
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(6 * TICK);
    const [failed] = app.getFailedMutations();
    answer = (request) => (request.method === 'POST' && request.body.rating === 5
      ? new Promise((done) => setTimeout(() => done(save(request)), 3_000)) as never : save(request));
    const corrected = app.sendReviewOrQueue(RATING);
    await vi.advanceTimersByTimeAsync(500);
    void app.retryFailedMutation(failed!.id);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await corrected).toBe('sent');
    expect(reviews.map((r) => r.rating)).toEqual([5]);
    expect(app.getFailedMutations()).toEqual([]);
  });

  it('a corrected one the server rejects leaves the notice of the first', async () => {
    const app = await start();
    app.setOnlineStatus(false);
    await app.sendReviewOrQueue({ ...RATING, rating: 1 });
    answer = reject;
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(6 * TICK);
    const again = app.sendReviewOrQueue(RATING).catch(() => 'rejected');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await again).toBe('rejected');
    expect(app.getFailedMutations().map((m) => (m.params[0] as { rating: number }).rating)).toEqual([1]);
  });
});

it('the answer to the deletion is lost: GoTrue says the account is gone, and nothing of it stays', async () => {
  const storage = phone();
  const app = await start(storage);
  app.setOnlineStatus(false);
  await app.sendTicketOrQueue(TICKET);
  const { authService } = await import('../../services/auth.service');
  vi.spyOn(client, 'functions', 'get').mockReturnValue({ invoke: async () => ({ data: null, error: new Error('Failed to send a request to the Edge Function') }) } as never);
  answer = () => json({ code: 403, error_code: 'user_not_found' }, 403);
  const deletion = authService.deleteAccount();
  await vi.advanceTimersByTimeAsync(1_000);
  await deletion;
  expect(written(storage)).not.toContain(TICKET.subject);
});
