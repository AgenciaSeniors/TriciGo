// ============================================================
// TriciGo — Offline Queue
// Queues failed mutations when offline and replays them
// when connectivity is restored.
//
// The only offline queue of the two apps (TG-334). What it promises:
// - Work that names its owner is sent, and shown, only while that account is signed in.
// - It is stored before its first request, so closing the app at any moment loses nothing.
// - No connection, or a server that could not run it, is not a rejection: it never uses up the attempts.
// - Work the server rejected MAX_RETRIES times stays as failed, also after a restart,
//   until the person sends it again or discards it (getFailedMutations).
// - One per subject (a rating per ride and account): the first one counts, as on the server.
//   Only a failed one can be written again, and the new one takes its place.
// - Nothing a deleted account wrote stays on the phone, or comes back to it.
// - Each piece of work is its own entry in the storage, under its account. No list is ever read
//   and written back, so a read or a write that fails takes nothing else with it. What the
//   queue shows changes only once the phone took the change.
// The driver's trip steps do not go through here: pendingTripStep.ts keeps them (TG-96).
// ============================================================

import { logger } from '@tricigo/utils';
import { onAccountDeleted } from '../accountDeletion';
import { AppError, isPostgrestTransportError } from '../errors';
import { limited } from '../limited';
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
// A call to the storage that never answers counts as failed: it would stop everything behind it.
const STORAGE_LIMIT_MS = 10_000;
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
// The server is there and could not run this one. A little less than a tick, so the next one tries it.
const UNAVAILABLE_WAIT_MS = RETRY_TICK_MS - 5_000;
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
// What the phone has here is behind this file: a change it did not take. The tick tries again.
const behind = new Set<string>();
// Going straight to the server, from the screen that is waiting for the answer. Whether it counted.
const sending = new Map<string, Promise<boolean>>();
// The phone could not be read whole: something may be waiting that nobody sees yet.
let loadFailed = false;
let isProcessing = false;
let isOnline = true;
// Last connectivity report from the device (NetInfo), and what the apps read (getOnlineStatus).
// isOnline is only about sending: it also goes false when a request of the queue got no answer,
// until the next tick. The app is not offline because of one ticket (TG-334).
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
  /** What it is about: while one waits, another with the same action and key is not taken. */
  key?: (...params: unknown[]) => string | undefined;
  /** The params with what an earlier version left out of them, or undefined when nothing is missing. */
  complete?: (...params: unknown[]) => unknown[] | undefined;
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

// Not while its own screen sends it: that screen says what happened.
const isWaiting = (mutation: QueuedMutation) =>
  !mutation.failedAt && isOurs(mutation) && !sending.has(entryKeys.get(mutation) ?? '');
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
  storage = {
    getAllKeys: () => limited(() => storageAdapter.getAllKeys(), STORAGE_LIMIT_MS),
    getItem: (key) => limited(() => storageAdapter.getItem(key), STORAGE_LIMIT_MS),
    setItem: (key, value) => limited(() => storageAdapter.setItem(key, value), STORAGE_LIMIT_MS),
    removeItem: (key) => limited(() => storageAdapter.removeItem(key), STORAGE_LIMIT_MS),
  };
  entries.clear();
  for (const keys of [touched, behind]) keys.clear();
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

onAccountDeleted(async (userId) => {
  if (!await forgetOfflineQueueAccount(userId)) {
    logger.error('[OfflineQueue] the phone could not drop the work of a deleted account; it will be dropped later');
  }
});

/** Take a deleted account's work out of the queue and of the phone. False when the phone kept some. */
async function dropWorkOf(userId: string): Promise<boolean> {
  const theirs = new Set([
    ...[...entries].filter(([key, mutation]) => ownerOf(mutation) === userId || isUnder(key, userId)).map(([key]) => key),
    // Already sent and still on the phone, or being written or taken out right now.
    ...[...behind, ...turns.keys()].filter((key) => isUnder(key, userId)),
  ]);
  for (const key of theirs) entries.delete(key);
  return (await Promise.all([...theirs].map(sync))).every(Boolean);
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
  const needed = loadFailed || behind.size > 0 || getPendingCount() > 0;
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
  if (loadFailed || behind.size > 0) void catchUpWithStorage();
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
  await Promise.all([...behind].map(sync));
  const found = loadFailed;
  if (loadFailed) await loadQueue();
  catchingUp = false;
  notifyListeners();
  if (found && isOnline) void processQueue();
}

/**
 * Whether the device reports a connection.
 */
export function getOnlineStatus(): boolean {
  return deviceOnline;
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
  await sync(entryKeys.get(mutation)!);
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
    if (!await attempt(() => storage!.removeItem(key))) return false;
    touched.add(key);
    behind.delete(key);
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
 * Returns true if executed immediately, false if queued, and `already` when one about the same
 * is waiting or on its way: that one counts, and this one is not kept. Throws when the server
 * rejected it, and when it could not be kept on the phone: the caller still has what the person
 * wrote.
 */
export async function executeOrQueue(action: string, ...params: unknown[]): Promise<Execution> {
  if (!handlers[action]) {
    throw new Error(`No handler registered for action: ${action}`);
  }

  // Never mutate the in-memory queue until its persisted state is loaded.
  // Otherwise a late load can overwrite work enqueued during app startup.
  await initialization;

  const work: QueuedMutation = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    action,
    params,
    timestamp: Date.now(),
    retries: 0,
  };
  const key = newEntryKey(work);
  // One is on its way: it counts once the server or the phone has it, not if it was rejected.
  for (let ahead = sending.get(key); ahead; ahead = sending.get(key)) {
    if (await ahead) return { executed: false, already: true };
  }

  const execution = execute(work, key);
  sending.set(key, execution.then(() => true, () => false));
  try {
    return await execution;
  } finally {
    sending.delete(key);
    notifyListeners();
  }
}

type Execution = { executed: boolean; result?: unknown; already?: boolean };

/** Store it, and then send it: closing the app meanwhile loses nothing, and sending it again repeats nothing. */
async function execute(work: QueuedMutation, key: string): Promise<Execution> {
  const there = await whatWaitsAt(key, work);
  if (there === 'kept') return { executed: false, already: true };
  const failed = entries.get(key);
  // Not over what could not be read: it may be the one that counts.
  if (there === 'nothing') await enqueue(work, key);

  let outcome: Outcome;
  try {
    outcome = isOnline ? await send(work) : 'offline';
  } catch (err) {
    // The screen still has what was written, so it does not wait here. The failed one that it
    // was going to replace is again the one the person has to deal with.
    if (isStored(work)) {
      if (failed) keep(key, failed);
      else entries.delete(key);
      await sync(key);
    }
    throw err;
  }
  if (typeof outcome === 'object') {
    // With it goes the failed one it replaces, and its notice, when the phone did not take this one.
    const stored = entries.get(key);
    if (stored) await remove(stored);
    return { executed: true, result: outcome.result };
  }
  if (!isStored(work)) {
    throw new AppError('Could not keep the action on this phone', 'OFFLINE_QUEUE_STORAGE_FAILED');
  }
  if (outcome === 'offline') markRequestFailed();
  return { executed: false };
}

/** A failed one is not waiting: it can be written again. `unknown`: the phone could not be read. */
async function whatWaitsAt(key: string, { action }: QueuedMutation): Promise<'kept' | 'nothing' | 'unknown'> {
  const waits = (mutation: unknown) => (isMutation(mutation) && !mutation.failedAt ? 'kept' : 'nothing');
  if (entries.has(key)) return waits(entries.get(key));
  if (!loadFailed || touched.has(key) || !handlers[action]!.key) return 'nothing';
  try {
    return waits(parse(await storage!.getItem(key) ?? ''));
  } catch {
    return 'unknown';
  }
}

/** Keep work for later. False when the phone could not store it: then it is not in the queue. */
async function enqueue(mutation: QueuedMutation, key: string): Promise<boolean> {
  if (isOfDeletedAccount(mutation)) return false;
  // Over the failed one it replaces, if any: one write, so the phone has one of the two, never neither.
  const kept = await inTurn(key, async () => {
    if (!storage || !await attempt(() => storage!.setItem(key, JSON.stringify(mutation)))) return false;
    touched.add(key);
    behind.delete(key);
    if (!isOfDeletedAccount(mutation)) keep(key, mutation);
    return true;
  });
  // The account was deleted while the phone was writing.
  if (kept && isOfDeletedAccount(mutation) && !await sync(key)) await leaveNote(ownerOf(mutation)!);
  notifyListeners();
  return kept && !isOfDeletedAccount(mutation);
}

type Outcome = { result: unknown } | 'offline' | 'unavailable' | 'not its session';

/**
 * The only way out, for the first request and for every one after it. Throws when the server
 * rejected the work; anything that says nothing about it is an outcome, and it waits.
 */
async function send(mutation: QueuedMutation): Promise<Outcome> {
  if (!await hasItsSession(mutation)) return 'not its session';
  try {
    return { result: await handlers[mutation.action]!.run(...mutation.params) };
  } catch (err) {
    const said = saysNothingOfTheWork(err);
    if (said) return said;
    // Its account left while the request was out: the server answered somebody else.
    if (!await hasItsSession(mutation)) return 'not its session';
    throw err;
  }
}

/**
 * The session is of whoever this work belongs to. The app can show an account whose session is not
 * there yet (restored from its cache): sent like that, the server would reject it.
 */
async function hasItsSession(mutation: QueuedMutation): Promise<boolean> {
  return !handlers[mutation.action]?.owner || await currentCallerId() === ownerOf(mutation);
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

    // Read after the wait: the account can change, or the person can discard it, meanwhile.
    if (!await hasItsSession(mutation) || !isStored(mutation) || !isWaiting(mutation)) continue;

    const key = entryKeys.get(mutation)!;
    // Stored before the first request, so every later one goes out with the same.
    const { params } = mutation;
    const complete = handler.complete?.(...params);
    if (complete) {
      mutation.params = complete;
      if (!await sync(key)) { mutation.params = params; continue; }
    }
    // The last attempt is stored as failed before it goes out. If the server rejects it and the
    // phone takes no more writes, the next start does not send it again by itself.
    const isLast = mutation.retries >= MAX_RETRIES - 1;
    if (isLast && !await storeAsFailed(mutation, key)) continue;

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
      const outcome = await send(mutation);
      if (typeof outcome === 'object') {
        replayFailedAt = 0;
        await remove(mutation);
        deliveryListeners.get(mutation.action)?.forEach((notify) => notify());
        continue;
      }
      if (isLast) await sync(key);
      if (outcome === 'offline') {
        // Still offline, stop processing
        replayFailedAt = Date.now();
        markRequestFailed();
        break;
      }
      // Something answered: what is behind it can still go out.
      if (outcome === 'unavailable') mutation.nextAttemptAt = Date.now() + UNAVAILABLE_WAIT_MS;
    } catch {
      replayFailedAt = 0;
      // Rejected. Retry up to MAX_RETRIES, spaced by a backoff so repeated online
      // signals cannot exhaust the budget in one burst.
      mutation.retries += 1;
      if (isLast) {
        console.warn(`[OfflineQueue] Giving up after ${MAX_RETRIES} rejections:`, mutation.action);
        mutation.failedAt = Date.now();
      } else {
        mutation.nextAttemptAt =
          Date.now() + RETRY_BACKOFF_MS * 2 ** (mutation.retries - 1);
      }
      await sync(key);
      notifyListeners();
    }
  }

  isProcessing = false;
  processingStatus = { isProcessing: false, currentAction: null, currentIndex: 0, total: 0 };
  notifyListeners();
}

const storeAsFailed = (mutation: QueuedMutation, key: string) => inTurn(key, async () =>
  isStored(mutation) && await attempt(() =>
    storage!.setItem(key, JSON.stringify({ ...mutation, retries: MAX_RETRIES, failedAt: Date.now() }))));

/** It went out, or nobody can send it: it is no longer waiting, also if the phone cannot take it out yet. */
async function remove(mutation: QueuedMutation) {
  if (!isStored(mutation)) return;
  const key = entryKeys.get(mutation)!;
  entries.delete(key);
  await sync(key);
  notifyListeners();
}

/** Nothing answered, the server could not run it, or the session had expired. Anything else is a rejection. */
function saysNothingOfTheWork(err: unknown): 'offline' | 'unavailable' | 'not its session' | null {
  if (err instanceof AppError) {
    if (err.code === 'NETWORK_ERROR') return 'offline';
    if (err.code === 'SERVER_UNAVAILABLE') return 'unavailable';
    return err.code === 'AUTH_ERROR' ? 'not its session' : null;
  }
  if (err instanceof Error) return /network|fetch|offline|econnrefused/i.test(err.message) ? 'offline' : null;
  // supabase-js reports a lost connection as a plain object, not as an Error.
  return isPostgrestTransportError(err as { code?: string; message?: string } | null) ? 'offline' : null;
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

/** Leave in the phone what this file has at that key: the entry, or nothing. False when it could not. */
function sync(key: string): Promise<boolean> {
  touched.add(key);
  return inTurn(key, async () => {
    const mutation = entries.get(key);
    const done = await attempt(() => (mutation ? storage!.setItem(key, JSON.stringify(mutation)) : storage!.removeItem(key)));
    if (done) behind.delete(key);
    else behind.add(key);
    return done;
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
  const noted = await attempt(async () => {
    notes = (await phone.getAllKeys()).filter((key) => key.startsWith(`${CLEANUP_KEY}:`));
    for (const note of notes) deletedAccounts.add(note.slice(CLEANUP_KEY.length + 1));
  });
  // Also when the notes could not be read: the driver's trips wait for the old list to close.
  const whole = await attempt(async () => {
    // Nothing is seen, or sent, until all of the old list has moved. So moving it again never
    // brings back what somebody already sent or discarded.
    await moveOldList(phone);
    await readEntries(phone);
  });
  // Read before the note was: nobody saw it, that account is not signed in.
  for (const id of deletedAccounts) await dropWorkOf(id);
  loadFailed = !(noted && whole);
  // Nothing of those accounts is left: neither is the note.
  if (!loadFailed && behind.size === 0) await Promise.all(notes.map((note) => attempt(() => phone.removeItem(note))));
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
  const found = read.flatMap((r) => (r.status === 'fulfilled' && isMutation(r.value.mutation)
    ? [{ key: r.value.key, mutation: r.value.mutation }] : []));
  for (const { key, mutation } of found.sort((a, b) => a.mutation.timestamp - b.mutation.timestamp)) {
    if (touched.has(key)) continue;
    // By the key: at the start, nobody may have said yet how to read the owner of an action.
    if (isOfDeletedAccount(mutation) || [...deletedAccounts].some((id) => isUnder(key, id))) await sync(key);
    else keep(key, mutation);
  }
  if (read.some((r) => r.status === 'rejected')) throw new Error('Part of the offline queue could not be read');
}

/**
 * Earlier versions kept everything in one list. It goes away only once each piece of work has its
 * own key. Cut halfway, the next load does it again and leaves alone every key already there.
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
        there.add(key);
      });
    }
    await phone.removeItem(QUEUE_KEY);
  }
}
