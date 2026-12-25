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
// - A tile pack that cannot be fetched is not an error, whatever the cause. The
//   load goes on and ends "complete", short of some, with no word of why. That is
//   what a download without signal looks like, so the phone is asked for the signal.
// - A phone without room (12 MB) does end the load, with the words of a canceled one.
//   The only thing done here that cancels a load is to delete its pack.
// - "complete" is `completed === required` of the tiles: an empty region says it
//   too, and so does the last tile pack with the style still on its way. The
//   library stops listening at every "complete", so it has to be told again.
// - Nothing says that the style of a pack arrived, only that it failed. The one
//   proof is a map that draws it without signal (drewWithoutSignal). Until then
//   the pack is used, the SDK goes over it now and then, and no good pack is
//   deleted on account of it.
// - A download cut by a killed app stays half done until it is resumed.
//
// Release logs never carry the cell, the position or the SDK's message (it can
// hold the tile URL with the token). Those only show in development builds. The
// library writes some of that on its own: keepOfflineLogsPrivate stops it.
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
  stayIn,
  type CellStay,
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
  /** The style the maps draw, null while it is not known. */
  styleURL(): string | null;
  isOnline(): boolean;
  /**
   * NetInfo's listener, for whether the phone has any network at all; true while it does not know. It is
   * not the same as `isOnline`, which is our server answering: without it Mapbox can answer all the same.
   */
  watchNetwork(heard: (connected: boolean) => void): () => void;
  /** Has the phone look again at whether there is signal. What it finds comes by `watchNetwork` and `isOnline`. */
  recheckNetwork(): void;
  /** Streets of the cell around a point (get_offline_region_for_point), null where there are none. */
  lookUpRegion(point: LatLng): Promise<(RegionBounds & { cellKey: string }) | null>;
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
  /** The number of this cut, while the phone has no network at all. Null when it has. */
  cutOff(): number | null;
  /**
   * What a map found when it asked for the style of a theme: that it got it with the phone cut off
   * from any network, or that it did not come without signal. It is the only word there is on
   * whether the style is on the phone.
   */
  drewWithoutSignal(theme: MapThemeName, drew: boolean): void;
}

// ── The runner ───────────────────────────────────────────────

const META_KEY = '@tricigo/offline-pack-meta';
/** The cells where the person has been lately, and for how long. It never leaves the phone. */
const STAYS_KEY = '@tricigo/offline-stays';
/** One per theme, with the revision at which a map drew its style without signal. */
const styleKey = (theme: MapThemeName): string => `@tricigo/offline-style-drawn:${theme}`;
const THEMES = ['light', 'dark'] as const;
/**
 * The SDK, the storage and the server answer in seconds or fail. Without this, one
 * call that never comes back would stop the packs until the app restarts.
 */
const ANSWER_MS = 60_000;
const NO_ANSWER = 'no answer';
/** Only a bug gets here: every step changes what the next one is decided from. */
const MAX_STEPS = 200;
/** Both apps look more often than this. A longer time between two looks is an app that was closed, or a clock that was moved. */
const CLOSED_AFTER_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** NetInfo looks once a minute, for up to 15 s. Until then the app believes that there is signal. */
const NOTICED_LATE_MS = 90_000;
/** The load of a pack that was deleted ends in this time. */
const ENDS_AFTER_DELETE_MS = 60_000;
/** A failure is told to analytics when it stops looking like a bad moment of the line. */
const REPORT_AT_ATTEMPT = 3;

interface Download extends OfflineDownload {
  styleURL: string;
  resumed: boolean;
  /** All its tiles were already here when it started. */
  whole: boolean;
  startedAt: number;
  completed: number;
  required: number;
  bytes: number;
  fetched: number;
  gained: boolean;
  /** There was a moment without signal since it started. */
  lostSignal: boolean;
}

interface SavedPack {
  lastUsedAt: number;
  styleURL?: string;
  /** Started, and not seen to end well: the next session finishes it, which is free if nothing is missing. */
  unfinished?: boolean;
  goneOver?: OfflinePack['goneOver'];
  /** Why it could not be downloaded, so opening the app again is not one more try. Not kept when it was the signal. */
  failure?: OfflineFailure;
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

/** It can have been the signal: only the phone knows. */
function isUnexplained(reason: OfflineFailureReason): boolean {
  return reason === 'incomplete' || reason === 'other';
}

function reasonOf(error: unknown): OfflineFailureReason {
  const text = textOf(error);
  if (text === NO_ANSWER) return 'stalled';
  const reason = offlineFailureReason(text);
  if (reason === 'stopped') return 'no-space';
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

/**
 * On iPhone the library writes the name of a pack, which is its cell, and the SDK's own
 * text to the console, and what is there can end in a crash report. Give it `Logger`.
 */
export function keepOfflineLogsPrivate(
  logger: { setLogCallback?(taken: (log: { message: string }) => boolean): void } | undefined,
): void {
  // Asked, and not taken for granted: this runs while the maps' own files load, and an error here would leave the app without them.
  logger?.setLogCallback?.(({ message }) => !__DEV__ && /cell_|RNMBXOfflineModule/.test(message));
}

const megabytes = (bytes: number): number => Math.round(bytes / 100_000) / 10;

export function createOfflineMapSync(deps: OfflineMapDeps): OfflineMapSync {
  const { sdk, storage } = deps;

  let mounts = 0;
  let running = false;
  let waiting: OfflineMapWait | null = null;

  let cellKey: string | null = null;
  /** Null until the storage is read. */
  let stays: CellStay[] | null = null;
  /** The last look at where the person was. Undefined until the first one of this session. */
  let lastPoint: LatLng | null | undefined;
  /** When it was, on the clock of `now`. */
  let lastLook = 0;
  let packs: OfflinePack[] = [];
  /** False until the phone is read, and again after a failure that may have left something there. */
  let packsRead = false;
  let download: Download | null = null;
  const regions: Record<string, RegionBounds | null> = {};
  const failures: Record<string, OfflineFailure> = {};
  const handles = new Map<string, OfflinePackHandle>();
  /** The most each pack has ever had on the phone, to know if a new try got any further. */
  const reached = new Map<string, number>();
  /** When a failure that nobody explained counted against a half pack (`brokenAttempts`): it can still turn out to be the signal. */
  const unexplainedAt = new Map<string, number[]>();
  /** When each pack was deleted, on the clock of `now`. */
  const deletedAt = new Map<string, number>();
  /** Packs deleted because finishing them got nowhere. If that did not help, doing it again only costs more data. */
  const startedOver = new Set<string>();
  /** Styles that a map has drawn without signal. */
  const provenStyles = new Set<string>();
  let saved: Record<string, SavedPack> | null = null;

  let snapshot: OfflineMapSnapshot = { cellKey: null, ready: [] };
  const listeners = new Set<() => void>();

  const find = (name: string): OfflinePack | undefined => packs.find((p) => p.name === name);

  function publish(): void {
    const ready: ThemeInCell[] = [];
    for (const pack of packs) {
      const theme = THEMES.find((t) => mapStyleFor(t) === pack.styleURL);
      if (!pack.cellKey || !theme) continue;
      if (pack.complete) ready.push({ theme, cellKey: pack.cellKey });
      else if (pack.hasTiles) ready.push({ theme, cellKey: pack.cellKey, unsure: true });
    }
    if (JSON.stringify(snapshot) === JSON.stringify({ cellKey, ready })) return;
    snapshot = { cellKey, ready };
    listeners.forEach((listener) => listener());
  }

  // ── The network ──

  let cuts = 0;
  let isCut = false;

  const hasSignal = (): boolean => !isCut && deps.isOnline();

  function heardOfTheNetwork(connected: boolean): void {
    if (!connected && !isCut) cuts++;
    isCut = !connected;
    lookAtTheClock();
    // It may be the signal coming back. What waits for it does not wait for the next poll.
    if (connected) void run();
  }

  /** The app has just noticed that there is no signal. What failed a moment ago without a reason has one now. */
  function theSignalWent(): void {
    if (download) download.lostSignal = true;
    for (const [key, failure] of Object.entries(failures)) {
      if (!isUnexplained(failure.reason) || now - failure.at > NOTICED_LATE_MS) continue;
      failure.reason = 'network';
      logger.info('[OfflineMap] that failure was the signal', { reason: failure.reason, attempt: failure.attempts });
      if (failure.download) void save(key);
    }
    for (const [name, times] of unexplainedAt) {
      const wereTheSignal = times.filter((at) => now - at <= NOTICED_LATE_MS).length;
      const pack = find(name);
      if (pack) pack.brokenAttempts = Math.max(0, (pack.brokenAttempts ?? 0) - wereTheSignal);
    }
    // The older ones stay counted: they were not this cut, and no later one can explain them.
    unexplainedAt.clear();
  }

  // ── Time ──

  let now = Date.now();
  let onlineFor = 0;
  let lookedAt = now;
  let wasOnline = false;
  let signalBackAt = now;

  function lookAtTheClock(): void {
    const at = Date.now();
    const passed = Math.max(0, at - lookedAt);
    const online = hasSignal();
    now += passed;
    if (online && !wasOnline) signalBackAt = now;
    if (!online && wasOnline) theSignalWent();
    if (online && wasOnline && passed <= CLOSED_AFTER_MS) onlineFor += passed;
    // A download that waits for its style without signal is as quiet as one that ended without a
    // word. So its quiet minute starts when the signal is back.
    if (!online && download) download.heardAt = onlineFor;
    lookedAt = at;
    wasOnline = online;
  }

  // ── How long the person has been here ──

  async function loadStays(): Promise<CellStay[]> {
    try {
      const parsed: unknown = JSON.parse((await answer(storage.getItem(STAYS_KEY))) ?? '[]');
      // A date to come is from a clock that was wrong.
      return Array.isArray(parsed) ? (parsed as CellStay[]).filter((stay) => stay.stayedMs >= 0 && stay.until <= now) : [];
    } catch {
      return [];
    }
  }

  function lookAtThePerson(point: LatLng | null): void {
    // The first position of a session is what the last one left written, unless there was none.
    const isNew = !!point && lastPoint !== undefined && (point.lat !== lastPoint?.lat || point.lng !== lastPoint?.lng);
    const passed = now - lastLook;
    const watched = passed <= CLOSED_AFTER_MS ? passed : 0;
    lastPoint = point;
    lastLook = now;
    if (!cellKey) return;
    const before = stays![0];
    stays = stayIn(stays!, cellKey, { now, watched, isNew });
    const inMinutes = (stay: CellStay | undefined): string => `${stay?.cellKey} ${Math.floor((stay?.stayedMs ?? 0) / 60_000)}`;
    // Written once a minute at most, and no more when it is enough.
    if (inMinutes(stays[0]) === inMinutes(before)) return;
    void answer(storage.setItem(STAYS_KEY, JSON.stringify(stays))).catch(() => {});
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

  /** The styles that were seen drawn, in this revision of the maps. */
  async function loadProvenStyles(): Promise<void> {
    await Promise.all(THEMES.map(async (theme) => {
      const drawnAt = await answer(storage.getItem(styleKey(theme))).catch(() => null);
      if (drawnAt === String(OFFLINE_MAP_REVISION)) provenStyles.add(mapStyleFor(theme));
    }));
  }

  /** Keeps what the next session has to know of a pack, as it is now. */
  async function save(name: string): Promise<void> {
    saved ??= {};
    const pack = find(name);
    const failure = failures[name]?.reason === 'network' ? undefined : failures[name];
    if (pack || failures[name] || download?.name === name) {
      const unfinished = !pack?.complete || pack.unsettledSince !== undefined || undefined;
      saved[name] = { lastUsedAt: pack?.lastUsedAt ?? 0, styleURL: pack?.styleURL, unfinished, goneOver: pack?.goneOver?.times ? pack.goneOver : undefined, failure };
    } else {
      delete saved[name];
    }
    try {
      await answer(storage.setItem(META_KEY, JSON.stringify(saved)));
    } catch {
      // A full phone. Only the order of deletion is lost: what is on the phone is read from the SDK.
    }
  }

  // ── Failures ──

  /** `details` only for a pack: what failed was a download, and not a question. */
  function fail(key: string, what: string, reason: OfflineFailureReason, gained = false, details?: Record<string, string | number>): void {
    lookAtTheClock();
    const before = failures[key];
    const inARow = gained ? undefined : before;
    const failure: OfflineFailure = { reason, attempts: (inARow?.attempts ?? 0) + 1, at: now, download: !!details, quickTries: inARow?.quickTries };
    failures[key] = failure;
    const facts = { ...details, reason, attempt: failure.attempts };
    logger.warn(`[OfflineMap] ${what}`, { ...facts, retry_in_s: offlineRetryWaitMs(failure) / 1000 });
    const lasting = reason === 'no-space' || reason === 'limit';
    if (failure.attempts === (lasting ? 1 : REPORT_AT_ATTEMPT)) trackEvent('offline_map_failed', { what, ...facts });
    if (isUnexplained(reason)) deps.recheckNetwork();
  }

  function countQuickTry(key: string): void {
    const failure = failures[key];
    if (failure && now - failure.at < offlineRetryWaitMs(failure)) failure.quickTries = (failure.quickTries ?? 0) + 1;
  }

  function downloadFailed(mine: Download, said: OfflineFailureReason): void {
    lookAtTheClock();
    const reason = isUnexplained(said) && mine.lostSignal ? 'network' : said;
    if (download === mine) download = null;
    const pack = find(mine.name);
    const partial = !mine.whole && !isWhole(mine.completed, mine.required);
    if (pack && partial && mine.resumed && !mine.gained && (reason === 'stalled' || reason === 'other') && !startedOver.has(mine.name)) {
      pack.brokenAttempts = (pack.brokenAttempts ?? 0) + 1;
      if (reason === 'other') unexplainedAt.set(mine.name, [...(unexplainedAt.get(mine.name) ?? []), now]);
    }
    fail(mine.name, 'pack failed', reason, mine.gained, {
      theme: themeOf(mine.styleURL),
      percent: mine.required ? Math.floor((100 * mine.completed) / mine.required) : 0,
      downloaded_mb: megabytes(mine.fetched),
    });
    void save(mine.name);
  }

  // ── What the SDK says ──

  function hear(mine: Download, status: OfflinePackStatus): void {
    const completed = status.completedResourceCount ?? 0;
    const fetched = status.loadedResourceSize ?? 0;
    lookAtTheClock();
    mine.heardAt = onlineFor;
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
    // The library stops listening right after this.
    if (status.state === 'complete') void Promise.resolve().then(() => listen(status.name));
    if (download?.name !== status.name) return;
    hear(download, status);
    if (status.state === 'complete') {
      download.ended = true;
      void run();
    }
  };

  const onError: OnError = (_pack, error) => {
    logger.debug('[OfflineMap] the SDK said', { pack: error.name, message: error.message });
    const words = offlineFailureReason(error.message ?? '');
    // The load this one took the place of (a resume does that).
    if (words === 'canceled') return;
    lookAtTheClock();
    if (words === 'stopped' && now - (deletedAt.get(error.name) ?? -Infinity) < ENDS_AFTER_DELETE_MS) {
      // The load of the pack that was deleted, and not of the new one with its name. It ends once.
      deletedAt.delete(error.name);
      return;
    }
    const reason = words === 'stopped' ? 'no-space' : words;
    const pack = find(error.name);
    if (download?.name === error.name) {
      downloadFailed(download, reason);
    } else if (pack?.complete) {
      // The tiles were done and the style did not arrive.
      pack.complete = false;
      publish();
      fail(pack.name, 'the style of a pack failed', isUnexplained(reason) && !hasSignal() ? 'network' : reason, false, { theme: themeOf(pack.styleURL) });
      void save(pack.name);
    }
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
    const hasTiles = isWhole(status?.completedResourceCount, status?.requiredResourceCount);
    return {
      name: handle.name,
      cellKey: named.cellKey,
      styleURL,
      revision: named.revision,
      // The counts are of the tiles. A download that was not seen to end can be without its style.
      complete: hasTiles && !memory?.unfinished,
      hasTiles,
      // The same with a date to come: it would never be gone over again.
      goneOver: memory?.goneOver && memory.goneOver.at <= now ? memory.goneOver : { times: 0, at: 0 },
      tilePacks: bounds ? offlineTilePacks(bounds, styleURL) : [],
      // A date to come is from a clock that was wrong, and would keep the pack forever. An hour more is only a clock that was moved.
      lastUsedAt: memory && memory.lastUsedAt < now + DAY_MS ? memory.lastUsedAt : 0,
    };
  }

  /** What an earlier session could not download, and why. After a day it starts from zero. */
  function recall(memory: Record<string, SavedPack>): void {
    for (const [name, { failure }] of Object.entries(memory)) {
      if (failure && failure.at <= now && now - failure.at < DAY_MS) failures[name] = failure;
    }
  }

  /** On Android this stops the screen for an instant, so it runs once per session, and after some failures. */
  async function readPacks(): Promise<void> {
    try {
      await answer(deps.sdkReady());
      if (!saved) {
        await loadProvenStyles();
        recall((saved = await loadSaved()));
      }
      const memory = saved;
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
      for (const name of Object.keys(memory)) if (!find(name) && !failures[name]) delete memory[name];
      delete failures['read-packs'];
      logger.info('[OfflineMap] packs on this phone', {
        complete: read.filter((p) => p.complete).length,
        half: read.filter((p) => !p.complete).length,
        styles_drawn: THEMES.filter((theme) => provenStyles.has(mapStyleFor(theme))).join(' ') || 'none',
        tile_packs: new Set(read.flatMap((p) => p.tilePacks)).size,
      });
    } catch (error) {
      fail('read-packs', 'could not read the packs on this phone', reasonOf(error));
    }
    publish();
  }

  async function lookUp(key: string): Promise<void> {
    countQuickTry(`look-up ${key}`);
    try {
      const region = await answer(deps.lookUpRegion(cellCenter(key)!));
      if (region && region.cellKey !== key) throw new Error('the server answered for another cell');
      regions[key] = region && packBounds(region);
      if (!region) logger.info('[OfflineMap] no streets in this area, nothing to download');
    } catch (error) {
      logger.debug('[OfflineMap] look-up', { cell: key, message: textOf(error) });
      fail(`look-up ${key}`, 'could not ask for the streets of this area', hasSignal() ? reasonOf(error) : 'network');
    }
  }

  /** From here a download is in progress, before anything is awaited. */
  function begin(name: string, styleURL: string, resumed: boolean): Download {
    lookAtTheClock();
    countQuickTry(name);
    download = {
      name, styleURL, resumed, whole: !!find(name)?.hasTiles, startedAt: now, heardAt: onlineFor, gainedAt: onlineFor, ended: false,
      completed: 0, required: 0, bytes: 0, fetched: 0, gained: false, lostSignal: false,
    };
    return download;
  }

  /** The library only hears about packs created since the app opened, and until it says one is complete. */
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
    // Before it exists: an app killed right now would leave a pack that nobody knows is without its style.
    void save(name);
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
    packs = [...packs, { name, cellKey: cell, styleURL, revision: OFFLINE_MAP_REVISION, complete: false, hasTiles: false, tilePacks, lastUsedAt: now }];
    logger.info('[OfflineMap] downloading', { theme: themeOf(styleURL), resumed: false, tile_packs: tilePacks.length });
    await save(name);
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
    await save(name);
  }

  async function check(name: string): Promise<void> {
    const mine = download!;
    mine.heardAt = onlineFor;
    const status = await handleOf(name).then((handle) => handle && answer(handle.status())).catch(() => undefined);
    // An error, or a new try, arrived meanwhile.
    if (download !== mine) return;
    if (status) hear(mine, status);
    // Also without having said that it ended: one that had nothing to fetch ends without a word.
    if (status && isWhole(status.completedResourceCount, status.requiredResourceCount)) return finish(mine);
    if (mine.ended) downloadFailed(mine, 'incomplete');
  }

  async function finish(mine: Download): Promise<void> {
    download = null;
    const pack = find(mine.name);
    if (!pack) return;
    const wasComplete = pack.complete;
    pack.complete = pack.hasTiles = true;
    pack.brokenAttempts = 0;
    pack.goneOver = mine.whole ? { times: (pack.goneOver?.times ?? 0) + 1, at: now } : undefined;
    // All the counts are of the tiles. Its style can be on its way, and fail. Until that is known the
    // failures before this one still count, or a style that never arrives would be tried every minute.
    pack.unsettledSince = onlineFor;
    pack.lastUsedAt = now;
    publish();
    const facts = {
      theme: themeOf(mine.styleURL),
      mb: megabytes(mine.bytes),
      downloaded_mb: megabytes(mine.fetched),
      seconds: Math.round((now - mine.startedAt) / 1000),
      resumed: mine.resumed,
    };
    logger.info(wasComplete ? '[OfflineMap] pack gone over' : '[OfflineMap] pack ready', facts);
    if (!wasComplete) trackEvent('offline_map_ready', facts);
    await save(pack.name);
  }

  async function touch(name: string): Promise<void> {
    const pack = find(name)!;
    pack.lastUsedAt = now;
    if (pack.unsettledSince !== undefined) delete failures[name];
    pack.unsettledSince = undefined;
    await save(name);
  }

  async function remove(name: string, why: string): Promise<void> {
    const pack = find(name)!;
    const facts = { theme: themeOf(pack.styleURL), why };
    deletedAt.set(name, now);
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
    // What it had is not forgotten: starting it over is only a gain if it gets further.
    if (why === 'broken') startedOver.add(name);
    else reached.delete(name);
    publish();
    logger.info('[OfflineMap] pack deleted', facts);
    await save(name);
  }

  function drewWithoutSignal(theme: MapThemeName, drew: boolean): void {
    const styleURL = mapStyleFor(theme);
    const isNews = drew !== provenStyles.has(styleURL) || (!drew && packs.some((p) => p.styleURL === styleURL));
    if (!sdk || !isNews) return;
    if (drew) {
      provenStyles.add(styleURL);
    } else {
      provenStyles.delete(styleURL);
      for (const pack of packs) {
        if (pack.styleURL !== styleURL || !pack.complete) continue;
        // With signal it is asked for again.
        pack.complete = false;
        void save(pack.name);
      }
      publish();
    }
    logger.info('[OfflineMap] a map without signal', { theme, style: drew ? 'drawn' : 'missing' });
    void answer(storage.setItem(styleKey(theme), drew ? String(OFFLINE_MAP_REVISION) : '')).catch(() => {});
    void run();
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
        stays ??= await loadStays();
        const point = await answer(Promise.resolve().then(deps.readPosition)).catch(() => null);
        if (!mounts) return;
        cellKey = point && gridCellKey(point.lat, point.lng);
        lookAtTheClock();
        lookAtThePerson(point);
        publish();
        // No await from here to the first line of the step: what is decided is still true when it starts.
        const action = decideOfflineMapAction({
          now, onlineFor, online: hasSignal(), signalBackAt, cellKey, stayedMs: stays[0]?.stayedMs ?? 0, styleURL: deps.styleURL(), provenStyles: [...provenStyles],
          packs: packsRead ? packs : null, regions, download, failures,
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
      // Not before the app is up: NetInfo drops the listeners it had when the app configures it.
      const ignore = deps.watchNetwork(heardOfTheNetwork);
      void run();
      const timer = setInterval(() => void run(), pollMs);
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        clearInterval(timer);
        ignore();
        isCut = false;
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
    cutOff: () => (isCut ? cuts : null),
    drewWithoutSignal,
  };
}
