// ============================================================
// TriciGo — Location Buffer
// Trip points that could not go out, kept until the server has them.
//
// Two drivers can use one phone (TG-477). Each point belongs to an account by
// its `driverId`: driver_profiles.id, one per account, on every point since the
// first version, so those already on the phones need no change. Only that
// account's points go out, with its session, and the others wait for theirs.
//
// A point leaves the phone when the server took it or refused it for good.
// Everything else (no network, a server that is down, a session in doubt) keeps
// it. The background task writes here too, with no screen to load the buffer
// first: every write waits until what was stored has been read.
//
// The trail of a ride released by silence waits: for 15 minutes the server can give
// the ride back with a heartbeat (00686). A policy refusal is final only after that.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { driverService, getSupabaseClient, locationService, onAccountDeleted } from '@tricigo/api';
import { logger } from '@tricigo/utils';
import { useDriverStore } from '@/stores/driver.store';
import { withActionTimeout } from '@/utils/rideActionOutcome';

const BUFFER_KEY = '@tricigo/location-buffer';
/** On a trip the phone gives a point every second. One in 5 s draws the same trail, and keeps its start. */
const MIN_GAP_MS = 5_000;
const MAX_PER_DRIVER = 500; // ~40 min at one every 5 s
/** Of every account together: Android reads a stored value only up to 2 MB. */
const MAX_BUFFER_SIZE = 2000;
const PERSIST_DEBOUNCE_MS = 5000;
/** In one request: after a long time without data, a slow line must not take minutes. */
const BATCH_SIZE = 100;
/** Nobody uses an older point: the server drops what arrives after the ride ended (00698). */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** The server gives a released ride back for 15 minutes (00686). */
const REFUSED_RIDE_FINAL_MS = 20 * 60 * 1000;
const REFUSED_RIDE_RETRY_MS = 60 * 1000;
const RETRY_DELAY_MS = 3000;
const MAX_RETRIES = 2;
/** Every wait has an end: a call that never answers would stop the queue until the app restarts. */
const STORAGE_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 45_000;

export interface BufferedLocation {
  latitude: number;
  longitude: number;
  heading: number | null;
  speed: number | null;
  accuracy: number | null;
  timestamp: number;
  rideId: string | null;
  driverId: string;
  /** 00537: per-fix UUID minted at capture time. Travels with the sample so
   *  a replayed flush inserts the SAME id and the server-side UNIQUE
   *  (ride_id, client_event_id) makes it idempotent. Optional because
   *  entries persisted by older builds don't have it. */
  clientEventId?: string;
}

/** RFC 4122 v4 — fallback for runtimes without crypto.randomUUID. */
function uuidv4(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** 00537: mint the per-fix id at the moment of capture (see clientEventId). */
export function newClientEventId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return c?.randomUUID ? c.randomUUID() : uuidv4();
}

let buffer: BufferedLocation[] = [];
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let loaded = false;
let loading: Promise<boolean> | null = null;
/** The buffer changed since it was last written. */
let dirty = false;
let flushing: Promise<void> | null = null;
/** `driver:ride` whose trail a policy refused, also after a heartbeat: since when, and when to try again. */
const refusedRides = new Map<string, { since: number; next: number }>();
let readWarned = false;
/** Accounts deleted on this phone while the app is open: nothing of theirs is kept again. */
const forgotten = new Set<string>();

/** What the server can store. One entry that is not would sink its whole batch, or fail before leaving. */
function isTripPoint(value: unknown): value is BufferedLocation & { rideId: string } {
  const p = value as Partial<BufferedLocation> | null;
  return !!p && typeof p.driverId === 'string' && p.driverId !== '' && typeof p.rideId === 'string' && p.rideId !== ''
    && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
    && typeof p.timestamp === 'number' && !Number.isNaN(new Date(p.timestamp).getTime());
}

/** Too old, out. The oldest go first, and one driver's never push out another's. */
function capped(points: BufferedLocation[]): BufferedLocation[] {
  const kept = new Map<string, number>();
  const oldest = Date.now() - MAX_AGE_MS;
  return points
    .filter((p) => p.timestamp > oldest)
    .reduceRight<BufferedLocation[]>((newest, p) => {
      const n = kept.get(p.driverId) ?? 0;
      if (n < MAX_PER_DRIVER) {
        kept.set(p.driverId, n + 1);
        newest.push(p);
      }
      return newest;
    }, [])
    .reverse()
    .slice(-MAX_BUFFER_SIZE);
}

/**
 * Read what was stored and put it before what this run added. False when the
 * phone could not read it: nothing is written over it, and the next call tries again.
 */
function load(): Promise<boolean> {
  if (loaded) return Promise.resolve(true);
  loading ??= read().finally(() => { loading = null; });
  return loading;
}

async function read(): Promise<boolean> {
  let raw: string | null;
  try {
    raw = await withActionTimeout(AsyncStorage.getItem(BUFFER_KEY), STORAGE_TIMEOUT_MS);
  } catch (err) {
    // Asked again every 5 s: once is enough to know.
    if (!readWarned) logger.warn('[LocationBuffer] The stored points could not be read', { error: String(err) });
    readWarned = true;
    return false;
  }
  let stored: unknown = null;
  try {
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    // Not a list any more: there is nothing to recover from it.
  }
  const points = (Array.isArray(stored) ? stored : []).filter(isTripPoint).filter((p) => !forgotten.has(p.driverId));
  buffer = capped([...points, ...buffer]);
  loaded = true;
  return true;
}

/**
 * Initialize the buffer from AsyncStorage.
 */
export async function initLocationBuffer(): Promise<void> {
  await load();
}

/**
 * Add a location to the buffer. Only a trip's points are kept: nothing sends the others.
 */
export function bufferLocation(loc: BufferedLocation): void {
  if (!isTripPoint(loc) || forgotten.has(loc.driverId)) return;
  const last = buffer.filter((p) => p.driverId === loc.driverId && p.rideId === loc.rideId).at(-1);
  if (last && Math.abs(loc.timestamp - last.timestamp) < MIN_GAP_MS) return;
  buffer = capped([...buffer, loc]);
  dirty = true;

  // One write for the points of the next 5 s. A new point does not start the wait again: on a
  // trip one comes every 3 s, and with no screen to send them nothing would reach the phone.
  persistTimer ??= setTimeout(() => {
    persistTimer = null;
    void persistBuffer();
  }, PERSIST_DEBOUNCE_MS);
}

/**
 * Get the number of buffered locations.
 */
export function getBufferCount(): number {
  return buffer.length;
}

/** The account that owns `driverId` is the one signed in. The session decides, not what the screen last knew. */
async function isSignedIn(driverId: string): Promise<boolean> {
  const profile = useDriverStore.getState().profile;
  if (profile?.id !== driverId) return false;
  try {
    const { data } = await withActionTimeout(getSupabaseClient().auth.getSession(), STORAGE_TIMEOUT_MS);
    return data.session?.user.id === profile.user_id;
  } catch {
    return false;
  }
}

function remove(points: BufferedLocation[]): void {
  const gone = new Set(points);
  buffer = buffer.filter((p) => !gone.has(p));
  dirty = true;
}

function upload(points: BufferedLocation[]): Promise<void> {
  return locationService.bulkRecordRideLocations(
    points.map((p) => ({
      ride_id: p.rideId!,
      driver_id: p.driverId,
      latitude: p.latitude,
      longitude: p.longitude,
      heading: p.heading ?? undefined,
      speed: p.speed ?? undefined,
      accuracy: p.accuracy,
      recorded_at: new Date(p.timestamp).toISOString(),
      // 00537: id minted at capture; entries persisted by older builds
      // may not have one — mint at flush so the row still carries an id.
      client_event_id: p.clientEventId ?? newClientEventId(),
    })),
  );
}

/**
 * Whether the server refused the points themselves. `rls`: a policy says they
 * are not this driver's to write. "permission denied" has the same code but is
 * the answer to a request that left without its session, so it is not one.
 */
function refusal(err: unknown): 'rls' | 'data' | null {
  const { code, message } = (typeof err === 'object' && err !== null ? err : {}) as { code?: unknown; message?: unknown };
  if (code === '42501') return /row-level security/i.test(String(message)) ? 'rls' : null;
  // 22: invalid value. 23: a constraint (a ride that no longer exists, a point already saved).
  return typeof code === 'string' && /^2[23][0-9A-Z]{3}$/.test(code) ? 'data' : null;
}

type Delivery = 'done' | 'wait' | 'refused ride';

/**
 * Send one batch, of a single ride. `wait`: it stays, and the rest behind it. A batch with an invalid
 * point is sent again by halves, so only that one is dropped.
 */
async function deliver(driverId: string, points: BufferedLocation[], askedForRide = false): Promise<Delivery> {
  for (let attempt = 0; ; attempt++) {
    if (!(await isSignedIn(driverId))) return 'wait';
    try {
      await withActionTimeout(upload(points), REQUEST_TIMEOUT_MS);
      remove(points);
      return 'done';
    } catch (err) {
      const why = refusal(err);
      if (!why) {
        if (attempt >= MAX_RETRIES) return 'wait';
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
        continue;
      }
      // The account may have changed with the request on its way.
      if (!(await isSignedIn(driverId))) return 'wait';
      if (why === 'rls') {
        if (askedForRide) return 'refused ride';
        // After 12 minutes without data the server releases the ride, and its
        // policy refuses the trail until the next heartbeat gives it back (00686).
        if (!(await askForRide(driverId))) return 'wait';
        askedForRide = true;
        continue;
      }
      if (points.length === 1) {
        remove(points);
        logger.warn('[LocationBuffer] The server refused a point for good', { ride_id: points[0]!.rideId, code: String((err as { code?: unknown }).code) });
        return 'done';
      }
      const half = Math.ceil(points.length / 2);
      const first = await deliver(driverId, points.slice(0, half), askedForRide);
      return first === 'done' ? deliver(driverId, points.slice(half), askedForRide) : first;
    }
  }
}

async function askForRide(driverId: string): Promise<boolean> {
  try {
    return (await withActionTimeout(driverService.sendHeartbeat(driverId), REQUEST_TIMEOUT_MS)) === 'sent';
  } catch {
    return false;
  }
}

/**
 * Send what this driver has waiting, oldest first, ride by ride. One at a time for the whole
 * app: the 5 s timer and the network notice can ask while one is on its way.
 */
export function flushBuffer(driverId: string): Promise<void> {
  flushing ??= (async () => {
    try {
      await load();
      // The policy answers for the whole ride. Refused, its trail waits and the other rides go on:
      // the heartbeat says "sent" also when the ride did not come back with it.
      const waits = (p: BufferedLocation) => {
        const next = refusedRides.get(`${driverId}:${p.rideId}`)?.next ?? 0;
        // Further away than a retry: the phone's clock went back.
        return next > Date.now() && next <= Date.now() + REFUSED_RIDE_RETRY_MS;
      };
      while (true) {
        const mine = buffer
          .filter((p) => p.driverId === driverId && !waits(p))
          .sort((a, b) => a.timestamp - b.timestamp);
        const rideId = mine[0]?.rideId;
        if (!rideId) break;
        const outcome = await deliver(driverId, mine.filter((p) => p.rideId === rideId).slice(0, BATCH_SIZE));
        if (outcome === 'wait') break;
        const key = `${driverId}:${rideId}`;
        if (outcome === 'done') {
          refusedRides.delete(key);
          continue;
        }
        const since = refusedRides.get(key)?.since ?? Date.now();
        if (Math.abs(Date.now() - since) < REFUSED_RIDE_FINAL_MS) {
          refusedRides.set(key, { since, next: Date.now() + REFUSED_RIDE_RETRY_MS });
        } else {
          refusedRides.delete(key);
          remove(buffer.filter((p) => p.driverId === driverId && p.rideId === rideId));
          logger.warn('[LocationBuffer] The trail of a ride was refused for good', { ride_id: rideId });
        }
      }
      await persistBuffer();
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/**
 * The driver id of each account seen on this phone while the app is open. The session of a deleted
 * account can end before the answer to the deletion arrives, and that empties the profile.
 */
const driverOf = new Map<string, string>();
const learnDriver = ({ profile }: { profile: { id: string; user_id: string } | null }) => {
  if (profile) driverOf.set(profile.user_id, profile.id);
};
learnDriver(useDriverStore.getState());
useDriverStore.subscribe(learnDriver);

/** The account was deleted: its trail leaves the phone with it. */
onAccountDeleted(async (userId) => {
  const driverId = driverOf.get(userId);
  if (!driverId) return;
  forgotten.add(driverId);
  remove(buffer.filter((p) => p.driverId === driverId));
  await persistBuffer();
});

let writes: Promise<void> = Promise.resolve();

/** One write at a time, each with the buffer as it is by then. */
function persistBuffer(): Promise<void> {
  writes = writes.then(async () => {
    if (!dirty || !(await load())) return;
    dirty = false;
    try {
      await withActionTimeout(
        buffer.length === 0 ? AsyncStorage.removeItem(BUFFER_KEY) : AsyncStorage.setItem(BUFFER_KEY, JSON.stringify(buffer)),
        STORAGE_TIMEOUT_MS,
      );
    } catch {
      // Best effort: the next write carries it.
      dirty = true;
    }
  });
  return writes;
}
