// ============================================================
// TriciGo — offline map packs: the runner
//
// Keeps the pack of the person's cell, in the theme their maps draw, on the
// phone. One copy for the rider and driver apps: each app gives it where the
// person is, the theme, the connection, the storage and the native SDK.
// What to do is decided in offlineRegion.ts; here it is done, one step at a
// time. After every await everything is read again and decided from zero, and
// a step starts in the same tick as its decision. So nothing starts offline,
// after the app root unmounts, or because of an answer that arrived late.
//
// What the SDK does and does not tell (@rnmapbox/maps 10.3.0; the test
// offlineManagerFacts reads the installed library and fails if it changes):
// - Android opens its store with the token of that moment, and setting the token
//   takes a turn of the UI thread. So the token is waited for before anything else.
// - createPack resolves when the download STARTS. A failure is a later event.
// - The end can come with no event at all, when nothing had to be fetched.
// - "complete" is `completed === required` of the tiles: an empty region says it
//   too, and so does one whose style never arrived.
// - A download cut by a killed app stays half done until it is resumed.
//
// Release logs never carry the cell, the position or the SDK's message (it can
// hold the tile URL with the token). Those only show in development builds.
// ============================================================

import { trackEvent } from './analytics';
import { logger } from './logger';
import { mapStyleFor, type MapThemeName } from './mapBrand';
import { MAP_STYLE_LIGHT } from './mapStyles';
import {
  CHECK_AFTER_MS,
  OFFLINE_MAP_REVISION,
  OFFLINE_PACK_MAX_ZOOM,
  OFFLINE_PACK_MIN_ZOOM,
  cellBounds,
  cellCenter,
  decideOfflineMapAction,
  gridCellKey,
  offlineFailureReason,
  offlineRetryWaitMs,
  offlineTilePacks,
  packBounds,
  parseOfflinePackName,
  type LatLng,
  type OfflineDownload,
  type OfflineFailure,
  type OfflineFailureReason,
  type OfflineMapAction,
  type OfflineMapWait,
  type OfflinePack,
  type RegionBounds,
  type ThemeInCell,
} from './offlineRegion';

// ── What the app gives ───────────────────────────────────────

export interface OfflinePackStatus {
  name: string;
  state?: unknown;
  percentage?: number | null;
  completedResourceCount?: number;
  requiredResourceCount?: number;
  /** Bytes of the pack on the phone. */
  completedResourceSize?: number;
  /** Bytes that came from the network in this download. Only in progress events. */
  loadedResourceSize?: number;
}

export interface OfflinePackHandle {
  name: string;
  /** [neLng, neLat, swLng, swLat] when read from the phone, a GeoJSON text when just created. */
  bounds?: unknown;
  metadata?: unknown;
  status(): Promise<OfflinePackStatus>;
  resume(): Promise<unknown>;
}

type OnProgress = (pack: OfflinePackHandle, status: OfflinePackStatus) => void;
type OnError = (pack: OfflinePackHandle, error: { name: string; message: string }) => void;

/** What we use of `offlineManager` from @rnmapbox/maps. */
export interface OfflineMapSdk {
  getPacks(): Promise<OfflinePackHandle[]>;
  getPack(name: string): Promise<OfflinePackHandle | undefined>;
  createPack(
    options: { name: string; styleURL: string; bounds: [number[], number[]]; minZoom: number; maxZoom: number },
    onProgress: OnProgress,
    onError: OnError,
  ): Promise<void>;
  deletePack(name: string): Promise<void>;
  subscribe(name: string, onProgress: OnProgress, onError: OnError): Promise<void>;
  unsubscribe(name: string): void;
}

export interface OfflineMapDeps {
  /** Null where there is no native map: then nothing runs. */
  sdk: OfflineMapSdk | null;
  /** Resolves when the SDK has its token. */
  sdkReady(): Promise<unknown>;
  /** AsyncStorage. It remembers when each pack was used; losing it only loses that. */
  storage: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
  /** Where the person is, null until there is a position. */
  readPosition(): LatLng | null | Promise<LatLng | null>;
  /** The theme the maps draw, null while no map has said it. */
  theme(): MapThemeName | null;
  isOnline(): boolean;
  /** Streets of the cell around a point (get_offline_region_for_point), null where there are none. */
  lookUpRegion(point: LatLng): Promise<(RegionBounds & { cellKey: string }) | null>;
  /** iOS: the library loads the style apart from the tiles, and it can fail after it says complete. */
  styleLoadsApart: boolean;
}

/** What the maps read: where the person is and what can be drawn there without signal. */
export interface OfflineMapSnapshot {
  cellKey: string | null;
  ready: ThemeInCell[];
}

export interface OfflineMapSync {
  /** Runs now and every `pollMs`. Returns the stop. */
  start(pollMs: number): () => void;
  subscribe(listener: () => void): () => void;
  getSnapshot(): OfflineMapSnapshot;
}

// ── The runner ───────────────────────────────────────────────

const META_KEY = '@tricigo/offline-pack-meta';
/**
 * The SDK, the storage and the server answer in seconds or fail. Without this, one
 * call that never comes back would stop the packs until the app restarts.
 */
const ANSWER_MS = 60_000;
const NO_ANSWER = 'no answer';
/** Only a bug gets here: every step changes what the next one is decided from. */
const MAX_STEPS = 200;
/** A failure is told to analytics when it stops looking like a bad moment of the line. */
const REPORT_AT_ATTEMPT = 3;

interface Download extends OfflineDownload {
  styleURL: string;
  resumed: boolean;
  startedAt: number;
  completed: number;
  required: number;
  bytes: number;
  fetched: number;
  gained: boolean;
}

interface SavedPack {
  lastUsedAt: number;
  styleURL?: string;
  /** Started, and not seen to end well: the next session finishes it, which is free if nothing is missing. */
  unfinished?: boolean;
}

function answer<T>(asked: T | Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(NO_ANSWER)), ANSWER_MS);
  });
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
}

function textOf(error: unknown): string {
  return String((error as { message?: unknown } | null)?.message ?? error);
}

function reasonOf(error: unknown): OfflineFailureReason {
  const text = textOf(error);
  if (text === NO_ANSWER) return 'stalled';
  const reason = offlineFailureReason(text);
  return reason === 'canceled' ? 'other' : reason;
}

/** For the logs: `light`, `dark`, or the style of a pack from before. */
function themeOf(styleURL: string): string {
  if (styleURL === mapStyleFor('light')) return 'light';
  if (styleURL === mapStyleFor('dark')) return 'dark';
  return styleURL.slice(styleURL.lastIndexOf('/') + 1);
}

/** The SDK's word on a pack. 0 of 0 is what a region says before its resources are listed. */
function isWhole(completed: number | undefined, required: number | undefined): boolean {
  return !!required && (completed ?? 0) >= required;
}

const megabytes = (bytes: number): number => Math.round(bytes / 100_000) / 10;

export function createOfflineMapSync(deps: OfflineMapDeps): OfflineMapSync {
  const { sdk, storage, styleLoadsApart } = deps;

  let mounts = 0;
  let running = false;
  /** Last time a step found the phone offline. */
  let offlineAt = 0;
  let waiting: OfflineMapWait | null = null;

  let cellKey: string | null = null;
  let packs: OfflinePack[] = [];
  /** False until the phone is read, and again after a failure that may have left something there. */
  let packsRead = false;
  let download: Download | null = null;
  const regions: Record<string, RegionBounds | null> = {};
  const failures: Record<string, OfflineFailure> = {};
  const handles = new Map<string, OfflinePackHandle>();
  /** Resources each pack has had on the phone, to know if a new try got any further. */
  const reached = new Map<string, number>();
  let saved: Record<string, SavedPack> | null = null;

  let snapshot: OfflineMapSnapshot = { cellKey: null, ready: [] };
  const listeners = new Set<() => void>();

  const find = (name: string): OfflinePack | undefined => packs.find((p) => p.name === name);

  function publish(): void {
    const ready: ThemeInCell[] = [];
    for (const pack of packs) {
      const theme = (['light', 'dark'] as const).find((t) => mapStyleFor(t) === pack.styleURL);
      if (pack.complete && pack.cellKey && theme) ready.push({ theme, cellKey: pack.cellKey });
    }
    if (JSON.stringify(snapshot) === JSON.stringify({ cellKey, ready })) return;
    snapshot = { cellKey, ready };
    listeners.forEach((listener) => listener());
  }

  // ── Storage ──

  async function loadSaved(): Promise<Record<string, SavedPack>> {
    try {
      const parsed: unknown = JSON.parse((await answer(storage.getItem(META_KEY))) ?? '{}');
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, SavedPack>) : {};
    } catch {
      return {};
    }
  }

  async function save(name: string, pack: SavedPack | null): Promise<void> {
    saved ??= {};
    if (pack) saved[name] = pack;
    else delete saved[name];
    try {
      await answer(storage.setItem(META_KEY, JSON.stringify(saved)));
    } catch {
      // A full phone. Only the order of deletion is lost: what is on the phone is read from the SDK.
    }
  }

  // ── Failures ──

  function fail(key: string, what: string, reason: OfflineFailureReason, gained: boolean, details: Record<string, string | number | boolean>): void {
    const before = failures[key];
    const failure: OfflineFailure = { reason, attempts: before && !gained ? before.attempts + 1 : 1, at: Date.now() };
    failures[key] = failure;
    const facts = { ...details, reason, attempt: failure.attempts };
    logger.warn(`[OfflineMap] ${what}`, { ...facts, retry_in_s: offlineRetryWaitMs(failure) / 1000 });
    const lasting = reason === 'no-space' || reason === 'limit';
    if (failure.attempts === (lasting ? 1 : REPORT_AT_ATTEMPT)) trackEvent('offline_map_failed', { what, ...facts });
  }

  function downloadFailed(mine: Download, reason: OfflineFailureReason): void {
    if (download === mine) download = null;
    const pack = find(mine.name);
    const partial = !isWhole(mine.completed, mine.required);
    if (pack && partial && mine.resumed && !mine.gained && (reason === 'stalled' || reason === 'other')) {
      pack.brokenAttempts = (pack.brokenAttempts ?? 0) + 1;
    }
    fail(mine.name, 'pack failed', reason, mine.gained, {
      theme: themeOf(mine.styleURL),
      percent: mine.required ? Math.floor((100 * mine.completed) / mine.required) : 0,
      downloaded_mb: megabytes(mine.fetched),
    });
  }

  // ── What the SDK says ──

  function hear(mine: Download, status: OfflinePackStatus): void {
    const completed = status.completedResourceCount ?? 0;
    const fetched = status.loadedResourceSize ?? 0;
    mine.heardAt = Date.now();
    if (completed > mine.completed || fetched > mine.fetched) mine.gainedAt = mine.heardAt;
    // Only what stays on the phone: bytes that arrive and are lost must not start the waits over.
    if (completed > (reached.get(mine.name) ?? 0)) {
      reached.set(mine.name, completed);
      mine.gained = true;
    }
    mine.completed = completed;
    mine.fetched = Math.max(mine.fetched, fetched);
    mine.required = status.requiredResourceCount ?? mine.required;
    mine.bytes = status.completedResourceSize ?? mine.bytes;
  }

  const onProgress: OnProgress = (pack, status) => {
    handles.set(status.name, pack);
    if (download?.name !== status.name) return;
    hear(download, status);
    if (status.state === 'complete') {
      download.ended = true;
      void run();
    }
  };

  const onError: OnError = (_pack, error) => {
    logger.debug('[OfflineMap] the SDK said', { pack: error.name, message: error.message });
    const reason = offlineFailureReason(error.message ?? '');
    // The load this one took the place of (a resume does that).
    if (reason === 'canceled') return;
    const pack = find(error.name);
    if (download?.name === error.name) {
      downloadFailed(download, reason);
    } else if (pack?.complete) {
      // The tiles were done and the style did not arrive.
      pack.complete = false;
      publish();
      fail(pack.name, 'the style of a pack failed', reason, false, { theme: themeOf(pack.styleURL) });
    } else {
      return;
    }
    void save(error.name, { lastUsedAt: pack?.lastUsedAt ?? 0, styleURL: pack?.styleURL, unfinished: true });
    void run();
  };

  // ── The steps ──

  /** The pack as the phone has it. */
  function describe(handle: OfflinePackHandle, status: OfflinePackStatus | null, memory: SavedPack | undefined): OfflinePack {
    const named = parseOfflinePackName(handle.name);
    let ownStyle: string | undefined;
    try {
      ownStyle = (handle.metadata as { _rnmapbox?: { styleURI?: string } } | null)?._rnmapbox?.styleURI;
    } catch {
      // Unreadable metadata: the name and what we remember still say it.
    }
    const styleURL = named.styleURL ?? ownStyle ?? memory?.styleURL ?? MAP_STYLE_LIGHT;
    const read = handle.bounds;
    const bounds: RegionBounds | null =
      Array.isArray(read) && read.length === 4 && read.every(Number.isFinite)
        ? { ne: [read[0], read[1]], sw: [read[2], read[3]] }
        : named.cellKey ? cellBounds(named.cellKey) : null;
    return {
      name: handle.name,
      cellKey: named.cellKey,
      styleURL,
      revision: named.revision,
      // The counts are of the tiles. A download that was not seen to end can be without its style.
      complete: isWhole(status?.completedResourceCount, status?.requiredResourceCount) && !memory?.unfinished,
      tilePacks: bounds ? offlineTilePacks(bounds, styleURL) : [],
      lastUsedAt: memory?.lastUsedAt ?? 0,
    };
  }

  /** On Android this stops the screen for an instant, so it runs once per session, and after a failure. */
  async function readPacks(): Promise<void> {
    try {
      await answer(deps.sdkReady());
      const memory = (saved ??= await loadSaved());
      const found = (await answer(sdk!.getPacks())).filter((handle) => !!handle?.name);
      const read = await Promise.all(found.map(async (handle) => {
        // Known to the library and not to the phone's store: half a pack, to be loaded again.
        const status = await answer(handle.status()).catch(() => null);
        reached.set(handle.name, Math.max(reached.get(handle.name) ?? 0, status?.completedResourceCount ?? 0));
        return describe(handle, status, memory[handle.name]);
      }));
      found.forEach((handle) => handles.set(handle.name, handle));
      // What only this session knows about a pack.
      packs = read.map((pack) => ({ ...pack, brokenAttempts: find(pack.name)?.brokenAttempts, stuck: find(pack.name)?.stuck }));
      packsRead = true;
      for (const name of Object.keys(memory)) if (!find(name)) delete memory[name];
      delete failures['read-packs'];
      logger.info('[OfflineMap] packs on this phone', {
        complete: read.filter((p) => p.complete).length,
        half: read.filter((p) => !p.complete).length,
        tile_packs: new Set(read.flatMap((p) => p.tilePacks)).size,
      });
    } catch (error) {
      fail('read-packs', 'could not read the packs on this phone', reasonOf(error), false, {});
    }
    publish();
  }

  async function lookUp(key: string): Promise<void> {
    try {
      const region = await answer(deps.lookUpRegion(cellCenter(key)!));
      if (region && region.cellKey !== key) throw new Error('the server answered for another cell');
      regions[key] = region && packBounds(region);
      if (!region) logger.info('[OfflineMap] no streets in this area, nothing to download');
    } catch (error) {
      logger.debug('[OfflineMap] look-up', { cell: key, message: textOf(error) });
      fail(`look-up ${key}`, 'could not ask for the streets of this area', reasonOf(error), false, {});
    }
  }

  /** From here a download is in progress, before anything is awaited. */
  function begin(name: string, styleURL: string, resumed: boolean): Download {
    const now = Date.now();
    download = {
      name, styleURL, resumed, startedAt: now, heardAt: now, gainedAt: now, ended: false,
      completed: 0, required: 0, bytes: 0, fetched: 0, gained: false,
    };
    return download;
  }

  /** The library only hears about packs created since the app opened, and stops when their tiles are done. */
  function listen(name: string): void {
    sdk!.subscribe(name, onProgress, onError).catch(() => {});
  }

  /** The SDK refused to start. Part of the pack may be on the phone: it is read before the next try. */
  function refused(mine: Download, error: unknown): void {
    logger.debug('[OfflineMap] the SDK refused', { pack: mine.name, message: textOf(error) });
    sdk!.unsubscribe(mine.name);
    packsRead = false;
    if (download === mine) downloadFailed(mine, reasonOf(error));
  }

  async function create({ name, cellKey: cell, styleURL, bounds }: Extract<OfflineMapAction, { do: 'download' }>): Promise<void> {
    const mine = begin(name, styleURL, false);
    const options = {
      name, styleURL, bounds: [bounds.ne, bounds.sw] as [number[], number[]], minZoom: OFFLINE_PACK_MIN_ZOOM, maxZoom: OFFLINE_PACK_MAX_ZOOM,
    };
    try {
      await answer(sdk!.createPack(options, onProgress, onError));
    } catch (error) {
      refused(mine, error);
      return;
    }
    const tilePacks = offlineTilePacks(bounds, styleURL);
    const lastUsedAt = Date.now();
    packs = [...packs, { name, cellKey: cell, styleURL, revision: OFFLINE_MAP_REVISION, complete: false, tilePacks, lastUsedAt }];
    logger.info('[OfflineMap] downloading', { theme: themeOf(styleURL), resumed: false, tile_packs: tilePacks.length });
    await save(name, { lastUsedAt, styleURL, unfinished: true });
  }

  /** The library's object for a pack made in this session. */
  async function handleOf(name: string): Promise<OfflinePackHandle | undefined> {
    const known = handles.get(name) ?? (await answer(sdk!.getPack(name)));
    if (known) handles.set(name, known);
    return known;
  }

  async function resume(name: string): Promise<void> {
    const pack = find(name)!;
    const handle = handles.get(name);
    if (!handle) {
      // Reading it takes a moment, and what was decided could stop being true: decide again with it in hand.
      const found = await handleOf(name).catch(() => undefined);
      if (!found) refused(begin(name, pack.styleURL, true), new Error('the library does not know the pack'));
      return;
    }
    const mine = begin(name, pack.styleURL, true);
    listen(name);
    try {
      await answer(handle.resume());
    } catch (error) {
      refused(mine, error);
      return;
    }
    logger.info('[OfflineMap] downloading', { theme: themeOf(pack.styleURL), resumed: true, tile_packs: pack.tilePacks.length });
    await save(name, { lastUsedAt: pack.lastUsedAt, styleURL: pack.styleURL, unfinished: true });
  }

  async function check(name: string): Promise<void> {
    const mine = download!;
    mine.heardAt = Date.now();
    const status = await handleOf(name).then((handle) => handle && answer(handle.status())).catch(() => undefined);
    // An error, or a new try, arrived meanwhile.
    if (download !== mine) return;
    if (status) hear(mine, status);
    // A download that had nothing to fetch ends without a word. One that waits for its style
    // without signal looks the same, so a quiet end only counts after a while online.
    const quiet = deps.isOnline() && Date.now() - offlineAt >= CHECK_AFTER_MS;
    const whole = !!status && isWhole(status.completedResourceCount, status.requiredResourceCount);
    if (whole && (mine.ended || quiet)) return finish(mine);
    if (mine.ended) downloadFailed(mine, 'other');
  }

  async function finish(mine: Download): Promise<void> {
    download = null;
    delete failures[mine.name];
    const pack = find(mine.name);
    if (!pack) return;
    pack.complete = true;
    pack.brokenAttempts = 0;
    // Until a while without errors: the style can still fail when it is loaded apart, or when the end was only guessed.
    pack.unsettled = styleLoadsApart || !mine.ended;
    pack.lastUsedAt = Date.now();
    publish();
    const facts = {
      theme: themeOf(mine.styleURL),
      mb: megabytes(mine.bytes),
      downloaded_mb: megabytes(mine.fetched),
      seconds: Math.round((Date.now() - mine.startedAt) / 1000),
      resumed: mine.resumed,
    };
    logger.info('[OfflineMap] pack ready', facts);
    trackEvent('offline_map_ready', facts);
    if (styleLoadsApart) listen(pack.name);
    await save(pack.name, { lastUsedAt: pack.lastUsedAt, styleURL: pack.styleURL, unfinished: pack.unsettled || undefined });
  }

  async function touch(name: string): Promise<void> {
    const pack = find(name)!;
    pack.lastUsedAt = Date.now();
    pack.unsettled = false;
    await save(name, { lastUsedAt: pack.lastUsedAt, styleURL: pack.styleURL });
  }

  async function remove(name: string, why: string): Promise<void> {
    const pack = find(name)!;
    const facts = { theme: themeOf(pack.styleURL), why };
    const gone = await answer(sdk!.deletePack(name))
      // Android answers the same when it could not delete it, so its store is asked.
      .then(() => handles.get(name) && answer(handles.get(name)!.status()).then(() => false, () => true))
      .catch(() => false);
    if (gone === false) {
      pack.stuck = true;
      logger.warn('[OfflineMap] the phone did not delete a pack', facts);
      return;
    }
    packs = packs.filter((p) => p !== pack);
    handles.delete(name);
    reached.delete(name);
    publish();
    logger.info('[OfflineMap] pack deleted', facts);
    await save(name, null);
  }

  function perform(action: Exclude<OfflineMapAction, { do: 'wait' }>): Promise<void> {
    switch (action.do) {
      case 'read-packs': return readPacks();
      case 'look-up': return lookUp(action.cellKey);
      case 'download': return create(action);
      case 'resume': return resume(action.name);
      case 'check': return check(action.name);
      case 'give-up': downloadFailed(download!, 'stalled'); return Promise.resolve();
      case 'delete': return remove(action.name, action.why);
      case 'touch': return touch(action.name);
    }
  }

  async function run(): Promise<void> {
    if (running || !mounts) return;
    running = true;
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        const point = await answer(Promise.resolve().then(deps.readPosition)).catch(() => null);
        if (!mounts) return;
        cellKey = point && gridCellKey(point.lat, point.lng);
        if (!deps.isOnline()) offlineAt = Date.now();
        publish();
        // No await from here to the first line of the step: what is decided is still true when it starts.
        const action = decideOfflineMapAction({
          now: Date.now(), online: deps.isOnline(), cellKey, theme: deps.theme(), packs: packsRead ? packs : null, regions, download, failures,
        });
        if (action.do === 'wait') {
          if (action.why !== waiting) logger.debug('[OfflineMap] waiting', { why: action.why, cell: cellKey });
          waiting = action.why;
          return;
        }
        waiting = null;
        await perform(action);
      }
      logger.warn('[OfflineMap] too many steps in a row, waiting for the next turn');
    } catch (error) {
      logger.warn('[OfflineMap] a step failed in a way nobody expected', { error: (error as Error)?.name });
    } finally {
      running = false;
    }
  }

  return {
    start(pollMs) {
      if (!sdk) return () => {};
      mounts++;
      void run();
      const timer = setInterval(() => void run(), pollMs);
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        clearInterval(timer);
        mounts--;
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
  };
}
