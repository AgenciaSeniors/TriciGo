import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initAnalytics } from '../analytics';
import { createOfflineMapSync, keepOfflineLogsPrivate, type OfflineMapDeps, type OfflineMapSdk } from '../offlineMapSync';
import { mapStyleFor } from '../mapBrand';
import { gridCellKey, offlinePackName, OFFLINE_TILE_PACK_BUDGET, STAY_BEFORE_DOWNLOAD_MS, type LatLng, type RegionBounds } from '../offlineRegion';
import { MAP_STYLE_DARK as DARK, MAP_STYLE_LIGHT as LIGHT, MAP_STYLE_NAV_NIGHT as NIGHT } from '../mapStyles';
import { FakePhone, loadOfflineManager, restartManager, usePhone } from '../../../../tools/vitest/fake-mapbox-offline';

// The library's real offline manager runs on a fake of its native module.
vi.mock('react-native', async () => (await import('../../../../tools/vitest/fake-mapbox-offline')).fakeReactNative());

const CELL = 'cell_192_-687'; // Capitolio, Havana
const HAVANA: LatLng = { lat: 23.1357, lng: -82.3666 };
const STREETS: RegionBounds = { sw: [-82.44, 23.04001], ne: [-82.32, 23.15983] };
const SANTIAGO: LatLng = { lat: 20.0217, lng: -75.8294 };
const REGIONS: Record<string, RegionBounds> = {
  [CELL]: STREETS,
  'cell_166_-632': { sw: [-75.83998, 19.98412], ne: [-75.72062, 20.03999] },
};
const LIGHT_PACK = offlinePackName(CELL, LIGHT);
const DARK_PACK = offlinePackName(CELL, DARK);
const POLL = 30_000;
const MIN = 60_000;

// They take a second or two here. CI runs the suites of every package at once, and is several times slower.
vi.setConfig({ testTimeout: 60_000 });

let manager: OfflineMapSdk;
let phone: FakePhone;
/** AsyncStorage: it outlives the app. */
let disk: Map<string, string>;
let person: { at: LatLng | null; theme: 'light' | 'dark' | null };
let tracked: { event: string; facts: Record<string, unknown> }[];
const lookUp = vi.fn<(point: LatLng) => Promise<(RegionBounds & { cellKey: string }) | null>>();
const recheckNetwork = vi.fn();
const logs = () => [...vi.mocked(console.log).mock.calls, ...vi.mocked(console.warn).mock.calls, ...vi.mocked(console.debug).mock.calls]
  .map((line) => line.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
const said = (text: string) => logs().filter((line) => line.includes(text));

beforeAll(async () => {
  manager = await loadOfflineManager<OfflineMapSdk>();
});
beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 12) });
  vi.stubGlobal('__DEV__', false);
  for (const level of ['log', 'warn', 'debug'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  phone = usePhone(new FakePhone());
  // Someone who has been a while in Havana, and before in Santiago: how long is tested on its own.
  const until = Date.now();
  disk = new Map([['@tricigo/offline-stays', JSON.stringify([HAVANA, SANTIAGO].map((at) => ({ cellKey: gridCellKey(at.lat, at.lng), stayedMs: STAY_BEFORE_DOWNLOAD_MS, until })))]]);
  person = { at: HAVANA, theme: 'light' };
  tracked = [];
  recheckNetwork.mockReset();
  initAnalytics({ capture: (event, facts) => tracked.push({ event, facts: facts ?? {} }), identify: () => {}, reset: () => {} });
  lookUp.mockReset().mockImplementation(async (point) => {
    const cellKey = gridCellKey(point.lat, point.lng);
    return REGIONS[cellKey] ? { cellKey, ...REGIONS[cellKey] } : null;
  });
});
afterEach(() => {
  expect(phone.crash).toBeNull();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The app opens on this phone, with what an earlier run left on it. */
function open(given: Partial<OfflineMapDeps> = {}) {
  restartManager(manager);
  const sync = createOfflineMapSync({
    sdk: manager,
    sdkReady: () => phone.setAccessToken(),
    storage: { getItem: async (key) => disk.get(key) ?? null, setItem: async (key, value) => void disk.set(key, value) },
    readPosition: async () => person.at,
    styleURL: () => person.theme && mapStyleFor(person.theme),
    isOnline: () => phone.online,
    watchNetwork: () => () => {},
    recheckNetwork,
    lookUpRegion: lookUp,
    ...given,
  });
  const close = sync.start(POLL);
  const themes = (unsure: boolean) => sync.getSnapshot().ready.filter((p) => !!p.unsure === unsure).map((p) => p.theme);
  return { sync, close, kill: () => { close(); phone.killApp(); }, ready: () => themes(false), unsure: () => themes(true) };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Lets time pass, second by second, until that has happened. Six hours is the longest wait of the app. */
const until = async (what: () => boolean) => {
  for (let seconds = 0; seconds < 6 * 3_600 && !what(); seconds++) await pass(1_000);
  expect(what()).toBe(true);
};
const asked = (op: Parameters<FakePhone['names']>[0]) => phone.names(op);
const remembered = () => JSON.parse(disk.get('@tricigo/offline-pack-meta') ?? '{}') as Record<string, { lastUsedAt: number; unfinished?: boolean }>;

describe('the pack of the cell', () => {
  it('is downloaded in the active theme, and the maps hear of it when the phone has all of it', async () => {
    const app = open();
    await pass(4_000);
    expect(asked('createPack')).toEqual([LIGHT_PACK]);
    // createPack answered seconds ago; that only meant the download started.
    expect(app.sync.getSnapshot()).toEqual({ cellKey: CELL, ready: [] });
    await pass(6_000);
    expect(phone.complete).toEqual([LIGHT_PACK]);
    expect(app.sync.getSnapshot()).toEqual({ cellKey: CELL, ready: [{ theme: 'light', cellKey: CELL }] });
    expect(tracked).toEqual([{ event: 'offline_map_ready', facts: { theme: 'light', mb: 5.6, downloaded_mb: 5.6, seconds: 8, resumed: false } }]);
  });

  it('is asked for once: nothing more from the server or the SDK while the person stays', async () => {
    open();
    await pass(MIN);
    const calls = phone.calls.length;
    await pass(45 * MIN);
    expect(phone.calls).toHaveLength(calls);
    expect(lookUp).toHaveBeenCalledTimes(1);
  });

  it('asks the server for the middle of the cell, not for where the person is', async () => {
    open();
    await pass(1_000);
    expect(lookUp).toHaveBeenCalledTimes(1);
    const [point] = lookUp.mock.calls[0]!;
    expect(point.lat).toBeCloseTo(23.1, 9);
    expect(point.lng).toBeCloseTo(-82.38, 9);
  });

  it('needs neither the server nor a download when the phone already has it', async () => {
    phone.store(LIGHT_PACK, LIGHT, STREETS.ne, STREETS.sw);
    const app = open();
    await pass(10 * MIN);
    expect(app.ready()).toEqual(['light']);
    expect(lookUp).not.toHaveBeenCalled();
    expect(phone.fetched).toEqual([]);
  });

  it('follows the person to another cell and keeps the first one', async () => {
    open();
    await pass(MIN);
    person.at = SANTIAGO;
    await pass(MIN);
    expect(phone.complete).toEqual([LIGHT_PACK, offlinePackName('cell_166_-632', LIGHT)]);
    expect(asked('deletePack')).toEqual([]);
  });

  it('waits for a position, a theme and a connection', async () => {
    person = { at: null, theme: null };
    phone.online = false;
    open();
    await pass(MIN);
    expect(phone.calls.map((c) => c.op)).toEqual(['getPacks']);
    person.at = HAVANA;
    await pass(MIN);
    phone.online = true;
    await pass(MIN);
    expect(lookUp).not.toHaveBeenCalled();
    person.theme = 'dark';
    await pass(MIN);
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('where there are no streets it asks once and downloads nothing', async () => {
    person.at = { lat: 23.5, lng: -84.9 };
    open();
    await pass(60 * MIN);
    expect(lookUp).toHaveBeenCalledTimes(1);
    expect(asked('createPack')).toEqual([]);
  });
});

describe('an area the person has just come into', () => {
  /** The middle of cells side by side, from Havana to the east. */
  const road = (length: number): LatLng[] => Array.from({ length }, (_, i) => ({ lat: 23.1, lng: -82.38 + 0.12 * i }));
  const lightPackAt = (at: LatLng) => offlinePackName(gridCellKey(at.lat, at.lng), LIGHT);
  /** The GPS never says the same place twice. */
  const fix = (at: LatLng): LatLng => ({ lat: at.lat + Math.random() / 1_000, lng: at.lng + Math.random() / 1_000 });
  const drive = async (cells: LatLng[], minutesInEach: number) => {
    for (const at of cells) {
      for (let minute = 0; minute < minutesInEach; minute++) {
        person.at = fix(at);
        await pass(MIN);
      }
    }
  };
  beforeEach(() => {
    disk.clear();
    // There are streets all along the road.
    lookUp.mockImplementation(async ({ lat, lng }) => ({ cellKey: gridCellKey(lat, lng), sw: [lng - 0.06, lat - 0.06], ne: [lng + 0.06, lat + 0.06] }));
  });

  it('is not paid for by going through it: five in an hour download nothing', async () => {
    const [first, ...others] = road(5);
    person.at = first!;
    open();
    await drive([first!, ...others], 12);
    expect(asked('createPack')).toEqual([]);
    // Nor is the server asked for their streets.
    expect(lookUp).not.toHaveBeenCalled();
    expect(phone.fetched).toEqual([]);
  });

  it('is downloaded once the person has been there for 15 minutes, and only that one', async () => {
    const cells = road(5);
    person.at = cells[0]!;
    open();
    await drive(cells.slice(0, 4), 12);
    await drive([cells[4]!], 14);
    expect(asked('createPack')).toEqual([]);
    await pass(2 * MIN);
    expect(asked('createPack')).toEqual([lightPackAt(cells[4]!)]);
    await pass(3 * 60 * MIN);
    expect(phone.complete).toEqual([lightPackAt(cells[4]!)]);
  });

  it('is downloaded too when the person does not move at all in those 15 minutes', async () => {
    open();
    await pass(14 * MIN);
    expect(asked('createPack')).toEqual([]);
    await pass(2 * MIN);
    expect(phone.complete).toEqual([LIGHT_PACK]);
  });

  it('from Havana to Santiago and back, 83 areas each way, only the end of the road is', async () => {
    const cells = road(83);
    person.at = cells[0]!;
    open();
    await drive(cells, 9);
    expect(asked('createPack')).toEqual([]);
    await drive([cells[82]!], 5 * 60);
    await drive([...cells].reverse().slice(1), 9);
    expect(asked('createPack')).toEqual([lightPackAt(cells[82]!)]);
  });

  it('counts the time of a person who lives on the edge of two areas, who is in one and in the other all day', async () => {
    const [here, there] = road(2);
    person.at = here!;
    open();
    for (let hour = 0; hour < 4; hour++) await drive([here!, there!], 10);
    expect(phone.complete).toEqual([lightPackAt(here!), lightPackAt(there!)]);
  });

  it('counts the time without signal, and is downloaded when it comes back', async () => {
    phone.online = false;
    open();
    await pass(20 * MIN);
    expect(asked('createPack')).toEqual([]);
    phone.online = true;
    await pass(MIN);
    expect(asked('createPack')).toEqual([LIGHT_PACK]);
  });

  it('keeps the count when the app is closed: a rider opens it for a few minutes at a time', async () => {
    person.at = fix(HAVANA);
    const morning = open();
    await pass(3 * MIN);
    morning.kill();
    await pass(8 * 60 * MIN);
    open();
    await pass(MIN);
    // So far only what the last session left written. The GPS has not said anything yet.
    expect(asked('createPack')).toEqual([]);
    person.at = fix(HAVANA);
    await pass(MIN);
    expect(asked('createPack')).toEqual([LIGHT_PACK]);
  });

  it('adds up the minutes of two sessions of a driver who has not moved', async () => {
    const first = open();
    await pass(8 * MIN);
    first.kill();
    await pass(60 * MIN);
    open();
    await pass(6 * MIN);
    expect(asked('createPack')).toEqual([]);
    await pass(3 * MIN);
    expect(asked('createPack')).toEqual([LIGHT_PACK]);
  });

  it('is written on the phone once a minute until it is enough, and then no more', async () => {
    const written = vi.fn(async (key: string, value: string) => void disk.set(key, value));
    open({ storage: { getItem: async (key) => disk.get(key) ?? null, setItem: written } });
    await pass(5 * 60 * MIN);
    const times = written.mock.calls.filter(([key]) => key === '@tricigo/offline-stays').length;
    expect(times).toBeGreaterThan(10);
    expect(times).toBeLessThanOrEqual(16);
  });

  it('does not count what is left written of a place the person is no longer in', async () => {
    // On a bus, the app is opened every hour. Until the GPS answers, it only knows where it was the last time.
    const cells = road(8);
    person.at = cells[0]!;
    for (const at of cells) {
      const app = open();
      await pass(MIN);
      person.at = fix(at);
      await pass(2 * MIN);
      app.kill();
      await pass(60 * MIN);
    }
    expect(asked('createPack')).toEqual([]);
  });

  it('nor an hour with the app asleep, until the GPS says that the person is still there', async () => {
    // The driver's app goes behind another one: its timers stop, and the last position stays.
    const [here, far] = road(2);
    person.at = here!;
    open();
    await pass(2 * MIN);
    vi.setSystemTime(Date.now() + 60 * MIN);
    await pass(2 * MIN);
    expect(asked('createPack')).toEqual([]);
    person.at = fix(far!);
    await pass(2 * MIN);
    expect(asked('createPack')).toEqual([]);
    vi.setSystemTime(Date.now() + 60 * MIN);
    person.at = fix(far!);
    await pass(MIN);
    expect(asked('createPack')).toEqual([lightPackAt(far!)]);
  });

  it('starts from zero after a clock that was a year ahead', async () => {
    vi.setSystemTime(Date.UTC(2027, 11, 23, 12));
    const wrong = open();
    await pass(5 * MIN);
    wrong.kill();
    vi.setSystemTime(Date.UTC(2026, 11, 23, 12));
    open();
    await pass(16 * MIN);
    expect(asked('createPack')).toEqual([LIGHT_PACK]);
  });

  it('finishes at once a pack that was already started there', async () => {
    phone.store(LIGHT_PACK, LIGHT, STREETS.ne, STREETS.sw, 3);
    open();
    await pass(MIN);
    expect(asked('resumePackDownload')).toEqual([LIGHT_PACK]);
    expect(phone.complete).toEqual([LIGHT_PACK]);
  });
});

describe('changing the theme', () => {
  it('downloads the other one without moving, pays only for its style, and deletes nothing', async () => {
    const app = open();
    await pass(MIN);
    const paid = phone.fetched.length;
    person.theme = 'dark';
    await pass(MIN);
    expect(asked('createPack')).toEqual([LIGHT_PACK, DARK_PACK]);
    expect(phone.fetched.slice(paid)).toEqual([DARK]);
    expect(asked('deletePack')).toEqual([]);
    expect(app.ready()).toEqual(['light', 'dark']);
    expect(tracked.at(-1)?.facts).toMatchObject({ theme: 'dark', downloaded_mb: 0 });
  });

  it('every evening costs nothing once both are there', async () => {
    open();
    await pass(MIN);
    person.theme = 'dark';
    await pass(MIN);
    const paid = phone.fetched.length;
    for (let evening = 0; evening < 6; evening++) {
      person.theme = person.theme === 'dark' ? 'light' : 'dark';
      await pass(12 * 60 * MIN);
    }
    expect(phone.fetched).toHaveLength(paid);
    expect(asked('createPack')).toHaveLength(2);
  });

  it('offline it waits, and the light one stays', async () => {
    const app = open();
    await pass(MIN);
    phone.online = false;
    person.theme = 'dark';
    await pass(30 * MIN);
    expect(asked('createPack')).toEqual([LIGHT_PACK]);
    expect(app.ready()).toEqual(['light']);
    phone.online = true;
    await pass(MIN);
    expect(app.ready()).toEqual(['light', 'dark']);
  });
});

describe('a pack that is not whole', () => {
  it('left by a killed app is finished, and only what is missing is paid for', async () => {
    const first = open();
    await pass(5_000);
    first.kill();
    const had = phone.fetched.length;
    expect(phone.complete).toEqual([]);
    const second = open();
    await pass(MIN);
    expect(asked('createPack')).toEqual([LIGHT_PACK]);
    expect(asked('resumePackDownload')).toEqual([LIGHT_PACK]);
    expect(second.ready()).toEqual(['light']);
    expect(new Set(phone.fetched).size).toBe(phone.fetched.length);
    expect(phone.fetched.length).toBeGreaterThan(had);
  });

  it('left by an earlier build is finished too: those counted as good forever', async () => {
    phone.store(CELL, LIGHT, STREETS.ne, STREETS.sw, 3);
    disk.set('@tricigo/offline-pack-meta', JSON.stringify({ [CELL]: { tiles: 748, lastUsedAt: 1, styleURL: LIGHT } }));
    const app = open();
    await pass(MIN);
    expect(asked('resumePackDownload')).toEqual([CELL]);
    expect(app.ready()).toEqual(['light']);
  });

  it('is not taken as complete because it says 0 of 0', async () => {
    phone.fetchMs = 90_000; // nothing listed yet when it is asked about
    const app = open();
    await pass(80_000);
    expect(asked('getPackStatus').length).toBeGreaterThan(0);
    expect(app.ready()).toEqual([]);
    expect(tracked).toEqual([]);
    await pass(15 * MIN);
    expect(app.ready()).toEqual(['light']);
  });

  it('is found complete even if the SDK never says so', async () => {
    // Everything is already on the phone, so the download ends without one event.
    phone.store('cell_192_-687_light-v11_r0', LIGHT, STREETS.ne, STREETS.sw);
    const app = open();
    await pass(5 * MIN);
    expect(phone.fetched).toEqual([]);
    expect(app.ready()).toEqual(['light', 'light']);
    // A renewed pack: the old one goes when a map draws the new one without signal.
    expect(asked('deletePack')).toEqual([]);
    app.sync.drewWithoutSignal('light', true);
    await pass(1_000);
    expect(asked('deletePack')).toEqual(['cell_192_-687_light-v11_r0']);
    expect(phone.complete).toEqual([LIGHT_PACK]);
  });

  it('is started over when finishing it twice gets nowhere', async () => {
    phone.failLoads.set(LIGHT_PACK, 'Unexpected response');
    const app = open();
    await pass(10 * MIN);
    expect(asked('resumePackDownload').length).toBeGreaterThanOrEqual(2);
    expect(asked('deletePack').length).toBeGreaterThanOrEqual(1);
    expect(asked('createPack').length).toBeGreaterThanOrEqual(2);
    phone.failLoads.clear();
    await pass(60 * MIN);
    expect(app.ready()).toEqual(['light']);
  });

  it('that the library knows and the phone lost is loaded again', async () => {
    open();
    await pass(3_000);
    phone.failLoads.set(LIGHT_PACK, 'Connection reset');
    await pass(2_000);
    phone.regions.delete(LIGHT_PACK);
    phone.failLoads.clear();
    await pass(5 * MIN);
    expect(phone.complete).toEqual([LIGHT_PACK]);
  });
});

describe('a failure', () => {
  const gaps = (op: 'createPack' | 'resumePackDownload') => {
    const at = phone.calls.filter((c) => c.op === op || c.op === 'createPack').map((c) => c.at);
    return at.slice(1).map((t, i) => Math.round((t - at[i]!) / 1000));
  };

  it('is tried again in the same place, waiting longer each time', async () => {
    phone.failLoads.set(LIGHT_PACK, 'Connection timed out');
    open();
    await pass(4 * 60 * MIN);
    const waits = gaps('resumePackDownload');
    expect(waits.slice(0, 5)).toEqual([30, 60, 120, 210, 420]);
    expect(Math.max(...waits)).toBeLessThanOrEqual(31 * 60);
    expect(waits.slice(1).every((wait, i) => wait >= waits[i]!)).toBe(true);
    // The network's fault: the half that is there is worth keeping.
    expect(asked('deletePack')).toEqual([]);
  });

  it('leaves a trace that says what, how far and when it tries again', async () => {
    phone.failLoads.set(LIGHT_PACK, 'Connection timed out');
    open();
    await pass(2_000);
    const [line] = said('pack failed');
    expect(line).toContain('"theme":"light"');
    expect(line).toContain('"reason":"network"');
    expect(line).toContain('"attempt":1');
    expect(line).toContain('"retry_in_s":25');
  });

  it('is told to analytics once, when it is more than a bad moment', async () => {
    phone.failLoads.set(LIGHT_PACK, 'Connection timed out');
    open();
    await pass(80_000);
    expect(tracked).toEqual([]);
    await pass(60 * MIN);
    expect(tracked).toEqual([{ event: 'offline_map_failed', facts: { what: 'pack failed', theme: 'light', percent: 0, downloaded_mb: 0, reason: 'network', attempt: 3 } }]);
  });

  it('that got something further starts the waits over', async () => {
    // One tile pack per try: a line that falls every second.
    open();
    phone.onCall = ({ op }) => {
      if (op === 'createPack' || op === 'resumePackDownload') setTimeout(() => { phone.online = false; }, 1_500);
    };
    const back = setInterval(() => { phone.online = true; }, 10_000);
    await pass(8 * MIN);
    clearInterval(back);
    expect(phone.complete).toEqual([LIGHT_PACK]);
    expect(Math.max(...gaps('resumePackDownload'))).toBeLessThanOrEqual(60);
  });

  it.each([
    ['a creation the SDK refuses', () => { phone.rejectNext.createPack = 'Something went wrong'; }],
    ['a creation the SDK never answers', () => { phone.muteNext.add('createPack'); }],
    // The library then knows the pack, and creating it again would fail forever: "already exists".
    ['a creation the SDK answers when nobody waits for it', () => { phone.lateNext.createPack = 70_000; }],
    ['a list of packs it cannot read', () => { phone.rejectNext.getPacks = 'Database is locked'; }],
    ['a lookup without an answer', () => { lookUp.mockRejectedValueOnce(new TypeError('Network request failed')); }],
    ['a lookup answered for another cell', () => { lookUp.mockResolvedValueOnce({ cellKey: 'cell_166_-632', ...REGIONS['cell_166_-632']! }); }],
  ])('%s is tried again, and the pack arrives', async (_what, arrange) => {
    arrange();
    const app = open();
    await pass(1_000);
    expect(asked('createPack').length).toBeLessThanOrEqual(1);
    await pass(5 * MIN);
    expect(app.ready()).toEqual(['light']);
    expect(phone.complete).toEqual([LIGHT_PACK]);
    expect(phone.regions.get(LIGHT_PACK)).toMatchObject(STREETS);
  });

  it('that fetches and keeps nothing waits longer each time all the same', async () => {
    phone.wastedLoads.set(LIGHT_PACK, 'Unexpected response');
    open();
    await pass(60 * MIN);
    // Every 30 s it would have been 120 times 3 MB.
    expect(phone.fetched.length).toBeLessThanOrEqual(10);
  });

  it.each([
    ['no space', 'no-space', () => { phone.freePacks = 3; }, () => { phone.freePacks = Infinity; }],
    ['more than Mapbox allows', 'limit', () => { phone.packLimit = 4; }, () => { phone.packLimit = 750; }],
  ])('for %s waits long, holds the other cells too, and deletes nothing', async (_name, reason, arrange, fix) => {
    const good = offlinePackName('cell_166_-632', DARK);
    phone.store(good, DARK, REGIONS['cell_166_-632']!.ne, REGIONS['cell_166_-632']!.sw);
    arrange();
    const app = open();
    await pass(MIN);
    expect(said('pack failed')).toHaveLength(1);
    expect(said('pack failed')[0]).toContain(`"reason":"${reason}"`);
    expect(tracked).toHaveLength(1);
    person.at = SANTIAGO;
    await pass(20 * MIN);
    expect(asked('createPack')).toEqual([LIGHT_PACK]);
    expect(asked('deletePack')).toEqual([]);
    expect(phone.complete).toContain(good);
    fix();
    person.at = HAVANA;
    await pass(15 * MIN);
    expect(app.ready()).toContain('light');
  });

  it('of the signal in the middle of a download picks up where it was', async () => {
    const app = open();
    await pass(4_500);
    phone.online = false;
    await pass(20 * MIN);
    expect(asked('resumePackDownload')).toEqual([]);
    phone.online = true;
    await pass(MIN);
    expect(app.ready()).toEqual(['light']);
    expect(new Set(phone.fetched).size).toBe(phone.fetched.length);
  });

  it('that the SDK keeps to itself is noticed after twenty quiet minutes, not before', async () => {
    const app = open();
    await pass(4_500);
    phone.frozenLoads.add(LIGHT_PACK);
    await pass(19 * MIN);
    // A slow line is not a stalled one: starting over would pay twice for what is on its way.
    expect(asked('resumePackDownload')).toEqual([]);
    phone.frozenLoads.clear();
    await pass(4 * MIN);
    // The one that was given up on ends with an error when the new one takes its place. That is no failure.
    expect(said('pack failed')).toHaveLength(1);
    expect(said('pack failed')[0]).toContain('"reason":"stalled"');
    expect(app.ready()).toEqual(['light']);
  });

  it('of the storage does not stop the packs', async () => {
    const broken = async () => { throw new Error('SQLITE_FULL'); };
    const app = open({ storage: { getItem: broken, setItem: broken } });
    // Without what it remembers, the person has just arrived.
    await pass(16 * MIN);
    expect(app.ready()).toEqual(['light']);
  });
});

describe('a failure because the signal went, which the SDK does not say', () => {
  /** What the app believes. NetInfo can take a minute to notice that a network has no internet. */
  let believes: boolean;
  let netInfo: (connected: boolean) => void;
  const openBelieving = () => {
    believes = true;
    return open({ isOnline: () => believes, watchNetwork: (heard) => { netInfo = heard; return () => {}; } });
  };
  const signal = (is: boolean) => {
    phone.online = believes = is;
    netInfo(is);
  };
  /** Three of its seven tile packs, and its style: what fails now are only tile packs, so without a word. */
  const halfPack = () => {
    phone.store(LIGHT_PACK, LIGHT, STREETS.ne, STREETS.sw, 3);
    phone.styles.add(LIGHT);
  };
  const resumes = () => asked('resumePackDownload').length;

  it('counts as the signal, and the half pack is finished when it is back', async () => {
    const app = open();
    await pass(4_500);
    phone.online = false;
    await pass(20 * MIN);
    expect(said('pack failed')).toHaveLength(1);
    expect(said('pack failed')[0]).toContain('"reason":"network"');
    expect(remembered()[LIGHT_PACK]).not.toHaveProperty('failure');
    phone.online = true;
    await pass(MIN);
    expect(app.ready()).toEqual(['light']);
  });

  it('time after time with nothing gained, it does not throw the half pack away', async () => {
    halfPack();
    const app = openBelieving();
    phone.onCall = ({ op }) => { if (op === 'resumePackDownload') setTimeout(() => signal(false), 500); };
    for (let i = 0; i < 5; i++) {
      await pass(MIN);
      signal(true);
    }
    expect(resumes()).toBeGreaterThanOrEqual(5);
    expect(asked('deletePack')).toEqual([]);
    phone.onCall = null;
    signal(true);
    await pass(MIN);
    expect(app.ready()).toEqual(['light']);
    expect(new Set(phone.fetched).size).toBe(phone.fetched.length);
  });

  it('counts as the signal too when it went and came back before the SDK ended', async () => {
    openBelieving();
    await pass(4_500);
    signal(false);
    await pass(1_600);
    signal(true);
    await pass(6_000);
    expect(said('pack failed')).toHaveLength(1);
    expect(said('pack failed')[0]).toContain('"reason":"network"');
  });

  it('is noticed late, and then it was the signal all the same', async () => {
    halfPack();
    openBelieving();
    // There is a network, with no internet behind it.
    phone.online = false;
    await pass(75_000);
    expect(said('pack failed')).toHaveLength(2);
    expect(said('pack failed')[0]).toContain('"reason":"incomplete"');
    expect(remembered()[LIGHT_PACK]).toMatchObject({ failure: { reason: 'incomplete' } });
    believes = false;
    netInfo(true);
    await pass(100);
    expect(said('that failure was the signal')).toHaveLength(1);
    expect(remembered()[LIGHT_PACK]).not.toHaveProperty('failure');
  });

  describe('with words that nobody knows, noticed late', () => {
    const fails = (words: string) => { phone.failLoads.set(LIGHT_PACK, words); };
    /** The next try fails, and only two seconds later the phone sees that there is no signal. */
    const cutSeenLate = async () => {
      const before = said('pack failed').length;
      while (said('pack failed').length === before) await pass(500);
      await pass(2_000);
      signal(false);
      await pass(28_000);
      signal(true);
      await pass(100);
    };

    it('time after time, it does not throw the half pack away', async () => {
      halfPack();
      fails('Se agotó el tiempo');
      const app = openBelieving();
      for (let i = 0; i < 3; i++) await cutSeenLate();
      expect(said('that failure was the signal')).toHaveLength(3);
      phone.failLoads.clear();
      await pass(60 * MIN);
      expect(asked('deletePack')).toEqual([]);
      expect(app.ready()).toEqual(['light']);
      expect(new Set(phone.fetched).size).toBe(phone.fetched.length);
    });

    it('does not excuse the failures that were not the signal', async () => {
      halfPack();
      fails('Unexpected response');
      openBelieving();
      // One with signal all the time. Then one of the signal. Then another with signal, and that makes two.
      while (!said('pack failed').length) await pass(500);
      vi.setSystemTime(Date.now() + 2 * MIN);
      await cutSeenLate();
      expect(asked('deletePack')).toEqual([]);
      for (let i = 0; i < 3_600 && !asked('deletePack').length; i++) await pass(1_000);
      expect(asked('deletePack')).toEqual([LIGHT_PACK]);
      expect(said('pack failed')).toHaveLength(3);
    });
  });

  it('nobody notices, and the half pack is not thrown away all the same', async () => {
    halfPack();
    const app = openBelieving();
    phone.online = false;
    await pass(60 * MIN);
    expect(resumes()).toBeGreaterThanOrEqual(5);
    expect(asked('deletePack')).toEqual([]);
    phone.online = true;
    await pass(60 * MIN);
    expect(app.ready()).toEqual(['light']);
  });

  it('has the phone look at the signal, and then there is no second try', async () => {
    halfPack();
    openBelieving();
    recheckNetwork.mockImplementation(() => setTimeout(() => { believes = false; netInfo(true); }, 2_000));
    phone.online = false;
    await pass(30 * MIN);
    expect(recheckNetwork).toHaveBeenCalledTimes(1);
    expect(resumes()).toBe(1);
    believes = phone.online = true;
    netInfo(true);
    await pass(10_000);
    expect(phone.complete).toEqual([LIGHT_PACK]);
  });

  it('is not looked for when the SDK says what it was', async () => {
    phone.failLoads.set(LIGHT_PACK, 'Connection timed out');
    openBelieving();
    await pass(30 * MIN);
    expect(recheckNetwork).not.toHaveBeenCalled();
  });

  it('counts as the signal when it was a blink that only the phone saw', async () => {
    phone.badTilePack = 4;
    openBelieving();
    await pass(3_500);
    netInfo(false);
    netInfo(true);
    await pass(10_000);
    expect(said('pack failed')[0]).toContain('"reason":"network"');
  });

  it('counts as the signal with an error whose words nobody knows, too', async () => {
    phone.failLoads.set(LIGHT_PACK, 'Unexpected response');
    openBelieving();
    await pass(500);
    // A request of the app failed, and it says so to nobody.
    believes = false;
    await pass(5_000);
    expect(said('pack failed')[0]).toContain('"reason":"network"');
  });

  it('is not what a full phone is short of, before or after the failure', async () => {
    phone.freePacks = 3;
    openBelieving();
    await pass(1_500);
    signal(false);
    signal(true);
    await pass(10_000);
    signal(false);
    await pass(MIN);
    signal(true);
    await pass(10 * MIN);
    expect(said('pack failed')).toHaveLength(1);
    expect(said('pack failed')[0]).toContain('"reason":"no-space"');
    expect(remembered()[LIGHT_PACK]).toMatchObject({ failure: { reason: 'no-space' } });
    expect(resumes()).toBe(0);
  });

  it('is not to blame for a failure of long before it went', async () => {
    phone.badTilePack = 4;
    openBelieving();
    await pass(20_000);
    expect(said('pack failed')).toHaveLength(1);
    phone.onCall = () => { throw new Error('nothing more until the signal goes'); };
    vi.setSystemTime(Date.now() + 2 * MIN);
    signal(false);
    await pass(MIN);
    expect(remembered()[LIGHT_PACK]).toMatchObject({ failure: { reason: 'incomplete' } });
  });

  it('is tried again at once when the signal is back, however long the wait was', async () => {
    phone.failLoads.set(LIGHT_PACK, 'Connection timed out');
    openBelieving();
    await pass(3 * 60 * MIN);
    signal(false);
    phone.failLoads.clear();
    // Longer than the first wait, and much shorter than the one it was in.
    await pass(MIN + 10_000);
    const before = resumes();
    signal(true);
    await pass(100);
    expect(resumes()).toBe(before + 1);
  });

  it('of a line that comes and goes every few seconds is not a try each time', async () => {
    phone.failLoads.set(LIGHT_PACK, 'Connection timed out');
    openBelieving();
    await pass(2_000);
    for (let i = 0; i < 100; i++) {
      signal(i % 2 === 1);
      await pass(3_000);
    }
    // Five minutes. Never two tries in 25 seconds.
    expect(resumes()).toBeLessThanOrEqual(12);
  });

  it('of a line that falls every minute, all day, is tried at once three times and then waits as before', async () => {
    // Each try fetches 3 MB that the phone loses when the line falls.
    phone.wastedLoads.set(LIGHT_PACK, 'Connection timed out');
    openBelieving();
    for (let i = 0; i < 8 * 40; i++) {
      await pass(MIN);
      signal(false);
      await pass(30_000);
      signal(true);
    }
    // Eight hours. With a try each time it falls there would be 320.
    expect(resumes()).toBeLessThanOrEqual(25);
    phone.wastedLoads.clear();
    await pass(31 * MIN);
    expect(phone.complete).toEqual([LIGHT_PACK]);
  });

  it('is tried at once again after a try that got something further', async () => {
    halfPack();
    openBelieving();
    // Three that gain nothing, one that gains a tile pack, and three more.
    const lasts = [500, 500, 500, 1_500, 500, 500, 500];
    phone.onCall = ({ op }) => { if (op === 'resumePackDownload') setTimeout(() => signal(false), lasts.shift() ?? 500); };
    for (let i = 0; i < 7; i++) {
      await pass(35_000);
      const before = resumes();
      signal(true);
      await pass(100);
      expect(resumes(), `return ${i + 1}`).toBe(before + 1);
    }
  });

  it.each([['right away', 0], ['a moment later', 5_000]])('in the look-up is tried again at once too, when the phone notices %s', async (_when, late) => {
    lookUp.mockImplementationOnce(async () => {
      if (late) setTimeout(() => signal(false), late);
      else signal(false);
      throw new Error('Aborted');
    });
    const app = openBelieving();
    await pass(100);
    expect(said('could not ask for the streets')[0]).toContain(late ? '"reason":"other"' : '"reason":"network"');
    await pass(41_000);
    signal(true);
    await pass(100);
    expect(lookUp).toHaveBeenCalledTimes(2);
    await pass(20_000);
    expect(app.ready()).toEqual(['light']);
    // Its name has the cell, and there is nothing to remember of it.
    expect(Object.keys(remembered())).toEqual([LIGHT_PACK]);
  });

  it('in the look-up is not tried at once for ever either', async () => {
    lookUp.mockImplementation(async () => { signal(false); throw new Error('Aborted'); });
    openBelieving();
    for (let i = 0; i < 60; i++) {
      await pass(MIN);
      signal(true);
    }
    expect(lookUp.mock.calls.length).toBeLessThanOrEqual(15);
  });

  it('in the style of iOS, whose words are in the language of the phone', async () => {
    phone.platform = 'ios';
    phone.failStyles.set(LIGHT_PACK, 'Se agotó el tiempo');
    openBelieving();
    await pass(15_000);
    signal(false);
    await pass(10_000);
    expect(said('the style of a pack failed')[0]).toContain('"reason":"network"');
  });
});

describe.each(['android', 'ios'] as const)('a phone without room, which the SDK calls a canceled load (%s)', (platform) => {
  const resumes = () => asked('resumePackDownload').length;
  /** Three of its seven tile packs, and its style. */
  const halfPack = () => {
    phone.store(LIGHT_PACK, LIGHT, STREETS.ne, STREETS.sw, 3);
    phone.styles.add(LIGHT);
  };
  beforeEach(() => { phone.platform = platform; });

  it('is known at once, and told once', async () => {
    halfPack();
    phone.freePacks = 0;
    open();
    await pass(5_000);
    expect(said('pack failed')).toHaveLength(1);
    expect(said('pack failed')[0]).toContain('"reason":"no-space"');
    expect(said('pack failed')[0]).toContain('"retry_in_s":1800');
    await pass(3 * 60 * MIN);
    expect(tracked.map(({ event, facts }) => [event, facts.reason])).toEqual([['offline_map_failed', 'no-space']]);
  });

  it('keeps the half pack all day, and with room again fetches only what is missing', async () => {
    halfPack();
    phone.freePacks = 0;
    phone.forgetsTiles = true;
    const app = open();
    await pass(24 * 60 * MIN);
    expect(asked('deletePack')).toEqual([]);
    expect(resumes()).toBeGreaterThanOrEqual(4);
    expect(resumes()).toBeLessThanOrEqual(8);
    phone.freePacks = Infinity;
    await pass(7 * 60 * MIN);
    expect(app.ready()).toEqual(['light']);
    expect(asked('createPack')).toEqual([]);
    expect(phone.fetched).toHaveLength(4);
  });

  it('is not what a pack deleted in the middle of its download says of itself', async () => {
    halfPack();
    phone.frozenLoads.add(LIGHT_PACK);
    phone.cancelMs = 1_500;
    const app = open();
    await until(() => asked('createPack').length > 0);
    expect(asked('deletePack')).toEqual([LIGHT_PACK]);
    phone.frozenLoads.clear();
    const failed = said('pack failed').length;
    // The load of the deleted one ends now, with the new one of the same name on its way.
    await pass(30_000);
    expect(said('pack failed')).toHaveLength(failed);
    expect(app.ready()).toEqual(['light']);
  });

  it('is what it is a while after a delete', async () => {
    halfPack();
    phone.failLoads.set(LIGHT_PACK, 'Unexpected response');
    phone.forgetsTiles = true;
    open();
    await until(() => asked('createPack').length > 0);
    phone.failLoads.clear();
    await pass(1_500);
    // The app sleeps for two minutes, and wakes up to a phone that is full.
    vi.setSystemTime(Date.now() + 2 * MIN);
    phone.freePacks = 0;
    await pass(2_000);
    expect(said('"reason":"no-space"')).toHaveLength(1);
  });

  it.each([
    ['of another pack', 'no-space', () => { person.theme = 'dark'; phone.freePacks = 0; }],
    ['with other words', 'network', () => { phone.failLoads.set(LIGHT_PACK, 'Connection reset'); phone.cancelMs = 20_000; }],
    ['after the one it ends with', 'no-space', () => { phone.freePacks = 0; }],
  ])('a delete does not excuse a failure %s', async (_what, reason, happens) => {
    halfPack();
    phone.frozenLoads.add(LIGHT_PACK);
    phone.cancelMs = 500;
    phone.onCall = ({ op }) => {
      if (op !== 'deletePack') return;
      phone.frozenLoads.clear();
      happens();
    };
    open();
    await until(() => asked('createPack').length > 0);
    const failed = said('pack failed').length;
    await pass(5_000);
    expect(said('pack failed')).toHaveLength(failed + 1);
    expect(said('pack failed')[failed]).toContain(`"reason":"${reason}"`);
  });

  it('is told from a download that does not even start, too', async () => {
    halfPack();
    phone.rejectNext.resumePackDownload = 'Load was canceled';
    open();
    await pass(10 * MIN);
    expect(said('pack failed')).toHaveLength(1);
    expect(said('pack failed')[0]).toContain('"reason":"no-space"');
  });
});

describe('time that a download did not have', () => {
  /** The app is closed, or the phone sleeps: nothing runs, and the clock goes on. */
  const closedFor = (ms: number) => { vi.setSystemTime(Date.now() + ms); };

  it('hours without signal do not count against it: no failure, and the half pack is not thrown away', async () => {
    phone.store(LIGHT_PACK, LIGHT, STREETS.ne, STREETS.sw, 2);
    phone.offlineLoads = 'hang';
    phone.fetchMs = 30_000;
    const app = open();
    for (let i = 0; i < 4; i++) {
      await pass(10_000);
      phone.online = false;
      await pass(50 * MIN);
      phone.online = true;
    }
    await pass(10 * MIN);
    expect(app.ready()).toEqual(['light']);
    expect(said('pack failed')).toEqual([]);
    expect(asked('resumePackDownload')).toEqual([LIGHT_PACK]);
    expect(asked('deletePack')).toEqual([]);
    expect(new Set(phone.fetched).size).toBe(phone.fetched.length);
  });

  it('nor does the time the app was closed: opened a minute every hour, it gets there and pays once', async () => {
    phone.store(LIGHT_PACK, LIGHT, STREETS.ne, STREETS.sw, 5);
    phone.fetchMs = 70_000;
    const app = open();
    for (let i = 0; i < 10; i++) {
      await pass(MIN);
      closedFor(59 * MIN);
    }
    await pass(1_000);
    expect(app.ready()).toEqual(['light']);
    expect(asked('resumePackDownload')).toEqual([LIGHT_PACK]);
    expect(asked('deletePack')).toEqual([]);
    expect(phone.fetched).toHaveLength(3);
  });

  it('a clock moved an hour, either way, does not stop a download that is moving', async () => {
    phone.fetchMs = 20_000;
    const app = open();
    await pass(50_000);
    vi.setSystemTime(Date.now() + 60 * MIN);
    await pass(50_000);
    vi.setSystemTime(Date.now() - 60 * MIN);
    await pass(3 * MIN);
    expect(app.ready()).toEqual(['light']);
    expect(said('pack failed')).toEqual([]);
    expect(phone.calls.filter((c) => c.op === 'createPack' || c.op === 'resumePackDownload')).toHaveLength(1);
  });

  it('a clock moved an hour back does not make a failure wait an hour more', async () => {
    phone.failLoads.set(LIGHT_PACK, 'Connection timed out');
    const app = open();
    await pass(5_000);
    expect(said('pack failed')).toHaveLength(1);
    phone.failLoads.clear();
    vi.setSystemTime(Date.now() - 60 * MIN);
    await pass(90_000);
    expect(app.ready()).toEqual(['light']);
  });

  it('nor does it hide an end that the SDK does not tell', async () => {
    phone.store(LIGHT_PACK, LIGHT, STREETS.ne, STREETS.sw);
    phone.styles.add(DARK);
    phone.online = false;
    const app = open();
    await pass(MIN);
    phone.online = true;
    person.theme = 'dark';
    vi.setSystemTime(Date.now() - 60 * MIN);
    await pass(3 * MIN);
    expect(app.ready().sort()).toEqual(['dark', 'light']);
  });
});

describe('a download that never ends well', () => {
  const tries = () => phone.calls.filter((c) => c.op === 'createPack' || c.op === 'resumePackDownload').length;

  it('because of one tile pack: a few tries a day, and the others are not paid for again', async () => {
    phone.badTilePack = 4;
    phone.forgetsTiles = true;
    open();
    await pass(24 * 60 * MIN);
    // The style, and the six tile packs that are not the bad one. Starting over would not bring that one either.
    expect(phone.fetched).toHaveLength(7);
    expect(asked('deletePack')).toEqual([]);
    expect(said('pack failed')[0]).toContain('"reason":"incomplete"');
    expect(tries()).toBeLessThanOrEqual(13);
  });

  it('because of the SDK, which says something nobody understands: it is started over once, not every hour', async () => {
    phone.store(LIGHT_PACK, LIGHT, STREETS.ne, STREETS.sw, 3);
    phone.failLoads.set(LIGHT_PACK, 'Unexpected response');
    open();
    await pass(24 * 60 * MIN);
    expect(asked('createPack')).toHaveLength(1);
    expect(asked('deletePack')).toHaveLength(1);
    // Starting over is not getting further: the waits go on growing.
    expect(tries()).toBeLessThanOrEqual(13);
  });

  it('because the phone is full: a few tries a day', async () => {
    phone.wastedLoads.set(LIGHT_PACK, 'Load was canceled');
    open();
    await pass(24 * 60 * MIN);
    expect(tries()).toBeGreaterThanOrEqual(4);
    expect(tries()).toBeLessThanOrEqual(8);
  });

  it.each([
    ['a full phone', 'Load was canceled', 2],
    ['an answer nobody understands', 'Unexpected response', 8],
  ])('%s: opening the app again is not a reason to try again', async (_what, message, most) => {
    phone.wastedLoads.set(LIGHT_PACK, message);
    for (let i = 0; i < 20; i++) {
      const app = open();
      await pass(2 * MIN);
      app.kill();
    }
    expect(tries()).toBeLessThanOrEqual(most);
    // There is room again: it is not forgotten either.
    phone.wastedLoads.clear();
    const app = open();
    await pass(6 * 60 * MIN);
    expect(app.ready()).toEqual(['light']);
    expect(remembered()[LIGHT_PACK]).toEqual({ lastUsedAt: expect.any(Number), styleURL: LIGHT });
  });

  it('after a day it starts from zero', async () => {
    phone.wastedLoads.set(LIGHT_PACK, 'Load was canceled');
    const first = open();
    await pass(12 * 60 * MIN);
    first.kill();
    vi.setSystemTime(Date.now() + 25 * 60 * MIN);
    vi.mocked(console.warn).mockClear();
    open();
    await pass(MIN);
    expect(said('pack failed')).toHaveLength(1);
    expect(said('pack failed')[0]).toContain('"attempt":1');
  });

  it('because of the signal: opening the app again is, and that wait is not kept', async () => {
    phone.failLoads.set(LIGHT_PACK, 'Connection timed out');
    const first = open();
    await pass(20 * MIN);
    first.kill();
    phone.failLoads.clear();
    const second = open();
    await pass(15_000);
    expect(second.ready()).toEqual(['light']);
  });
});

describe('something that never answers', () => {
  const never = () => new Promise<never>(() => {});

  it('the token: the SDK is asked nothing before it is there', async () => {
    phone.tokenMs = 5_000;
    const app = open();
    await pass(4_900);
    expect(phone.calls).toEqual([]);
    await pass(20_000);
    expect(app.ready()).toEqual(['light']);
  });

  it('the token again: it is set once more later, and the SDK is left alone meanwhile', async () => {
    const sdkReady = vi.fn(() => phone.setAccessToken()).mockReturnValueOnce(never());
    const app = open({ sdkReady });
    await pass(80_000);
    expect(phone.calls).toEqual([]);
    expect(said('could not read the packs')[0]).toContain('"reason":"stalled"');
    await pass(MIN);
    expect(app.ready()).toEqual(['light']);
  });

  it('the server: it is asked again', async () => {
    lookUp.mockReturnValueOnce(never());
    const app = open();
    await pass(50_000);
    expect(lookUp).toHaveBeenCalledTimes(1);
    await pass(2 * MIN);
    expect(lookUp).toHaveBeenCalledTimes(2);
    expect(app.ready()).toEqual(['light']);
  });

  it('the storage: the position is read again, and the packs do without the rest', async () => {
    const readPosition = vi.fn(async () => person.at).mockReturnValueOnce(never());
    const app = open({ readPosition, storage: { getItem: never, setItem: never } });
    await pass(20 * MIN);
    expect(app.ready()).toEqual(['light']);
  });
});

describe('the style, which the counts of a pack do not include', () => {
  // The other theme of the same cell: its tiles are already here, so the SDK says 7 of 7 from the start.
  beforeEach(() => {
    phone.store(LIGHT_PACK, LIGHT, STREETS.ne, STREETS.sw);
    person.theme = 'dark';
  });

  it('that fails to arrive leaves the pack unfinished, also after the phone is read again and after a restart', async () => {
    phone.failLoads.set(DARK_PACK, 'Connection timed out');
    phone.rejectNext.resumePackDownload = 'Unknown offline pack';
    const first = open();
    await pass(5 * MIN);
    expect(asked('getPacks').length).toBeGreaterThan(1);
    expect(first.ready()).toEqual(['light']);
    first.kill();
    phone.online = false;
    const second = open();
    await pass(5 * MIN);
    expect(second.ready()).toEqual(['light']);
    phone.online = true;
    phone.failLoads.clear();
    await pass(MIN);
    expect(second.ready().sort()).toEqual(['dark', 'light']);
  });

  it.each(['before the SDK has answered', 'before the style has settled'])('is not taken as arrived when the app is killed %s', async (when) => {
    if (when.startsWith('before the SDK')) phone.lateNext.createPack = 5_000;
    const first = open();
    await pass(when.startsWith('before the SDK') ? 2_500 : MIN);
    expect(asked('createPack')).toEqual([DARK_PACK]);
    first.kill();
    phone.online = false;
    const second = open();
    await pass(MIN);
    expect(second.ready()).toEqual(['light']);
    // All its tiles are here, so it is better than nothing.
    expect(second.unsure()).toEqual(['dark']);
  });

  it('that waits for the signal is not taken as arrived because everything is quiet', async () => {
    phone.offlineLoads = 'hang';
    phone.fetchMs = 68_000;
    const app = open();
    // Half of the quiet minute has passed when the signal goes. It has to start over when it is back.
    await pass(46_000);
    phone.online = false;
    await pass(27 * 68_000 + 1_000 - 46_000);
    expect(app.ready()).toEqual(['light']);
    phone.online = true;
    await pass(54_000);
    expect(phone.isComplete(DARK_PACK)).toBe(false);
    expect(app.ready()).toEqual(['light']);
    await pass(3 * MIN);
    expect(phone.isComplete(DARK_PACK)).toBe(true);
    expect(app.ready().sort()).toEqual(['dark', 'light']);
  });
});

describe('Android, where the last tile pack says complete with the style still on its way', () => {
  it('a style that fails then is noticed, and loaded again', async () => {
    phone.styleLast = true;
    const app = open();
    await pass(7_500);
    expect(phone.tilePacks.size).toBe(7);
    phone.failLoads.set(LIGHT_PACK, 'Connection reset');
    await pass(1_000);
    expect(phone.complete).toEqual([]);
    expect(app.ready()).toEqual([]);
    expect(said('the style of a pack failed')).toHaveLength(1);
    phone.failLoads.clear();
    await pass(2 * MIN);
    expect(phone.complete).toEqual([LIGHT_PACK]);
    expect(app.ready()).toEqual(['light']);
  });
});

describe('iOS, where the style is loaded apart', () => {
  beforeEach(() => { phone.platform = 'ios'; });

  it('a style that fails after the tiles are done is noticed and loaded again', async () => {
    phone.failStyles.set(LIGHT_PACK, 'The request timed out.');
    const app = open();
    await pass(15_000);
    expect(app.ready()).toEqual(['light']); // the SDK says complete, and the library stopped listening
    await pass(10_000);
    expect(app.ready()).toEqual([]);
    expect(said('the style of a pack failed')).toHaveLength(1);
    phone.failStyles.clear();
    await pass(5 * MIN);
    expect(phone.complete).toEqual([LIGHT_PACK]);
    expect(app.ready()).toEqual(['light']);
  });

  it('a style that does not fit on the phone is told as that', async () => {
    phone.failStyles.set(LIGHT_PACK, 'Load was canceled');
    const app = open();
    await pass(30_000);
    expect(app.ready()).toEqual([]);
    expect(said('the style of a pack failed')).toHaveLength(1);
    expect(said('the style of a pack failed')[0]).toContain('"reason":"no-space"');
    expect(asked('resumePackDownload')).toEqual([]);
  });

  it('a style that never arrives is tried a few times a day, not every minute', async () => {
    phone.failStyles.set(LIGHT_PACK, 'Unexpected response');
    phone.tellsAll = true;
    const app = open();
    await pass(24 * 60 * MIN);
    expect(asked('resumePackDownload').length).toBeLessThanOrEqual(14);
    expect(app.ready()).toEqual([]);
  });

  it('a kill before the style arrives is not taken as a whole pack the next time', async () => {
    const first = open();
    await pass(15_000);
    first.kill();
    expect(phone.complete).toEqual([]);
    const second = open();
    await pass(1_000);
    expect(second.ready()).toEqual([]);
    expect(asked('resumePackDownload')).toEqual([LIGHT_PACK]);
    await pass(5 * MIN);
    expect(phone.complete).toEqual([LIGHT_PACK]);
    expect(remembered()[LIGHT_PACK]).not.toHaveProperty('unfinished');
  });
});

describe.each(['android', 'ios'] as const)('a good pack, until the new one is known to be whole with its style (%s)', (platform) => {
  // The tiles of the new one are done at 140 s, and its style takes long after that.
  beforeEach(() => {
    phone.platform = platform;
    phone.styleLast = true;
    phone.fetchMs = 20_000;
    phone.styleMs = 400_000;
    phone.store(CELL, NIGHT, STREETS.ne, STREETS.sw);
    person.theme = 'dark';
  });
  const tilesAlone = () => phone.hasTiles(DARK_PACK) && !phone.isComplete(DARK_PACK);

  it('stays while the style takes more than two minutes', async () => {
    const app = open();
    await pass(6 * MIN);
    expect(tilesAlone()).toBe(true);
    expect(app.ready()).toEqual(['dark']); // all the SDK has to say
    expect(phone.complete).toEqual([CELL]);
    await pass(60 * MIN);
    expect(phone.complete).toEqual([CELL, DARK_PACK]);
    expect(asked('deletePack')).toEqual([]);
  });

  it('stays through a cut of the signal and two restarts, and the new one is finished without paying its tiles again', async () => {
    const first = open();
    await pass(3 * MIN);
    phone.online = false;
    await pass(10 * MIN);
    phone.online = true;
    await pass(5 * MIN);
    expect(tilesAlone()).toBe(true);
    const paid = phone.fetched.length;
    first.kill();
    vi.setSystemTime(Date.now() + 60 * MIN);
    const second = open();
    await pass(5 * MIN);
    expect(tilesAlone()).toBe(true);
    expect(phone.complete).toEqual([CELL]);
    second.kill();
    vi.setSystemTime(Date.now() + 2 * 60 * MIN);
    open();
    await pass(10 * MIN);
    expect(phone.complete).toEqual([CELL, DARK_PACK]);
    expect(phone.fetched.slice(paid)).toEqual([DARK]);
    expect(asked('deletePack')).toEqual([]);
  });

  it('stays if the style never arrives and nobody says so, and the SDK is asked for it once a day in the end', async () => {
    phone.styleMs = Infinity;
    const triesOf = async (days: number) => {
      const before = asked('resumePackDownload').length;
      for (let opening = 0; opening < 4 * days; opening++) {
        const app = open();
        await pass(10 * MIN);
        app.kill();
        vi.setSystemTime(Date.now() + (5 * 60 + 50) * MIN);
      }
      return asked('resumePackDownload').length - before;
    };
    expect(await triesOf(3)).toBeLessThanOrEqual(7);
    expect(await triesOf(10)).toBeGreaterThanOrEqual(8);
    expect(await triesOf(10)).toBeLessThanOrEqual(11);
    expect(phone.complete).toEqual([CELL]);
    expect(asked('deletePack')).toEqual([]);
    expect(asked('createPack')).toEqual([DARK_PACK]);
  });

  it('goes when a map has drawn the new one without signal, in this cell and in every other one', async () => {
    const santiago = REGIONS['cell_166_-632']!;
    phone.store('cell_166_-632', NIGHT, santiago.ne, santiago.sw);
    const first = open();
    await pass(30 * MIN);
    expect(phone.complete).toEqual([CELL, 'cell_166_-632', DARK_PACK]);
    first.sync.drewWithoutSignal('dark', true);
    await pass(1_000);
    expect(asked('deletePack')).toEqual([CELL]);
    first.kill();
    // It is remembered, and the style is one for all the cells.
    person.at = SANTIAGO;
    const second = open();
    await pass(30 * MIN);
    expect(asked('deletePack')).toEqual([CELL, 'cell_166_-632']);
    expect(phone.complete).toEqual([DARK_PACK, offlinePackName('cell_166_-632', DARK)]);
    second.kill();
    const calls = phone.calls.length;
    vi.setSystemTime(Date.now() + 3 * 24 * 60 * MIN);
    open();
    await pass(10 * MIN);
    expect(phone.calls.slice(calls).map((c) => c.op).filter((op) => op !== 'getPacks' && op !== 'getPackStatus')).toEqual([]);
  });

  it('does not go for a style seen in an earlier revision of the maps', async () => {
    disk.set('@tricigo/offline-style-drawn:dark', '0');
    open();
    await pass(30 * MIN);
    expect(asked('deletePack')).toEqual([]);
  });

  it('stays when a map could not draw the new one, which is asked for as soon as there is signal', async () => {
    phone.styleMs = Infinity;
    const app = open();
    await pass(6 * MIN);
    phone.online = false;
    await pass(MIN);
    app.sync.drewWithoutSignal('dark', false);
    expect(app.ready()).toEqual([]);
    expect(app.unsure()).toEqual(['dark']);
    await pass(MIN);
    expect(asked('resumePackDownload')).toEqual([]);
    phone.styleMs = 1_000;
    phone.online = true;
    await pass(5 * MIN);
    expect(asked('resumePackDownload')).toEqual([DARK_PACK]);
    expect(app.ready()).toEqual(['dark']);
    expect(phone.complete).toEqual([CELL, DARK_PACK]);
    expect(asked('deletePack')).toEqual([]);
  });

  it('is not given up for a style that was seen drawn and later was not there', async () => {
    disk.set('@tricigo/offline-style-drawn:dark', '1');
    const first = open();
    await pass(1_000);
    first.sync.drewWithoutSignal('dark', false);
    await pass(30 * MIN);
    first.kill();
    open();
    await pass(30 * MIN);
    expect(asked('deletePack')).toEqual([]);
  });
});

describe('going over a whole pack', () => {
  const tries = () => asked('resumePackDownload').length;
  beforeEach(() => {
    phone.store(LIGHT_PACK, LIGHT, STREETS.ne, STREETS.sw);
  });

  it('is not one more pack in the numbers', async () => {
    open();
    await pass(10 * MIN);
    expect(tries()).toBe(1);
    expect(said('pack gone over')).toHaveLength(1);
    expect(tracked).toEqual([]);
  });

  it('happens too after a day in which the clock of the phone was ahead', async () => {
    disk.set('@tricigo/offline-pack-meta', JSON.stringify({ [LIGHT_PACK]: { lastUsedAt: 1, goneOver: { times: 9, at: Date.now() + 300 * 24 * 60 * MIN } } }));
    open();
    await pass(10 * MIN);
    expect(tries()).toBe(1);
  });

  it('that never ends well waits longer each time, and the pack is not thrown away', async () => {
    phone.styles.clear();
    phone.failLoads.set(LIGHT_PACK, 'Unexpected response');
    const first = open();
    await pass(24 * 60 * MIN);
    expect(tries()).toBeLessThanOrEqual(13);
    // Nor when a map has said that the style is missing.
    first.sync.drewWithoutSignal('light', false);
    await pass(24 * 60 * MIN);
    expect(asked('deletePack')).toEqual([]);
  });
});

describe('packs of earlier builds', () => {
  it('a light one is kept as it is by a rider in light', async () => {
    phone.store(CELL, LIGHT, STREETS.ne, STREETS.sw);
    const app = open();
    await pass(10 * MIN);
    expect(app.ready()).toEqual(['light']);
    expect(phone.fetched).toEqual([]);
    expect(asked('createPack')).toEqual([]);
    expect(asked('deletePack')).toEqual([]);
  });

  it('a delete that Android answers and does not do is noticed, said once and not repeated', async () => {
    phone.store(CELL, NIGHT, STREETS.ne, STREETS.sw);
    phone.undeletable.add(CELL);
    open().sync.drewWithoutSignal('light', true);
    await pass(30 * MIN);
    expect(asked('deletePack')).toEqual([CELL]);
    expect(said('did not delete')).toHaveLength(1);
  });
});

describe('the limit of the phone', () => {
  // Whole cells in a row, 12 or so tile packs each.
  const full = (n: number): { key: string; bounds: RegionBounds } => ({
    key: `cell_185_${-700 + 3 * n}`,
    bounds: { sw: [(-700 + 3 * n) * 0.12, 185 * 0.12], ne: [(-699 + 3 * n) * 0.12, 186 * 0.12] },
  });

  it('makes room after the new pack is whole, oldest first, and never below what is needed', async () => {
    const memory: Record<string, unknown> = {};
    for (let n = 0; n < 40; n++) {
      const { key, bounds } = full(n);
      phone.store(offlinePackName(key, LIGHT), LIGHT, bounds.ne, bounds.sw);
      memory[offlinePackName(key, LIGHT)] = { lastUsedAt: 1_000 + ((n * 7) % 40) };
    }
    // From a day when the phone's clock was a year ahead: that date says nothing, and must not keep a pack forever.
    const ahead = offlinePackName(full(3).key, LIGHT);
    memory[ahead] = { lastUsedAt: Date.now() + 365 * 24 * 60 * MIN };
    disk.set('@tricigo/offline-pack-meta', JSON.stringify(memory));
    const used = () => new Set([...phone.regions.values()].flatMap((r) => r.needs)).size;
    expect(used()).toBeGreaterThan(OFFLINE_TILE_PACK_BUDGET);

    let wholeAtFirstDelete: boolean | null = null;
    phone.onCall = ({ op }) => { if (op === 'deletePack') wholeAtFirstDelete ??= phone.isComplete(LIGHT_PACK); };
    open();
    await pass(5 * MIN);
    expect(wholeAtFirstDelete).toBe(true);
    expect(used()).toBeLessThanOrEqual(OFFLINE_TILE_PACK_BUDGET);
    const order = asked('deletePack') as string[];
    expect(order.length).toBeGreaterThan(0);
    expect(order[0]).toBe(ahead);
    memory[ahead] = { lastUsedAt: 0 };
    const byAge = Object.keys(memory).sort((a, b) => (memory[a] as { lastUsedAt: number }).lastUsedAt - (memory[b] as { lastUsedAt: number }).lastUsedAt);
    expect(order).toEqual(byAge.slice(0, order.length));
    // One less would have been over: it stops as soon as it fits.
    const last = order.at(-1)!;
    const back = full(Array.from({ length: 40 }, (_, n) => n).find((n) => offlinePackName(full(n).key, LIGHT) === last)!);
    phone.store(last, LIGHT, back.bounds.ne, back.bounds.sw);
    expect(used()).toBeGreaterThan(OFFLINE_TILE_PACK_BUDGET);
  });
});

describe('the app root goes away', () => {
  it.each([0, 500, 2_500, 9_500])('nothing starts after %i ms, and coming back goes on', async (ms) => {
    const app = open();
    await pass(ms);
    app.close();
    const calls = phone.calls.length;
    person.theme = 'dark';
    await pass(10 * MIN);
    expect(phone.calls.slice(calls).filter((c) => c.op !== 'getPackStatus' && c.op !== 'getPacks')).toEqual([]);
    app.sync.start(POLL);
    await pass(5 * MIN);
    expect(app.ready()).toContain('dark');
  });

  it('while the position is being read: nothing is started with it', async () => {
    const readPosition = vi.fn(async () => person.at);
    const app = open({ readPosition });
    await pass(MIN);
    let arrives!: () => void;
    readPosition.mockReturnValueOnce(new Promise((resolve) => { arrives = () => resolve(person.at); }));
    person.theme = 'dark';
    await pass(POLL);
    app.close();
    const calls = phone.calls.length;
    arrives();
    await pass(MIN);
    expect(phone.calls).toHaveLength(calls);
  });
});

describe('what the maps read', () => {
  it('is there before any network, so a map without signal knows its theme', async () => {
    phone.store(DARK_PACK, DARK, STREETS.ne, STREETS.sw);
    phone.online = false;
    const app = open();
    await pass(100);
    expect(app.sync.getSnapshot()).toEqual({ cellKey: CELL, ready: [{ theme: 'dark', cellKey: CELL }] });
  });

  it('keeps the same object while nothing changes, and does not blink when the phone is read again', async () => {
    phone.store(DARK_PACK, DARK, STREETS.ne, STREETS.sw);
    person.at = SANTIAGO;
    const app = open();
    await pass(100);
    const before = app.sync.getSnapshot();
    const changes: unknown[] = [];
    app.sync.subscribe(() => changes.push(app.sync.getSnapshot()));
    phone.failLoads.set(offlinePackName('cell_166_-632', LIGHT), 'Connection timed out');
    phone.rejectNext.resumePackDownload = 'Unknown offline pack';
    await pass(5 * MIN);
    expect(asked('getPacks').length).toBeGreaterThan(1);
    expect(changes).toEqual([]);
    expect(app.sync.getSnapshot()).toBe(before);
  });
});

describe('the logs', () => {
  const URL_WITH_TOKEN = 'Failed to load https://api.mapbox.com/v4/streets/12/1108/1783.pbf?access_token=pk.secret';
  const everything = async () => {
    phone.store(CELL, NIGHT, STREETS.ne, STREETS.sw);
    phone.undeletable.add(CELL);
    phone.failLoads.set(LIGHT_PACK, URL_WITH_TOKEN);
    lookUp.mockRejectedValueOnce(new Error(`no answer for ${HAVANA.lat},${HAVANA.lng}`));
    open();
    await pass(20 * MIN);
    phone.failLoads.clear();
    await pass(60 * MIN);
    expect(said('pack failed').length).toBeGreaterThan(1);
    expect(said('pack ready')).toHaveLength(1);
    expect(said('could not ask for the streets')).toHaveLength(1);
  };

  it('of a release build never say where the person is, nor what the SDK wrote', async () => {
    await everything();
    for (const line of [...logs(), ...tracked.map((t) => JSON.stringify(t))]) {
      expect(line).not.toMatch(/cell_|192|687|23\.1|82\.3|mapbox\.com|pk\.|access_token/);
    }
  });

  it('of the library neither: on iPhone it writes the name of a pack, which is its cell, and the text of the SDK', () => {
    let taken: (log: { message: string }) => boolean = () => false;
    keepOfflineLogsPrivate({ setLogCallback: (callback) => { taken = callback; } });
    expect(taken({ message: `Unable to fetch region for ${LIGHT_PACK}` })).toBe(true);
    expect(taken({ message: `RNMBXOfflineModule: startLoading: error loading tile region: ${URL_WITH_TOKEN}` })).toBe(true);
    // The rest of the map keeps saying what it says.
    expect(taken({ message: 'Failed to load tile 12/1108/1783' })).toBe(false);
    vi.stubGlobal('__DEV__', true);
    expect(taken({ message: `Unable to fetch region for ${LIGHT_PACK}` })).toBe(false);
    expect(() => keepOfflineLogsPrivate(undefined)).not.toThrow();
    // It runs while the files of the maps load: a library without it must not take them down.
    expect(() => keepOfflineLogsPrivate({})).not.toThrow();
  });

  it('of a development build do', async () => {
    vi.stubGlobal('__DEV__', true);
    await everything();
    expect(logs().some((line) => line.includes(CELL))).toBe(true);
    expect(logs().some((line) => line.includes(URL_WITH_TOKEN))).toBe(true);
  });
});
