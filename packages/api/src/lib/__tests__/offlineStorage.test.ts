// ============================================================
// TG-334 — what the offline queue leaves on the phone when the storage fails.
//
// Review of #2033 at 0604addfd. The queue used to be one list, read whole and
// written back whole. A failed read, a failed write or the rating of another
// account could each take away work that nobody sent or discarded.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({ user: 'ana' as string | null }));
vi.mock('../../services/_caller', () => ({ currentCallerId: async () => session.user }));

const LIST = '@tricigo/offline-queue';
const TICK = 30_000;

/** A phone whose next calls can be made to fail, by method and by key. */
function phone() {
  const data = new Map<string, string>();
  const refuse: { method: string; times: number; key?: (key: string) => boolean }[] = [];
  const call = async <T>(method: string, key: string, work: () => T): Promise<T> => {
    // A real phone answers later: whoever asked first has not finished when the next one asks.
    await Promise.resolve();
    const rule = refuse.find((r) => r.method === method && r.times > 0 && (r.key?.(key) ?? true));
    if (rule) { rule.times -= 1; throw new Error('database or disk is full'); }
    return work();
  };
  return {
    data,
    fail: (method: 'getAllKeys' | 'getItem' | 'setItem' | 'removeItem', times = Infinity, key?: (key: string) => boolean) =>
      refuse.push({ method, times, key }),
    heal: () => { refuse.length = 0; },
    getAllKeys: () => call('getAllKeys', '', () => [...data.keys()]),
    getItem: (key: string) => call('getItem', key, () => data.get(key) ?? null),
    setItem: (key: string, value: string) => call('setItem', key, () => { data.set(key, value); }),
    removeItem: (key: string) => call('removeItem', key, () => { data.delete(key); }),
  };
}

type Work = { by: string; ride?: string; text: string };

/** A new start of the app over what the phone has stored. */
async function start(storage: ReturnType<typeof phone>, account = 'ana') {
  // The process before this one is gone, with its ticks.
  vi.clearAllTimers();
  vi.resetModules();
  session.user = account;
  const queue = await import('../offlineQueue');
  const sent: string[] = [];
  let answer = async (work: Work) => { sent.push(work.text); };
  const run = (work: unknown) => answer(work as Work);
  const loaded = queue.initOfflineQueue(storage);
  queue.registerOfflineMutation('ticket', run, { owner: (w) => (w as Work).by });
  queue.registerOfflineMutation('rating', run, { owner: (w) => (w as Work).by, key: (w) => (w as Work).ride });
  queue.setOnlineStatus(false);
  queue.setOfflineQueueAccount(account);
  await loaded;
  const texts = (list: { params: unknown[] }[]) => list.map((m) => (m.params[0] as Work).text);
  return {
    ...queue,
    sent,
    reject: (first = () => {}, error = new Error('Ese viaje no es tuyo.')) => { answer = async () => { first(); throw error; }; },
    hold: (until: Promise<void>) => { answer = async (work) => { await until; sent.push(work.text); }; },
    accept: () => { answer = async (work) => { sent.push(work.text); }; },
    ticket: (text: string, by = account) => queue.executeOrQueue('ticket', { by, text }),
    rating: (text: string, by = account) => queue.executeOrQueue('rating', { by, ride: 'r1', text }),
    waiting: () => texts(queue.getPendingMutations()).sort(),
    failed: () => texts(queue.getFailedMutations()).sort(),
    failedId: (text: string) => queue.getFailedMutations().find((m) => (m.params[0] as Work).text === text)!.id,
  };
}

/** How earlier versions stored the queue. */
const listed = (action: string, params: Work, extra = {}) =>
  ({ id: `old-${params.text}`, action, params: [params], timestamp: Date.now(), retries: 0, ...extra });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

const everyRead = [['the list of keys', 'getAllKeys'], ['the entries', 'getItem']] as const;

describe('a phone that cannot be read at the start', () => {
  it.each(everyRead)('keeps the tickets it had when %s fail and another is written', async (_what, method) => {
    const storage = phone();
    await (await start(storage)).ticket('uno');

    storage.fail(method);
    const app = await start(storage);
    await app.ticket('dos');
    storage.heal();

    expect((await start(storage)).waiting()).toEqual(['dos', 'uno']);
  });

  it.each(everyRead)('shows and sends them once %s can be read, without another start', async (_what, method) => {
    const storage = phone();
    await (await start(storage)).ticket('uno');
    storage.fail(method);
    const app = await start(storage);
    expect(app.waiting()).toEqual([]);

    storage.heal();
    await vi.advanceTimersByTimeAsync(TICK);
    expect(app.waiting()).toEqual(['uno']);
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.sent).toEqual(['uno']);
    expect((await start(storage)).waiting()).toEqual([]);
  });

  it('does not lose the others because one entry cannot be read', async () => {
    const storage = phone();
    const before = await start(storage);
    await before.ticket('uno');
    await before.ticket('dos');
    storage.fail('getItem', 1, (key) => key !== LIST);
    const app = await start(storage);
    expect(app.waiting()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(TICK);
    expect(app.waiting()).toEqual(['dos', 'uno']);
  });
});

describe('two things at once and a phone that refuses one', () => {
  /** Two tickets the server rejected for good. */
  async function twoFailed() {
    const storage = phone();
    await storage.setItem(LIST, JSON.stringify([
      listed('ticket', { by: 'ana', text: 'uno' }, { retries: 3, failedAt: 1 }),
      listed('ticket', { by: 'ana', text: 'dos' }, { retries: 3, failedAt: 1 }),
    ]));
    const app = await start(storage);
    expect(app.failed()).toEqual(['dos', 'uno']);
    return { storage, app };
  }
  /** The next change of the phone fails, however the queue makes it. */
  const failNext = (storage: ReturnType<typeof phone>) => { storage.fail('setItem', 1); storage.fail('removeItem', 1); };

  it('keeps what it said it kept when two are discarded', async () => {
    const { storage, app } = await twoFailed();
    failNext(storage);
    const answers = await Promise.all([app.discardFailedMutation(app.failedId('uno')), app.discardFailedMutation(app.failedId('dos'))]);
    expect(answers).toEqual([false, true]);
    expect(app.failed()).toEqual(['uno']);
    storage.heal();
    expect((await start(storage)).failed()).toEqual(['uno']);
  });

  it('keeps what it said it kept when one is discarded while another is written', async () => {
    const { storage, app } = await twoFailed();
    // Only the discard is refused, by any means: the first change after it is asked for.
    let refused = false;
    const { setItem, removeItem } = storage;
    const refuseFirst = async (work: () => Promise<void>) => {
      if (refused) return work();
      refused = true;
      throw new Error('database or disk is full');
    };
    storage.setItem = (key, value) => refuseFirst(() => setItem(key, value));
    storage.removeItem = (key) => refuseFirst(() => removeItem(key));
    const [discarded, written] = await Promise.all([app.discardFailedMutation(app.failedId('uno')), app.ticket('tres')]);
    expect([discarded, written]).toEqual([false, { executed: false }]);
    expect([app.failed(), app.waiting()]).toEqual([['dos', 'uno'], ['tres']]);

    const again = await start(storage);
    expect([again.failed(), again.waiting()]).toEqual([['dos', 'uno'], ['tres']]);
  });

  it('keeps the failed rating when the phone refuses the corrected one', async () => {
    const storage = phone();
    await storage.setItem(LIST, JSON.stringify([listed('rating', { by: 'ana', ride: 'r1', text: 'cinco' }, { retries: 3, failedAt: 1 })]));
    const app = await start(storage);
    storage.fail('setItem', 1);
    await expect(app.rating('dos')).rejects.toMatchObject({ code: 'OFFLINE_QUEUE_STORAGE_FAILED' });
    expect([app.waiting(), app.failed()]).toEqual([[], ['cinco']]);
    expect((await start(storage)).failed()).toEqual(['cinco']);
  });
});

// Codex, offline-one-queue-v6: replacing a kept rating lost one of the two in four ways. As with a
// connection, the first one counts.
describe('a second rating of the same ride', () => {
  it('is not taken while the first one waits, also after a restart', async () => {
    const storage = phone();
    const app = await start(storage);
    await app.rating('cinco');
    expect(await app.rating('dos')).toMatchObject({ executed: false, already: true });
    const again = await start(storage);
    expect(await again.rating('dos')).toMatchObject({ executed: false, already: true });
    expect(again.waiting()).toEqual(['cinco']);
    again.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(again.sent).toEqual(['cinco']);
  });

  it('is not taken while the first one goes out, from the queue or straight away', async () => {
    const app = await start(phone());
    await app.rating('cinco');
    let arrive!: () => void;
    app.hold(new Promise<void>((resolve) => { arrive = resolve; }));
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(await app.rating('dos')).toMatchObject({ already: true });
    arrive();
    await vi.advanceTimersByTimeAsync(0);
    expect([app.sent, app.waiting()]).toEqual([['cinco'], []]);

    app.setOnlineStatus(true);
    const answers = await Promise.all([app.rating('uno'), app.rating('dos')]);
    expect(answers).toMatchObject([{ executed: true }, { executed: false, already: true }]);
    expect(app.sent).toEqual(['cinco', 'uno']);
  });

  it.each([['with', true], ['without', false]])('takes the place of a failed one, and of its notice, %s a connection', async (_how, online) => {
    const storage = phone();
    const app = await start(storage);
    await app.rating('cinco');
    app.reject();
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(3 * TICK);
    expect(app.failed()).toEqual(['cinco']);

    app.accept();
    app.setOnlineStatus(online);
    await app.rating('dos');
    expect([app.waiting(), app.failed(), app.sent]).toEqual(online ? [[], [], ['dos']] : [['dos'], [], []]);
    const again = await start(storage);
    expect([again.waiting(), again.failed()]).toEqual([online ? [] : ['dos'], []]);
  });

  it('is of each account: nobody replaces, or hides, the rating of another', async () => {
    const storage = phone();
    await (await start(storage)).rating('de Ana');
    const beto = await start(storage, 'beto');
    expect(await beto.rating('de Beto')).toEqual({ executed: false });
    expect(beto.waiting()).toEqual(['de Beto']);
    expect((await start(storage)).waiting()).toEqual(['de Ana']);
  });
});

// B5: a phone that takes no more writes once the server has rejected the last attempt.
describe('the last attempt', () => {
  async function lastAttempt() {
    const storage = phone();
    await storage.setItem(LIST, JSON.stringify([listed('ticket', { by: 'ana', text: 'uno' }, { retries: 2 })]));
    return { storage, app: await start(storage) };
  }

  it('is not made again by itself after a restart when its rejection could not be stored', async () => {
    const { storage, app } = await lastAttempt();
    app.reject(() => storage.fail('setItem'));
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.failed()).toEqual(['uno']);

    storage.heal();
    const again = await start(storage);
    again.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(10 * TICK);
    expect([again.sent, again.waiting(), again.failed()]).toEqual([[], [], ['uno']]);
    await again.retryFailedMutation(again.failedId('uno'));
    await vi.advanceTimersByTimeAsync(0);
    expect([again.sent, again.failed()]).toEqual([['uno'], []]);
  });

  it('waits when the phone cannot store that it is the last one', async () => {
    const { storage, app } = await lastAttempt();
    storage.fail('setItem');
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(TICK);
    expect([app.sent, app.waiting()]).toEqual([[], ['uno']]);
    storage.heal();
    await vi.advanceTimersByTimeAsync(TICK);
    expect([app.sent, app.waiting()]).toEqual([['uno'], []]);
  });

  it('is not spent by a connection that drops, also after a restart', async () => {
    const { storage, app } = await lastAttempt();
    app.reject(undefined, new Error('Network request failed'));
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(TICK);
    expect(app.waiting()).toEqual(['uno']);
    const again = await start(storage);
    expect([again.waiting(), again.failed()]).toEqual([['uno'], []]);
  });
});

describe('the list of earlier versions', () => {
  async function withList() {
    const storage = phone();
    await storage.setItem(LIST, JSON.stringify([
      listed('ticket', { by: 'ana', text: 'uno' }),
      listed('ticket', { by: 'ana', text: 'dos' }, { retries: 3, failedAt: 1 }),
      listed('rating', { by: 'beto', ride: 'r1', text: 'de Beto' }),
      listed('gone', { by: 'ana', text: 'sin uso' }),
    ]));
    return storage;
  }

  it('is moved whole, with what each one had, and goes away', async () => {
    const storage = await withList();
    await start(storage);
    expect(storage.data.has(LIST)).toBe(false);
    expect(storage.data.size).toBe(4);
    const app = await start(storage);
    expect([app.waiting(), app.failed()]).toEqual([['sin uso', 'uno'], ['dos']]);
    expect((await start(storage, 'beto')).waiting()).toEqual(['de Beto', 'sin uso']);
  });

  it.each(['getItem', 'setItem', 'removeItem'] as const)('is not lost when a %s fails halfway', async (method) => {
    const storage = await withList();
    storage.fail(method, 1);
    const app = await start(storage);
    await app.ticket('tres');
    await vi.advanceTimersByTimeAsync(TICK);
    expect([app.waiting(), app.failed()]).toEqual([['sin uso', 'tres', 'uno'], ['dos']]);
    expect(storage.data.has(LIST)).toBe(false);
    const again = await start(storage);
    expect([again.waiting(), again.failed()]).toEqual([['sin uso', 'tres', 'uno'], ['dos']]);
  });

  it('is not seen, or sent, while it cannot be removed, and then goes out once', async () => {
    const storage = await withList();
    storage.fail('removeItem', Infinity, (key) => key === LIST);
    const app = await start(storage);
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(2 * TICK);
    expect([app.sent, app.waiting(), app.failed()]).toEqual([[], [], []]);
    storage.heal();
    await vi.advanceTimersByTimeAsync(2 * TICK);
    expect([app.sent, app.failed()]).toEqual([['uno'], ['dos']]);
    expect((await start(storage)).waiting()).toEqual(['sin uso']);
  });

  // A start that does not finish the move, and what the person does before the next one.
  describe.each([['read', 'getItem'], ['removed', 'removeItem']] as const)('that could not be %s at one start', (_what, method) => {
    async function halfway() {
      const storage = phone();
      await storage.setItem(LIST, JSON.stringify([
        listed('rating', { by: 'ana', ride: 'r1', text: 'vieja' }),
        listed('ticket', { by: 'ana', text: 'uno' }, { retries: 3, failedAt: 1 }),
        listed('ticket', { by: 'ana', text: 'dos' }),
      ]));
      storage.fail(method, 1, (key) => key === LIST);
      const app = await start(storage);
      return { storage, app };
    }

    it('keeps one rating: the old one if it had moved, and never one over the other', async () => {
      const { storage, app } = await halfway();
      const moved = method === 'removeItem';
      expect((await app.rating('nueva')).already ?? false).toBe(moved);
      expect((await start(storage)).waiting()).toEqual(['dos', moved ? 'vieja' : 'nueva']);
    });

    it('does not bring back what was discarded or sent, now or two starts later', async () => {
      const { storage, app } = await halfway();
      await vi.advanceTimersByTimeAsync(TICK);
      expect(await app.discardFailedMutation(app.failedId('uno'))).toBe(true);
      app.setOnlineStatus(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(app.sent.sort()).toEqual(['dos', 'vieja']);
      for (let i = 0; i < 2; i++) {
        const again = await start(storage);
        expect([again.waiting(), again.failed()]).toEqual([[], []]);
      }
      expect([...storage.data.keys()]).toEqual([]);
    });
  });

  it('that cannot be understood does not stop the rest', async () => {
    const storage = phone();
    await storage.setItem(LIST, '[{"id":');
    await (await start(storage)).ticket('uno');
    expect((await start(storage)).waiting()).toEqual(['uno']);
  });
});

describe('a deleted account', () => {
  it('leaves a full phone at once, and nothing of the other account goes with it', async () => {
    const storage = phone();
    await (await start(storage, 'beto')).ticket('de Beto');
    const app = await start(storage);
    await app.ticket('uno');
    storage.fail('setItem');
    expect(await app.forgetOfflineQueueAccount()).toBe(true);
    expect([...storage.data.values()].join()).not.toContain('uno');
    expect((await start(storage, 'beto')).waiting()).toEqual(['de Beto']);
  });

  it('is forgotten on the tick when the phone could not remove its work', async () => {
    const storage = phone();
    const app = await start(storage);
    await app.ticket('uno');
    storage.fail('removeItem', 1);
    storage.fail('setItem');
    expect(await app.forgetOfflineQueueAccount()).toBe(false);
    expect(app.waiting()).toEqual([]);
    await vi.advanceTimersByTimeAsync(TICK);
    expect([...storage.data.values()].join()).not.toContain('uno');
  });

  it.each([['only one', ['ana']], ['two', ['ana', 'beto']]])('is forgotten at the next start: %s', async (_what, deleted) => {
    const storage = phone();
    for (const who of ['ana', 'beto', 'caro']) await (await start(storage, who)).ticket(`de ${who}`);
    const app = await start(storage);
    storage.fail('removeItem');
    await Promise.all(deleted.map((who) => app.forgetOfflineQueueAccount(who)));
    // A start that still cannot remove anything keeps the note.
    await start(storage, 'caro');
    storage.heal();
    await start(storage, 'caro');
    await vi.advanceTimersByTimeAsync(0);
    expect([...storage.data.values()].filter((v) => v.includes('"de ')).length).toBe(3 - deleted.length);
    expect([...storage.data.keys()].filter((k) => k.includes('cleanup'))).toEqual([]);
  });

  it('is forgotten also when the start could not read its note at first', async () => {
    const storage = phone();
    const app = await start(storage);
    await app.ticket('uno');
    storage.fail('removeItem');
    await app.forgetOfflineQueueAccount('ana');
    storage.heal();
    storage.fail('getAllKeys', 1);
    await start(storage, 'beto');
    await vi.advanceTimersByTimeAsync(TICK);
    await start(storage, 'beto');
    expect([...storage.data.keys()]).toEqual([]);
  });

  it('leaves a note when a ticket still being written could not be taken out again', async () => {
    const storage = phone();
    const app = await start(storage);
    storage.fail('removeItem', 1);
    const writing = app.ticket('uno').catch((err: { code: string }) => err.code);
    await Promise.resolve();
    await app.forgetOfflineQueueAccount('ana');
    expect(await writing).toBe('OFFLINE_QUEUE_STORAGE_FAILED');
    await start(storage, 'beto');
    expect([...storage.data.values()].join()).not.toContain('uno');
  });

  it('leaves nothing for the tick to do', async () => {
    const storage = phone();
    const app = await start(storage);
    await app.ticket('uno');
    app.reject();
    storage.fail('setItem', 1);
    app.setOnlineStatus(true);
    // The mark of the rejection is being written when the account goes away.
    while (app.getPendingMutations()[0]?.retries === 0) await Promise.resolve();
    await app.forgetOfflineQueueAccount('ana');
    await vi.advanceTimersByTimeAsync(TICK);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not come back with a ticket that went out and the phone could not remove', async () => {
    const storage = phone();
    const app = await start(storage);
    await app.ticket('uno');
    storage.fail('removeItem');
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    expect([app.sent, app.waiting()]).toEqual([['uno'], []]);
    expect(await app.forgetOfflineQueueAccount('ana')).toBe(false);
    storage.heal();
    await start(storage, 'beto');
    expect([...storage.data.keys()]).toEqual([]);
  });

  it('is not taken as forgotten while a ticket that went out is still being removed', async () => {
    const storage = phone();
    const app = await start(storage);
    await app.ticket('uno');
    storage.fail('removeItem', 1);
    app.setOnlineStatus(true);
    while (app.waiting().length > 0) await Promise.resolve();
    expect(await app.forgetOfflineQueueAccount('ana')).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect([...storage.data.keys()]).toEqual([]);
  });

  it('does not come back from the old list, read after it was deleted', async () => {
    const storage = phone();
    await storage.setItem(LIST, JSON.stringify([listed('ticket', { by: 'ana', text: 'uno' }), listed('ticket', { by: 'beto', text: 'de Beto' })]));
    storage.fail('getItem', Infinity, (key) => key === LIST);
    const app = await start(storage);
    expect(await app.forgetOfflineQueueAccount('ana')).toBe(false);
    storage.heal();
    await vi.advanceTimersByTimeAsync(TICK);
    expect([...storage.data.values()].join()).not.toContain('uno');
    expect((await start(storage, 'beto')).waiting()).toEqual(['de Beto']);
  });
});

// Reviewers of #2033, 2026-12-24.
describe('the first rating could not be read at the start', () => {
  it.each(['getAllKeys', 'getItem'] as const)('%s: it still is the one that counts', async (method) => {
    const storage = phone();
    await (await start(storage)).rating('cinco');
    storage.fail(method, 1, (key) => method === 'getAllKeys' || key !== LIST);
    const app = await start(storage);
    expect(await app.rating('dos')).toEqual({ executed: false, already: true });
    await vi.advanceTimersByTimeAsync(TICK);
    expect(app.waiting()).toEqual(['cinco']);
  });

  it('and with that place unreadable nothing is written over it: the person still has the new one', async () => {
    const storage = phone();
    await (await start(storage)).rating('cinco');
    storage.fail('getItem', Infinity, (key) => key !== LIST);
    const app = await start(storage);
    await expect(app.rating('dos')).rejects.toMatchObject({ code: 'OFFLINE_QUEUE_STORAGE_FAILED' });
    storage.heal();
    await vi.advanceTimersByTimeAsync(TICK);
    expect(app.waiting()).toEqual(['cinco']);
  });
});

describe('a storage call that never answers', () => {
  const never = () => new Promise<never>(() => {});

  it('removeItem: the work behind it goes out', async () => {
    const storage = phone();
    const app = await start(storage);
    await app.ticket('uno');
    const real = storage.removeItem;
    storage.removeItem = never;
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    storage.removeItem = real;
    app.setOnlineStatus(false);
    await app.ticket('dos');
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(2 * TICK);
    expect([app.sent, app.waiting()]).toEqual([['uno', 'dos'], []]);
    expect([...storage.data.keys()]).toEqual([]);
  });

  it('setItem: the screen gets its answer, and keeps what was written', async () => {
    const storage = phone();
    const app = await start(storage);
    storage.setItem = never;
    const answer = app.ticket('uno').catch((err: { code: string }) => err.code);
    await vi.advanceTimersByTimeAsync(TICK);
    expect(await answer).toBe('OFFLINE_QUEUE_STORAGE_FAILED');
  });

  it('getAllKeys at the start: a ticket still goes out', async () => {
    const storage = phone();
    const real = storage.getAllKeys;
    storage.getAllKeys = never;
    const starting = start(storage);
    await vi.advanceTimersByTimeAsync(TICK);
    storage.getAllKeys = real;
    const app = await starting;
    app.setOnlineStatus(true);
    expect(await app.ticket('uno')).toMatchObject({ executed: true });
  });
});

it('the notes of deleted accounts that cannot be read do not hold the old list: the driver closes trips after it', async () => {
  const storage = phone();
  await storage.setItem(LIST, JSON.stringify([listed('ticket', { by: 'ana', text: 'uno' })]));
  storage.fail('getAllKeys', 1);
  const read = vi.spyOn(storage, 'getItem');
  await start(storage);
  expect(read).toHaveBeenCalledWith(LIST);
});
