import type { ChatMessage } from '@tricigo/types';
import { logger } from '@tricigo/utils';
import { onAccountDeleted } from './accountDeletion';
import { currentCallerId } from './services/_caller';
import { AppError } from './errors';
import { chatService, isFinalChatSendError, type ChatState } from './services/chat.service';
import { originalWebLockManager } from './webLockManager';

/** A chat message waiting on the device for the connection to come back. */
export interface QueuedChatMessage {
  /** Id of the bubble on screen, and the key the server saves the message under (00811). */
  localId: string;
  rideId: string;
  senderId: string;
  body: string;
  queuedAt: number;
}

/** The device's key-value storage. Every method throws when it fails. */
export interface ChatQueueStorage {
  keys: () => readonly string[] | Promise<readonly string[]>;
  getItem: (key: string) => string | null | Promise<string | null>;
  setItem: (key: string, value: string) => void | Promise<void>;
  removeItem: (key: string) => void | Promise<void>;
  /** On the web, tell when another tab removes an entry. Returns how to stop. */
  watchRemovals?: (removed: () => void) => () => void;
}

/** Called for each queued message that was saved, or dropped for good (`null`, with the server's reason). */
export type ChatQueueObserver = (item: QueuedChatMessage, message: ChatMessage | null, reason?: unknown) => void;

/** What the open chat of one ride hears about its own messages. */
export interface ChatQueueWatcher {
  /** What was already waiting when the chat opened, oldest first. Called once. */
  onPending: (items: QueuedChatMessage[]) => void;
  onSent: (item: QueuedChatMessage, message: ChatMessage) => void;
  /** The server will never take it. */
  onRejected: (item: QueuedChatMessage, reason: unknown) => void;
}

/**
 * With something still waiting, how long until each next try when nothing else
 * asks for one; the last one repeats. The key keeps a retry from repeating the
 * message (00811).
 */
export const CHAT_QUEUE_RETRY_DELAYS = [5_000, 15_000, 30_000, 60_000];

/**
 * How long the queue waits for the phone, or for the session it keeps. One call
 * that never answered would stop every message until the app restarts. Requests
 * have their own limit (30 s); this one is for what goes with them.
 */
const DEVICE_LIMIT = 10_000;
const REQUEST_LIMIT = 45_000;

/**
 * How long something that cannot be read holds the messages after it. Storage
 * that never works again must not leave the person without a chat: past this, a
 * message out of order is better than none.
 */
const HOLD_LIMIT = 5 * 60_000;

/** The server knows nothing of this person in that ride. By then any ride is over. */
const NOTHING_KNOWN_LIMIT = 24 * 60 * 60_000;

const isPast = (since: number, limit: number) => Math.abs(Date.now() - since) >= limit;

function limited<T>(work: () => T | Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
    void (async () => work())().then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export interface ChatQueue {
  /** Keep a message for the next connection notice. Never rejects. */
  enqueue: (item: QueuedChatMessage) => Promise<void>;
  /**
   * Keep a message and send it. It is on the device before the first request,
   * so closing the app meanwhile does not lose it. Resolves once it was tried:
   * `waiting` means it stays for the next connection. Never rejects.
   */
  send: (item: QueuedChatMessage) => Promise<'sent' | 'rejected' | 'waiting'>;
  /** Send what is waiting. Call it on every connection notice. Never rejects. */
  drain: () => Promise<void>;
  /** Whether the session is this account's. An answer to anyone else is not final for its message. */
  isSignedIn: (userId: string) => Promise<boolean>;
  observe: (observer: ChatQueueObserver) => () => void;
  /** The open chat of `rideId`, for the account that is looking at it. */
  watch: (rideId: string, userId: string, watcher: ChatQueueWatcher) => () => void;
  /** Whether that ride's chat is open, so it says itself what happened to a message. */
  isWatched: (rideId: string) => boolean;
  /**
   * Keep the queue going while the app is open, whatever the screen (TG-471):
   * send now, and again after `CHAT_QUEUE_RETRY_DELAYS` while `userId` has
   * something waiting. With nothing waiting there is no timer.
   */
  start: (userId: string) => () => void;
}

function isQueuedMessage(value: unknown): value is QueuedChatMessage {
  const m = value as Partial<QueuedChatMessage> | null;
  return [m?.localId, m?.rideId, m?.senderId, m?.body].every((field) => typeof field === 'string' && field !== '');
}

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

const isChatClosed = (err: unknown) => err instanceof AppError && err.code === 'CHAT_CLOSED';

const inOrder = (a: QueuedChatMessage, b: QueuedChatMessage) =>
  a.queuedAt - b.queuedAt || (a.localId < b.localId ? -1 : 1);

/**
 * The offline queue of outgoing chat messages, shared by the rider app, the
 * driver app and the web. One instance per app, at module level.
 *
 * Each message is its own storage entry, `<name>:<sender>:<ride>:<localId>`,
 * written once and removed once. Nothing reads a list and writes it back, so
 * two browser tabs never overwrite each other, and a failed read loses nothing
 * (TG-461). Never rewrite an entry: another tab may have just sent and removed it.
 *
 * An entry goes away only when the server saved its message or can never take
 * it. "Chat closed" alone does not say that: a ride looking for a driver again
 * answers the same and its chat can open later (TG-471). Whatever is not known,
 * a ride, an entry that could not be read, waits and is tried again.
 *
 * Messages of one ride go out in the order they were written: the server dates a
 * message when it arrives. One that could not go out holds the ones after it, and
 * so does one that could not be read, for `HOLD_LIMIT`. The other rides go on.
 */
export function createChatQueue(
  name: string,
  device: ChatQueueStorage,
  /**
   * The ride is not this person's now: do what could give it back, and reject if
   * that did not reach the server. The queue asks about the chat again after it.
   */
  askForRide?: (item: QueuedChatMessage) => Promise<void>,
): ChatQueue {
  const storage = {
    keys: () => limited(() => device.keys(), DEVICE_LIMIT),
    getItem: (key: string) => limited(() => device.getItem(key), DEVICE_LIMIT),
    setItem: (key: string, value: string) => limited(() => device.setItem(key, value), DEVICE_LIMIT),
    removeItem: (key: string) => limited(() => device.removeItem(key), DEVICE_LIMIT),
  };
  const currentSession = () => limited(currentCallerId, DEVICE_LIMIT).catch(() => null);

  const entryKey = (m: QueuedChatMessage) => `${name}:${m.senderId}:${m.rideId}:${m.localId}`;

  // Messages whose entry could not be written yet: sent from here, and written
  // again on every drain.
  const unsaved = new Map<string, QueuedChatMessage>();
  // Messages already sent or dropped whose entry may still be there: it could
  // not be removed, or a write of it is on the way. They are not sent again.
  const settled = new Set<string>();
  const writing = new Map<string, number>();
  // The old list could not be read or moved: its messages wait inside it.
  let oldListWaits = false;
  // Those messages, or null when it could not even be read.
  let oldListLeft: QueuedChatMessage[] | null = [];
  // What this app has seen waiting and not been told about since. An entry that
  // goes away by itself was sent or dropped by another tab.
  const known = new Map<string, QueuedChatMessage>();
  // Sent or dropped here, numbered: a list that was on its way then must not bring it back.
  const finished = new Map<string, number>();
  let lastFinished = 0;
  const finish = (localId: string) => {
    known.delete(localId);
    finished.set(localId, ++lastFinished);
  };
  // What could not be read, an entry's key or a whole list: since when, and the last look.
  const unreadSince = new Map<string, { since: number; last: number }>();
  // Accounts deleted while the app is open: nothing of theirs is kept.
  const deleted = new Set<string>();

  const observers = new Set<ChatQueueObserver>();
  // Whoever called send() for a message, until it is tried.
  const senders = new Map<string, (outcome: 'sent' | 'rejected' | 'waiting') => void>();
  const tell = (localId: string, outcome: 'sent' | 'rejected' | 'waiting') => {
    senders.get(localId)?.(outcome);
    senders.delete(localId);
  };
  const notify = (item: QueuedChatMessage, message: ChatMessage | null, reason?: unknown) => {
    for (const observer of [...observers]) observer(item, message, reason);
    tell(item.localId, message ? 'sent' : 'rejected');
  };

  async function attempt(what: string, run: () => Promise<void>): Promise<boolean> {
    try {
      await run();
      return true;
    } catch (err) {
      logger.warn(`[Chat] Queue storage failed: ${what}`, { error: String(err) });
      return false;
    }
  }

  async function erase(item: QueuedChatMessage): Promise<void> {
    const erased = await attempt('remove', async () => storage.removeItem(entryKey(item)));
    // While the old list is still there, moving it would write the entry again.
    if (erased && !writing.has(item.localId) && !oldListWaits) settled.delete(item.localId);
  }

  async function persist(item: QueuedChatMessage): Promise<boolean> {
    const id = item.localId;
    writing.set(id, (writing.get(id) ?? 0) + 1);
    const written = await attempt('write', async () => storage.setItem(entryKey(item), JSON.stringify(item)));
    const left = writing.get(id)! - 1;
    if (left > 0) writing.set(id, left);
    else writing.delete(id);
    if (written) unsaved.delete(id);
    // It was sent from memory, or its account deleted, while this write was on the way.
    if (settled.has(id) || deleted.has(item.senderId)) await erase(item);
    return written || !unsaved.has(id);
  }

  async function settle(item: QueuedChatMessage): Promise<void> {
    settled.add(item.localId);
    unsaved.delete(item.localId);
    finish(item.localId);
    await erase(item);
  }

  /**
   * Older versions kept every message in one list under `name`. The list goes
   * away only after each message has its entry: if the app closes halfway, doing
   * it again writes the same entries. On the web the browser's lock keeps a
   * second tab from writing back a message the first one already sent; the list
   * is read inside it.
   */
  async function moveOldList(): Promise<void> {
    let left: QueuedChatMessage[] | null = null;
    oldListWaits = !(await attempt('move the old list', async () => {
      if ((await storage.getItem(name)) === null) return;
      const move = async () => {
        const raw = await storage.getItem(name);
        if (raw === null) return;
        const list = parse(raw);
        left = (Array.isArray(list) ? list.filter(isQueuedMessage) : []).filter((m) => !settled.has(m.localId) && !deleted.has(m.senderId));
        for (const item of left) {
          await storage.setItem(entryKey(item), JSON.stringify(item));
          left = left.filter((m) => m !== item);
        }
        await storage.removeItem(name);
      };
      const locks = originalWebLockManager();
      await (locks ? locks.request(`${name}:move`, { mode: 'exclusive' }, move) : move());
    }));
    oldListLeft = oldListWaits ? left : [];
  }

  interface Pending {
    items: QueuedChatMessage[];
    /** False when something is left to do: a read or a removal failed. */
    complete: boolean;
    /** Whether an earlier message of its ride may be waiting without having been read. */
    isBehindUnread: (item: QueuedChatMessage) => boolean;
  }

  /** Whether what could not be read still holds the messages after it. */
  function stillHolds(what: string, failed: boolean): boolean {
    if (!failed) {
      unreadSince.delete(what);
      return false;
    }
    const before = unreadSince.get(what);
    // Nobody looked for a while, as with the app suspended: that time proves nothing about the phone.
    const since = before && !isPast(before.last, HOLD_LIMIT / 2) ? before.since : Date.now();
    unreadSince.set(what, { since, last: Date.now() });
    return !isPast(since, HOLD_LIMIT);
  }

  /** What `userId` has waiting. */
  async function pendingItems(userId: string): Promise<Pending> {
    const prefix = `${name}:${userId}:`;
    const from = lastFinished;
    const isOver = (localId: string) => settled.has(localId) || (finished.get(localId) ?? 0) > from;
    const unread: string[] = [];
    // Entries of messages already sent or dropped that are still on the phone.
    let leftovers = false;
    const found = new Map([...unsaved].filter(([, m]) => m.senderId === userId));
    const listed = await attempt('list', async () => {
      for (const key of await storage.keys()) {
        if (!key.startsWith(`${name}:`)) continue;
        const [sender, , ...localId] = key.slice(name.length + 1).split(':');
        if (deleted.has(sender!)) { await attempt('remove', async () => storage.removeItem(key)); continue; }
        if (!key.startsWith(prefix)) continue;
        const read = await attempt('read', async () => {
          const raw = await storage.getItem(key);
          if (raw === null) return;
          const item = parse(raw);
          if (!isQueuedMessage(item)) await storage.removeItem(key);
          else if (settled.has(item.localId)) {
            await erase(item);
            leftovers ||= settled.has(item.localId);
          } else found.set(item.localId, item);
        });
        // Read before, or written in this run: the copy in memory is the same.
        const copy = read ? undefined : known.get(localId.join(':'));
        if (copy) found.set(copy.localId, copy);
        else if (!read && isOver(localId.join(':'))) leftovers = true;
        else if (!read) unread.push(key);
        if (read || copy) unreadSince.delete(key);
      }
    });
    if (!listed) for (const m of known.values()) if (m.senderId === userId) found.set(m.localId, m);
    // The key says the ride, not when the message was written: it may be the first one.
    const unreadRides = new Set(unread.filter((key) => stillHolds(key, true)).map((key) => key.slice(prefix.length).split(':')[0]!));
    const hidesAll = [stillHolds('the entries', !listed), stillHolds('the old list', !oldListLeft)].some(Boolean);
    const stuck = (oldListLeft ?? []).filter((m) => m.senderId === userId);
    const items = [...found.values()].filter((m) => !isOver(m.localId)).sort(inOrder);
    for (const m of items) known.set(m.localId, m);
    return {
      items,
      complete: listed && unread.length === 0 && !oldListWaits && !leftovers,
      isBehindUnread: (item) => hidesAll || unreadRides.has(item.rideId)
        || stuck.some((m) => m.rideId === item.rideId && inOrder(m, item) < 0 && stillHolds(`old:${m.localId}`, true)),
    };
  }

  /** Another tab sent it since it was listed. Undefined when the phone does not say. */
  async function isGone(item: QueuedChatMessage): Promise<boolean | undefined> {
    if (unsaved.has(item.localId)) return false;
    let gone: boolean | undefined;
    await attempt('read', async () => { gone = (await storage.getItem(entryKey(item))) === null; });
    return gone;
  }

  // The session itself, not what a screen last knew: the server judges a
  // message by it, and answers "chat closed" to anyone but the ride's people,
  // which would drop the message of an account that signed out.
  const isSignedIn = async (userId: string) => (await currentSession()) === userId;

  /**
   * Whether the chat is really over, after the server refused a message because it is closed. A ride
   * that is not theirs may still come back: the heartbeat answers "ok" also when it did not bring it
   * (00686). Only the server can say that another driver has it (00858).
   */
  async function chatState(item: QueuedChatMessage): Promise<ChatState | 'unknown'> {
    try {
      let state = await chatService.getChatState(item.rideId);
      if (state === 'not_mine' && askForRide) {
        await askForRide(item);
        state = await chatService.getChatState(item.rideId);
      }
      if (state !== 'not_mine') return state;
      const left = await chatService.getLeftRideState(item.rideId);
      if (left === 'over') return 'over';
      return left === 'taken' || (left === null && isPast(item.queuedAt, NOTHING_KNOWN_LIMIT)) ? 'not_mine' : 'unknown';
    } catch (err) {
      logger.warn('[Chat] A closed chat could not be checked: its message waits', { error: String(err) });
      return 'unknown';
    }
  }

  /** Send it. Rejects with a final error only when the server will never take it. */
  async function post(item: QueuedChatMessage): Promise<ChatMessage> {
    const request = () => chatService.sendMessage(item.rideId, item.senderId, item.body, item.localId);
    try {
      return await request();
    } catch (err) {
      if (!isChatClosed(err)) throw err;
      const state = await chatState(item);
      if (state === 'over' || state === 'not_mine') throw err;
      const waits = new Error('The chat is closed for now: the message waits');
      if (state !== 'open') throw waits;
      return request().catch((again: unknown) => { throw isChatClosed(again) ? waits : again; });
    }
  }

  // TG-402: all mounted hooks share one drain. It lists again after each pass
  // for messages queued during a send, and retries a failure only for a newer
  // connection notice.
  let draining = false;
  let connectionGeneration = 0;
  let drainRequested = false;

  /** Something new happened, a connection or a message: the short delays start again. */
  async function drain(): Promise<void> {
    retries = 0;
    await sendWaiting();
  }

  async function sendWaiting(): Promise<void> {
    // Notices received during a send coalesce into one newer retry opportunity.
    connectionGeneration++;
    drainRequested = true;
    if (draining) return;
    draining = true;
    const attempted = new Map<string, number>();
    try {
      while (true) {
        drainRequested = false;
        await moveOldList();
        for (const item of [...unsaved.values()]) await persist(item);
        const session = await currentSession();
        // While the account changes, the next one's messages wait for its own
        // start: before that nobody would hear what happened to them.
        const userId = started !== undefined && started?.userId !== session ? null : session;
        // A ride whose earlier message could not go out or be read: the ones behind it wait.
        // They are not counted as tried: they go right after the earlier one does.
        const held = new Set<string>();
        const batch: QueuedChatMessage[] = [];
        const waiting = userId ? await pendingItems(userId) : null;
        for (const m of waiting?.items ?? []) {
          if (attempted.get(m.localId) === connectionGeneration || waiting!.isBehindUnread(m)) held.add(m.rideId);
          else if (!held.has(m.rideId)) batch.push(m);
        }
        if (batch.length === 0) {
          if (drainRequested) continue;
          return;
        }
        for (const item of batch) {
          if (held.has(item.rideId)) { tell(item.localId, 'waiting'); continue; }
          // Capture immediately before this attempt: an earlier notice must not
          // retry a later item that has not started sending yet.
          attempted.set(item.localId, connectionGeneration);
          if (await isGone(item)) continue;
          if (!(await isSignedIn(item.senderId))) break;
          try {
            const message = await limited(() => post(item), REQUEST_LIMIT);
            await settle(item);
            notify(item, message);
          } catch (err) {
            if (isFinalChatSendError(err) && (await isSignedIn(item.senderId))) {
              await settle(item);
              notify(item, null, err);
            } else {
              // It stays for the next try.
              held.add(item.rideId);
            }
            tell(item.localId, 'waiting');
          }
        }
      }
    } finally {
      draining = false;
      // Not tried: nobody is signed in, or it is another account's.
      for (const localId of [...senders.keys()]) tell(localId, 'waiting');
      void catchUp().then(retryLater);
    }
  }

  /**
   * Another tab sent or dropped messages that the open chat of this one still shows as waiting: ask
   * the server which. The other tab tells about the rides whose chat is not open here.
   */
  let catchingUp: Promise<boolean> | null = null;
  let lookAgain = false;
  function catchUp(): Promise<boolean> {
    lookAgain = true;
    catchingUp ??= (async () => {
      let allTold = true;
      // Told of another one meanwhile: look at all of them again.
      while (lookAgain) {
        lookAgain = false;
        allTold = true;
        const session = await currentSession();
        for (const item of [...known.values()]) {
          // This tab is sending: it looks again when it is done.
          if (draining) return allTold;
          if (item.senderId !== session) continue;
          const gone = await isGone(item);
          if (gone === undefined) allTold = false;
          if (!gone) continue;
          if (!watched.has(item.rideId)) { known.delete(item.localId); continue; }
          try {
            const saved = await limited(() => chatService.getMessageByKey(item.senderId, item.localId), REQUEST_LIMIT);
            if (!(await isSignedIn(item.senderId)) || !known.has(item.localId)) continue;
            finish(item.localId);
            notify(item, saved);
          } catch {
            allTold = false;
          }
        }
      }
      return allTold;
    })().finally(() => { catchingUp = null; });
    return catchingUp;
  }

  // A lost answer with the connection up brings no notice of any kind, so what
  // waits is also tried on a timer. It runs when the phone says it is offline
  // too: that answer can be old or wrong, and a try costs nothing.
  // Undefined until the first start.
  let started: { userId: string } | null | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;

  async function retryLater(allTold = true): Promise<void> {
    clearTimeout(retryTimer);
    const run = started;
    if (!run) return;
    const { items, complete } = await pendingItems(run.userId);
    if (items.length === 0 && complete && allTold) return;
    if (draining || started !== run) return;
    clearTimeout(retryTimer);
    const delay = CHAT_QUEUE_RETRY_DELAYS[Math.min(retries, CHAT_QUEUE_RETRY_DELAYS.length - 1)];
    retryTimer = setTimeout(() => { retries++; void sendWaiting(); }, delay);
  }

  async function enqueue(item: QueuedChatMessage): Promise<void> {
    if (draining) drainRequested = true;
    unsaved.set(item.localId, item);
    known.set(item.localId, item);
    // A second try right away: a single failure should not leave the message
    // only in memory, where closing the app would lose it.
    if (!(await persist(item))) await persist(item);
  }

  function observe(observer: ChatQueueObserver): () => void {
    observers.add(observer);
    return () => { observers.delete(observer); };
  }

  const watched = new Map<string, number>();

  onAccountDeleted(async (userId) => {
    deleted.add(userId);
    for (const map of [unsaved, known]) for (const [id, m] of map) if (m.senderId === userId) map.delete(id);
    // What cannot be removed now goes with the next look at the storage, whoever is signed in.
    await moveOldList();
    await pendingItems(userId);
  });

  return {
    enqueue,
    async send(item) {
      // A drain that is already running can take it while it is being written.
      let early: 'sent' | 'rejected' | undefined;
      const stopObserving = observe((m, message) => {
        if (m.localId === item.localId) early = message ? 'sent' : 'rejected';
      });
      await enqueue(item);
      stopObserving();
      if (early) return early;
      return new Promise((resolve) => {
        senders.set(item.localId, resolve);
        // A running drain takes one more pass, without trying the failed ones again.
        if (draining) drainRequested = true;
        else void drain();
      });
    },
    drain,
    isSignedIn,
    observe,
    watch(rideId, userId, watcher) {
      watched.set(rideId, (watched.get(rideId) ?? 0) + 1);
      let open = true;
      // Sent or dropped while the list was being read.
      const done = new Set<string>();
      const stopObserving = observe((item, message, reason) => {
        if (item.rideId !== rideId || item.senderId !== userId) return;
        done.add(item.localId);
        if (message) watcher.onSent(item, message);
        else watcher.onRejected(item, reason);
      });
      void moveOldList().then(() => pendingItems(userId)).then(({ items }) => {
        if (!open) return;
        const mine = items.filter((m) => m.rideId === rideId && !done.has(m.localId));
        watcher.onPending(mine);
        // Another tab may have taken one since it was read.
        if (!draining && mine.length) void catchUp().then(retryLater);
      });
      return () => {
        if (!open) return;
        open = false;
        stopObserving();
        const left = watched.get(rideId)! - 1;
        if (left > 0) watched.set(rideId, left);
        else watched.delete(rideId);
      };
    },
    isWatched: (rideId) => watched.has(rideId),
    start(userId) {
      const run = { userId };
      started = run;
      void drain();
      const stopWatching = device.watchRemovals?.(() => { if (!draining) void catchUp().then(retryLater); });
      return () => {
        stopWatching?.();
        if (started !== run) return;
        started = null;
        clearTimeout(retryTimer);
      };
    },
  };
}
