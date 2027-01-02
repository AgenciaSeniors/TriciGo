import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '@tricigo/types';
import { forgetOnDevice } from '../accountDeletion';
import { createChatQueue, type QueuedChatMessage } from '../chatQueue';
import { chatService } from '../services/chat.service';
import { AppError } from '../errors';

const session = vi.hoisted(() => ({ userId: null as string | null, hang: false }));
vi.mock('../services/_caller', () => ({
  currentCallerId: async () => {
    if (session.hang) { session.hang = false; await new Promise(() => {}); }
    return session.userId;
  },
}));
const web = vi.hoisted(() => ({ locks: undefined as unknown }));
vi.mock('../webLockManager', () => ({
  originalWebLockManager: () => web.locks,
  captureWebLockManager: () => undefined,
}));

const NAME = 'chat_queue';
const ME = '11111111-1111-4111-8111-111111111461';
const OTHER = '22222222-2222-4222-8222-222222222461';

function item(localId: string, senderId = ME): QueuedChatMessage {
  return { localId, rideId: 'ride', senderId, body: localId, queuedAt: 1 };
}
const keyOf = (m: QueuedChatMessage) => `${NAME}:${m.senderId}:${m.rideId}:${m.localId}`;

type Method = 'keys' | 'getItem' | 'setItem' | 'removeItem';

/** The device's storage. `fail.x = n` makes the next n calls of x fail; each call takes a turn of the event loop. */
function device(...initial: QueuedChatMessage[]) {
  const items = new Map(initial.map((m) => [keyOf(m), JSON.stringify(m)]));
  const fail: Record<Method, number> = { keys: 0, getItem: 0, setItem: 0, removeItem: 0 };
  const hold: Partial<Record<Method, Promise<void>>> = {};
  const turn = async (method: Method) => {
    await hold[method];
    await new Promise((done) => setTimeout(done, 0));
    if (fail[method] > 0) { fail[method]--; throw new Error(`${method} failed`); }
  };
  return {
    items, fail, hold,
    storage: {
      keys: async () => { await turn('keys'); return [...items.keys()]; },
      getItem: async (key: string) => { await turn('getItem'); return items.get(key) ?? null; },
      setItem: async (key: string, value: string) => { await turn('setItem'); items.set(key, value); },
      removeItem: async (key: string) => { await turn('removeItem'); items.delete(key); },
    },
    ids: () => [...items].filter(([k]) => k !== NAME).map(([, raw]) => (JSON.parse(raw) as QueuedChatMessage).localId).sort(),
  };
}
const queueOn = (d: ReturnType<typeof device>) => createChatQueue(NAME, d.storage);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

const send = vi.spyOn(chatService, 'sendMessage');
const chat = vi.spyOn(chatService, 'getChatState');
const left = vi.spyOn(chatService, 'getLeftRideState');
const saved = vi.spyOn(chatService, 'getMessageByKey');
const sentKeys = () => send.mock.calls.map((call) => call[3]);

beforeEach(() => {
  session.userId = ME;
  web.locks = undefined;
  chat.mockReset();
  chat.mockResolvedValue('over');
  left.mockReset();
  left.mockResolvedValue('taken');
  saved.mockReset();
  saved.mockResolvedValue(null);
  send.mockReset();
  send.mockImplementation(async (ride_id, sender_id, body, client_key) =>
    ({ id: `row-${client_key}`, ride_id, sender_id, body, client_key, created_at: '' }) as ChatMessage);
});

describe('chat queue: two tabs share the storage (TG-461)', () => {
  it('messages queued at once in two tabs both stay, and each goes out once', async () => {
    const d = device();
    const one = queueOn(d);
    const two = queueOn(d);
    await Promise.all([one.enqueue(item('A')), two.enqueue(item('B'))]);
    expect(d.ids()).toEqual(['A', 'B']);

    await one.drain();
    await two.drain();
    expect(sentKeys()).toEqual(['A', 'B']);
    expect(d.ids()).toEqual([]);
  });

  it('a message queued in one tab while the other removes a sent one stays', async () => {
    const d = device(item('A'));
    const one = queueOn(d);
    const two = queueOn(d);
    const removing = deferred();
    d.hold.removeItem = removing.promise;
    const draining = one.drain();
    await vi.waitFor(() => expect(sentKeys()).toEqual(['A']));
    session.userId = null; // so the first tab does not take B in the same pass
    const queueing = two.enqueue(item('B'));
    removing.resolve();
    await Promise.all([draining, queueing]);
    expect(d.ids()).toEqual(['B']);

    session.userId = ME;
    await two.drain();
    expect(sentKeys()).toEqual(['A', 'B']);
    expect(d.ids()).toEqual([]);
  });

  it('two tabs draining at once: the key makes the server save each message once', async () => {
    const d = device(item('A'), item('B'));
    const saved = new Set<string>();
    send.mockImplementation(async (_ride, _sender, _body, key) => { saved.add(key!); return { id: `row-${key}` } as ChatMessage; });
    await Promise.all([queueOn(d).drain(), queueOn(d).drain()]);
    expect([...saved].sort()).toEqual(['A', 'B']);
    expect(d.ids()).toEqual([]);
  });

  it('skips a message the other tab sent after this one listed it', async () => {
    const d = device(item('A'), item('B'));
    const one = queueOn(d);
    const two = queueOn(d);
    const answer = deferred();
    send.mockImplementationOnce(async () => { await answer.promise; return { id: 'row-A' } as ChatMessage; });
    const draining = one.drain();
    await vi.waitFor(() => expect(sentKeys()).toEqual(['A']));
    d.items.delete(keyOf(item('A')));
    await two.drain();
    answer.resolve();
    await draining;
    expect(sentKeys()).toEqual(['A', 'B']);
  });
});

describe('chat queue: the list of older versions (TG-461)', () => {
  const list = (...ids: string[]) => JSON.stringify(ids.map((id) => ({ ...item(id), attemptCount: 1 })));

  it('becomes one entry per message, next to the new ones', async () => {
    const d = device(item('new'));
    d.items.set(NAME, list('old-1', 'old-2'));
    session.userId = null;
    await queueOn(d).drain();
    expect(d.items.has(NAME)).toBe(false);
    expect(d.ids()).toEqual(['new', 'old-1', 'old-2']);
  });

  it('loses nothing when the app closes halfway: the list stays until every entry is written', async () => {
    const d = device();
    d.items.set(NAME, list('old-1', 'old-2'));
    const closed = deferred(); // never resolved: the app is gone
    const setItem = d.storage.setItem;
    let writes = 0;
    d.storage.setItem = async (key, value) => { if (++writes === 2) await closed.promise; await setItem(key, value); };
    void queueOn(d).drain();
    await vi.waitFor(() => expect(writes).toBe(2));
    expect(d.items.has(NAME)).toBe(true);
    expect(send).not.toHaveBeenCalled();

    d.storage.setItem = setItem;
    await queueOn(d).drain();
    expect(sentKeys()).toEqual(['old-1', 'old-2']);
    expect(d.items.size).toBe(0);
  });

  it('two tabs do not move it twice: the second finds it gone and nothing is sent again', async () => {
    const d = device();
    d.items.set(NAME, list('old-1'));
    let tail: Promise<unknown> = Promise.resolve();
    const names: string[] = [];
    web.locks = {
      request: (name: string, _o: unknown, fn: () => Promise<void>) => {
        names.push(name);
        const run = tail.then(fn);
        tail = run;
        return run;
      },
    };
    // The second tab is slow: it writes and lists only after the first one sent and removed the message.
    const slow = deferred();
    const two = createChatQueue(NAME, {
      ...d.storage,
      setItem: async (key, value) => { await slow.promise; await d.storage.setItem(key, value); },
      keys: async () => { await slow.promise; return d.storage.keys(); },
    });
    const first = queueOn(d).drain();
    const second = two.drain();
    await first;
    slow.resolve();
    await second;
    await two.drain();
    expect(new Set(names)).toEqual(new Set([`${NAME}:move`]));
    expect(names).toHaveLength(2);
    expect(sentKeys()).toEqual(['old-1']);
    expect(d.items.size).toBe(0);
  });

  it('a list that is not readable text does not block the queue', async () => {
    const d = device(item('new'));
    d.items.set(NAME, '{"broken');
    await queueOn(d).drain();
    expect(sentKeys()).toEqual(['new']);
    expect(d.items.size).toBe(0);
  });
});

describe('chat queue: a storage failure loses nothing (TG-461)', () => {
  it('stores the message when the first write fails', async () => {
    const d = device(item('waiting'));
    d.fail.setItem = 1;
    await queueOn(d).enqueue(item('new'));
    expect(d.ids()).toEqual(['new', 'waiting']);
  });

  it('a message that cannot be written goes out from memory, once', async () => {
    const d = device();
    const queue = queueOn(d);
    d.fail.setItem = Infinity;
    await queue.enqueue(item('new'));
    expect(d.ids()).toEqual([]);
    await queue.drain();
    d.fail.setItem = 0;
    await queue.drain();
    expect(sentKeys()).toEqual(['new']);
    expect(d.ids()).toEqual([]);
  });

  it('writes a message kept in memory as soon as it can', async () => {
    const d = device();
    const queue = queueOn(d);
    d.fail.setItem = 2;
    await queue.enqueue(item('new'));
    expect(d.ids()).toEqual([]);
    send.mockRejectedValueOnce(new Error('offline'));
    await queue.drain();
    expect(d.ids()).toEqual(['new']);
  });

  it('a message sent while its write is on the way leaves no entry behind', async () => {
    const d = device();
    const queue = queueOn(d);
    const writing = deferred();
    d.hold.setItem = writing.promise;
    const queueing = queue.enqueue(item('new'));
    d.hold.setItem = undefined;
    d.fail.setItem = 1; // the drain's own write
    await queue.drain();
    expect(sentKeys()).toEqual(['new']);
    writing.resolve();
    await queueing;
    expect(d.ids()).toEqual([]);
  });

  it('one that cannot be read holds its ride until it is read, and the other rides go out', async () => {
    const elsewhere = { ...item('other ride'), rideId: 'ride-2', queuedAt: 3 };
    const d = device(item('first'), item('second'), elsewhere);
    const queue = queueOn(d);
    d.fail.keys = 1;
    await queue.drain();
    expect(send).not.toHaveBeenCalled();
    expect(d.ids()).toEqual(['first', 'other ride', 'second']);

    const getItem = d.storage.getItem;
    d.storage.getItem = async (key) => { if (key === keyOf(item('first'))) throw new Error('read failed'); return getItem(key); };
    await queue.drain();
    expect(sentKeys()).toEqual(['other ride']);
    // One written now does not pass it either, from the device or from memory.
    expect(await queue.send({ ...item('third'), queuedAt: 4 })).toBe('waiting');
    d.fail.setItem = 2;
    expect(await queue.send({ ...item('fourth'), queuedAt: 5 })).toBe('waiting');
    expect(sentKeys()).toEqual(['other ride']);
    d.storage.getItem = getItem;
    await queue.drain();
    expect(sentKeys()).toEqual(['other ride', 'first', 'second', 'third', 'fourth']);
  });

  it('a sent message whose entry cannot be removed is not sent again, and goes when it can', async () => {
    const d = device(item('first'));
    const queue = queueOn(d);
    d.fail.removeItem = Infinity;
    await queue.drain();
    await queue.drain();
    expect(d.ids()).toEqual(['first']);
    d.fail.removeItem = 0;
    await queue.drain();
    expect(d.ids()).toEqual([]);
    expect(sentKeys()).toEqual(['first']);
  });
});

describe('chat queue: the key and the account (TG-461)', () => {
  it('sends every attempt of a message under the same key', async () => {
    const d = device(item('first'));
    const queue = queueOn(d);
    send.mockRejectedValueOnce(new Error('answer lost'));
    await queue.drain();
    expect(d.ids()).toEqual(['first']);
    await queue.drain();
    expect(sentKeys()).toEqual(['first', 'first']);
    expect(d.ids()).toEqual([]);
  });

  it('leaves the messages of another account, or of nobody signed in, waiting', async () => {
    const d = device(item('theirs', OTHER), item('mine'));
    const queue = queueOn(d);
    session.userId = null;
    await queue.drain();
    expect(send).not.toHaveBeenCalled();
    session.userId = ME;
    await queue.drain();
    expect(sentKeys()).toEqual(['mine']);
    expect(d.ids()).toEqual(['theirs']);
    session.userId = OTHER;
    await queue.drain();
    expect(sentKeys()).toEqual(['mine', 'theirs']);
  });

  it.each([null, OTHER])('an answer "chat closed" after the session became %s does not drop the message', async (next) => {
    const d = device(item('mine'), item('mine-too'));
    send.mockImplementationOnce(async () => { session.userId = next; throw new AppError('closed', 'CHAT_CLOSED'); });
    await queueOn(d).drain();
    expect(send).toHaveBeenCalledTimes(1);
    expect(d.ids()).toEqual(['mine', 'mine-too']);
  });

  it('tells the open chat about each message saved or dropped, until it leaves', async () => {
    const d = device(item('1-saved'), item('2-closed'));
    const queue = queueOn(d);
    const seen: [string, string | null][] = [];
    const stop = queue.observe((m, message) => seen.push([m.localId, message?.id ?? null]));
    send.mockImplementationOnce(async () => ({ id: 'row' }) as ChatMessage);
    send.mockRejectedValueOnce(new AppError('closed', 'CHAT_CLOSED'));
    await queue.drain();
    expect(seen).toEqual([['1-saved', 'row'], ['2-closed', null]]);
    expect(d.ids()).toEqual([]);
    stop();
    await queue.enqueue(item('later'));
    await queue.drain();
    expect(seen).toHaveLength(2);
  });
});

describe('chat queue: it goes on whatever the screen (TG-471)', () => {
  let stop: () => void = () => {};
  afterEach(() => { stop(); vi.useRealTimers(); });

  it('a message is on the device before its first request', async () => {
    const d = device();
    let onDevice: string[] = [];
    send.mockImplementationOnce(async () => { onDevice = d.ids(); return { id: 'row' } as ChatMessage; });
    expect(await queueOn(d).send(item('new'))).toBe('sent');
    expect(onDevice).toEqual(['new']);
    expect(d.ids()).toEqual([]);
  });

  it('says what happened with the message: it waits, or the server will never take it', async () => {
    const d = device();
    const queue = queueOn(d);
    send.mockRejectedValueOnce(new Error('offline'));
    expect(await queue.send(item('waits'))).toBe('waiting');
    expect(d.ids()).toEqual(['waits']);
    session.userId = null;
    expect(await queue.send(item('nobody'))).toBe('waiting');
    session.userId = ME;
    send.mockImplementation(async (_r, _s, body) => {
      if (body === 'closed') throw new AppError('closed', 'CHAT_CLOSED');
      return { id: `row-${body}` } as ChatMessage;
    });
    expect(await queue.send(item('closed'))).toBe('rejected');
    await vi.waitFor(() => expect(d.ids()).toEqual([]));
  });

  it('a message written while another one is on its way goes after it, once', async () => {
    const d = device();
    const queue = queueOn(d);
    const answer = deferred();
    send.mockImplementationOnce(async () => { await answer.promise; return { id: 'row-A' } as ChatMessage; });
    const first = queue.send(item('A'));
    await vi.waitFor(() => expect(sentKeys()).toEqual(['A']));
    const second = queue.send({ ...item('B'), queuedAt: 2 });
    answer.resolve();
    expect(await Promise.all([first, second])).toEqual(['sent', 'sent']);
    expect(sentKeys()).toEqual(['A', 'B']);
  });

  it('a running drain that takes the message while it is being written answers for it', async () => {
    const d = device(item('A'));
    const queue = queueOn(d);
    const writing = deferred();
    const answer = deferred();
    send.mockImplementationOnce(async () => { await answer.promise; return { id: 'row-A' } as ChatMessage; });
    const draining = queue.drain();
    await vi.waitFor(() => expect(sentKeys()).toEqual(['A']));
    d.hold.setItem = writing.promise;
    const outcome = queue.send({ ...item('B'), queuedAt: 2 });
    d.hold.setItem = undefined;
    answer.resolve();
    await draining;
    expect(sentKeys()).toEqual(['A', 'B']);
    writing.resolve();
    expect(await outcome).toBe('sent');
    expect(sentKeys()).toEqual(['A', 'B']);
    expect(d.ids()).toEqual([]);
  });

  const tries = async (seconds: number) => {
    await vi.advanceTimersByTimeAsync(seconds * 1000);
    return send.mock.calls.length;
  };

  it('starting it sends what waits, and tries again by itself after 5, 15, 30 and every 60 seconds', async () => {
    vi.useFakeTimers();
    const d = device(item('first'));
    send.mockRejectedValue(new Error('answer lost')); // the network never changes: no notice
    stop = queueOn(d).start(ME);
    expect(await tries(1)).toBe(1);
    expect(await tries(3)).toBe(1);
    expect(await tries(2)).toBe(2);
    expect(await tries(12)).toBe(2);
    expect(await tries(4)).toBe(3);
    expect(await tries(27)).toBe(3);
    expect(await tries(4)).toBe(4);
    for (const n of [5, 6, 7]) {
      expect(await tries(56)).toBe(n - 1);
      expect(await tries(4)).toBe(n);
    }
    send.mockResolvedValue({ id: 'row' } as ChatMessage);
    expect(await tries(61)).toBe(8);
    expect(d.ids()).toEqual([]);
    expect(new Set(sentKeys())).toEqual(new Set(['first'])); // the same key: saved once
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a connection notice or a new message starts the short delays again', async () => {
    vi.useFakeTimers();
    const d = device(item('first'));
    const queue = queueOn(d);
    send.mockRejectedValue(new Error('answer lost'));
    stop = queue.start(ME);
    expect(await tries(6)).toBe(2);
    expect(await tries(16)).toBe(3);
    void queue.drain();
    expect(await tries(1)).toBe(4);
    expect(await tries(5)).toBe(5);
  });

  it('with nothing waiting for this account, or stopped, there is no timer', async () => {
    vi.useFakeTimers();
    const d = device(item('theirs', OTHER));
    const queue = queueOn(d);
    stop = queue.start(ME);
    await vi.advanceTimersByTimeAsync(1000);
    expect(vi.getTimerCount()).toBe(0);
    expect(send).not.toHaveBeenCalled();

    send.mockRejectedValue(new Error('answer lost'));
    void queue.send(item('mine'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(vi.getTimerCount()).toBe(1);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a listing that fails is not an empty queue: it tries again by itself', async () => {
    vi.useFakeTimers();
    const d = device(item('first'));
    d.fail.keys = 2; // the drain's and the timer's
    stop = queueOn(d).start(ME);
    expect(await tries(1)).toBe(0);
    expect(await tries(5)).toBe(1);
    expect(d.ids()).toEqual([]);
  });

  it('while the account changes, the next one\'s messages wait for its own start', async () => {
    const d = device(item('mine'), item('theirs', OTHER));
    const queue = queueOn(d);
    send.mockImplementationOnce(async () => { session.userId = OTHER; return { id: 'row' } as ChatMessage; });
    const leave = queue.start(ME);
    await vi.waitFor(() => expect(d.ids()).toEqual(['theirs']));
    await queue.drain();
    expect(sentKeys()).toEqual(['mine']);
    leave();
    stop = queue.start(OTHER);
    await vi.waitFor(() => expect(sentKeys()).toEqual(['mine', 'theirs']));
  });

  const closed = () => new AppError('closed', 'CHAT_CLOSED');

  it('entries that cannot be read, twice, are not an empty queue: it tries again by itself', async () => {
    vi.useFakeTimers();
    const d = device(item('first'));
    d.fail.getItem = 3; // the old list's, the drain's and the timer's
    stop = queueOn(d).start(ME);
    expect(await tries(1)).toBe(0);
    expect(await tries(5)).toBe(1);
    expect(d.ids()).toEqual([]);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('an old list that cannot be moved yet keeps the timer too', async () => {
    vi.useFakeTimers();
    const d = device();
    d.items.set(NAME, JSON.stringify([item('old')]));
    d.fail.setItem = 1;
    stop = queueOn(d).start(ME);
    expect(await tries(1)).toBe(0);
    expect(await tries(5)).toBe(1);
    expect(d.items.size).toBe(0);
  });

  it('with the old list half moved, a refused message is said once and not sent again', async () => {
    vi.useFakeTimers();
    const d = device();
    d.items.set(NAME, JSON.stringify([item('refused'), item('stuck')]));
    const setItem = d.storage.setItem;
    d.storage.setItem = async (key, value) => { if (key.endsWith('stuck')) throw new Error('full'); await setItem(key, value); };
    const heard: string[] = [];
    const queue = queueOn(d);
    queue.observe((m) => heard.push(m.localId));
    send.mockRejectedValueOnce(closed());
    stop = queue.start(ME);
    expect(await tries(120)).toBe(1);
    expect(heard).toEqual(['refused']);
    d.storage.setItem = setItem;
    expect(await tries(60)).toBe(2);
    expect(heard).toEqual(['refused', 'stuck']);
    expect(d.items.size).toBe(0);
  });

  it.each([
    ['the ride looks for a driver again', async () => 'paused' as const],
    ['the server does not say', async () => { throw new Error('503'); }],
  ])('"chat closed" while %s keeps the message, and it goes out once when the chat opens', async (_, state) => {
    vi.useFakeTimers();
    const d = device(item('first'));
    const heard: unknown[] = [];
    const queue = queueOn(d);
    queue.observe((m, message) => heard.push([m.localId, message?.id ?? null]));
    chat.mockImplementation(state);
    send.mockRejectedValue(closed());
    stop = queue.start(ME);
    expect(await tries(60)).toBe(4); // at once and after 5, 15 and 30 seconds
    expect(d.ids()).toEqual(['first']);
    expect(heard).toEqual([]);
    send.mockResolvedValue({ id: 'row' } as ChatMessage);
    expect(await tries(60)).toBe(5);
    expect(d.ids()).toEqual([]);
    expect(heard).toEqual([['first', 'row']]);
    expect(new Set(sentKeys())).toEqual(new Set(['first']));
  });

  it('"chat closed" with the ride going on is tried once more, and waits if it says it again', async () => {
    const d = device();
    const queue = queueOn(d);
    chat.mockResolvedValue('open');
    send.mockRejectedValueOnce(closed());
    expect(await queue.send(item('again'))).toBe('sent');
    send.mockRejectedValueOnce(closed()).mockRejectedValueOnce(closed());
    expect(await queue.send(item('twice'))).toBe('waiting');
    expect(d.ids()).toEqual(['twice']);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it.each([['over', 'taken'], ['not_mine', 'taken'], ['not_mine', 'over']] as const)('"chat closed" drops the message when the ride is %s, %s', async (state, became) => {
    const d = device();
    chat.mockResolvedValue(state);
    left.mockResolvedValue(became);
    send.mockRejectedValue(closed());
    expect(await queueOn(d).send(item('first'))).toBe('rejected');
    await vi.waitFor(() => expect(d.ids()).toEqual([]));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a ride that is not theirs now is asked for, and only then the chat counts as over', async () => {
    const d = device();
    let ask: () => Promise<void> = async () => { chat.mockResolvedValue('open'); };
    const queue = createChatQueue(NAME, d.storage, () => ask());
    chat.mockResolvedValue('not_mine');
    send.mockRejectedValueOnce(closed());
    expect(await queue.send(item('given-back'))).toBe('sent');

    chat.mockResolvedValue('not_mine');
    ask = async () => { throw new Error('heartbeat: failed'); };
    send.mockRejectedValueOnce(closed());
    expect(await queue.send(item('not-asked'))).toBe('waiting');
    expect(d.ids()).toEqual(['not-asked']);

  });

  // Codex, chat-queue-everywhere-v3 (B2): the second heartbeat that did not bring the ride back dropped
  // the message, and the third one brought it.
  it.each([
    ['it can still come back', async () => 'waiting' as const],
    ['it just came back', async () => 'mine' as const],
    ['the server has nothing to tell', async () => null],
    ['the server does not say (before 00858)', async () => { throw { code: 'PGRST202' }; }],
  ])('however many heartbeats answer, the message waits while %s, and goes out once', async (_, became) => {
    const d = device();
    let beats = 0;
    const queue = createChatQueue(NAME, d.storage, async () => { beats++; if (beats === 6) chat.mockResolvedValue('open'); });
    const heard: unknown[] = [];
    queue.observe((m, message) => heard.push([m.localId, message?.id ?? null]));
    chat.mockResolvedValue('not_mine');
    left.mockImplementation(became);
    send.mockImplementation(async (ride_id, sender_id, body, client_key) => {
      if (beats < 6) throw closed();
      return { id: `row-${client_key}`, ride_id, sender_id, body, client_key, created_at: '' } as ChatMessage;
    });
    expect(await queue.send({ ...item('kept'), queuedAt: Date.now() })).toBe('waiting');
    const next = async (n: number) => {
      void queue.drain();
      await vi.waitFor(() => expect(beats).toBe(n));
    };
    for (const n of [2, 3, 4, 5]) await next(n);
    await new Promise((done) => setTimeout(done, 50));
    expect(d.ids()).toEqual(['kept']);
    expect(heard).toEqual([]);
    await next(6);
    await vi.waitFor(() => expect(heard).toEqual([['kept', 'row-kept']]));
    expect(d.ids()).toEqual([]);
    expect(new Set(sentKeys())).toEqual(new Set(['kept']));
  });

  it('a message the server can never save is dropped without asking about the ride', async () => {
    const d = device();
    send.mockRejectedValueOnce(new AppError('too long', 'CHAT_MESSAGE_LENGTH'));
    expect(await queueOn(d).send(item('long'))).toBe('rejected');
    expect(chat).not.toHaveBeenCalled();
  });

  it('the open chat hears only about its ride and its account', async () => {
    const d = device({ ...item('mine'), queuedAt: 2 }, item('older'), { ...item('other-ride'), rideId: 'ride-2' }, item('theirs', OTHER));
    const queue = queueOn(d);
    const heard: string[] = [];
    expect(queue.isWatched('ride')).toBe(false);
    const leave = queue.watch('ride', ME, {
      onPending: (items) => heard.push(`pending ${items.map((m) => m.localId)}`),
      onSent: (m, message) => heard.push(`sent ${m.localId} ${message.id}`),
      onRejected: (m, reason) => heard.push(`rejected ${m.localId} ${(reason as AppError).code}`),
    });
    expect(queue.isWatched('ride')).toBe(true);
    await vi.waitFor(() => expect(heard).toEqual(['pending older,mine']));
    send.mockRejectedValueOnce(new AppError('closed', 'CHAT_CLOSED'));
    await queue.drain();
    expect(heard.slice(1)).toEqual(['rejected older CHAT_CLOSED', 'sent mine row-mine']);
    leave();
    leave();
    expect(queue.isWatched('ride')).toBe(false);
    await queue.send(item('later'));
    expect(heard).toHaveLength(3);
  });
});

describe('chat queue: what the phone cannot read does not leave the person without a chat', () => {
  afterEach(() => { vi.useRealTimers(); });
  const minutes = (n: number) => vi.advanceTimersByTimeAsync(n * 60_000);

  it.each([
    ['nothing in the storage works', () => true, [] as QueuedChatMessage[]],
    ['one old entry never reads', (key?: string) => !!key?.endsWith('lost'), [item('lost')]],
  ])('%s: the messages after it wait five minutes, and go out', async (_, broken, stored) => {
    vi.useFakeTimers();
    const d = device(...stored);
    const { keys, getItem } = d.storage;
    d.storage.keys = async () => { if (broken()) throw new Error('broken'); return keys(); };
    d.storage.getItem = async (key) => { if (broken(key)) throw new Error('broken'); return getItem(key); };
    if (broken()) d.fail.setItem = d.fail.removeItem = Infinity;
    const queue = queueOn(d);
    const stop = queue.start(ME);
    void queue.send({ ...item('A'), queuedAt: 2 });
    void queue.send({ ...item('B'), queuedAt: 3 });
    await minutes(4);
    expect(sentKeys()).toEqual([]);
    await minutes(3);
    expect(sentKeys()).toEqual(['A', 'B']);
    void queue.send({ ...item('C'), queuedAt: 4 });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sentKeys()).toEqual(['A', 'B', 'C']);
    stop();
  });

  it('the time the app was suspended does not count: two single failures are not five minutes', async () => {
    vi.useFakeTimers();
    const d = device(item('A'), { ...item('B'), queuedAt: 2 });
    const { getItem } = d.storage;
    let broken = true;
    d.storage.getItem = async (key) => { if (broken && key.endsWith(':A')) throw new Error('broken'); return getItem(key); };
    const queue = queueOn(d);
    void queue.drain();
    await vi.advanceTimersByTimeAsync(1_000);
    vi.setSystemTime(Date.now() + 10 * 60_000);
    void queue.drain();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sentKeys()).toEqual([]);
    broken = false;
    void queue.drain();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sentKeys()).toEqual(['A', 'B']);
  });

  it('a refused message whose entry the phone will not remove is removed later, not refused again after a restart', async () => {
    vi.useFakeTimers();
    const d = device(item('A'));
    send.mockRejectedValue(new AppError('closed', 'CHAT_CLOSED'));
    d.fail.removeItem = 3;
    const stop = queueOn(d).start(ME);
    await minutes(5);
    expect(send).toHaveBeenCalledTimes(1);
    expect(d.ids()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    stop();
  });

  it('one this app wrote, or already sent, needs no reading and holds nothing', async () => {
    const d = device();
    const queue = queueOn(d);
    session.userId = null;
    await queue.enqueue(item('A'));
    const getItem = d.storage.getItem;
    d.storage.getItem = async (key) => { if (key !== NAME) throw new Error('broken'); return getItem(key); };
    d.fail.removeItem = Infinity;
    session.userId = ME;
    await queue.drain();
    expect(sentKeys()).toEqual(['A']);
    expect(d.ids()).toEqual(['A']); // it could not be removed
    expect(await queue.send({ ...item('B'), queuedAt: 2 })).toBe('sent');
    expect(sentKeys()).toEqual(['A', 'B']);
  });

  it('a ride the server knows nothing about for this person is given up after a day', async () => {
    const d = device({ ...item('today'), queuedAt: Date.now() - 23 * 3_600_000 }, { ...item('old'), rideId: 'ride-2', queuedAt: Date.now() - 25 * 3_600_000 });
    chat.mockResolvedValue('not_mine');
    left.mockResolvedValue(null);
    send.mockRejectedValue(new AppError('closed', 'CHAT_CLOSED'));
    await queueOn(d).drain();
    expect(d.ids()).toEqual(['today']);
  });
});

// Codex, chat-queue-everywhere-v3 (R1): the bubble of the tab that did not get the answer stayed "waiting".
describe('chat queue: another tab took the message (TG-471)', () => {
  /** Two tabs over one storage: a removal in one is told to the other, as browsers do. */
  function tabs(...initial: QueuedChatMessage[]) {
    const d = device(...initial);
    const listeners = new Map<number, () => void>();
    const tab = (n: number) => createChatQueue(NAME, {
      ...d.storage,
      removeItem: async (key) => { await d.storage.removeItem(key); listeners.forEach((told, other) => { if (other !== n) told(); }); },
      watchRemovals: (removed) => { listeners.set(n, removed); return () => { listeners.delete(n); }; },
    });
    removalsOf.set(d, () => listeners.get(1)?.());
    return { d, one: tab(1), two: tab(2), deaf: () => listeners.clear() };
  }
  const removalsOf = new WeakMap<object, () => void>();
  /** A second tab that only takes entries away. */
  const tab2 = (d: ReturnType<typeof device>) => ({
    remove: async (id: string) => { d.items.delete(keyOf(item(id))); removalsOf.get(d)!(); },
  });
  /** Both tabs looked while nobody was signed in, and are done. */
  const idle = () => new Promise((done) => { setTimeout(done, 50); });
  const stops: (() => void)[] = [];
  afterEach(() => { stops.splice(0).forEach((f) => f()); vi.useRealTimers(); });
  function open(queue: ReturnType<typeof queueOn>) {
    const heard: string[] = [];
    stops.push(queue.watch('ride', ME, {
      onPending: (items) => heard.push(`pending ${items.map((m) => m.localId)}`),
      onSent: (m, message) => heard.push(`sent ${m.localId} ${message.id}`),
      onRejected: (m) => heard.push(`rejected ${m.localId}`),
    }));
    return heard;
  }

  it.each([
    ['dropped it', () => send.mockRejectedValueOnce(new AppError('closed', 'CHAT_CLOSED')), null, 'rejected A'],
    ['sent it', () => {}, { id: 'row-A' } as ChatMessage, 'sent A row-A'],
  ])('the open chat of this one says it when the other tab %s, once', async (_, prepare, row, expected) => {
    const { d, one, two } = tabs();
    session.userId = null;
    stops.push(one.start(ME), two.start(ME));
    await one.enqueue(item('A'));
    const heard = open(one);
    const own = open(two);
    await vi.waitFor(() => expect([heard, own]).toEqual([['pending A'], ['pending A']]));
    await idle();
    session.userId = ME;
    prepare();
    saved.mockResolvedValue(row);
    await two.drain();
    await vi.waitFor(() => expect(heard).toEqual(['pending A', expected]));
    expect(own).toEqual(['pending A', expected]);
    expect(d.ids()).toEqual([]);
    await one.drain();
    await two.drain();
    expect([heard.length, own.length]).toEqual([2, 2]);
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it('a tab that was not told finds out on its next try, and asks again if the server did not answer', async () => {
    vi.useFakeTimers();
    const { one, two, deaf } = tabs(item('A'));
    send.mockRejectedValueOnce(new Error('offline'));
    const heard = open(one);
    stops.push(one.start(ME));
    await vi.advanceTimersByTimeAsync(100);
    deaf(); // it was frozen
    send.mockRejectedValueOnce(new AppError('closed', 'CHAT_CLOSED'));
    await vi.advanceTimersByTimeAsync(0);
    const other = two.drain();
    await vi.advanceTimersByTimeAsync(100);
    await other;
    saved.mockRejectedValueOnce(new Error('503'));
    expect(heard).toEqual(['pending A']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(heard).toEqual(['pending A']);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(heard).toEqual(['pending A', 'rejected A']);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('one failed read when told of the removal: it looks again by itself', async () => {
    vi.useFakeTimers();
    const { d, one } = tabs(item('A'));
    send.mockRejectedValue(new Error('offline'));
    const heard = open(one);
    stops.push(one.start(ME));
    await vi.advanceTimersByTimeAsync(100);
    d.fail.getItem = 1;
    await tab2(d).remove('A');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(heard).toEqual(['pending A', 'rejected A']);
  });

  it('taken one after the other while the server answers about the first: it hears about both', async () => {
    const { d, one } = tabs(item('A'), { ...item('B'), queuedAt: 2 });
    const answer = deferred();
    send.mockRejectedValue(new Error('offline'));
    const heard = open(one);
    stops.push(one.start(ME));
    await vi.waitFor(() => expect(heard).toEqual(['pending A,B']));
    await idle();
    saved.mockImplementationOnce(async () => { await answer.promise; return null; });
    const other = tab2(d);
    await other.remove('B');
    await vi.waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    await other.remove('A'); // looked at before, and it was still there
    await idle();
    answer.resolve();
    await vi.waitFor(() => expect(heard).toEqual(['pending A,B', 'rejected B', 'rejected A']));
  });

  it.each(['before', 'after'] as const)('a list that was on its way when the message went out does not bring it back: read %s it is removed', async (order) => {
    const d = device(item('A'), { ...item('B'), queuedAt: 2 });
    const queue = queueOn(d);
    const reading = deferred();
    const removing = deferred();
    const { getItem, removeItem } = d.storage;
    let holdNext = true;
    d.storage.getItem = async (key) => {
      if (holdNext && key.endsWith(':B')) { holdNext = false; await reading.promise; }
      return getItem(key);
    };
    d.storage.removeItem = async (key) => { if (key.endsWith(':A')) await removing.promise; await removeItem(key); };
    const heard = open(queue); // it has read A, and waits for B
    await vi.waitFor(() => expect(holdNext).toBe(false));
    const draining = queue.drain();
    await vi.waitFor(() => expect(sentKeys()).toEqual(['A']));
    await idle();
    (order === 'before' ? reading : removing).resolve();
    await idle();
    reading.resolve();
    removing.resolve();
    await draining;
    await idle();
    await queue.drain(); // looks again at what it knows is waiting
    await idle();
    expect(heard.filter((h) => h.endsWith(' A') || h.startsWith('sent A'))).toEqual(['sent A row-A']);
    expect(saved).not.toHaveBeenCalled();
  });

  it('only that list: what is kept later under the same id goes out', async () => {
    const d = device(item('A'));
    const queue = queueOn(d);
    await queue.drain();
    expect(await queue.send(item('A'))).toBe('sent');
    d.items.set(keyOf(item('A')), JSON.stringify(item('A')));
    void queue.drain();
    await vi.waitFor(() => expect(sentKeys()).toEqual(['A', 'A', 'A']));
    await vi.waitFor(() => expect(d.ids()).toEqual([]));
  });

  it('with that chat closed here it says nothing: the other tab told its reader', async () => {
    const { d, one, two } = tabs();
    session.userId = null;
    stops.push(one.start(ME));
    await one.enqueue(item('A'));
    const heard: unknown[] = [];
    one.observe((m) => heard.push(m));
    await idle();
    session.userId = ME;
    send.mockRejectedValueOnce(new AppError('closed', 'CHAT_CLOSED'));
    await two.drain();
    expect(d.ids()).toEqual([]);
    await one.drain();
    expect(heard).toEqual([]);
    expect(saved).not.toHaveBeenCalled();
  });
});

const never = () => new Promise<never>(() => {});

describe('chat queue: order', () => {
  it('a message still inside the old list goes before the ones written after it', async () => {
    const d = device({ ...item('new'), queuedAt: 5 }, { ...item('other ride'), rideId: 'ride-2', queuedAt: 6 });
    d.items.set(NAME, JSON.stringify([item('old')]));
    const setItem = d.storage.setItem;
    d.storage.setItem = async () => { throw new Error('full'); };
    const queue = queueOn(d);
    await queue.drain();
    expect(sentKeys()).toEqual(['other ride']);
    d.storage.setItem = setItem;
    await queue.drain();
    expect(sentKeys()).toEqual(['other ride', 'old', 'new']);
  });

  it('two messages, the first request fails once: they arrive in order', async () => {
    const d = device({ ...item('1-Voy al porton'), queuedAt: 1 }, { ...item('2-El azul, no el verde'), queuedAt: 2 });
    const server: string[] = [];
    let n = 0;
    send.mockImplementation(async (_r, _s, body, key) => {
      if (++n === 1) throw new Error('Network request failed');
      server.push(body);
      return { id: `row-${key}` } as ChatMessage;
    });
    const q = queueOn(d);
    await q.drain();
    await q.drain();
    expect(server).toEqual(['1-Voy al porton', '2-El azul, no el verde']);
  });
});

describe('chat queue: a call that never answers does not stop it (TG-471)', () => {
  it.each(['keys', 'getItem', 'setItem', 'removeItem'] as const)('storage %s', async (method) => {
    vi.useFakeTimers();
    const d = device(item('first'));
    const queue = queueOn(d);
    d.hold[method] = never();
    const stop = queue.start(ME);
    if (method === 'setItem') void queue.send(item('hung'));
    await vi.advanceTimersByTimeAsync(50);
    d.hold[method] = undefined; // only the calls already made never answer
    let outcome = 'stuck';
    void queue.send({ ...item('later'), queuedAt: 5 }).then((o) => { outcome = o; });
    await vi.advanceTimersByTimeAsync(60_000);
    stop();
    vi.useRealTimers();
    expect(outcome).toBe('sent');
    expect(new Set(sentKeys())).toEqual(new Set(method === 'setItem' ? ['first', 'hung', 'later'] : ['first', 'later']));
  });
});

describe('chat queue: an answer that will never change', () => {
  it('a 22xxx refusal (a body Postgres cannot store) is not retried for ever', async () => {
    vi.useFakeTimers();
    const d = device(item('bad'));
    const heard: string[] = [];
    const q = queueOn(d);
    q.observe((m) => heard.push(m.localId));
    send.mockRejectedValue({ code: '22P05', message: 'unsupported Unicode escape sequence', details: '\\u0000 cannot be converted to text.' });
    const stop = q.start(ME);
    await vi.advanceTimersByTimeAsync(3600_000);
    stop();
    vi.useRealTimers();
    expect({ tries: send.mock.calls.length, heard }).toEqual({ tries: 1, heard: ['bad'] });
  });
});

describe('chat queue: the session never answers once', () => {
  it('an hour of timers, notices and new messages still sends what waits', async () => {
    vi.useFakeTimers();
    const d = device(item('first'));
    const q = queueOn(d);
    session.hang = true;
    const stop = q.start(ME);
    await vi.advanceTimersByTimeAsync(60_000);
    let out = 'STUCK';
    void q.send(item('later')).then((o) => { out = o; });
    for (let i = 0; i < 60; i++) { void q.drain(); await vi.advanceTimersByTimeAsync(60_000); }
    stop();
    vi.useRealTimers();
    expect({ out, sent: sentKeys() }).toEqual({ out: 'sent', sent: ['first', 'later'] });
  });
});

describe('chat queue: a deleted account', () => {
  it('takes its messages off the device, also from the old list, and only its own', async () => {
    const d = device(item('mine'), item('theirs', OTHER));
    d.items.set(NAME, JSON.stringify([item('old')]));
    queueOn(d);
    await forgetOnDevice(ME);
    expect(d.ids()).toEqual(['theirs']);
  });

  it('one that could not be removed or moved then goes with the next look, whoever is signed in', async () => {
    const d = device(item('mine'), { ...item('theirs', OTHER), queuedAt: 2 });
    d.items.set(NAME, JSON.stringify([item('old'), item('old-theirs', OTHER)]));
    const queue = queueOn(d);
    d.fail.setItem = 1;
    d.fail.keys = 1;
    await forgetOnDevice(ME);
    session.userId = OTHER;
    await queue.drain();
    expect(sentKeys()).toEqual(['old-theirs', 'theirs']);
    expect(d.items.size).toBe(0);
  });

  it('also one that cannot be read', async () => {
    const d = device(item('mine'), item('theirs', OTHER));
    const getItem = d.storage.getItem;
    d.storage.getItem = async (key) => { if (key.includes(ME)) throw new Error('read failed'); return getItem(key); };
    queueOn(d);
    await forgetOnDevice(ME);
    expect(d.ids()).toEqual(['theirs']);
  });

  it('one that was being written at that moment does not stay', async () => {
    const d = device();
    const queue = queueOn(d);
    const writing = deferred();
    d.hold.setItem = writing.promise;
    session.userId = null;
    const queueing = queue.enqueue(item('mine'));
    await forgetOnDevice(ME);
    writing.resolve();
    await queueing;
    expect(d.ids()).toEqual([]);
  });

  it('a storage that never answers does not hold the person there', async () => {
    vi.useFakeTimers();
    const d = device(item('mine'));
    d.hold.keys = never();
    queueOn(d);
    let done = false;
    void forgetOnDevice(ME).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(3_100);
    vi.useRealTimers();
    expect(done).toBe(true);
  });
});
