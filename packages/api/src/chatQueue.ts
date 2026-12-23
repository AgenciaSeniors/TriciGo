import type { ChatMessage } from '@tricigo/types';
import { logger } from '@tricigo/utils';
import { chatService, isFinalChatSendError } from './services/chat.service';

/** A chat message waiting on the device for the connection to come back. */
export interface QueuedChatMessage {
  /** Id of the bubble on screen, and the key the server saves the message under (00811). */
  localId: string;
  rideId: string;
  senderId: string;
  body: string;
  attemptCount: number;
  queuedAt: number;
}

export interface ChatQueueStorage {
  /** The stored text, or null when nothing was ever stored. Throws when it could not be read. */
  read: () => string | null | Promise<string | null>;
  /** Throws when it could not be written. */
  write: (raw: string) => void | Promise<void>;
}

/** Called for each queued message that was saved, or dropped for good (`null`). */
export type ChatQueueObserver = (item: QueuedChatMessage, message: ChatMessage | null) => void;

export interface ChatQueue {
  /** Keep a message for the next connection notice. Never rejects. */
  enqueue: (item: QueuedChatMessage) => Promise<void>;
  /** Send what is waiting. Call it on every connection notice. Never rejects. */
  drain: () => Promise<void>;
  observe: (observer: ChatQueueObserver) => () => void;
}

/**
 * Text that is not a list will not become one by reading it again, and refusing
 * it forever would leave the chat without a queue: it counts as empty.
 */
function parseQueue(raw: string | null): QueuedChatMessage[] {
  if (!raw) return [];
  try {
    const items: unknown = JSON.parse(raw);
    if (Array.isArray(items)) return items as QueuedChatMessage[];
  } catch { /* logged below */ }
  logger.warn('[Chat] The stored queue is not readable text; starting an empty one');
  return [];
}

/**
 * The offline queue of outgoing chat messages, shared by the rider app, the
 * driver app and the web. One instance per app, at module level.
 */
export function createChatQueue(storage: ChatQueueStorage, currentUserId: () => string | null | undefined): ChatQueue {
  // What storage does not reflect yet, because a read or a write failed. Every
  // successful write applies both, so a failure delays them and loses nothing.
  let unsaved: QueuedChatMessage[] = [];
  const settled = new Set<string>();

  const observers = new Set<ChatQueueObserver>();
  const notify = (item: QueuedChatMessage, message: ChatMessage | null) => {
    for (const observer of observers) observer(item, message);
  };

  // Throws when storage cannot be read: writing after a failed read would
  // replace the waiting messages with an empty list (TG-461).
  async function load(): Promise<QueuedChatMessage[]> {
    const stored = parseQueue(await storage.read());
    const storedIds = new Set(stored.map((m) => m.localId));
    return [...stored, ...unsaved.filter((m) => !storedIds.has(m.localId))].filter((m) => !settled.has(m.localId));
  }

  // Read/modify/write runs one at a time, so an enqueue cannot be overwritten
  // by a removal or an attempt count while a drain is in flight.
  let writes: Promise<unknown> = Promise.resolve();
  function save(update: (items: QueuedChatMessage[]) => QueuedChatMessage[] = (items) => items): Promise<boolean> {
    const run = async () => {
      try {
        const removed = [...settled];
        const items = await load();
        await storage.write(JSON.stringify(update(items)));
        const written = new Set([...items.map((m) => m.localId), ...removed]);
        unsaved = unsaved.filter((m) => !written.has(m.localId));
        removed.forEach((id) => settled.delete(id));
        return true;
      } catch (err) {
        logger.warn('[Chat] The queue could not be saved; keeping it in memory', { error: String(err) });
        return false;
      }
    };
    const write = writes.then(run);
    writes = write;
    return write;
  }

  async function remove(localId: string): Promise<void> {
    settled.add(localId);
    await save();
  }

  // TG-402: all mounted hooks share one drain. It re-reads after each pass for
  // messages queued during a send, and retries a failure only for a newer
  // connection notice.
  let draining = false;
  let connectionGeneration = 0;
  let drainRequested = false;

  async function pendingItems(): Promise<QueuedChatMessage[]> {
    await writes;
    let items: QueuedChatMessage[];
    try {
      items = await load();
    } catch (err) {
      logger.warn('[Chat] The queue could not be read', { error: String(err) });
      items = unsaved.filter((m) => !settled.has(m.localId));
    }
    // Another account's messages wait for that account. Sent from this session
    // the server answers "chat closed", which would drop them for good.
    const userId = currentUserId();
    return items.filter((m) => m.senderId === userId);
  }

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
        const batch = (await pendingItems()).filter((m) => attempted.get(m.localId) !== connectionGeneration);
        if (batch.length === 0) {
          if (drainRequested) continue;
          return;
        }
        for (const item of batch) {
          if (item.senderId !== currentUserId()) break;
          // Capture immediately before this attempt: an earlier notice must not
          // retry a later item that has not started sending yet.
          attempted.set(item.localId, connectionGeneration);
          try {
            const message = await chatService.sendMessage(item.rideId, item.senderId, item.body, item.localId);
            await remove(item.localId);
            notify(item, message);
          } catch (err) {
            // A final answer counts only if the session is still the sender's.
            if (isFinalChatSendError(err) && item.senderId === currentUserId()) {
              await remove(item.localId);
              notify(item, null);
              continue;
            }
            // Transient errors stay queued until the next connection notice.
            await save((all) => all.map((m) => m.localId === item.localId
              ? { ...m, attemptCount: m.attemptCount + 1 }
              : m));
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
      unsaved.push(item);
      // A second try right away: a single failed read should not leave the
      // message only in memory, where closing the app would lose it.
      if (!(await save())) await save();
    },
    drain,
    observe(observer) {
      observers.add(observer);
      return () => { observers.delete(observer); };
    },
  };
}
