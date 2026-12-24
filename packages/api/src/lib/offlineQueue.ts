// ============================================================
// TriciGo — Offline Queue
// Queues failed mutations when offline and replays them
// when connectivity is restored.
//
// The only offline queue of the two apps (TG-334). What it promises:
// - Work that names its owner is sent, and shown, only while that account is signed in.
// - No connection is not a rejection: it never uses up the attempts.
// - Work the server rejected MAX_RETRIES times stays as failed, also after a restart,
//   until the person sends it again or discards it (getFailedMutations).
// - Nothing a deleted account wrote stays on the phone, or comes back to it.
// - Each piece of work is its own entry in the storage, under its account. No list is ever read
//   and written back, so a read or a write that fails takes nothing else with it. What the
//   queue shows changes only once the phone took the change.
// The driver's trip steps do not go through here: pendingTripStep.ts keeps them (TG-96).
// ============================================================

import { AppError, isPostgrestTransportError } from '../errors';
import { currentCallerId } from '../services/_caller';

export type QueuedMutation = {
  id: string;
  action: string;
  params: unknown[];
  timestamp: number;
  retries: number;
  /** Epoch ms before which this mutation must not be retried. */
  nextAttemptAt?: number;
  /** Epoch ms when it ran out of attempts. It is not retried again unless the person asks. */
  failedAt?: number;
};

export type ProcessingStatus = {
  isProcessing: boolean;
  currentAction: string | null;
  currentIndex: number;
  total: number;
};

type StorageAdapter = {
  getAllKeys: () => Promise<readonly string[]>;
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

// Each piece of work is at `<this>:<account>:<action>:<key or id>`. Earlier versions kept
// all of it in one list, under this name alone (moveOldList).
const QUEUE_KEY = '@tricigo/offline-queue';
// `<this>:<account>`: an account was deleted and the phone could not take out all its work.
// The next start does.
const CLEANUP_KEY = '@tricigo/offline-queue-cleanup';
const MAX_RETRIES = 3;
// The queue is replayed on every online signal, not just on an offline->online
// transition, so a mutation must serve a backoff between attempts. Without it a
// burst of NetInfo events drains MAX_RETRIES in a second and drops the work.
const RETRY_BACKOFF_MS = 30_000;
// The longest wait the backoff asks for. A longer one means that the phone's
// clock went back since then (it was set a month ahead, say): do not serve it.
const MAX_BACKOFF_MS = RETRY_BACKOFF_MS * 2 ** (MAX_RETRIES - 2);
// NetInfo only fires when the connection state changes. On networks that stay
// "connected" while requests fail (common in Cuba), a failed replay would wait
// for a state change that never comes. While anything is pending and the
// device says it is connected, try again on this tick. It also picks up
// mutations whose backoff has expired.
const RETRY_TICK_MS = 30_000;
// A queued action with no registered handler is kept for a while (handlers
// can register after the first replay), then dropped so it cannot sit in the
// queue, and in the banner, forever.
const UNKNOWN_ACTION_TTL_MS = 24 * 60 * 60 * 1000;

let storage: StorageAdapter | null = null;
// What the phone has stored, by its key there.
const entries = new Map<string, QueuedMutation>();
const entryKeys = new WeakMap<QueuedMutation, string>();
// Written or taken out since the app started: a load that ends later does not bring back the old one.
const touched = new Set<string>();
// Attempts and failures the phone did not take. The entry itself is stored: the tick writes it again.
const unsaved = new Set<string>();
// Already sent, dropped or of a deleted account, and still on the phone: the tick takes them out.
const leftovers = new Set<string>();
// The phone could not be read whole: something may be waiting that nobody sees yet.
let loadFailed = false;
// The list of earlier versions may still be on the phone. Until it is gone, what is sent or
// discarded leaves a mark at its key (TAKEN_OUT), so that moving the list does not bring it back.
let oldListLeft = true;
const TAKEN_OUT = 'null';
let isProcessing = false;
let isOnline = true;
// Last connectivity report from the device (NetInfo). isOnline also goes false
// when a request fails with a network error while the device still reports a
// connection; deviceOnline does not, so the retry tick knows it may try again.
let deviceOnline = true;
let retryTimer: ReturnType<typeof setInterval> | null = null;
// When a replay last got no answer (epoch ms), and 0 after one that did.
let replayFailedAt = 0;
let initialization: Promise<void> = Promise.resolve();

// The signed-in account, as the app knows it. null: nobody, or not known yet.
let account: string | null = null;
// Accounts deleted since the app started. An id is never used again, so what a request
// that was still out brings back for one of them is not kept.
const deletedAccounts = new Set<string>();

export type OfflineMutationOptions = {
  /** Whose work this is, read from its params. */
  owner?: (...params: unknown[]) => string | undefined;
  /** What it is about: newer work with the same action and key replaces the one waiting. */
  key?: (...params: unknown[]) => string | undefined;
};

// Registry of mutation handlers
const handlers: Record<string, OfflineMutationOptions & {
  run: (...args: unknown[]) => Promise<unknown>;
}> = {};

const ownerOf = (mutation: QueuedMutation) => handlers[mutation.action]?.owner?.(...mutation.params);

/** Work with an owner belongs to that account alone; an action without one belongs to the phone. */
function isOurs(mutation: QueuedMutation): boolean {
  return !handlers[mutation.action]?.owner || (account !== null && ownerOf(mutation) === account);
}

const isOfDeletedAccount = (mutation: QueuedMutation) => deletedAccounts.has(ownerOf(mutation) ?? '');

/** Fixed when it is stored: the owner and the key are part of it, so two accounts never share one. */
function newEntryKey(mutation: QueuedMutation): string {
  const about = handlers[mutation.action]?.key?.(...mutation.params) ?? mutation.id;
  return `${QUEUE_KEY}:${ownerOf(mutation) ?? '-'}:${mutation.action}:${about}`;
}

const isUnder = (key: string, userId: string) => key.startsWith(`${QUEUE_KEY}:${userId}:`);

const keep = (key: string, mutation: QueuedMutation) => {
  entryKeys.set(mutation, key);
  entries.set(key, mutation);
};

/** It has not been sent, discarded or replaced meanwhile. */
const isStored = (mutation: QueuedMutation) => entries.get(entryKeys.get(mutation) ?? '') === mutation;

const isWaiting = (mutation: QueuedMutation) => !mutation.failedAt && isOurs(mutation);
const isFailed = (mutation: QueuedMutation) => !!mutation.failedAt && isOurs(mutation);

// Event emitter for queue changes
type QueueChangeCallback = (
  queue: QueuedMutation[],
  status: ProcessingStatus,
  failed: QueuedMutation[],
) => void;
const listeners: Set<QueueChangeCallback> = new Set();

let processingStatus: ProcessingStatus = {
  isProcessing: false,
  currentAction: null,
  currentIndex: 0,
  total: 0,
};

function notifyListeners() {
  syncRetryTimer();
  const waiting = getPendingMutations();
  const failed = getFailedMutations();
  const statusSnapshot = { ...processingStatus };
  for (const cb of listeners) {
    try { cb(waiting, statusSnapshot, failed); } catch { /* ignore */ }
  }
}

/**
 * Initialize the offline queue with a storage adapter.
 */
export function initOfflineQueue(storageAdapter: StorageAdapter): Promise<void> {
  storage = storageAdapter;
  entries.clear();
  for (const keys of [touched, unsaved, leftovers]) keys.clear();
  oldListLeft = true;
  initialization = loadQueue();
  void initialization.then(() => {
    notifyListeners();
    if (isOnline) void processQueue();
  });
  return initialization;
}

/**
 * Register a mutation handler that can be queued offline.
 */
export function registerOfflineMutation(
  action: string,
  handler: (...args: unknown[]) => Promise<unknown>,
  options: OfflineMutationOptions = {},
) {
  handlers[action] = { run: handler, ...options };
  if (isOnline) void processQueue();
}

/**
 * Tell the queue who is signed in (null after signing out). Work of another
 * account waits, unseen, until that account comes back.
 */
export function setOfflineQueueAccount(userId: string | null) {
  if (userId === account) return;
  account = userId;
  probeNow();
}

/**
 * This account was deleted (by default, the one signed in): forget what it still
 * has on this phone, and what its requests that are still out would bring back.
 * False when the phone kept it: it is taken out on the retry tick, or at the next start.
 */
export async function forgetOfflineQueueAccount(userId: string | null = account): Promise<boolean> {
  if (!userId) return true;
  deletedAccounts.add(userId);
  await initialization;
  const dropped = await dropWorkOf(userId);
  // What could not be read may be theirs too.
  const clean = dropped && !loadFailed;
  if (!clean) await leaveNote(userId);
  notifyListeners();
  return clean;
}

/** Take a deleted account's work out of the queue and of the phone. False when the phone kept some. */
async function dropWorkOf(userId: string): Promise<boolean> {
  const theirs = new Set([
    ...[...entries].filter(([key, mutation]) => ownerOf(mutation) === userId || isUnder(key, userId)).map(([key]) => key),
    // Already sent and still on the phone, or being written or taken out right now.
    ...[...leftovers, ...turns.keys()].filter((key) => isUnder(key, userId)),
  ]);
  for (const key of theirs) entries.delete(key);
  return (await Promise.all([...theirs].map(takeOut))).every(Boolean);
}

/** For the next start. If the phone does not take it either, the tick still tries in this one. */
const leaveNote = (userId: string) => attempt(() => storage!.setItem(`${CLEANUP_KEY}:${userId}`, '1'));

/** Show the change and try again now, unless the device itself reports no connection. */
function probeNow() {
  isOnline = deviceOnline;
  notifyListeners();
  if (isOnline) void processQueue();
}

const reconnectListeners = new Set<() => void>();

/** Signal physical connectivity transitions, independent of queue retries. */
export function onDeviceReconnect(listener: () => void) {
  reconnectListeners.add(listener);
  return () => { reconnectListeners.delete(listener); };
}

/**
 * Set online/offline status.
 */
export function setOnlineStatus(online: boolean) {
  const reconnected = online && !deviceOnline;
  deviceOnline = online;
  isOnline = online;
  // Every request without an answer makes the apps ask NetInfo again, and "still
  // connected" comes back here. After a replay that failed that is not news: the
  // retry tick decides. Taken as news, it sent a ticket again every 5 seconds.
  const failedJustNow = Math.abs(Date.now() - replayFailedAt) < RETRY_TICK_MS;
  if (reconnected || (online && !failedJustNow)) void processQueue();
  if (reconnected) reconnectListeners.forEach(listener => listener());
}

/** A request failed on the network. The device may still report a connection. */
function markRequestFailed() {
  isOnline = false;
}

function syncRetryTimer() {
  const needed = loadFailed || unsaved.size > 0 || leftovers.size > 0 || getPendingCount() > 0;
  if (needed && !retryTimer) {
    retryTimer = setInterval(retryTick, RETRY_TICK_MS);
    // Node (tests): do not keep the process alive for this timer.
    (retryTimer as { unref?: () => void }).unref?.();
  } else if (!needed && retryTimer) {
    clearInterval(retryTimer);
    retryTimer = null;
  }
}

function retryTick() {
  if (loadFailed || unsaved.size > 0 || leftovers.size > 0) void catchUpWithStorage();
  if (!deviceOnline) return;
  // Probe: if the network is still failing, the first request marks the queue
  // offline again until the next tick.
  isOnline = true;
  void processQueue();
}

let catchingUp = false;
/** What the phone could not read, write or take out before. */
async function catchUpWithStorage() {
  if (catchingUp) return;
  catchingUp = true;
  await Promise.all([
    ...[...unsaved].map((key) => save(entries.get(key))),
    ...[...leftovers].map(takeOut),
  ]);
  const found = loadFailed;
  if (loadFailed) await loadQueue();
  catchingUp = false;
  notifyListeners();
  if (found && isOnline) void processQueue();
}

/**
 * Get current online status.
 */
export function getOnlineStatus(): boolean {
  return isOnline;
}

/**
 * Get count of pending mutations.
 */
export function getPendingCount(): number {
  return getPendingMutations().length;
}

/**
 * Get a snapshot of all pending mutations.
 */
export function getPendingMutations(): QueuedMutation[] {
  return [...entries.values()].filter(isWaiting);
}

/**
 * Work the server rejected for good, which the person has not dealt with yet.
 */
export function getFailedMutations(): QueuedMutation[] {
  return [...entries.values()].filter(isFailed);
}

const failedById = (id: string) => [...entries.values()].find((m) => m.id === id && m.failedAt);

/** Send a failed mutation again: one attempt, and if it is rejected it is failed again. */
export async function retryFailedMutation(id: string): Promise<void> {
  const mutation = failedById(id);
  if (!mutation) return;
  delete mutation.failedAt;
  delete mutation.nextAttemptAt;
  mutation.retries = MAX_RETRIES - 1;
  await save(mutation);
  probeNow();
}

/**
 * The person read the notice and does not want to send it. False when the phone
 * could not take it out: it is still there, and still shown.
 */
export async function discardFailedMutation(id: string): Promise<boolean> {
  const mutation = failedById(id);
  if (!mutation) return true;
  const key = entryKeys.get(mutation)!;
  const discarded = await inTurn(key, async () => {
    if (!isStored(mutation)) return true;
    if (!await erase(key)) return false;
    touched.add(key);
    unsaved.delete(key);
    // Its account can be deleted meanwhile, and then it is not here any more.
    if (isStored(mutation)) entries.delete(key);
    return true;
  });
  notifyListeners();
  return discarded;
}

const deliveryListeners = new Map<string, Set<() => void>>();

/** Hear when work of this kind that was waiting on the phone reaches the server. Returns unsubscribe. */
export function onQueuedWorkSent(action: string, listener: () => void): () => void {
  const forAction = deliveryListeners.get(action) ?? new Set();
  deliveryListeners.set(action, forAction.add(listener));
  return () => { forAction.delete(listener); };
}

/**
 * Get current processing status.
 */
export function getProcessingStatus(): ProcessingStatus {
  return { ...processingStatus };
}

/**
 * Subscribe to queue changes. Returns unsubscribe function.
 */
export function onQueueChange(callback: QueueChangeCallback): () => void {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}

/**
 * Execute a mutation, or queue it if offline.
 * Returns true if executed immediately, false if queued. Throws when the server
 * rejected it, and when it could not be kept on the phone: the caller still has
 * what the person wrote.
 */
export async function executeOrQueue(
  action: string,
  ...params: unknown[]
): Promise<{ executed: boolean; result?: unknown }> {
  const handler = handlers[action];
  if (!handler) {
    throw new Error(`No handler registered for action: ${action}`);
  }

  // Never mutate the in-memory queue until its persisted state is loaded.
  // Otherwise a late load can overwrite work enqueued during app startup.
  await initialization;

  if (isOnline) {
    try {
      const result = await handler.run(...params);
      return { executed: true, result };
    } catch (err) {
      // If it's a network error, queue it
      if (isNetworkError(err) && await enqueue(action, params)) {
        markRequestFailed();
        return { executed: false };
      }
      throw err;
    }
  }
  if (!await enqueue(action, params)) {
    throw new AppError('Could not keep the action on this phone', 'OFFLINE_QUEUE_STORAGE_FAILED');
  }
  return { executed: false };
}

/** Keep work for later. False when the phone could not store it: then it is not in the queue. */
async function enqueue(action: string, params: unknown[]): Promise<boolean> {
  const mutation: QueuedMutation = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    action,
    params,
    timestamp: Date.now(),
    retries: 0,
  };
  if (isOfDeletedAccount(mutation)) return false;
  // Newer work with the same key is written over the one waiting: one write, so the phone has
  // the old one or the new one, never neither.
  const key = newEntryKey(mutation);
  const kept = await inTurn(key, async () => {
    if (!storage || !await attempt(() => storage!.setItem(key, JSON.stringify(mutation)))) return false;
    touched.add(key);
    unsaved.delete(key);
    leftovers.delete(key);
    // The account can be deleted while the phone writes.
    if (isOfDeletedAccount(mutation)) {
      if (!await erase(key)) {
        leftovers.add(key);
        await leaveNote(ownerOf(mutation)!);
      }
      return false;
    }
    keep(key, mutation);
    return true;
  });
  notifyListeners();
  return kept;
}

async function processQueue() {
  await initialization;
  if (isProcessing || !isOnline || getPendingCount() === 0) return;

  isProcessing = true;
  // A copy: the person can add, retry or discard work while a request is out,
  // so an entry is found by itself, never by its position.
  const batch = getPendingMutations();
  let index = 0;

  for (const mutation of batch) {
    if (!isOnline) break;
    // Discarded, replaced or no longer this account's since the batch started.
    if (!isStored(mutation) || !isWaiting(mutation)) continue;
    const handler = handlers[mutation.action];

    if (!handler) {
      // Handlers are registered during startup and the replay can win that
      // race, so a recent mutation is skipped until its handler lands and
      // registerOfflineMutation replays the queue. An old one belongs to an
      // action this app version no longer has: drop it.
      if (Date.now() - mutation.timestamp > UNKNOWN_ACTION_TTL_MS) {
        console.warn('[OfflineQueue] Discarding mutation with no handler:', mutation.action);
        await remove(mutation);
      }
      continue;
    }

    const backoff = (mutation.nextAttemptAt ?? 0) - Date.now();
    if (backoff > 0 && backoff <= MAX_BACKOFF_MS) continue;

    // The app can show an account whose session is not there yet (restored from
    // its cache). Sent like that, the server would reject it: wait instead.
    if (!await canSend(mutation)) continue;

    // Update processing status
    index++;
    processingStatus = {
      isProcessing: true,
      currentAction: mutation.action,
      currentIndex: index,
      total: batch.length,
    };
    notifyListeners();

    try {
      await handler.run(...mutation.params);
      replayFailedAt = 0;
      await remove(mutation);
      deliveryListeners.get(mutation.action)?.forEach((notify) => notify());
    } catch (err) {
      if (isNetworkError(err)) {
        // Still offline, stop processing
        replayFailedAt = Date.now();
        markRequestFailed();
        break;
      }
      replayFailedAt = 0;
      // Its account left while the request was out: the server answered somebody else.
      if (!await canSend(mutation)) continue;

      // Non-network error — retry up to MAX_RETRIES, spaced by a backoff so
      // repeated online signals cannot exhaust the budget in one burst.
      mutation.retries += 1;
      if (mutation.retries >= MAX_RETRIES) {
        console.warn(`[OfflineQueue] Giving up after ${MAX_RETRIES} rejections:`, mutation.action);
        mutation.failedAt = Date.now();
      } else {
        mutation.nextAttemptAt =
          Date.now() + RETRY_BACKOFF_MS * 2 ** (mutation.retries - 1);
      }
      await save(mutation);
      notifyListeners();
    }
  }

  isProcessing = false;
  processingStatus = { isProcessing: false, currentAction: null, currentIndex: 0, total: 0 };
  notifyListeners();
}

/** It is still in the queue, and its owner is who the app shows and who the session is for. */
async function canSend(mutation: QueuedMutation): Promise<boolean> {
  const caller = handlers[mutation.action]?.owner ? await currentCallerId() : account;
  // Read after the wait: the account can change, or the person can discard it, meanwhile.
  return caller === account && isStored(mutation) && isWaiting(mutation);
}

/** It went out, or nobody can send it: it is no longer waiting, also if the phone cannot take it out yet. */
async function remove(mutation: QueuedMutation) {
  // Replaced while it was out: what is stored there is the newer one.
  if (!isStored(mutation)) return;
  const key = entryKeys.get(mutation)!;
  entries.delete(key);
  await takeOut(key);
  notifyListeners();
}

/** The request got no answer. Anything else is an answer, and counts as a rejection. */
function isNetworkError(err: unknown): boolean {
  if (err instanceof AppError) return err.code === 'NETWORK_ERROR' || err.code === 'SERVER_UNAVAILABLE';
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('network') ||
      msg.includes('fetch') ||
      msg.includes('timeout') ||
      msg.includes('offline') ||
      msg.includes('econnrefused')
    );
  }
  // supabase-js reports a lost connection as a plain object, not as an Error.
  return isPostgrestTransportError(err as { code?: string; message?: string } | null);
}

async function attempt(work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch {
    return false;
  }
}

// One change at a time for each entry, so what this file knows and what the phone has go in the
// same order. Different entries do not wait for each other.
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const turn = (turns.get(key) ?? Promise.resolve()).then(work);
  const done = turn.catch(() => undefined).then(() => { if (turns.get(key) === done) turns.delete(key); });
  turns.set(key, done);
  return turn;
}

/** Write again an entry whose attempts changed. The phone keeps the one before when it cannot. */
async function save(mutation: QueuedMutation | undefined) {
  const key = mutation && entryKeys.get(mutation);
  if (!key) return;
  await inTurn(key, async () => {
    if (!isStored(mutation)) return;
    if (await attempt(() => storage!.setItem(key, JSON.stringify(mutation)))) unsaved.delete(key);
    // Taken out while the phone was writing: there is nothing left to write.
    else if (isStored(mutation)) unsaved.add(key);
  });
}

/** With the old list still there, a deleted account needs no mark: the move drops all its work. */
function erase(key: string): Promise<boolean> {
  const mark = oldListLeft && ![...deletedAccounts].some((id) => isUnder(key, id));
  return attempt(() => (mark ? storage!.setItem(key, TAKEN_OUT) : storage!.removeItem(key)));
}

/** Take out of the phone an entry that is no longer in the queue. False when it could not. */
function takeOut(key: string): Promise<boolean> {
  touched.add(key);
  unsaved.delete(key);
  return inTurn(key, async () => {
    // Newer work was written there meanwhile.
    if (entries.has(key)) return true;
    const gone = await erase(key);
    if (gone) leftovers.delete(key);
    else leftovers.add(key);
    return gone;
  });
}

/**
 * Read what is waiting on the phone. A read that fails is not an empty queue: what was read is
 * used, and the tick reads again until nothing is missing. New work is stored meanwhile.
 */
async function loadQueue() {
  if (!storage) return;
  const phone = storage;
  let notes: string[] = [];
  const whole = [
    await attempt(async () => {
      notes = (await phone.getAllKeys()).filter((key) => key.startsWith(`${CLEANUP_KEY}:`));
      for (const note of notes) deletedAccounts.add(note.slice(CLEANUP_KEY.length + 1));
    }),
    await attempt(() => moveOldList(phone)),
    await attempt(() => readEntries(phone)),
  ];
  // Read before the note was: nobody saw it, that account is not signed in.
  for (const id of deletedAccounts) await dropWorkOf(id);
  loadFailed = whole.includes(false);
  // Nothing of those accounts is left: neither is the note.
  if (!loadFailed && leftovers.size === 0) await Promise.all(notes.map((note) => attempt(() => phone.removeItem(note))));
}

const isMutation = (value: unknown): value is QueuedMutation =>
  typeof (value as QueuedMutation | null)?.id === 'string' && Array.isArray((value as QueuedMutation).params);

/** Undefined for what cannot be understood: it would not be understood the next time either. */
function parse(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return undefined; }
}

async function readEntries(phone: StorageAdapter) {
  const keys = (await phone.getAllKeys()).filter((key) => key.startsWith(`${QUEUE_KEY}:`) && !touched.has(key) && !entries.has(key));
  const read = await Promise.allSettled(keys.map(async (key) => ({ key, mutation: parse(await phone.getItem(key) ?? '') })));
  // The list is gone, and with it what the marks were for.
  const marks = oldListLeft ? [] : read.flatMap((r) => (r.status === 'fulfilled' && r.value.mutation === null ? [r.value.key] : []));
  await Promise.all(marks.map((key) => attempt(() => phone.removeItem(key))));
  const found = read.flatMap((r) => (r.status === 'fulfilled' && isMutation(r.value.mutation)
    ? [{ key: r.value.key, mutation: r.value.mutation }] : []));
  for (const { key, mutation } of found.sort((a, b) => a.mutation.timestamp - b.mutation.timestamp)) {
    if (touched.has(key)) continue;
    // By the key: at the start, nobody may have said yet how to read the owner of an action.
    if (isOfDeletedAccount(mutation) || [...deletedAccounts].some((id) => isUnder(key, id))) await takeOut(key);
    else keep(key, mutation);
  }
  if (read.some((r) => r.status === 'rejected')) throw new Error('Part of the offline queue could not be read');
}

/**
 * Earlier versions kept everything in one list. It goes away only once each piece of work has its
 * own key. Cut halfway, the next load does it again and leaves alone every key already there: it is
 * the same work, a newer one, or the mark of one that was sent or discarded.
 */
async function moveOldList(phone: StorageAdapter) {
  const raw = await phone.getItem(QUEUE_KEY);
  if (raw !== null) {
    const list = parse(raw);
    const there = new Set(await phone.getAllKeys());
    for (const mutation of Array.isArray(list) ? list.filter(isMutation) : []) {
      if (isOfDeletedAccount(mutation)) continue;
      const key = newEntryKey(mutation);
      await inTurn(key, async () => {
        if (!there.has(key) && !touched.has(key)) await phone.setItem(key, JSON.stringify(mutation));
      });
    }
    await phone.removeItem(QUEUE_KEY);
  }
  oldListLeft = false;
}
