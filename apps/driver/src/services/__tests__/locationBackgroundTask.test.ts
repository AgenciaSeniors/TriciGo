// ============================================================
// TriciGo driver — what the background location task checks on its heartbeat tick
//
// Since the home screen no longer stops the service when it unmounts mid-shift (the app swiped
// away from recents), two things that used to reach the task through that screen are checked by
// the task itself, once per heartbeat (~60 s):
//
// - The session. A sign-out with the screen gone (an account blocked, "sign out on every device",
//   a refresh token revoked) has no React listener left. The task stops itself only when the
//   storage holds no session. A failed read, or a null session that comes with an error (an
//   expired token that could not refresh without network), changes nothing: the batch goes on
//   and the ride points still reach the buffer.
// - The ride. The 5 s poll that unbinds a finished ride lives on the screen, and the server keeps
//   every point of the ride's driver whatever the ride's status, where the former rider and the
//   share link can read it. In the background, with a session, the task asks for the ride and
//   stops recording against it once it is over or no longer his. When it cannot tell, it keeps
//   recording.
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

const stopLocationUpdatesAsync = vi.fn(async (_task: string) => undefined);
vi.mock('expo-location', () => ({
  stopLocationUpdatesAsync: (task: string) => stopLocationUpdatesAsync(task),
  startLocationUpdatesAsync: vi.fn(async () => undefined),
  Accuracy: { Balanced: 3, High: 4, BestForNavigation: 6 },
  ActivityType: { AutomotiveNavigation: 2, Other: 1 },
}));

let storedCtx: string | null = null;
const deleteItemAsync = vi.fn(async (_key: string, _opts?: unknown) => {
  storedCtx = null;
});
vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async () => storedCtx),
  setItemAsync: vi.fn(async (_key: string, value: string) => {
    storedCtx = value;
  }),
  deleteItemAsync: (key: string, opts?: unknown) => deleteItemAsync(key, opts),
  AFTER_FIRST_UNLOCK: 0,
}));

let appState = 'background';
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return appState;
    },
  },
}));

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
let getSessionThrows = false;
let storageReadFailed = false;
let rideResult: { data: unknown; error: unknown } = {
  data: { status: 'in_progress', driver_id: 'driver-profile-1' },
  error: null,
};
const rideQuery = vi.fn((_rideId: string) => rideResult);
vi.mock('@tricigo/api', () => ({
  driverService: { sendHeartbeat: (driverId: string) => sendHeartbeat(driverId) },
  locationService: { recordRideLocation: (row: unknown) => recordRideLocation(row) },
  getSupabaseClient: () => ({
    auth: {
      getSession: async () => {
        if (getSessionThrows) throw new Error('storage exploded');
        return sessionResult;
      },
    },
    from: (_table: string) => ({
      select: (_cols: string) => ({
        eq: (_col: string, rideId: string) => ({
          maybeSingle: async () => rideQuery(rideId),
        }),
      }),
    }),
  }),
  didAuthStorageReadFail: () => storageReadFailed,
}));

const LOCATION = {
  coords: { latitude: 23.1352, longitude: -82.3597, heading: 0, speed: 0, accuracy: 5 },
  timestamp: Date.parse('2026-11-22T13:00:00Z'),
};
const RIDE_CTX = { driverId: 'driver-profile-1', rideId: 'ride-1', mode: 'ride' };

async function runBatch() {
  expect(taskBody).not.toBeNull();
  await taskBody!({ data: { locations: [LOCATION] }, error: null });
}

function storedRideId(): string | null | undefined {
  return storedCtx === null ? undefined : (JSON.parse(storedCtx) as { rideId: string | null }).rideId;
}

describe('background location task, heartbeat tick', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    // The heartbeat throttle is module-scoped: load a fresh copy for every case.
    vi.resetModules();
    taskBody = null;
    storedCtx = JSON.stringify(RIDE_CTX);
    appState = 'background';
    sessionResult = { data: { session: { access_token: 'x' } }, error: null };
    getSessionThrows = false;
    storageReadFailed = false;
    rideResult = { data: { status: 'in_progress', driver_id: 'driver-profile-1' }, error: null };
    recordRideLocation.mockImplementation(async () => undefined);
    await import('../locationBackgroundTask');
  });

  describe('the session', () => {
    it('keeps working while the session is there', async () => {
      await runBatch();

      expect(sendHeartbeat).toHaveBeenCalledWith('driver-profile-1');
      expect(recordRideLocation).toHaveBeenCalledTimes(1);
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
      expect(storedRideId()).toBe('ride-1');
      expect(bufferLocation).toHaveBeenCalledTimes(1);
      // RLS would hide the ride without a session, so the ride is not asked for.
      expect(rideQuery).not.toHaveBeenCalled();
    });

    it('carries on when the session storage could not be read', async () => {
      sessionResult = { data: { session: null }, error: null };
      storageReadFailed = true;
      await runBatch();

      expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
      expect(storedRideId()).toBe('ride-1');
      expect(rideQuery).not.toHaveBeenCalled();
    });

    it('carries on when reading the session throws', async () => {
      getSessionThrows = true;
      await runBatch();

      expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
      expect(storedRideId()).toBe('ride-1');
    });
  });

  describe('the ride', () => {
    it.each(['completed', 'canceled', 'disputed'])(
      'stops recording against a ride that is %s, and keeps the heartbeat',
      async (status) => {
        rideResult = { data: { status, driver_id: 'driver-profile-1' }, error: null };
        await runBatch();

        expect(rideQuery).toHaveBeenCalledWith('ride-1');
        expect(recordRideLocation).not.toHaveBeenCalled();
        expect(storedRideId()).toBeNull();
        expect(sendHeartbeat).toHaveBeenCalledWith('driver-profile-1');
        expect(stopLocationUpdatesAsync).not.toHaveBeenCalled();
      },
    );

    it('stops recording against a ride that is now another driver\'s', async () => {
      rideResult = { data: { status: 'accepted', driver_id: 'someone-else' }, error: null };
      await runBatch();

      expect(recordRideLocation).not.toHaveBeenCalled();
      expect(storedRideId()).toBeNull();
    });

    it('stops recording against a ride the driver can no longer read', async () => {
      rideResult = { data: null, error: null };
      await runBatch();

      expect(recordRideLocation).not.toHaveBeenCalled();
      expect(storedRideId()).toBeNull();
    });

    it('keeps recording when the ride cannot be checked', async () => {
      rideResult = { data: null, error: { message: 'Failed to fetch' } };
      await runBatch();

      expect(recordRideLocation).toHaveBeenCalledTimes(1);
      expect(storedRideId()).toBe('ride-1');
    });

    it('does not ask for the ride in the foreground (the screen\'s poll does)', async () => {
      appState = 'active';
      await runBatch();

      expect(rideQuery).not.toHaveBeenCalled();
      expect(storedRideId()).toBe('ride-1');
    });

    it('asks for the ride once per heartbeat tick, not on every batch', async () => {
      await runBatch();
      await runBatch();
      await runBatch();

      expect(rideQuery).toHaveBeenCalledTimes(1);
      expect(recordRideLocation).toHaveBeenCalledTimes(3);
    });
  });
});
