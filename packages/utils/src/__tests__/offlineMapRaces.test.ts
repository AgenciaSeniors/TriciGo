// The theme, the signal, the cell, the app root, the server's answer and the
// SDK's failure, in every order and at every pace. Whatever the order, the same
// things must never happen, and once everything is quiet the pack has to be there.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOfflineMapSync, type OfflineMapSdk } from '../offlineMapSync';
import { gridCellKey, offlinePackName, STAY_BEFORE_DOWNLOAD_MS, type LatLng, type RegionBounds } from '../offlineRegion';
import { mapStyleFor, type MapThemeName } from '../mapBrand';
import { MAP_STYLE_LIGHT as LIGHT, MAP_STYLE_NAV_NIGHT as NIGHT } from '../mapStyles';
import { FakePhone, loadOfflineManager, restartManager, usePhone } from '../../../../tools/vitest/fake-mapbox-offline';

vi.mock('react-native', async () => (await import('../../../../tools/vitest/fake-mapbox-offline')).fakeReactNative());

const HAVANA: LatLng = { lat: 23.1357, lng: -82.3666 };
const SANTIAGO: LatLng = { lat: 20.0217, lng: -75.8294 };
const REGIONS: Record<string, RegionBounds> = {
  'cell_192_-687': { sw: [-82.44, 23.04001], ne: [-82.32, 23.15983] },
  'cell_166_-632': { sw: [-75.83998, 19.98412], ne: [-75.72062, 20.03999] },
};

// They take a second or two here. CI runs the suites of every package at once, and is several times slower.
vi.setConfig({ testTimeout: 60_000 });

let manager: OfflineMapSdk;
beforeAll(async () => {
  manager = await loadOfflineManager<OfflineMapSdk>();
  vi.stubGlobal('__DEV__', false);
  for (const level of ['log', 'warn', 'debug'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 12) });
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** A phone with an app on it, and the rules that hold at every call the app makes. */
class World {
  readonly phone = usePhone(new FakePhone());
  readonly disk = new Map<string, string>();
  readonly broken: string[] = [];
  private place = HAVANA;
  private arrivedAt = performance.now();
  /** How long the person has really been in each cell. The clock of the phone does not count here. */
  private readonly been = new Map<string, number>();
  theme: MapThemeName = 'light';
  mounted = false;
  private stop = () => {};
  private pending: (() => void)[] = [];
  /** A style was slow or got lost with nobody to say so. Then only opening the app again, or a map without signal, puts it right. */
  lateStyles = false;
  /** Themes that a map drew without signal, on this phone. */
  readonly seen = new Set<MapThemeName>();
  /** The server answers at once, or when the test says so. */
  slowServer = false;
  private sync = this.build();

  /** `lives`: the person has been in both cells for a while when it starts. */
  constructor({ lives = true } = {}) {
    if (lives) {
      const until = Date.now();
      const stays = Object.keys(REGIONS).map((cellKey) => ({ cellKey, stayedMs: STAY_BEFORE_DOWNLOAD_MS, until }));
      this.disk.set('@tricigo/offline-stays', JSON.stringify(stays));
      stays.forEach(({ cellKey, stayedMs }) => this.been.set(cellKey, stayedMs));
    }
    this.phone.onCall = (call) => {
      const { op, name = '' } = call;
      if (op === 'getPacks' || op === 'getPackStatus') return;
      const rule = (holds: boolean, what: string) => { if (!holds) this.broken.push(`${op} ${name}: ${what}`); };
      rule(this.mounted, 'after the app root was gone');
      if (op === 'deletePack') {
        // The one thing that cannot be undone without signal.
        const here = offlinePackName(this.cell, mapStyleFor(this.theme));
        rule(!this.phone.isComplete(name) || (name.startsWith(this.cell) && this.phone.isComplete(here)), 'a good pack without its replacement');
        rule(!this.phone.isComplete(name) || this.seen.has(this.theme), 'a good pack for one that no map has drawn');
        return;
      }
      rule(this.phone.online, 'without signal');
      // The tiles, which are what weighs: a style can still be on its way.
      const busy = this.phone.fetchingTiles.filter((other) => other !== name);
      rule(busy.length === 0, 'with another download in progress');
      if (op === 'createPack') {
        rule(call.styleURL === mapStyleFor(this.theme), 'in a theme that is not the active one');
        rule(name.startsWith(this.cell), 'for a cell the person is not in');
        rule((this.been.get(this.cell) ?? 0) + performance.now() - this.arrivedAt >= STAY_BEFORE_DOWNLOAD_MS, 'for a cell the person has just come into');
      }
    };
  }

  get at(): LatLng {
    return this.place;
  }
  set at(place: LatLng) {
    this.been.set(this.cell, (this.been.get(this.cell) ?? 0) + performance.now() - this.arrivedAt);
    this.arrivedAt = performance.now();
    this.place = place;
  }
  get cell(): string {
    return gridCellKey(this.at.lat, this.at.lng);
  }
  private build() {
    return createOfflineMapSync({
      sdk: manager,
      sdkReady: () => this.phone.setAccessToken(),
      storage: { getItem: async (key) => this.disk.get(key) ?? null, setItem: async (key, value) => void this.disk.set(key, value) },
      readPosition: async () => this.at,
      styleURL: () => mapStyleFor(this.theme),
      isOnline: () => this.phone.online,
      watchNetwork: () => () => {},
      recheckNetwork: () => {},
      lookUpRegion: (point) => {
        if (!this.phone.online || !this.mounted) this.broken.push('look-up without signal or after unmount');
        const cellKey = gridCellKey(point.lat, point.lng);
        const answer = { cellKey, ...REGIONS[cellKey]! };
        return this.slowServer ? new Promise((resolve) => this.pending.push(() => resolve(answer))) : Promise.resolve(answer);
      },
    });
  }
  mount(): void {
    if (this.mounted) return;
    this.mounted = true;
    this.stop = this.sync.start(30_000);
  }
  unmount(): void {
    if (!this.mounted) return;
    this.mounted = false;
    this.stop();
  }
  /** The system kills the app and the person opens it again. */
  restart(): void {
    this.unmount();
    this.phone.killApp();
    restartManager(manager);
    this.pending = [];
    this.sync = this.build();
    this.mount();
  }
  /** A map is opened without signal, in the theme of now. It finds its style on the phone or it does not. */
  openMap(): void {
    if (this.phone.online || !this.sync.getSnapshot().ready.some((p) => p.theme === this.theme)) return;
    const drew = this.phone.styles.has(mapStyleFor(this.theme));
    if (drew) this.seen.add(this.theme);
    this.sync.drewWithoutSignal(this.theme, drew);
  }
  serverAnswers(): void {
    this.pending.splice(0).forEach((answer) => answer());
  }
  serverForgets(): void {
    this.pending = [];
  }

  /** Everything calms down: signal, app open, nothing failing. Then the pack of here and now has to be there. */
  async settle(): Promise<void> {
    this.phone.online = true;
    this.phone.failLoads.clear();
    this.phone.failStyles.clear();
    this.phone.freePacks = Infinity;
    this.phone.styleMs = null;
    this.phone.rejectNext = {};
    this.slowServer = false;
    this.serverAnswers();
    this.mount();
    const wanted = offlinePackName(this.cell, mapStyleFor(this.theme));
    const drawable = () => this.sync.getSnapshot().ready.some((p) => !p.unsure && p.theme === this.theme && p.cellKey === this.cell);
    // The longest wait after a failure is six hours.
    for (let minutes = 0; minutes < 380 && !(this.phone.isComplete(wanted) && drawable()); minutes++) await pass(60_000);
    for (let day = 0; this.lateStyles && day < 3 && !(this.phone.isComplete(wanted) && drawable()); day++) {
      vi.setSystemTime(Date.now() + 24 * 3_600_000);
      this.restart();
      await pass(10 * 60_000);
    }
    if (!this.phone.isComplete(wanted)) this.broken.push(`${wanted} never arrived`);
    if (!drawable()) this.broken.push(`the maps never heard of ${wanted}`);
    if (this.phone.crash) this.broken.push(this.phone.crash);
    // Time for a style to fail, and then nothing can be called ready that the phone cannot draw.
    await pass(5 * 60_000);
    if (this.lateStyles) return;
    for (const { theme, cellKey, unsure } of this.sync.getSnapshot().ready) {
      if (unsure) continue;
      const whole = this.phone.complete.some((name) => name.startsWith(cellKey!) && this.phone.regions.get(name)!.styleURI === mapStyleFor(theme));
      if (!whole) this.broken.push(`${theme} in ${cellKey} is called ready and is not`);
    }
  }
}

const EVENTS: Record<string, (w: World) => void> = {
  'the theme changes': (w) => { w.theme = w.theme === 'dark' ? 'light' : 'dark'; },
  'the signal changes': (w) => { w.phone.online = !w.phone.online; },
  'the person is in another cell': (w) => { w.at = w.at === HAVANA ? SANTIAGO : HAVANA; },
  'the app root goes and comes': (w) => { if (w.mounted) w.unmount(); else w.mount(); },
  'the server answers': (w) => w.serverAnswers(),
  'the download fails': (w) => { for (const name of w.phone.regions.keys()) w.phone.failLoads.set(name, 'Connection reset'); },
};

function* orders<T>(items: T[]): Generator<T[]> {
  if (items.length <= 1) return void (yield items);
  for (const [i, first] of items.entries()) {
    for (const rest of orders([...items.slice(0, i), ...items.slice(i + 1)])) yield [first, ...rest];
  }
}

describe('six things that can happen, in their 720 orders', () => {
  it.each([
    ['in the same instant', null],
    ['a second and a half apart, in the middle of the downloads', 1_500],
    ['one per poll', 31_000],
  ])('%s', async (_pace, gap) => {
    const broken: string[] = [];
    let runs = 0;
    for (const order of orders(Object.keys(EVENTS))) {
      vi.setSystemTime(Date.UTC(2026, 11, 23, 12));
      restartManager(manager);
      const world = new World();
      // Two packs the app will want to delete one day, both good: the driver's of before, and a revision ago.
      const havana = REGIONS['cell_192_-687']!;
      world.phone.store('cell_192_-687', NIGHT, havana.ne, havana.sw);
      world.phone.store('cell_192_-687_light-v11_r0', LIGHT, havana.ne, havana.sw);
      world.phone.tilePacks.clear();
      for (const region of world.phone.regions.values()) region.needs.forEach((p) => world.phone.tilePacks.add(p));
      world.slowServer = true;
      world.mount();
      await pass(100);
      for (const event of order) {
        EVENTS[event]!(world);
        if (gap !== null) await pass(gap);
      }
      await world.settle();
      world.unmount();
      vi.clearAllTimers();
      if (world.broken.length) broken.push(`${order.join(' → ')}: ${[...new Set(world.broken)].join('; ')}`);
      runs++;
    }
    expect(runs).toBe(720);
    expect(broken.slice(0, 5)).toEqual([]);
  });
});

describe('long days', () => {
  const MORE: Record<string, (w: World) => void> = {
    ...EVENTS,
    'the system kills the app': (w) => w.restart(),
    'the SDK refuses to create': (w) => { w.phone.rejectNext.createPack = 'Something went wrong'; },
    'the SDK cannot list the packs': (w) => { w.phone.rejectNext.getPacks = 'Database is locked'; },
    'the phone fills up': (w) => { w.phone.freePacks = 1; },
    'there is room again': (w) => { w.phone.freePacks = Infinity; },
    'the style fails': (w) => { for (const name of w.phone.regions.keys()) w.phone.failStyles.set(name, 'The request timed out'); },
    'nothing fails any more': (w) => { w.phone.failLoads.clear(); w.phone.failStyles.clear(); },
    'the server gets slow': (w) => { w.slowServer = true; },
    'the server is fast': (w) => { w.slowServer = false; w.serverAnswers(); },
    'the server never answers what it was asked': (w) => w.serverForgets(),
    'the token will take long the next time': (w) => { w.phone.tokenMs = 3_000; },
    'a map is opened without signal': (w) => { if (!w.phone.online) w.openMap(); },
    'the clock is moved an hour ahead': () => { vi.setSystemTime(Date.now() + 3_600_000); },
    'the clock is moved an hour back': () => { vi.setSystemTime(Date.now() - 3_600_000); },
  };
  const LATE_STYLES: Record<string, (w: World) => void> = {
    'the styles get slow': (w) => { w.phone.styleMs = 400_000; w.lateStyles = true; },
    'the styles get lost on the way': (w) => { w.phone.styleMs = Infinity; w.lateStyles = true; },
    'the styles are fast': (w) => { w.phone.styleMs = null; },
  };
  /** The same days on every run: a failure can be repeated. */
  const dice = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };

  it.each(['android', 'ios'] as const)('200 of them on %s, 40 things each', async (platform) => {
    const broken: string[] = [];
    for (let day = 1; day <= 200; day++) {
      vi.setSystemTime(Date.UTC(2026, 11, 23, 12));
      const random = dice(day * 7_919);
      restartManager(manager);
      const world = new World({ lives: day % 3 !== 1 });
      world.phone.platform = platform;
      world.phone.offlineLoads = day % 2 ? 'fail' : 'hang';
      world.phone.styleLast = day % 3 === 0;
      world.restart();
      const story: string[] = [];
      const events = day % 5 < 2 ? { ...MORE, ...LATE_STYLES } : MORE;
      const names = Object.keys(events);
      for (let i = 0; i < 40; i++) {
        const name = names[Math.floor(random() * names.length)]!;
        story.push(name);
        events[name]!(world);
        const gap = [null, 0, 700, 4_000, 31_000, 140_000][Math.floor(random() * 6)]!;
        if (gap !== null) await pass(gap);
      }
      await world.settle();
      world.unmount();
      vi.clearAllTimers();
      if (world.broken.length) broken.push(`day ${day}: ${[...new Set(world.broken)].join('; ')} (${story.slice(-6).join(' → ')})`);
    }
    expect(broken.slice(0, 5)).toEqual([]);
  });
});
