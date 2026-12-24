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
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { driverService, getSupabaseClient, locationService } from '@tricigo/api';
import { logger } from '@tricigo/utils';
import { useDriverStore } from '@/stores/driver.store';

const BUFFER_KEY = '@tricigo/location-buffer';
const MAX_PER_DRIVER = 500; // ~80 min at 10s intervals
/** Of every account together: Android reads a stored value only up to 2 MB. */
const MAX_BUFFER_SIZE = 2000;
const PERSIST_DEBOUNCE_MS = 5000;
const BATCH_SIZE = 20;
const RETRY_DELAY_MS = 3000;
const MAX_RETRIES = 2;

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
/** Accounts deleted on this phone while the app is open: nothing of theirs is kept again. */
const forgotten = new Set<string>();

/** What the server can store. One entry that is not would sink its whole batch, or fail before leaving. */
function isTripPoint(value: unknown): value is BufferedLocation & { rideId: string } {
  const p = value as Partial<BufferedLocation> | null;
  return !!p && typeof p.driverId === 'string' && p.driverId !== '' && typeof p.rideId === 'string' && p.rideId !== ''
    && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
    && typeof p.timestamp === 'number' && !Number.isNaN(new Date(p.timestamp).getTime());
}

/** The oldest go first, and one driver's never push out another's. */
function capped(points: BufferedLocation[]): BufferedLocation[] {
  const kept = new Map<string, number>();
  return points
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
  loading ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(BUFFER_KEY);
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
    } catch (err) {
      logger.warn('[LocationBuffer] The stored points could not be read', { error: String(err) });
      return false;
    } finally {
      loading = null;
    }
  })();
  return loading;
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
  buffer = capped([...buffer, loc]);
  dirty = true;

  // Debounce persist to AsyncStorage
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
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
    const { data } = await getSupabaseClient().auth.getSession();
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

/**
 * Send one batch. False when it has to wait, and the rest behind it. A refused
 * batch is sent again by halves, so only the refused points are dropped.
 */
async function deliver(driverId: string, points: BufferedLocation[], flush: { askedForRide: boolean }): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    if (!(await isSignedIn(driverId))) return false;
    try {
      await upload(points);
      remove(points);
      return true;
    } catch (err) {
      const why = refusal(err);
      if (why) {
        // The account may have changed with the request on its way.
        if (!(await isSignedIn(driverId))) return false;
        if (why === 'rls' && !flush.askedForRide) {
          // After 12 minutes without data the server releases the ride, and its
          // policy refuses the trail until the next heartbeat gives it back (00686).
          if ((await driverService.sendHeartbeat(driverId)) !== 'sent') return false;
          flush.askedForRide = true;
          attempt--;
          continue;
        }
        if (points.length === 1) {
          remove(points);
          logger.warn('[LocationBuffer] The server refused a point for good', { ride_id: points[0]!.rideId, code: String((err as { code?: unknown }).code) });
          return true;
        }
        const half = Math.ceil(points.length / 2);
        return (await deliver(driverId, points.slice(0, half), flush)) && deliver(driverId, points.slice(half), flush);
      }
      if (attempt >= MAX_RETRIES) return false;
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    }
  }
}

/**
 * Send what this driver has waiting, oldest first. One at a time for the whole
 * app: the 5 s timer and the network notice can ask while one is on its way.
 */
export function flushBuffer(driverId: string): Promise<void> {
  flushing ??= (async () => {
    try {
      await load();
      const flush = { askedForRide: false };
      while (true) {
        const batch = buffer
          .filter((p) => p.driverId === driverId)
          .sort((a, b) => a.timestamp - b.timestamp)
          .slice(0, BATCH_SIZE);
        if (batch.length === 0 || !(await deliver(driverId, batch, flush))) break;
      }
      await persistBuffer();
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

/** The account was deleted: its trail leaves the phone with it. */
export async function forgetBufferedLocations(driverId: string): Promise<void> {
  forgotten.add(driverId);
  remove(buffer.filter((p) => p.driverId === driverId));
  await persistBuffer();
}

let writes: Promise<void> = Promise.resolve();

/** One write at a time, each with the buffer as it is by then. */
function persistBuffer(): Promise<void> {
  writes = writes.then(async () => {
    if (!dirty || !(await load())) return;
    dirty = false;
    try {
      if (buffer.length === 0) await AsyncStorage.removeItem(BUFFER_KEY);
      else await AsyncStorage.setItem(BUFFER_KEY, JSON.stringify(buffer));
    } catch {
      // Best effort: the next write carries it.
      dirty = true;
    }
  });
  return writes;
}
