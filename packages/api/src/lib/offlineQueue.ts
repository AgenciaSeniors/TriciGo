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
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

const QUEUE_KEY = '@tricigo/offline-queue';
// Ids of entries of a deleted account that the phone could not take out of the queue.
// They are dropped at the next start.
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
let queue: QueuedMutation[] = [];
let isProcessing = false;
let isOnline = true;
// Last connectivity report from the device (NetInfo). isOnline also goes false
// when a request fails with a network error while the device still reports a
// connection; deviceOnline does not, so the retry tick knows it may try again.
let deviceOnline = true;
let retryTimer: ReturnType<typeof setInterval> | null = null;
// When a replay last got no answer (epoch ms), and 0 after one that did.
let replayFailedAt = 0;
// The phone did not take the last save: what it has stored is not this queue.
let unsaved = false;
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
  const waiting = queue.filter(isWaiting);
  const failed = queue.filter(isFailed);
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
  initialization = loadQueue();
  void initialization.then(() => {
    notifyListeners();
    if (isOnline) void processQueue();
    void finishCleanup();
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
  const theirs = queue.filter(isOfDeletedAccount);
  queue = queue.filter((m) => !theirs.includes(m));
  const clean = await saveQueue() || await cleanFullPhone(theirs);
  notifyListeners();
  return clean;
}

/** The phone refused the queue without these entries. True when they are off it anyway. */
async function cleanFullPhone(entries: QueuedMutation[]): Promise<boolean> {
  try {
    // A phone without room can still delete. Not when it would take other people's work.
    if (queue.length === 0) {
      await storage?.removeItem(QUEUE_KEY);
      unsaved = false;
      return true;
    }
    // Added to what an earlier deletion left there: the queue on the phone still has that too.
    await inCleanupTurn(async () => {
      const ids = new Set([...await readCleanupNote(), ...entries.map((m) => m.id)]);
      await storage?.setItem(CLEANUP_KEY, JSON.stringify([...ids]));
    });
  } catch { /* the retry tick saves the queue again */ }
  return false;
}

// One at a time: a note written while an older one is being worked off was erased with it.
let cleanupTurn: Promise<unknown> = Promise.resolve();
function inCleanupTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = cleanupTurn.then(work);
  cleanupTurn = turn.catch(() => undefined);
  return turn;
}

/** The ids a full phone could not take out of the queue it has stored. */
async function readCleanupNote(): Promise<string[]> {
  const raw = await storage?.getItem(CLEANUP_KEY);
  return raw ? JSON.parse(raw) : [];
}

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
  const needed = unsaved || queue.some(isWaiting);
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
  if (unsaved) void saveQueue().then(syncRetryTimer);
  if (!deviceOnline) return;
  // Probe: if the network is still failing, the first request marks the queue
  // offline again until the next tick.
  isOnline = true;
  void processQueue();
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
  return queue.filter(isWaiting).length;
}

/**
 * Get a snapshot of all pending mutations.
 */
export function getPendingMutations(): QueuedMutation[] {
  return queue.filter(isWaiting);
}

/**
 * Work the server rejected for good, which the person has not dealt with yet.
 */
export function getFailedMutations(): QueuedMutation[] {
  return queue.filter(isFailed);
}

/** Send a failed mutation again: one attempt, and if it is rejected it is failed again. */
export async function retryFailedMutation(id: string): Promise<void> {
  const mutation = queue.find((m) => m.id === id && m.failedAt);
  if (!mutation) return;
  delete mutation.failedAt;
  delete mutation.nextAttemptAt;
  mutation.retries = MAX_RETRIES - 1;
  await saveQueue();
  probeNow();
}

/**
 * The person read the notice and does not want to send it. False when the phone
 * could not take it out: it is still there, and still shown.
 */
export async function discardFailedMutation(id: string): Promise<boolean> {
  const mutation = queue.find((m) => m.id === id && m.failedAt);
  if (!mutation) return true;
  queue = queue.filter((m) => m !== mutation);
  const saved = await saveQueue();
  if (!saved && !isOfDeletedAccount(mutation)) queue = [mutation, ...queue];
  notifyListeners();
  return saved;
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
  const keyOf = handlers[action]?.key;
  const key = keyOf?.(...params);
  const replaced = key === undefined
    ? []
    : queue.filter((m) => m.action === action && keyOf?.(...m.params) === key);
  if (isOfDeletedAccount(mutation)) return false;
  queue = [...queue.filter((m) => !replaced.includes(m)), mutation];
  const saved = await saveQueue();
  // The account can be deleted while the phone writes.
  const deleted = isOfDeletedAccount(mutation);
  if (deleted) await saveQueue();
  else if (!saved) queue = [...replaced, ...queue.filter((m) => m !== mutation)];
  notifyListeners();
  return saved && !deleted;
}

async function processQueue() {
  await initialization;
  if (isProcessing || !isOnline || !queue.some(isWaiting)) return;

  isProcessing = true;
  // A copy: the person can add, retry or discard work while a request is out,
  // so an entry is found by itself, never by its position.
  const batch = queue.filter(isWaiting);
  let index = 0;

  for (const mutation of batch) {
    if (!isOnline) break;
    // Discarded, replaced or no longer this account's since the batch started.
    if (!queue.includes(mutation) || !isWaiting(mutation)) continue;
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
      await saveQueue();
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
  return caller === account && queue.includes(mutation) && isWaiting(mutation);
}

async function remove(mutation: QueuedMutation) {
  queue = queue.filter((m) => m !== mutation);
  await saveQueue();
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

async function loadQueue() {
  if (!storage) return;
  try {
    const raw = await storage.getItem(QUEUE_KEY);
    if (raw) {
      queue = JSON.parse(raw);
    }
  } catch {
    queue = [];
  }
}

/**
 * Take out what a deleted account left behind when the phone could not (cleanFullPhone).
 * Nobody waits for it: work of an account that is not signed in is not sent or shown.
 */
async function finishCleanup() {
  try {
    await inCleanupTurn(async () => {
      const ids = await readCleanupNote();
      if (ids.length === 0) return;
      queue = queue.filter((m) => !ids.includes(m.id));
      if (await saveQueue()) await storage?.removeItem(CLEANUP_KEY);
    });
  } catch { /* the note stays for the next start */ }
  syncRetryTimer();
}

/** False when the phone could not store the queue. */
async function saveQueue(): Promise<boolean> {
  if (!storage) return false;
  try {
    await storage.setItem(QUEUE_KEY, JSON.stringify(queue));
    unsaved = false;
    return true;
  } catch {
    unsaved = true;
    return false;
  }
}
