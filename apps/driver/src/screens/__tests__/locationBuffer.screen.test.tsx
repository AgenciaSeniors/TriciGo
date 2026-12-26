// ============================================================
// The driver's GPS queue with two accounts on one phone, and with points the
// server refuses (TG-477).
//
// The queue did not know whose each point was: it stayed after a sign-out and
// went out with the next driver's session, which the server refuses. A refused
// batch went back to the front for good, so the first driver's points held up
// the second's.
//
// The hook, the background task, the queue and the services are the real ones,
// over a backend that answers like the policies of ride_location_events.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanupScreens, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const task = vi.hoisted(() => ({ run: null as null | ((batch: unknown) => Promise<void>) }));
vi.mock('expo-task-manager', () => ({
  defineTask: (_name: string, run: (batch: unknown) => Promise<void>) => { task.run = run; },
  isTaskRegisteredAsync: async () => true,
}));

const KEY = '@tricigo/location-buffer';
const RIDE = '33333333-3333-4333-8333-333333333477';
const OTHER_RIDE = '33333333-3333-4333-8333-333333333478';
const driver = (n: number) => ({
  user: { id: `${String(n).repeat(8)}-1111-4111-8111-111111111477`, phone: `+5350000${n}77` },
  profile: { id: `${String(n).repeat(8)}-2222-4222-8222-222222222477`, user_id: `${String(n).repeat(8)}-1111-4111-8111-111111111477`, is_online: true },
});
const ME = driver(1);
const OTHER = driver(2);

/** As every version of the app has stored them. */
const point = (n: number, driverId = ME.profile.id, more: object = {}) => ({
  latitude: 23.13, longitude: -82.35, heading: null, speed: null, accuracy: 5,
  timestamp: Date.parse('2026-12-24T12:00:00Z') + n * 1000,
  rideId: RIDE, driverId, clientEventId: `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`, ...more,
});
const points = (from: number, to: number, driverId = ME.profile.id) =>
  Array.from({ length: to - from + 1 }, (_, i) => point(from + i, driverId));
type Point = ReturnType<typeof point>;
const store = (...items: object[]) => AsyncStorage.setItem(KEY, JSON.stringify(items));
const stored = async (): Promise<Point[]> => JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
const second = (p: { timestamp: number }) => (p.timestamp - Date.parse('2026-12-24T12:00:00Z')) / 1000;

type Row = { ride_id: string; driver_id: string; recorded_at: string };
const rowsOf = (req: FakeRequest) => ([] as Row[]).concat(req.body as Row | Row[]);
const saved: string[] = [];
const savedSeconds = () => saved.map((at) => second({ timestamp: Date.parse(at) })).sort((a, b) => a - b);

const rlsRefusal = () => json({ code: '42501', message: 'new row violates row-level security policy for table "ride_location_events"', details: null, hint: null }, { status: 403 });
const unavailable = () => json({ message: 'upstream unavailable' }, { status: 503 });

let backend: FakeSupabase;
/** What the server answers before it saves; null saves. */
let refuse: (rows: Row[]) => Response | null;
let heartbeat: () => Response;

const callerOf = (req: FakeRequest): string | null => {
  try {
    return JSON.parse(Buffer.from((req.headers.authorization ?? '').split('.')[1]!, 'base64').toString()).sub ?? null;
  } catch {
    return null;
  }
};

/** The app starts: its modules are new, the phone's storage is not. */
async function startApp() {
  vi.resetModules();
  const [{ setSupabaseClient }, { useDriverStore }, hook, buffer, { forgetOnDevice }] = await Promise.all([
    import('@tricigo/api'), import('@/stores/driver.store'), import('@/hooks/useDriverLocation'), import('@/services/locationBuffer'),
    import('../../../../../packages/api/src/accountDeletion'),
  ]);
  setSupabaseClient(backend.client);
  return { useDriverStore, hook, buffer, forgetOnDevice };
}
type App = Awaited<ReturnType<typeof startApp>>;

async function signIn(app: App, who: typeof ME) {
  await backend.signIn(who.user);
  app.useDriverStore.setState({ profile: who.profile as never });
}

/** The home screen with this driver off shift: it only sends what waits. */
async function openHome(app: App, who: typeof ME) {
  const Home = () => { app.hook.useDriverLocationTracking(who.profile.id, false, null); return null; };
  await renderScreen(Home);
}
const uploads = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/ride_location_events'));
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-24T12:20:00Z') });
  saved.length = 0;
  refuse = () => null;
  heartbeat = () => json({ success: true });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/driver_heartbeat', () => heartbeat());
  backend.onPath('/rest/v1/ride_location_events', (req) => {
    const rows = rowsOf(req);
    const caller = callerOf(req);
    const owner = [ME, OTHER].find((d) => d.user.id === caller);
    if (!owner) return json({ code: '42501', message: 'permission denied for table ride_location_events' }, { status: 401 });
    // rl_insert: only the caller's own profile.
    if (rows.some((r) => r.driver_id !== owner.profile.id)) return rlsRefusal();
    const refused = refuse(rows);
    if (refused) return refused;
    saved.push(...rows.map((r) => r.recorded_at));
    return new Response(null, { status: 201 });
  });
});
afterEach(async () => {
  await cleanupScreens();
  vi.useRealTimers();
});

describe('two drivers on one phone', () => {
  it("the first one's points do not hold up the second's, and are never sent with his session", async () => {
    await store(...points(1, 25, OTHER.profile.id), ...points(101, 103));
    const app = await startApp();
    await signIn(app, ME);
    await openHome(app, ME);
    await wait(30_000);

    expect(savedSeconds()).toEqual([101, 102, 103]);
    const sent = uploads().flatMap(rowsOf);
    expect(sent.filter((r) => r.driver_id === OTHER.profile.id)).toEqual([]);
    expect((await stored()).map((p) => p.driverId)).toEqual(Array(25).fill(OTHER.profile.id));
  });

  it('they go out when that driver signs in again', async () => {
    await store(...points(1, 25, OTHER.profile.id));
    const app = await startApp();
    await signIn(app, ME);
    await openHome(app, ME);
    await wait(30_000);
    expect(saved).toEqual([]);

    await cleanupScreens();
    await signIn(app, OTHER);
    await openHome(app, OTHER);
    await wait(10_000);
    expect(savedSeconds()).toEqual(points(1, 25).map(second));
    expect(await stored()).toEqual([]);
  });

  it('nothing goes out while the screen and the session are of different accounts', async () => {
    await store(...points(1, 3));
    const app = await startApp();
    await signIn(app, ME);
    await backend.signIn(OTHER.user); // the store still holds the first driver
    await openHome(app, ME);
    await wait(30_000);
    expect(uploads()).toEqual([]);
    expect(await stored()).toHaveLength(3);
  });

  it('a refusal that comes back once the account changed drops nothing', async () => {
    await store(...points(1, 3));
    const app = await startApp();
    await signIn(app, ME);
    // An answer about the points, given to the next session.
    refuse = () => {
      app.useDriverStore.setState({ profile: OTHER.profile as never });
      return json({ code: '23503', message: 'violates foreign key constraint' }, { status: 409 });
    };
    await openHome(app, ME);
    await wait(10_000);
    expect(await stored()).toHaveLength(3);
  });

  it('a long trip of one does not push out what the other has waiting', async () => {
    await store(...points(1, 5, OTHER.profile.id));
    const app = await startApp();
    await app.buffer.initLocationBuffer();
    // One every 5 s, as the queue keeps them.
    const trip = Array.from({ length: 540 }, (_, i) => point(100 + i * 5));
    for (const p of trip) app.buffer.bufferLocation(p);
    await wait(6_000);
    const left = await stored();
    expect(left.filter((p) => p.driverId === OTHER.profile.id)).toHaveLength(5);
    expect(left.filter((p) => p.driverId === ME.profile.id).map(second)).toEqual(trip.slice(-500).map(second));
  });

  it('deleting an account takes its points off the phone, and only its own', async () => {
    await store(...points(1, 3), ...points(4, 6, OTHER.profile.id));
    const app = await startApp();
    app.useDriverStore.setState({ profile: ME.profile as never });
    await app.forgetOnDevice(ME.user.id);
    expect((await stored()).map((p) => p.driverId)).toEqual(Array(3).fill(OTHER.profile.id));
  });
});

it('a point of more than a day ago goes away: nobody would use it, and its driver may never come back', async () => {
  const day = 24 * 60 * 60 * 1000;
  await store(...points(1, 3, OTHER.profile.id).map((p) => ({ ...p, timestamp: Date.now() - day - 1_000 })), { ...point(4), timestamp: Date.now() - day / 2 });
  refuse = unavailable;
  const app = await startApp();
  await signIn(app, ME);
  await openHome(app, ME);
  app.buffer.bufferLocation({ ...point(5), timestamp: Date.now() });
  await wait(20_000);
  expect((await stored()).map((p) => p.driverId)).toEqual([ME.profile.id, ME.profile.id]);
});

describe('a point the server refuses for good', () => {
  it('is dropped, and its batch and the ones behind it go out', async () => {
    await store(...points(1, 45));
    // The ride of the third point no longer exists.
    refuse = (rows) => rows.some((r) => second({ timestamp: Date.parse(r.recorded_at) }) === 3)
      ? json({ code: '23503', message: 'insert or update on table "ride_location_events" violates foreign key constraint' }, { status: 409 })
      : null;
    const app = await startApp();
    await signIn(app, ME);
    await openHome(app, ME);
    await wait(10_000);
    expect(savedSeconds()).toEqual(points(1, 45).map(second).filter((n) => n !== 3));
    expect(await stored()).toEqual([]);
  });

  it('the trail of a ride released by silence waits for the heartbeat that gives it back (00686)', async () => {
    await store(...points(1, 25));
    let mine = false;
    refuse = () => (mine ? null : rlsRefusal());
    heartbeat = () => unavailable();
    const app = await startApp();
    await signIn(app, ME);
    await openHome(app, ME);
    await wait(20_000);
    expect(await stored()).toHaveLength(25);

    heartbeat = () => { mine = true; return json({ success: true }); };
    await wait(10_000);
    expect(savedSeconds()).toEqual(points(1, 25).map(second));
    expect(await stored()).toEqual([]);
  });

  it('and still waits when the heartbeat said yes and the ride came back with a later one', async () => {
    await store(...points(1, 25));
    let beats = 0;
    refuse = () => (beats > 10 ? null : rlsRefusal());
    heartbeat = () => { beats++; return json({ success: true }); };
    const app = await startApp();
    await signIn(app, ME);
    await openHome(app, ME);
    await wait(14 * 60_000);
    expect(savedSeconds()).toEqual(points(1, 25).map(second));
  });

  it('and is dropped when it can no longer come back: whole, without holding up another ride', async () => {
    await store(...points(1, 400), ...points(401, 403).map((p) => ({ ...p, rideId: OTHER_RIDE })));
    refuse = (rows) => (rows.some((r) => r.ride_id === RIDE) ? rlsRefusal() : null);
    const app = await startApp();
    await signIn(app, ME);
    await openHome(app, ME);
    await wait(20_000);
    expect(savedSeconds()).toEqual([401, 402, 403]);
    expect(await stored()).toHaveLength(400);
    await wait(21 * 60_000);
    expect(await stored()).toEqual([]);
    // Once a minute, asked twice, and the other ride's. By halves it was about two for each point.
    expect(uploads().length).toBeLessThanOrEqual(45);
  });

  it.each([
    ['the server is down', unavailable],
    ['the network is down', () => { throw new TypeError('Network request failed'); }],
    ['the request left without its session', () => json({ code: '42501', message: 'permission denied for table ride_location_events' }, { status: 401 })],
    ['the token expired', () => json({ code: 'PGRST303', message: 'JWT expired' }, { status: 401 })],
  ])('nothing is dropped when %s, and it goes out later', async (_, answer) => {
    await store(...points(1, 25));
    refuse = answer as () => Response;
    const app = await startApp();
    await signIn(app, ME);
    await openHome(app, ME);
    await wait(60_000);
    expect(await stored()).toHaveLength(25);

    refuse = () => null;
    await wait(20_000);
    expect(savedSeconds()).toEqual(points(1, 25).map(second));
  });

  it('an entry of an older version that is not a point does not stop the others', async () => {
    await store(point(1, ME.profile.id, { latitude: null }), point(2, ME.profile.id, { timestamp: null }), { hello: 1 }, point(4));
    const app = await startApp();
    await signIn(app, ME);
    await openHome(app, ME);
    await wait(10_000);
    expect(savedSeconds()).toEqual([4]);
    expect(await stored()).toEqual([]);
  });
});

describe('the background task writes to the same queue', () => {
  const batch = (n: number) => ({ data: { locations: [{ coords: { latitude: 23.1, longitude: -82.3, heading: 0, speed: 0, accuracy: 5 }, timestamp: point(n).timestamp }] }, error: null });

  let background: { mockRestore: () => void };
  async function startTask(who: typeof ME) {
    const app = await startApp();
    // The task reads the copy this start of the app loaded.
    const { AppState } = await import('react-native');
    background = vi.spyOn(AppState, 'currentState', 'get').mockReturnValue('background');
    const SecureStore = await import('expo-secure-store');
    await SecureStore.setItemAsync('tricigo_bg_location_ctx', JSON.stringify({ driverId: who.profile.id, rideId: RIDE, mode: 'ride' }));
    await import('@/services/locationBackgroundTask');
    return app;
  }
  afterEach(() => background.mockRestore());

  it('with no screen, what was stored stays', async () => {
    await store(...points(1, 3));
    await backend.signIn(ME.user);
    refuse = unavailable;
    await startTask(ME);
    await task.run!(batch(50));
    await vi.advanceTimersByTimeAsync(6_000);
    expect((await stored()).map(second)).toEqual([1, 2, 3, 50]);
  });

  it('with no screen, the points reach the phone during the trip, not only when they stop coming', async () => {
    await backend.signIn(ME.user);
    refuse = unavailable;
    await startTask(ME);
    for (let n = 0; n < 18; n += 3) {
      await task.run!(batch(n));
      await vi.advanceTimersByTimeAsync(3_000);
    }
    expect((await stored()).map(second)).toEqual(expect.arrayContaining([0, 6]));
  });

  it('its first try does not go out with the session of whoever opened the app since', async () => {
    await backend.signIn(OTHER.user);
    const app = await startTask(ME);
    app.useDriverStore.setState({ profile: OTHER.profile as never });
    await task.run!(batch(50));
    expect(uploads()).toEqual([]);
    await vi.advanceTimersByTimeAsync(6_000);
    expect((await stored()).map((p) => p.driverId)).toEqual([ME.profile.id]);
  });

  it('a point it could not send belongs to the driver of the shift, not to whoever signed in', async () => {
    await backend.signIn(OTHER.user);
    const app = await startTask(ME);
    await task.run!(batch(50));
    app.useDriverStore.setState({ profile: OTHER.profile as never });
    await openHome(app, OTHER);
    await wait(20_000);
    expect(saved).toEqual([]);
    expect((await stored()).map((p) => p.driverId)).toEqual([ME.profile.id]);
  });
});

describe('a call that never answers', () => {
  const never = () => new Promise<never>(() => {});

  it('does not stop the queue when it is the session', async () => {
    await store(...points(1, 3));
    const app = await startApp();
    await signIn(app, ME);
    vi.spyOn(backend.client.auth, 'getSession').mockImplementationOnce(never);
    await openHome(app, ME);
    await wait(40_000);
    expect(savedSeconds()).toEqual([1, 2, 3]);
  });

  it('nor when it is the storage: what it has goes out, and the rest is not written over', async () => {
    await store(...points(1, 3));
    const app = await startApp();
    vi.spyOn((await import('@react-native-async-storage/async-storage')).default, 'getItem').mockImplementationOnce(never);
    app.buffer.bufferLocation(point(50));
    await signIn(app, ME);
    await openHome(app, ME);
    await wait(20_000);
    expect(savedSeconds()).toEqual([1, 2, 3, 50]);
  });
});

it('a trip point is kept when the session cannot be read', async () => {
  const app = await startApp();
  await signIn(app, ME);
  await backend.client.auth.signOut();
  const Home = () => { app.hook.useDriverLocationTracking(ME.profile.id, true, RIDE); return null; };
  await renderScreen(Home);
  await wait(6_000);
  expect((await stored()).map((p) => [p.rideId, p.driverId])).toEqual([[RIDE, ME.profile.id]]);

  await backend.signIn(ME.user);
  await wait(20_000);
  expect(saved).toHaveLength(1);
});

describe('a phone that cannot read its storage', () => {
  it('keeps what was stored, and sends it once it can', async () => {
    await store(...points(1, 3));
    const app = await startApp();
    const read = vi.spyOn((await import('@react-native-async-storage/async-storage')).default, 'getItem')
      .mockRejectedValue(new Error('SQLITE_FULL'));
    await signIn(app, ME);
    refuse = unavailable;
    await openHome(app, ME);
    app.buffer.bufferLocation(point(50));
    await wait(20_000);
    read.mockRestore();
    expect((await stored()).map(second)).toEqual([1, 2, 3]);

    refuse = () => null;
    await wait(20_000);
    expect(savedSeconds()).toEqual([1, 2, 3, 50]);
    expect(await stored()).toEqual([]);
  });
});

it('a 12-minute trip without a connection keeps the pickup in its trail', async () => {
  const app = await startApp();
  await signIn(app, ME);
  const { setOnlineStatus } = await import('@tricigo/api');
  const Location = await import('expo-location');
  let fix: (loc: unknown) => void = () => {};
  vi.spyOn(Location, 'watchPositionAsync').mockImplementation((async (_o: unknown, cb: (l: unknown) => void) => { fix = cb; return { remove: () => undefined }; }) as never);
  setOnlineStatus(false);
  refuse = () => { throw new TypeError('Network request failed'); };
  const Home = () => { app.hook.useDriverLocationTracking(ME.profile.id, true, RIDE); return null; };
  await renderScreen(Home);
  await wait(1_000);
  const start = Date.now();
  // The watcher's own options during a trip: a fix a second, every 3 m (12 min at 35 km/h).
  for (let s = 0; s < 720; s++) {
    fix({ coords: { latitude: 23.13 + s * 0.00009, longitude: -82.35, heading: 1, speed: 10, accuracy: 5 }, timestamp: Date.now() });
    await vi.advanceTimersByTimeAsync(1_000);
  }
  refuse = () => null;
  setOnlineStatus(true);
  await wait(60_000);
  const times = saved.map((t) => Date.parse(t)).sort((a, b) => a - b);
  expect(times[0]! - start).toBeLessThan(5_000);
}, 60_000);
