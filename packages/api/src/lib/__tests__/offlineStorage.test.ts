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
    reject: () => { answer = async () => { throw new Error('Ese viaje no es tuyo.'); }; },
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

  it('keeps the first rating when the phone refuses the second', async () => {
    const storage = phone();
    const app = await start(storage);
    await app.rating('cinco');
    failNext(storage);
    await expect(app.rating('dos')).rejects.toMatchObject({ code: 'OFFLINE_QUEUE_STORAGE_FAILED' });
    expect(app.waiting()).toEqual(['cinco']);
    storage.heal();
    expect((await start(storage)).waiting()).toEqual(['cinco']);
  });

  it('does not take away a rating written while the one before it goes out', async () => {
    const storage = phone();
    const app = await start(storage);
    await app.rating('cinco');
    app.setOnlineStatus(true);
    app.setOnlineStatus(false);
    await app.rating('dos');
    await vi.advanceTimersByTimeAsync(0);
    expect((await start(storage)).waiting()).toEqual(app.waiting());
    expect(app.waiting()).toEqual(['dos']);
  });
});

describe('two accounts that rate the same ride', () => {
  it('keeps the rating of each one, also a rejected one, and replaces only its own', async () => {
    const storage = phone();
    const ana = await start(storage);
    await ana.rating('de Ana');
    ana.reject();
    ana.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(3 * TICK);
    expect(ana.failed()).toEqual(['de Ana']);

    const beto = await start(storage, 'beto');
    await beto.rating('de Beto');
    await beto.rating('de Beto, otra');
    expect([beto.waiting(), beto.failed()]).toEqual([['de Beto, otra'], []]);

    session.user = 'ana';
    beto.setOfflineQueueAccount('ana');
    expect([beto.waiting(), beto.failed()]).toEqual([[], ['de Ana']]);
    expect((await start(storage)).failed()).toEqual(['de Ana']);
    expect((await start(storage, 'beto')).waiting()).toEqual(['de Beto, otra']);

    const again = await start(storage);
    await again.rating('de Ana, otra');
    expect([again.waiting(), again.failed()]).toEqual([['de Ana, otra'], []]);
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

  it('does not bring back what already went out while it could not be removed', async () => {
    const storage = await withList();
    storage.fail('removeItem', Infinity, (key) => key === LIST);
    const app = await start(storage);
    app.setOnlineStatus(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.sent).toEqual(['uno']);
    await vi.advanceTimersByTimeAsync(2 * TICK);
    storage.heal();
    await vi.advanceTimersByTimeAsync(TICK);
    expect(app.sent).toEqual(['uno']);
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

    it('does not write the old rating over the new one', async () => {
      const { storage, app } = await halfway();
      await app.rating('nueva');
      expect((await start(storage)).waiting()).toEqual(['dos', 'nueva']);
    });

    it('does not bring back an old rating whose newer one already went out', async () => {
      const { storage, app } = await halfway();
      await app.rating('nueva');
      app.setOnlineStatus(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(app.sent).toContain('nueva');
      expect((await start(storage)).waiting()).not.toContain('vieja');
    });

    it('does not bring back what was discarded or sent, now or two starts later', async () => {
      const { storage, app } = await halfway();
      if (method === 'getItem') return; // Nothing of the list is seen yet: there is nothing to discard.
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
