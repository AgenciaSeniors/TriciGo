// TG-89: when a vehicle gets another route than a car, and everything that must not stop a ride.
// The router is a fake at the HTTP level that answers with real routes of Havana.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routeFixture, routePlace } from '../../../utils/src/__tests__/fixtures/vehicleRoutes';
import { fetchVehicleNavigationRoute, fetchVehicleRoute, isVehicleRoutesOn, quoteRoutes, resetVehicleRoutes, warmVehicleRoutes } from '../vehicleRoutes';
import { clearRouteCache } from '@tricigo/utils';

const db = vi.hoisted(() => ({ read: () => Promise.resolve({ data: null as unknown, error: null as unknown }) }));
vi.mock('../client', () => {
  const query = { select: () => query, eq: () => query, maybeSingle: () => db.read() };
  return { getSupabaseClient: () => ({ from: () => query }) };
});

const HOME = routePlace('habana-vieja');
const MORRO = routePlace('morro');
const PUNTA = routePlace('la-punta');
const car = routeFixture('habana-vieja', 'morro', 'today');
const round = routeFixture('habana-vieja', 'morro', 'allowed');
const near = routeFixture('habana-vieja', 'la-punta', 'today');

type Answer = ReturnType<typeof routeFixture> | null;
let asked: string[][];
let router: (points: string[]) => Answer;
let flagReads: number;
let stalled: boolean;
let flag: () => Promise<{ data: unknown; error: unknown }>;

const isRound = (points: string[]) => points.some((p) => Number(p.split(',')[1]) < 23.121);
const on = async () => ({ data: { value: true }, error: null });

beforeEach(() => {
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'token');
  asked = [];
  flagReads = 0;
  stalled = false;
  flag = on;
  router = (points) => (isRound(points) ? round : car);
  clearRouteCache();
  resetVehicleRoutes();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (!url.includes('/driving/')) throw new TypeError(`unexpected request ${url}`);
    const points = url.split('/driving/')[1]!.split('?')[0]!.split(';');
    if (url.includes('mapbox')) asked.push(points);
    const answer = router(points);
    if (!answer) throw new TypeError('Network request failed');
    if (stalled) return new Promise<Response>(() => {});
    return new Response(JSON.stringify({ routes: [json(answer, points.length - 1)] }));
  }));
  db.read = () => { flagReads += 1; return flag(); };
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** A Directions answer; each leg is a departure, a turn and an arrival. */
function json(route: NonNullable<Answer>, legs: number) {
  const at = { type: 'turn', modifier: 'left', location: [-82.35, 23.13] };
  const step = (type: string, distance: number) => ({ distance, duration: distance / 10, name: 'Vía', maneuver: { ...at, type }, geometry: { coordinates: [] } });
  const each = route.distance_m / legs;
  return {
    distance: route.distance_m,
    duration: route.duration_s,
    geometry: { coordinates: route.coordinates.map(([lat, lng]) => [lng, lat]) },
    legs: Array.from({ length: legs }, () => ({ steps: [step('depart', each / 2), step('turn', each / 2), step('arrive', 0)] })),
  };
}

describe('today stays as it is', () => {
  it('for a car: one request and nobody reads the switch', async () => {
    const route = await fetchVehicleRoute([HOME, MORRO], 'auto_standard');
    expect(route).toEqual({ ...car });
    expect([asked.length, flagReads]).toEqual([1, 0]);
  });

  it('for a tricycle that does not meet the tunnel', async () => {
    router = () => near;
    expect(await fetchVehicleRoute([HOME, PUNTA], 'triciclo_basico')).toEqual({ ...near });
    expect([asked.length, flagReads]).toEqual([1, 0]);
  });

  it.each<[string, () => Promise<{ data: unknown; error: unknown }>]>([
    ['off', async () => ({ data: { value: false }, error: null })],
    ['not created yet', async () => ({ data: null, error: null })],
    ['unreadable', async () => ({ data: null, error: { message: 'down' } })],
    ['failing', async () => { throw new TypeError('Network request failed'); }],
  ])('while the switch is %s', async (_name, read) => {
    flag = read;
    expect(await fetchVehicleRoute([HOME, MORRO], 'triciclo_basico')).toEqual({ ...car });
    expect(asked).toHaveLength(1);
  });

  it('when the switch does not answer in 3 seconds', async () => {
    vi.useFakeTimers();
    flag = () => new Promise(() => {});
    const pending = fetchVehicleRoute([HOME, MORRO], 'triciclo_basico');
    await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toEqual({ ...car });
  });

  it('without any route there is none, as before', async () => {
    router = () => null;
    expect(await fetchVehicleRoute([HOME, MORRO], 'triciclo_basico')).toBeNull();
  });

  it('reads the switch while the router answers, not after it', async () => {
    vi.useFakeTimers();
    const slow = <T>(value: T) => new Promise<T>((done) => { setTimeout(() => done(value), 1000); });
    const normal = fetch;
    vi.stubGlobal('fetch', async (url: string) => slow(await normal(url)));
    flag = () => slow({ data: { value: false }, error: null });
    let done = 0;
    const count = () => { done += 1; };
    void fetchVehicleRoute([HOME, MORRO], 'triciclo_basico').then(count);
    void fetchVehicleNavigationRoute([HOME, MORRO], 'triciclo_basico').then(count);
    await vi.advanceTimersByTimeAsync(1001);
    expect(done).toBe(2);
  });
});

// A successful off answer replaces on; a timeout or error keeps the session's last answer.
describe('the switch, once the server said it', () => {
  const status = async () => (await fetchVehicleRoute([HOME, MORRO], 'triciclo_basico'))?.vehicle_route?.status;
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const MINUTES = 60_000;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    expect(await status()).toBe('avoided');
    later(6 * MINUTES);
  });

  it.each<[string, typeof flag]>([
    ['an error', async () => ({ data: null, error: { message: 'down' } })],
    ['no network', async () => { throw new TypeError('Network request failed'); }],
    ['no answer in 3 seconds', () => new Promise(() => {})],
  ])('keeps on after %s, and is asked for again in half a minute', async (_name, read) => {
    vi.useFakeTimers({ now: Date.now() });
    flag = read;
    asked = [];
    const pending = fetchVehicleRoute([HOME, MORRO], 'triciclo_basico');
    await vi.advanceTimersByTimeAsync(3000);
    expect((await pending)?.vehicle_route?.status).toBe('avoided');
    expect(flagReads).toBe(2);
    later(31_000);
    flag = on;
    expect(await status()).toBe('avoided');
  });

  it.each<[string, unknown]>([['turned off', { value: false }], ['its row deleted', null]])('%s, it is off', async (_name, data) => {
    flag = async () => ({ data, error: null });
    expect(await status()).toBeUndefined();
    later(6 * MINUTES);
    flag = async () => { throw new TypeError('Network request failed'); };
    expect(await status()).toBeUndefined();
  });
});

describe('reading ahead without repricing', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('keeps on through a timeout and then an error, even past the five minutes', async () => {
    expect(await isVehicleRoutesOn()).toBe(true);
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    flag = () => new Promise(() => {});
    const pending = isVehicleRoutesOn();
    await vi.advanceTimersByTimeAsync(2999);
    let answered = false;
    void pending.then(() => { answered = true; });
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toBe(true);
    await vi.advanceTimersByTimeAsync(30_000);
    flag = async () => ({ data: null, error: { message: 'down' } });
    expect(await isVehicleRoutesOn()).toBe(true);
    expect(flagReads).toBe(3);
  });

  it.each([false, true])('a hung read cannot replace the newer %s answer', async (newer) => {
    let finish!: (value: { data: unknown; error: unknown }) => void;
    flag = () => new Promise((resolve) => { finish = resolve; });
    const first = isVehicleRoutesOn();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await first).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    flag = async () => ({ data: { value: newer }, error: null });
    expect(await isVehicleRoutesOn()).toBe(newer);
    finish({ data: { value: !newer }, error: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(await isVehicleRoutesOn()).toBe(newer);
    expect(flagReads).toBe(2);
  });

  it('warm-up and a quote share one pending read, with no extra routes while off', async () => {
    flag = () => new Promise((resolve) => { setTimeout(() => resolve({ data: { value: false }, error: null }), 1000); });
    warmVehicleRoutes();
    const route = fetchVehicleRoute([HOME, MORRO], 'moto_standard');
    await vi.advanceTimersByTimeAsync(1000);
    expect(await route).toEqual({ ...car });
    warmVehicleRoutes();
    expect([flagReads, asked.length]).toEqual([1, 1]);
  });

  it.each(['error', 'timeout'] as const)('a warm-up %s does not postpone the first quote retry', async (fault) => {
    flag = fault === 'error'
      ? async () => ({ data: null, error: { message: 'down' } })
      : () => new Promise(() => {});
    warmVehicleRoutes();
    await vi.advanceTimersByTimeAsync(fault === 'timeout' ? 3000 : 0);
    expect(flagReads).toBe(1);
    flag = on;
    expect(await isVehicleRoutesOn()).toBe(true);
    expect(flagReads).toBe(2);
  });

  it('a warm-up already used by a quote keeps the normal retry delay', async () => {
    flag = () => new Promise(() => {});
    warmVehicleRoutes();
    const first = isVehicleRoutesOn();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await first).toBe(false);
    flag = on;
    expect(await isVehicleRoutesOn()).toBe(false);
    expect(flagReads).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await isVehicleRoutesOn()).toBe(true);
    expect(flagReads).toBe(2);
  });

  it('retains a late warm-up answer without starting another read', async () => {
    flag = () => new Promise((resolve) => { setTimeout(() => resolve({ data: { value: true }, error: null }), 3200); });
    warmVehicleRoutes();
    await vi.advanceTimersByTimeAsync(3200);
    expect(await isVehicleRoutesOn()).toBe(true);
    expect(flagReads).toBe(1);
  });

  it('reset forgets the session answer and ignores an old read', async () => {
    let finish!: (value: { data: unknown; error: unknown }) => void;
    flag = () => new Promise((resolve) => { finish = resolve; });
    warmVehicleRoutes();
    resetVehicleRoutes();
    finish({ data: { value: true }, error: null });
    await vi.advanceTimersByTimeAsync(0);
    flag = async () => ({ data: null, error: { message: 'down' } });
    expect(await isVehicleRoutesOn()).toBe(false);
  });
});

it('an answer of the switch that comes after 3 seconds counts from then on', async () => {
  vi.useFakeTimers();
  flag = () => new Promise((done) => { setTimeout(() => done({ data: { value: true }, error: null }), 3200); });
  const first = fetchVehicleRoute([HOME, MORRO], 'triciclo_basico');
  await vi.advanceTimersByTimeAsync(3000);
  expect((await first)?.vehicle_route).toBeUndefined();
  await vi.advanceTimersByTimeAsync(300);
  expect((await fetchVehicleRoute([HOME, MORRO], 'triciclo_basico'))?.vehicle_route?.status).toBe('avoided');
  expect(flagReads).toBe(1);
});

describe('with the switch on', () => {
  it.each(['triciclo_basico', 'moto_standard', 'bicicleta_envio'])('%s goes round the bay', async (service) => {
    const route = await fetchVehicleRoute([HOME, MORRO], service);
    expect(route).toEqual({ ...round, vehicle_route: { status: 'avoided', place: 'Túnel de la bahía' } });
    expect(asked[1]).toEqual(['-82.35873,23.1375', '-82.32352,23.12', '-82.35621,23.15072']);
  });

  it.each<[string, Answer]>([
    ['does not come', null],
    ['comes back through the tunnel', car],
    ['is a straight line over the water', { ...round, coordinates: [car.coordinates[0]!, car.coordinates.at(-1)!] }],
  ])("keeps the car's route and says so when the way round %s", async (_name, answer) => {
    router = (points) => (isRound(points) ? answer : car);
    expect(await fetchVehicleRoute([HOME, MORRO], 'triciclo_basico'))
      .toEqual({ ...car, vehicle_route: { status: 'unavoidable', place: 'Túnel de la bahía' } });
  });

  // Codex on #2076: it was kept for half an hour, and nobody asked for a good one.
  it('one that comes back through the tunnel is not kept', async () => {
    router = () => car;
    expect((await fetchVehicleRoute([HOME, MORRO], 'triciclo_basico'))?.vehicle_route?.status).toBe('unavoidable');
    router = (points) => (isRound(points) ? round : car);
    expect((await fetchVehicleRoute([HOME, MORRO], 'triciclo_basico'))?.vehicle_route?.status).toBe('avoided');
  });

  it('does not keep the rider waiting for a way round that never answers', async () => {
    vi.useFakeTimers();
    const normal = fetch;
    vi.stubGlobal('fetch', (url: string) => (url.includes('-82.32352') ? new Promise(() => {}) : normal(url)));
    const pending = fetchVehicleRoute([HOME, MORRO], 'triciclo_basico');
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await pending)?.vehicle_route?.status).toBe('unavoidable');
  });

  it('with a stop, goes round in the leg that crosses and keeps the stop where it was', async () => {
    router = (points) => {
      if (points.length === 2) return points[1] === '-82.35868,23.14555' ? near : car;
      return isRound(points) ? round : car;
    };
    const route = await fetchVehicleRoute([HOME, PUNTA, MORRO], 'triciclo_basico');
    expect(route?.vehicle_route?.status).toBe('avoided');
    expect(asked.at(-1)).toEqual(['-82.35873,23.1375', '-82.35868,23.14555', '-82.32352,23.12', '-82.35621,23.15072']);
  });

  it('with three stops on a slow network it still finds the way round', async () => {
    vi.useFakeTimers();
    const normal = fetch;
    vi.stubGlobal('fetch', async (url: string) => {
      const answer = await normal(url);
      await new Promise((done) => { setTimeout(done, 3000); });
      return answer;
    });
    router = (points) => (points.length === 2 ? near : isRound(points) ? round : car);
    const crossing = `${MORRO.lng},${MORRO.lat}`;
    const legs = router;
    router = (points) => (points.length === 2 && points[1] === crossing ? car : legs(points));
    const stops = [1, 2, 3].map((i) => ({ lat: PUNTA.lat - i / 1000, lng: PUNTA.lng }));
    const route = fetchVehicleRoute([HOME, ...stops, MORRO], 'triciclo_basico');
    await vi.advanceTimersByTimeAsync(9500);
    expect((await route)?.vehicle_route?.status).toBe('avoided');
  });

  it('asks for the way round once for all the vehicles that need it', async () => {
    const [moto, trike] = await Promise.all(['moto_standard', 'triciclo_basico'].map((s) => fetchVehicleRoute([HOME, MORRO], s)));
    expect(moto).toEqual(trike);
    expect(asked.filter(isRound)).toHaveLength(1);
  });

  it('a way round that failed is asked for again next time', async () => {
    router = (points) => (isRound(points) ? null : car);
    await fetchVehicleRoute([HOME, MORRO], 'triciclo_basico');
    router = (points) => (isRound(points) ? round : car);
    expect((await fetchVehicleRoute([HOME, MORRO], 'triciclo_basico'))?.vehicle_route?.status).toBe('avoided');
  });

  it('an answer that stalls is not kept: the next trip asks again', async () => {
    vi.useFakeTimers();
    const answered = router;
    router = (points) => { if (isRound(points)) stalled = true; return answered(points); };
    const first = fetchVehicleRoute([HOME, MORRO], 'triciclo_basico');
    await vi.advanceTimersByTimeAsync(25_000);
    expect((await first)?.vehicle_route?.status).toBe('unavoidable');
    router = answered;
    stalled = false;
    expect((await fetchVehicleRoute([HOME, MORRO], 'triciclo_basico'))?.vehicle_route?.status).toBe('avoided');
  });
});

describe('the voice', () => {
  it("reads the car's route it was given, not another provider's for the same trip", async () => {
    // The line without steps came the way round already; the one with steps goes through the tunnel.
    let requests = 0;
    router = (points) => (isRound(points) || requests++ > 0 ? round : car);
    expect((await fetchVehicleNavigationRoute([HOME, MORRO], 'triciclo_basico'))?.vehicle_route?.status).toBe('avoided');
  });

  it('guides round the bay without announcing the point it goes by', async () => {
    const route = await fetchVehicleNavigationRoute([HOME, MORRO], 'triciclo_basico');
    expect(route?.vehicle_route?.status).toBe('avoided');
    expect(route?.steps.map((s) => s.maneuver_type)).toEqual(['depart', 'turn', 'turn', 'arrive']);
    expect(route?.steps.some((s) => s.waypoint_index !== undefined)).toBe(false);
    expect(route?.steps.reduce((m, s) => m + s.distance_m, 0)).toBeCloseTo(round.distance_m);
  });

  it("says the car's route when there is no other, marked", async () => {
    router = (points) => (isRound(points) ? null : car);
    const route = await fetchVehicleNavigationRoute([HOME, MORRO], 'moto_standard');
    expect(route?.vehicle_route).toEqual({ status: 'unavoidable', place: 'Túnel de la bahía' });
    expect(route?.steps.length).toBeGreaterThan(0);
  });

  it('is today\'s for a car', async () => {
    const route = await fetchVehicleNavigationRoute([HOME, MORRO], 'auto_standard');
    expect(route?.vehicle_route).toBeUndefined();
    expect(asked).toHaveLength(1);
  });
});

// Codex on #2076, seventh round: only the first route that did not come was looked at.
describe('a quote with a stop and neither route', () => {
  const FROM = { lat: 23.1375, lng: -82.35873 };
  const STOP = { lat: 23.105, lng: -82.338 };
  const TO = { lat: 23.15941, lng: -82.32786 };
  const quote = (points: (typeof FROM)[], service = 'triciclo_basico') => quoteRoutes(null, null, points, service);

  it('says it when only the direct trip crosses the bay', async () => {
    expect((await quote([FROM, STOP, TO])).notice).toMatchObject({ status: 'unavoidable' });
  });
  it('and when only the way through the stop does', async () => {
    expect((await quote([FROM, TO, STOP])).notice).toMatchObject({ status: 'unavoidable' });
  });
  it('not for a car, nor with the switch off', async () => {
    expect((await quote([FROM, STOP, TO], 'auto_standard')).notice).toBeUndefined();
    flag = async () => ({ data: null, error: null });
    expect((await quote([FROM, STOP, TO])).notice).toBeUndefined();
  });
});

// Codex on #2076, eighth round: a route with a hole in its line was taken as one the vehicle may use.
describe('a route that cannot be checked', () => {
  /** The car's route through the tunnel, with nothing between its start and the far shore. */
  const holed = { ...car, coordinates: [car.coordinates[0]!, [23.2, -82.345] as [number, number], car.coordinates.at(-1)!] };
  const lost = { ...holed, vehicle_route: { status: 'unavoidable', place: 'Túnel de la bahía' } };
  const ask = (service = 'triciclo_basico', points = [HOME, MORRO]) => fetchVehicleRoute(points, service);

  it('across the bay, one that can be is asked for and used', async () => {
    router = (points) => (isRound(points) ? round : holed);
    expect(await ask()).toEqual({ ...round, vehicle_route: { status: 'avoided', place: 'Túnel de la bahía' } });
    expect(asked[1]![1]).toBe('-82.32352,23.12');
    await ask('triciclo_basico', [MORRO, HOME]);
    expect(asked.at(-1)![1]).toBe('-82.32385,23.11945'); // the other way, the point of the other way
  });

  it.each<[string, Answer]>([['does not come', null], ['cannot be checked either', holed]])(
    'and it is marked when the way round %s', async (_name, answer) => {
      router = (points) => (isRound(points) ? answer : holed);
      expect(await ask()).toEqual(lost);
    });

  it('with a stop, only the leg that crosses goes round', async () => {
    router = (points) => (points[1] === `${PUNTA.lng},${PUNTA.lat}` && points.length === 2 ? near : isRound(points) ? round : holed);
    expect((await ask('triciclo_basico', [HOME, PUNTA, MORRO]))?.vehicle_route?.status).toBe('avoided');
    expect(asked.at(-1)!.map((p) => Number(p.split(',')[1]))).toEqual([HOME.lat, PUNTA.lat, 23.12, MORRO.lat]);
  });

  it('the voice and the quote follow the same rule', async () => {
    router = (points) => (isRound(points) ? null : holed);
    expect((await fetchVehicleNavigationRoute([HOME, MORRO], 'triciclo_basico'))?.vehicle_route?.status).toBe('unavoidable');
    expect((await quoteRoutes(holed, null, [HOME, MORRO], 'triciclo_basico')).notice?.status).toBe('unavoidable');
    router = (points) => (isRound(points) ? round : holed);
    expect(await quoteRoutes(holed, null, [HOME, MORRO], 'triciclo_basico')).toMatchObject({ route: { distance_m: round.distance_m }, notice: { status: 'avoided' } });
  });

  it('nothing changes for a car, on one side of the bay, nor with the switch off', async () => {
    router = () => holed;
    expect(await ask('auto_standard')).toEqual(holed);
    expect(await ask('triciclo_basico', [HOME, PUNTA])).toEqual(holed);
    flag = async () => ({ data: null, error: null });
    resetVehicleRoutes();
    clearRouteCache();
    expect(await ask()).toEqual(holed);
    expect(asked).toHaveLength(3);
  });
});
