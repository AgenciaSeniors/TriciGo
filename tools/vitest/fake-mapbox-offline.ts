// ============================================================
// A phone's offline map store, for tests.
//
// It stands where the native module of @rnmapbox/maps stands
// (RNMBXOfflineModule.kt and RNMBXOfflineModule.swift, 10.3.0) and copies what
// those files do, including what surprises: a promise that resolves when the
// download starts, a region that ends without a single event, a delete that
// answers well and deletes nothing, an event that says "complete" with the style
// still on its way, or with tile packs that could not be fetched. The library's own JS manager
// (src/modules/offline/offlineManager.ts) runs for real on top of it, so a test
// sees the events that manager drops.
//
// What those files pass on without a change comes from Mapbox's own store: its
// words, and that a tile pack it cannot fetch is not an error. That is read in
// mapbox-common 24.18.2, the one of Maps 11.18.2 (see offlineManagerFacts.test.ts).
//
// What stays on the phone when the app dies (regions, tile packs, styles) is
// apart from what lives in the process (`known`, the running loads).
//
// Tile packs are counted here tile by tile, on purpose: the code under test
// computes them another way.
//
// Usage in a test file:
//   vi.mock('react-native', async () => (await import('<path>')).fakeReactNative());
//   const phone = usePhone(new FakePhone());
//   const manager = await loadOfflineManager();
// ============================================================

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

type Payload = Record<string, unknown>;
type Listener = (event: { payload: Payload }) => void;
type Corner = [number, number];

const PROGRESS = 'MapboxOfflineRegionProgress';
const ERROR = 'MapboxOfflineRegionError';

/** What Mapbox's store says when a load of the same region takes the place of this one. */
const REPLACED = 'Group load with same identifier started';
/** What it says of a load that a full phone stopped, of one that was canceled and of one whose region was deleted. */
const STOPPED = 'Load was canceled';
/** What it says when it cannot even ask which tile packs there are. The end is the text of what failed. */
const noStyle = (why: string): string => `Failed to resolve tileset descriptors: ${why}`;
const NO_SERVER = "Couldn't connect to server";
/** Its text when there are under 12 MB free, plus the file. That this is what follows the colon was not read: it is a guess. */
const NO_ROOM = 'The available space on disk [8388608] is lower than low disk space abort threshold [12582912] and that does not allow to download file';

/** Bytes per tile pack, by index zoom. Round numbers, not measured: only the tests read them. */
const PACK_BYTES: Record<string, number> = { 6: 3_000_000, 11: 500_000, 12: 400_000 };
const bytesOf = (tilePack: string): number => PACK_BYTES[tilePack.split('/')[1]!] ?? 0;

interface Region {
  id: string;
  styleURI: string;
  ne: Corner;
  sw: Corner;
  metadata: string;
  /** Empty until the SDK has listed what the region needs: 0 of 0. */
  needs: string[];
}

interface Load {
  id: string;
  canceled: boolean;
  /** Progress already sent to JS. Android sends no event at the end without one. */
  told: boolean;
  fetchedBytes: number;
  /** Tile packs that could not be fetched. The load goes on without them. */
  errored: Set<string>;
  /** Waiting for its style, which takes `styleMs`. */
  styleAsked?: boolean;
}

export interface NativeCall {
  op: 'getPacks' | 'createPack' | 'getPackStatus' | 'resumePackDownload' | 'deletePack' | 'pausePackDownload';
  name?: string;
  styleURL?: string;
  /** Date.now() when it was asked. */
  at: number;
}

/** Tilesets per style, as the Styles API lists them (measured 2026-08-20). */
function tilesets(styleURI: string): { id: string; maxZoom: number }[] {
  if (/\/(light|dark)-v11$/.test(styleURI)) return [{ id: 'streets,terrain,bathymetry', maxZoom: 16 }];
  if (/\/navigation-night-v1$/.test(styleURI)) {
    return [{ id: 'streets,terrain', maxZoom: 16 }, { id: 'traffic', maxZoom: 14 }, { id: 'incidents', maxZoom: 14 }];
  }
  return [{ id: styleURI, maxZoom: 16 }];
}

function tileX(lng: number, z: number): number {
  return Math.floor(((lng + 180) / 360) * 2 ** z);
}
function tileY(lat: number, z: number): number {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
}

/** Every tile a region covers, zoom by zoom. */
export function tilesOf(ne: Corner, sw: Corner, minZoom: number, maxZoom: number): { z: number; x: number; y: number }[] {
  const tiles: { z: number; x: number; y: number }[] = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    for (let x = tileX(sw[0], z); x <= tileX(ne[0], z); x++) {
      for (let y = tileY(ne[1], z); y <= tileY(sw[1], z); y++) tiles.push({ z, x, y });
    }
  }
  return tiles;
}

const counted = new Map<string, string[]>();

/** The tile packs those tiles come in: one per index tile and group of zooms. The same region is counted once. */
export function tilePacksOf(styleURI: string, ne: Corner, sw: Corner, minZoom: number, maxZoom: number): string[] {
  const key = [styleURI, ne, sw, minZoom, maxZoom].join('|');
  const before = counted.get(key);
  if (before) return [...before];
  const packs = new Set<string>();
  for (const { id, maxZoom: top } of tilesets(styleURI)) {
    for (const { z, x, y } of tilesOf(ne, sw, minZoom, Math.min(maxZoom, top))) {
      const index = z >= 15 ? 12 : z >= 11 ? 11 : z >= 6 ? 6 : 0;
      const up = 2 ** (z - index);
      packs.add(`${id}/${index}/${Math.floor(x / up)}/${Math.floor(y / up)}`);
    }
  }
  counted.set(key, [...packs]);
  return [...packs];
}

export class FakePhone {
  platform: 'android' | 'ios' = 'android';
  /** Whether Mapbox answers. */
  online = true;
  /** Without signal the SDK gives up on each tile pack, or says nothing and waits. */
  offlineLoads: 'fail' | 'hang' = 'fail';
  /** Time to fetch one tile pack or one style. */
  fetchMs = 1_000;
  /** Time to fetch a style, when it is not that one. Infinity: it never arrives and nothing says so. */
  styleMs: number | null = null;
  /** Tile packs that still fit on the disk. */
  freePacks = Infinity;
  /** The SDK's own limit of different tile packs. */
  packLimit = 750;
  /** Everything the JS side asked for, in order. */
  calls: NativeCall[] = [];
  /** Runs inside every native call, before anything changes. */
  onCall: ((call: NativeCall) => void) | null = null;
  /** Fails the next call of that kind with that message. */
  rejectNext: Partial<Record<NativeCall['op'], string>> = {};
  /** The next native call of that kind never answers. */
  muteNext = new Set<NativeCall['op']>();
  /** The next native call of that kind does its work and answers this many ms later. */
  lateNext: Partial<Record<NativeCall['op'], number>> = {};
  /** Ends the load of these packs with that message when it gets to fetch something. */
  failLoads = new Map<string, string>();
  /** A tile pack the server never gives, by its place in what a region needs. */
  badTilePack: number | null = null;
  /** Ends the load of these packs with that message after fetching something that is not kept. */
  wastedLoads = new Map<string, string>();
  /** iOS: ends the style load of these packs with that message. */
  failStyles = new Map<string, string>();
  /** Loads that stop saying anything and never end. */
  frozenLoads = new Set<string>();
  /** Android: the style is fetched after the tiles. Nothing says in which order the SDK does it. */
  styleLast = false;
  /** A load that has nothing to fetch still sends its events. Nothing says when the SDK does. */
  tellsAll = false;
  /** Deleting a region also frees its tile packs. The SDK can keep them until it needs the room. */
  forgetsTiles = false;
  /** How long the load of a deleted region takes to say that it was canceled. */
  cancelMs = 0;
  /** Regions the store refuses to delete. Android answers as if it had. */
  undeletable = new Set<string>();
  /** Tile packs and styles that came from the network, in order: what the person paid for. */
  fetched: string[] = [];
  /** How long setting the token takes: the library does it when the UI thread gets to it. */
  tokenMs = 0;
  /** What took the app down, null while nothing has. Every test has to end with it null. */
  crash: string | null = null;

  // On the disk: survives a killed app.
  readonly regions = new Map<string, Region>();
  readonly tilePacks = new Set<string>();
  readonly styles = new Set<string>();

  // In the process.
  private hasToken = false;
  private process = 0;
  private known = new Map<string, { invalid: boolean; region: Region }>();
  private loads = new Map<string, Load>();
  private listeners = new Map<string, Set<Listener>>();

  // ── What a test reads ──

  /** Names being downloaded right now. */
  get downloading(): string[] {
    return [...this.loads.keys()];
  }
  /** Of those, the ones that have tiles to fetch and are not waiting for their style. */
  get fetchingTiles(): string[] {
    return this.downloading.filter((name) => !this.hasTiles(name) && !this.loads.get(name)!.styleAsked);
  }
  hasTiles(name: string): boolean {
    const needs = this.regions.get(name)?.needs ?? [];
    return needs.length > 0 && needs.every((p) => this.tilePacks.has(p));
  }
  isComplete(name: string): boolean {
    return this.hasTiles(name) && this.styles.has(this.regions.get(name)!.styleURI);
  }
  /** Packs a map could draw without signal, by name. */
  get complete(): string[] {
    return [...this.regions.keys()].filter((name) => this.isComplete(name));
  }
  names(op: NativeCall['op']): (string | undefined)[] {
    return this.calls.filter((c) => c.op === op).map((c) => c.name);
  }

  // ── What a test does to it ──

  /** Puts a pack on the disk as an earlier session left it; `have` tile packs of it, all by default. */
  store(name: string, styleURI: string, ne: Corner, sw: Corner, have = Infinity): void {
    const needs = tilePacksOf(styleURI, ne, sw, 10, 16);
    needs.slice(0, have).forEach((p) => this.tilePacks.add(p));
    if (have >= needs.length) this.styles.add(styleURI);
    const metadata = JSON.stringify({ name, _rnmapbox: { styleURI, zoomRange: [10, 16] } });
    this.regions.set(name, { id: name, styleURI, ne, sw, metadata, needs });
  }

  /** The system kills the app: loads stop, what was fetched stays. */
  killApp(): void {
    this.hasToken = false;
    this.process++;
    for (const load of this.loads.values()) load.canceled = true;
    this.loads.clear();
    this.known.clear();
    this.listeners.clear();
  }

  // ── NativeEventEmitter ──

  addListener(event: string, listener: Listener): { remove(): void } {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(event, set);
    return { remove: () => { set.delete(listener); } };
  }
  private emit(event: string, payload: Payload): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener({ payload });
  }

  // ── RNMBXModule ──

  setAccessToken = async (): Promise<void> => {
    if (this.tokenMs) await new Promise((resolve) => setTimeout(resolve, this.tokenMs));
    this.hasToken = true;
  };

  // ── RNMBXOfflineModule ──

  private async answer<T>(asked: Omit<NativeCall, 'at'>, run: () => T): Promise<T> {
    const call: NativeCall = { ...asked, at: Date.now() };
    this.calls.push(call);
    if (!this.hasToken) {
      // The store opens with the token of this moment, outside any try of the module.
      this.crash ??= `${call.op} before the SDK had its token`;
      throw new Error(this.crash);
    }
    this.onCall?.(call);
    if (this.muteNext.delete(call.op)) return new Promise<T>(() => {});
    const refusal = this.rejectNext[call.op];
    if (refusal) {
      delete this.rejectNext[call.op];
      throw new Error(refusal);
    }
    const result = run();
    const late = this.lateNext[call.op];
    delete this.lateNext[call.op];
    if (late) await new Promise((resolve) => setTimeout(resolve, late));
    return result;
  }

  getPacks = () => this.answer({ op: 'getPacks' }, () =>
    [...this.regions.values()].map((region) => {
      if (!this.known.has(region.id)) this.known.set(region.id, { invalid: false, region });
      return {
        ...this.counts(region),
        metadata: JSON.stringify({ ...JSON.parse(region.metadata), name: region.id }),
        bounds: [...region.ne, ...region.sw],
      };
    }));

  createPack = (options: { name: string; styleURL: string; bounds: string; minZoom: number; maxZoom: number; metadata: string }) =>
    this.answer({ op: 'createPack', name: options.name, styleURL: options.styleURL }, () => {
      const [ne, sw] = (JSON.parse(options.bounds) as { features: { geometry: { coordinates: Corner } }[] })
        .features.map((f) => f.geometry.coordinates) as [Corner, Corner];
      const metadata = JSON.stringify({
        ...JSON.parse(options.metadata),
        _rnmapbox: { styleURI: options.styleURL, zoomRange: [options.minZoom, options.maxZoom] },
      });
      const region: Region = { id: options.name, styleURI: options.styleURL, ne, sw, metadata, needs: [] };
      this.known.set(region.id, { invalid: false, region });
      this.regions.set(region.id, region);
      this.load(options.name);
      return { bounds: options.bounds, metadata };
    });

  getPackStatus = (name: string) => this.answer({ op: 'getPackStatus', name }, () => {
    const region = this.regions.get(name);
    if (!this.known.has(name) || !region) throw new Error(`Pack: ${name} not found`);
    this.known.set(name, { invalid: false, region });
    return { name, ...this.counts(region) };
  });

  resumePackDownload = (name: string) => this.answer({ op: 'resumePackDownload', name }, () => {
    const pack = this.known.get(name);
    if (!pack) throw new Error(`Unknown offline pack: ${name}`);
    // The module keeps what it needs to load a region again, even one that is gone from the store.
    this.regions.set(name, pack.region);
    this.load(name);
    return null;
  });

  pausePackDownload = (name: string) => this.answer({ op: 'pausePackDownload', name }, () => {
    const load = this.loads.get(name);
    if (!load) throw new Error(`Offline pack: ${name} already cancelled`);
    load.canceled = true;
    this.loads.delete(name);
    return null;
  });

  deletePack = (name: string) => this.answer({ op: 'deletePack', name }, () => {
    const pack = this.known.get(name);
    if (!pack) return null;
    if (pack.invalid) throw new Error(`Pack: ${name} has already been deleted`);
    pack.invalid = true;
    if (!this.undeletable.has(name)) {
      this.regions.delete(name);
      const load = this.loads.get(name);
      if (load) {
        load.canceled = true;
        this.loads.delete(name);
        setTimeout(() => this.emit(ERROR, { name, message: STOPPED }), this.cancelMs);
      }
    }
    if (this.forgetsTiles) {
      const needed = new Set([...this.regions.values()].flatMap((region) => region.needs));
      for (const tilePack of this.tilePacks) if (!needed.has(tilePack)) this.tilePacks.delete(tilePack);
    }
    return null;
  });

  // ── TileStore ──

  private counts(region: Region): Payload {
    const have = region.needs.filter((p) => this.tilePacks.has(p));
    return {
      requiredResourceCount: region.needs.length,
      completedResourceCount: have.length,
      completedResourceSize: have.reduce((sum, p) => sum + bytesOf(p), 0),
      percentage: region.needs.length ? (100 * have.length) / region.needs.length : null,
      // The bridge compares the two counts and nothing else: 0 of 0 is "complete".
      state: have.length === region.needs.length ? 'complete' : this.loads.has(region.id) ? 'active' : 'unknown',
    };
  }

  /** What a progress event calls the state: the last tile pack already says "complete", and the end says it again. */
  private label(region: Region): string {
    return region.needs.every((p) => this.tilePacks.has(p)) ? 'complete' : 'active';
  }

  private load(id: string): void {
    // A second load of the same region ends the first one with an error.
    const running = this.loads.get(id);
    if (running) {
      running.canceled = true;
      this.loads.delete(id);
      setTimeout(() => this.emit(ERROR, { name: id, message: REPLACED }), 0);
    }
    const load: Load = { id, canceled: false, told: false, fetchedBytes: 0, errored: new Set() };
    this.loads.set(id, load);
    if (this.platform === 'ios') this.loadStyleApart(id);
    setTimeout(() => this.step(load), this.fetchMs);
  }

  private step(load: Load): void {
    const region = this.regions.get(load.id);
    if (load.canceled || !region || this.frozenLoads.has(load.id)) return;
    if (region.needs.length === 0) {
      const { _rnmapbox: own } = JSON.parse(region.metadata) as { _rnmapbox: { zoomRange: Corner } };
      region.needs = tilePacksOf(region.styleURI, region.ne, region.sw, ...own.zoomRange);
    }
    const missing = region.needs.find((p) => !this.tilePacks.has(p) && !load.errored.has(p));
    const style = this.platform === 'android' && !this.styles.has(region.styleURI) && !(missing && this.styleLast);
    if (!missing && !style) return this.end(load, region);
    const again = () => setTimeout(() => this.step(load), this.fetchMs);
    if (style && this.styleMs !== null && load.styleAsked === undefined) {
      load.styleAsked = true;
      if (Number.isFinite(this.styleMs)) setTimeout(() => this.step(load), this.styleMs);
      return;
    }

    if (!this.online) {
      if (this.offlineLoads === 'hang') return void again();
      if (style) return this.fail(load, noStyle(NO_SERVER));
      return this.giveUpOn(missing!, load, region);
    }
    const refusal = this.failLoads.get(load.id);
    if (refusal) return this.fail(load, refusal);
    const waste = this.wastedLoads.get(load.id);
    if (waste && missing) {
      this.fetched.push(missing);
      this.emit(PROGRESS, { name: load.id, ...this.counts(region), loadedResourceSize: bytesOf(missing), state: this.label(region) });
      return this.fail(load, waste);
    }
    if (missing && this.badTilePack !== null && region.needs[this.badTilePack] === missing) return this.giveUpOn(missing, load, region);
    if (this.freePacks <= 0) return this.fail(load, style ? noStyle(NO_ROOM) : STOPPED);
    if (new Set([...this.regions.values()].flatMap((r) => r.needs)).size > this.packLimit) {
      return this.fail(load, `The tile region '${load.id}' can't be loaded because it would increase the number of mapbox tiles to 751, which is beyond the maximum allowed 750 tiles.`);
    }
    if (style) {
      this.styles.add(region.styleURI);
      load.styleAsked = false;
    } else {
      this.tilePacks.add(missing!);
      load.fetchedBytes += bytesOf(missing!);
    }
    this.fetched.push(style ? region.styleURI : missing!);
    this.freePacks--;
    load.told = true;
    this.emit(PROGRESS, { ...this.progress(load, region), state: this.label(region) });
    again();
  }

  /** A tile pack that cannot be fetched is counted, and nothing else: no error, no text, and the load goes on. */
  private giveUpOn(tilePack: string, load: Load, region: Region): void {
    load.errored.add(tilePack);
    load.told = true;
    this.emit(PROGRESS, { ...this.progress(load, region), state: this.label(region) });
    setTimeout(() => this.step(load), this.fetchMs);
  }

  private progress(load: Load, region: Region): Payload {
    return { name: load.id, ...this.counts(region), erroredResourceCount: load.errored.size, loadedResourceSize: load.fetchedBytes };
  }

  /** The end is "complete" also for a load that is short of tile packs. */
  private end(load: Load, region: Region): void {
    this.loads.delete(load.id);
    // "tile region completed, but got no progress information": nothing reaches JS.
    if (load.told || this.tellsAll) this.emit(PROGRESS, { ...this.progress(load, region), state: 'complete' });
  }

  private fail(load: Load, message: string): void {
    this.loads.delete(load.id);
    this.emit(ERROR, { name: load.id, message });
  }

  /** iOS asks for the style in a second task; its error has the name of the pack too. */
  private loadStyleApart(id: string): void {
    const { process } = this;
    const takes = this.styleMs ?? this.fetchMs * 20;
    if (!Number.isFinite(takes)) return;
    setTimeout(() => {
      const region = this.regions.get(id);
      if (process !== this.process || !region || !this.known.has(id) || this.styles.has(region.styleURI)) return;
      const refusal = this.failStyles.get(id) ?? (this.online ? null : 'The Internet connection appears to be offline');
      if (refusal) return this.emit(ERROR, { name: id, message: refusal });
      this.styles.add(region.styleURI);
      this.fetched.push(region.styleURI);
    }, takes);
  }
}

let current = new FakePhone();

/** The phone the native module answers for from now on. */
export function usePhone(phone: FakePhone): FakePhone {
  current = phone;
  return phone;
}

/** What `react-native` has to be for the library's offline manager to load. */
export function fakeReactNative() {
  const native = (op: 'getPacks' | 'createPack' | 'getPackStatus' | 'resumePackDownload' | 'deletePack' | 'pausePackDownload') =>
    (...args: unknown[]) => (current[op] as (...a: unknown[]) => Promise<unknown>)(...args);
  return {
    Platform: { get OS() { return current.platform; }, select: (spec: Record<string, unknown>) => spec[current.platform] ?? spec.default },
    NativeModules: {
      RNMBXModule: {
        OfflineCallbackName: { Progress: PROGRESS, Error: ERROR },
        OfflinePackDownloadState: { Inactive: 'inactive', Active: 'active', Complete: 'complete', Unknown: 'unknown' },
      },
      RNMBXOfflineModule: {
        getPacks: native('getPacks'),
        createPack: native('createPack'),
        getPackStatus: native('getPackStatus'),
        resumePackDownload: native('resumePackDownload'),
        deletePack: native('deletePack'),
        pausePackDownload: native('pausePackDownload'),
      },
    },
    NativeEventEmitter: class {
      addListener(event: string, listener: Listener) {
        return current.addListener(event, listener);
      }
    },
    findNodeHandle: () => null,
    Image: { resolveAssetSource: () => null },
  };
}

/** Folder of the installed library, wherever the package manager put it. */
export const MAPBOX_DIR = dirname(createRequire(import.meta.url).resolve('@rnmapbox/maps/package.json'));

/** Forgets everything the JS manager knew, as when the app starts again. */
export function restartManager(manager: unknown): void {
  Object.assign(manager as object, {
    _hasInitialized: false, _offlinePacks: {}, _progressListeners: {}, _errorListeners: {},
    subscriptionProgress: null, subscriptionError: null,
  });
}

/**
 * The library's real JS offline manager. The path is a variable so that tsc does
 * not pull the library's sources into this repo's type check.
 */
export async function loadOfflineManager<T>(): Promise<T> {
  const file = join(MAPBOX_DIR, 'src/modules/offline/offlineManager.ts');
  return ((await import(/* @vite-ignore */ file)) as { default: T }).default;
}
