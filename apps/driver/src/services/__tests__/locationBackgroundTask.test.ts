// ============================================================
// TriciGo driver — the background location task ends a shift whose session is gone
//
// Since the home screen no longer stops the service when it unmounts mid-shift (the app swiped
// away from recents), a sign-out that happens afterwards (an account blocked, "sign out on every
// device", a refresh token revoked) has no React listener left to stop it. On its heartbeat tick
// (~60 s) the task checks the session and stops itself only when the storage holds none. A failed
// read, or a null session that comes with an error (an expired token that could not refresh
// without network), changes nothing: the batch goes on and the ride points still reach the
// buffer. A stop decided on an old ctx never ends a shift that started meanwhile.
//
// A ride that ends with the screen gone is not the task's business: since 00698 the server's
// location guard drops every point recorded after a ride ended.
// ============================================================

import { describe, it, expect, beforeEach, vi } from 'vitest';

type TaskBody = (input: { data: unknown; error: unknown }) => Promise<void>;
let taskBody: TaskBody | null = null;

vi.mock('expo-task-manager', () => ({
  defineTask: (_name: string, body: TaskBody) => {
    taskBody = body;
  },
  isTaskRegisteredAsync: vi.fn(async () => true),
}));

let stopGate: Promise<void> | null = null;
const stopLocationUpdatesAsync = vi.fn(async (_task: string) => {
  if (stopGate) await stopGate;
});
vi.mock('expo-location', () => ({
  stopLocationUpdatesAsync: (task: string) => stopLocationUpdatesAsync(task),
  startLocationUpdatesAsync: vi.fn(async () => undefined),
  Accuracy: { Balanced: 3, High: 4, BestForNavigation: 6 },
  ActivityType: { AutomotiveNavigation: 2, Other: 1 },
}));

let storedCtx: string | null = null;
let writeGate: Promise<void> | null = null;
const deleteItemAsync = vi.fn(async (_key: string, _opts?: unknown) => {
  storedCtx = null;
});
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => storedCtx),
  setItemAsync: vi.fn(async (_key: string, value: string) => {
    if (writeGate) await writeGate;
    storedCtx = value;
  }),
  deleteItemAsync: (key: string, opts?: unknown) => deleteItemAsync(key, opts),
  AFTER_FIRST_UNLOCK: 0,
}));

vi.mock('react-native', () => ({ AppState: { currentState: 'background' } }));

vi.mock('@/lib/secureStoreService', () => ({ SECURE_STORE_SERVICE: 'test-service' }));

const bufferLocation = vi.fn();
vi.mock('@/services/locationBuffer', () => ({
  bufferLocation: (row: unknown) => bufferLocation(row),
  newClientEventId: vi.fn(() => 'event-id'),
}));

const sendHeartbeat = vi.fn(async (_driverId: string) => undefined);
const recordRideLocation = vi.fn(async (_row: unknown) => undefined);
let sessionResult: { data: { session: unknown }; error: unknown } = {
  data: { session: { access_token: 'x' } },
  error: null,
};
let sessionGate: Promise<void> | null = null;
let getSessionThrows = false;
let storageReadFailed = false;
vi.mock('@tricigo/api', () => ({
  driverService: { sendHeartbeat: (driverId: string) => sendHeartbeat(driverId) },
  locationService: { recordRideLocation: (row: unknown) => recordRideLocation(row) },
  getSupabaseClient: () => ({
    auth: {
      getSession: async () => {
        if (getSessionThrows) throw new Error('storage exploded');
        if (sessionGate) await sessionGate;
        return sessionResult;
      },
    },
  }),
  didAuthStorageReadFail: () => storageReadFailed,
}));

const LOCATION = {
  coords: { latitude: 23.1352, longitude: -82.3597, heading: 0, speed: 0, accuracy: 5 },
  timestamp: Date.parse('2026-11-22T13:00:00Z'),
};
const RIDE_CTX = { driverId: 'driver-profile-1', rideId: 'ride-1', mode: 'ride' };
const NEW_SHIFT = { driverId: 'driver-profile-2', rideId: null, mode: 'online' } as const;

function runBatch() {
  expect(taskBody).not.toBeNull();
  return taskBody!({ data: { locations: [LOCATION] }, error: null });
}

function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('background location task and the session', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    // The heartbeat throttle and the ctx generation are module-scoped: a fresh copy every case.
    vi.resetModules();
    taskBody = null;
    storedCtx = JSON.stringify(RIDE_CTX);
    sessionResult = { data: { session: { access_token: 'x' } }, error: null };
    sessionGate = null;
    stopGate = null;
    writeGate = null;
    getSessionThrows = false;
    storageReadFailed = false;
    recordRideLocation.mockImplementation(async () => undefined);
    await import('../locationBackgroundTask');
  });

  it('keeps working while the session is there', async () => {
    await runBatch();

    expect(sendHeartbeat).toHaveBeenCalledWith('driver-profile-1');
    expect(recordRideLocation).toHaveBeenCalledTimes(1);
    expect(recordRideLocation.mock.calls[0]?.[0]).toMatchObject({ ride_id: 'ride-1' });
    expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('stops itself and clears the shift when the storage holds no session', async () => {
    sessionResult = { data: { session: null }, error: null };
    await runBatch();

    expect(stopLocationUpdatesAsync).toHaveBeenCalledWith('tricigo-driver-location-bg');
    expect(deleteItemAsync).toHaveBeenCalled();
    expect(storedCtx).toBeNull();
    expect(sendHeartbeat).not.toHaveBeenCalled();
    expect(recordRideLocation).not.toHaveBeenCalled();
  });

  it('carries on, buffering ride points, when the token could not refresh (no network)', async () => {
    sessionResult = { data: { session: null }, error: new Error('Failed to fetch') };
    recordRideLocation.mockImplementation(async () => {
      throw new Error('Network request failed');
    });
    await runBatch();

    expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(storedCtx).not.toBeNull();
    expect(bufferLocation).toHaveBeenCalledTimes(1);
  });

  it('carries on when the session storage could not be read', async () => {
    sessionResult = { data: { session: null }, error: null };
    storageReadFailed = true;
    await runBatch();

    expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(storedCtx).not.toBeNull();
    expect(recordRideLocation).toHaveBeenCalledTimes(1);
  });

  it('carries on when reading the session throws', async () => {
    getSessionThrows = true;
    await runBatch();

    expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(storedCtx).not.toBeNull();
  });

  it('checks the session once per heartbeat tick, not on every batch', async () => {
    await runBatch();
    await runBatch();
    await runBatch();

    expect(sendHeartbeat).toHaveBeenCalledTimes(1);
    expect(recordRideLocation).toHaveBeenCalledTimes(3);
  });

  describe('a stop decided on an old ctx never ends a newer shift', () => {
    it('a shift that started while the session was being read', async () => {
      const session = gate();
      sessionGate = session.promise;
      sessionResult = { data: { session: null }, error: null };
      const batch = runBatch();

      const { persistBgTaskContext } = await import('../locationBackgroundTask');
      await persistBgTaskContext(NEW_SHIFT);
      session.open();
      await batch;

      expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
      expect(JSON.parse(storedCtx!)).toMatchObject({ driverId: 'driver-profile-2' });
    });

    it('a shift whose ctx write was still pending when the batch read the old one', async () => {
      const write = gate();
      writeGate = write.promise;
      sessionResult = { data: { session: null }, error: null };

      // The new shift starts writing its ctx; the write does not land yet.
      const { persistBgTaskContext } = await import('../locationBackgroundTask');
      const persisting = persistBgTaskContext(NEW_SHIFT);
      // A batch reads the old ctx meanwhile and finds no session.
      const session = gate();
      sessionGate = session.promise;
      const batch = runBatch();
      await Promise.resolve();
      write.open();
      await persisting;
      session.open();
      await batch;

      expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
      expect(JSON.parse(storedCtx!)).toMatchObject({ driverId: 'driver-profile-2' });
    });

    it('a shift whose ctx write started after the batch read and is still pending at the check', async () => {
      const session = gate();
      sessionGate = session.promise;
      sessionResult = { data: { session: null }, error: null };
      // The batch reads the old ctx and waits for the session.
      const batch = runBatch();
      await vi.waitFor(() => expect(storedCtx).toBe(JSON.stringify(RIDE_CTX)));

      // The new shift starts writing its ctx; the write does not land before the check.
      const write = gate();
      writeGate = write.promise;
      const { persistBgTaskContext } = await import('../locationBackgroundTask');
      const persisting = persistBgTaskContext(NEW_SHIFT);
      session.open();
      await batch;
      write.open();
      await persisting;

      expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
      expect(JSON.parse(storedCtx!)).toMatchObject({ driverId: 'driver-profile-2' });
    });

    it('a shift whose ctx write began before the batch read and stays pending through the check', async () => {
      const write = gate();
      writeGate = write.promise;
      sessionResult = { data: { session: null }, error: null };

      // The new shift starts writing its ctx before the batch reads; the write does not land
      // until the batch is done.
      const { persistBgTaskContext } = await import('../locationBackgroundTask');
      const persisting = persistBgTaskContext(NEW_SHIFT);
      await runBatch();

      expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
      expect(deleteItemAsync).not.toHaveBeenCalled();

      write.open();
      await persisting;
      expect(JSON.parse(storedCtx!)).toMatchObject({ driverId: 'driver-profile-2' });
    });

    it('a shift that started while the stop was in flight', async () => {
      const stop = gate();
      stopGate = stop.promise;
      sessionResult = { data: { session: null }, error: null };
      const batch = runBatch();
      await vi.waitFor(() => expect(stopLocationUpdatesAsync).toHaveBeenCalled());

      const { persistBgTaskContext } = await import('../locationBackgroundTask');
      await persistBgTaskContext(NEW_SHIFT);
      stop.open();
      await batch;

      expect(deleteItemAsync).not.toHaveBeenCalled();
      expect(JSON.parse(storedCtx!)).toMatchObject({ driverId: 'driver-profile-2' });
    });
  });
});

// TG-77: a location error from the OS (iOS kCLErrorDomain Code=0 while the GPS warms up) skips that
// callback only. It must never stop the updates or keep the next batch from going out.
describe('background location task and location errors', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    taskBody = null;
    storedCtx = JSON.stringify(RIDE_CTX);
    sessionResult = { data: { session: { access_token: 'x' } }, error: null };
    sessionGate = null;
    stopGate = null;
    writeGate = null;
    getSessionThrows = false;
    storageReadFailed = false;
    recordRideLocation.mockImplementation(async () => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await import('../locationBackgroundTask');
  });

  it('keeps sending after a "location unknown" error, and only warns about it', async () => {
    const unknown = { code: 0, message: 'The operation couldn’t be completed. (kCLErrorDomain error 0.)' };
    await taskBody!({ data: null, error: unknown });

    expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
    expect(storedCtx).not.toBeNull();

    await runBatch();
    expect(sendHeartbeat).toHaveBeenCalledWith('driver-profile-1');
    expect(recordRideLocation).toHaveBeenCalledTimes(1);
  });

  it('keeps sending after any other location error too', async () => {
    await taskBody!({ data: null, error: { code: 1, message: 'kCLErrorDomain error 1.' } });
    expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();

    await runBatch();
    expect(recordRideLocation).toHaveBeenCalledTimes(1);
  });

  it('tells "location unknown" apart from other errors', async () => {
    const { isLocationUnknownError } = await import('../locationBackgroundTask');
    expect(isLocationUnknownError({ code: 0, message: 'kCLErrorDomain error 0.' })).toBe(true);
    expect(isLocationUnknownError({ message: 'Error Domain=kCLErrorDomain Code=0 "(null)"' })).toBe(true);
    expect(isLocationUnknownError({ code: 0 })).toBe(true);
    expect(isLocationUnknownError({ code: 1, message: 'kCLErrorDomain error 1.' })).toBe(false);
    expect(isLocationUnknownError({ message: 'kCLErrorDomain error 10.' })).toBe(false);
    expect(isLocationUnknownError(null)).toBe(false);
  });
});
