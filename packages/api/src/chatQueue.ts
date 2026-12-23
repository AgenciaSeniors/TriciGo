import type { ChatMessage } from '@tricigo/types';
import { logger } from '@tricigo/utils';
import { currentCallerId } from './services/_caller';
import { chatService, isFinalChatSendError } from './services/chat.service';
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
}

/** Called for each queued message that was saved, or dropped for good (`null`). */
export type ChatQueueObserver = (item: QueuedChatMessage, message: ChatMessage | null) => void;

export interface ChatQueue {
  /** Keep a message for the next connection notice. Never rejects. */
  enqueue: (item: QueuedChatMessage) => Promise<void>;
  /** Send what is waiting. Call it on every connection notice. Never rejects. */
  drain: () => Promise<void>;
  /** Whether the session is this account's. An answer to anyone else is not final for its message. */
  isSignedIn: (userId: string) => Promise<boolean>;
  observe: (observer: ChatQueueObserver) => () => void;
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
 */
export function createChatQueue(name: string, storage: ChatQueueStorage): ChatQueue {
  const entryKey = (m: QueuedChatMessage) => `${name}:${m.senderId}:${m.rideId}:${m.localId}`;

  // Messages whose entry could not be written yet: sent from here, and written
  // again on every drain.
  const unsaved = new Map<string, QueuedChatMessage>();
  // Messages already sent or dropped whose entry may still be there: it could
  // not be removed, or a write of it is on the way. They are not sent again.
  const settled = new Set<string>();
  const writing = new Map<string, number>();

  const observers = new Set<ChatQueueObserver>();
  const notify = (item: QueuedChatMessage, message: ChatMessage | null) => {
    for (const observer of observers) observer(item, message);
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
    if (erased && !writing.has(item.localId)) settled.delete(item.localId);
  }

  async function persist(item: QueuedChatMessage): Promise<boolean> {
    const id = item.localId;
    writing.set(id, (writing.get(id) ?? 0) + 1);
    const written = await attempt('write', async () => storage.setItem(entryKey(item), JSON.stringify(item)));
    const left = writing.get(id)! - 1;
    if (left > 0) writing.set(id, left);
    else writing.delete(id);
    if (written) unsaved.delete(id);
    // It was sent from memory while this write was on the way.
    if (settled.has(id)) await erase(item);
    return written || !unsaved.has(id);
  }

  async function settle(item: QueuedChatMessage): Promise<void> {
    settled.add(item.localId);
    unsaved.delete(item.localId);
    await erase(item);
  }

  /**
   * Older versions kept every message in one list under `name`. The list goes
   * away only after each message has its entry, and a drain sends nothing until
   * then: if the app closes halfway, doing it again writes the same entries. On
   * the web the browser's lock keeps a second tab from writing back a message
   * the first one already sent; the list is read inside it.
   */
  async function moveOldList(): Promise<void> {
    await attempt('move the old list', async () => {
      if ((await storage.getItem(name)) === null) return;
      const move = async () => {
        const raw = await storage.getItem(name);
        if (raw === null) return;
        const list = parse(raw);
        for (const item of Array.isArray(list) ? list.filter(isQueuedMessage) : []) {
          if (!settled.has(item.localId)) await storage.setItem(entryKey(item), JSON.stringify(item));
        }
        await storage.removeItem(name);
      };
      const locks = originalWebLockManager();
      await (locks ? locks.request(`${name}:move`, { mode: 'exclusive' }, move) : move());
    });
  }

  /** What `userId` has waiting. An entry that cannot be read now stays for the next notice. */
  async function pendingItems(userId: string): Promise<QueuedChatMessage[]> {
    const found = new Map([...unsaved].filter(([, m]) => m.senderId === userId));
    await attempt('list', async () => {
      const prefix = `${name}:${userId}:`;
      for (const key of await storage.keys()) {
        if (!key.startsWith(prefix)) continue;
        await attempt('read', async () => {
          const raw = await storage.getItem(key);
          if (raw === null) return;
          const item = parse(raw);
          if (!isQueuedMessage(item)) await storage.removeItem(key);
          else if (settled.has(item.localId)) await erase(item);
          else found.set(item.localId, item);
        });
      }
    });
    return [...found.values()].sort(inOrder);
  }

  /** Another tab sent it since this drain listed it. */
  async function isGone(item: QueuedChatMessage): Promise<boolean> {
    if (unsaved.has(item.localId)) return false;
    let gone = false;
    await attempt('read', async () => { gone = (await storage.getItem(entryKey(item))) === null; });
    return gone;
  }

  // The session itself, not what a screen last knew: the server judges a
  // message by it, and answers "chat closed" to anyone but the ride's people,
  // which would drop the message of an account that signed out.
  const isSignedIn = async (userId: string) => (await currentCallerId()) === userId;

  // TG-402: all mounted hooks share one drain. It lists again after each pass
  // for messages queued during a send, and retries a failure only for a newer
  // connection notice.
  let draining = false;
  let connectionGeneration = 0;
  let drainRequested = false;

  async function drain(): Promise<void> {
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
        const userId = await currentCallerId();
        const batch = (userId ? await pendingItems(userId) : [])
          .filter((m) => attempted.get(m.localId) !== connectionGeneration);
        if (batch.length === 0) {
          if (drainRequested) continue;
          return;
        }
        for (const item of batch) {
          // Capture immediately before this attempt: an earlier notice must not
          // retry a later item that has not started sending yet.
          attempted.set(item.localId, connectionGeneration);
          if (await isGone(item)) continue;
          if (!(await isSignedIn(item.senderId))) break;
          try {
            const message = await chatService.sendMessage(item.rideId, item.senderId, item.body, item.localId);
            await settle(item);
            notify(item, message);
          } catch (err) {
            // Anything else stays queued until the next connection notice.
            if (isFinalChatSendError(err) && (await isSignedIn(item.senderId))) {
              await settle(item);
              notify(item, null);
            }
          }
        }
      }
    } finally {
      draining = false;
    }
  }

  return {
    async enqueue(item) {
      if (draining) drainRequested = true;
      unsaved.set(item.localId, item);
      // A second try right away: a single failure should not leave the message
      // only in memory, where closing the app would lose it.
      if (!(await persist(item))) await persist(item);
    },
    drain,
    isSignedIn,
    observe(observer) {
      observers.add(observer);
      return () => { observers.delete(observer); };
    },
  };
}
