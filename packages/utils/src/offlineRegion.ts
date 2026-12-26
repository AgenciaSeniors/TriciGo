// ============================================================
// TriciGo — offline map packs: what to do next
//
// The pure half of the offline maps of the rider and driver apps: which pack
// the phone needs, when to download it, finish it, try again and delete, and
// which theme a map can draw without signal. No React, no Mapbox, no storage:
// offlineMapSync.ts runs these decisions, one copy for both apps.
//
// Cuba is split into ~13 km cells and a pack is one cell in one style.
// Why a grid and not municipalities: street_intersections.municipality is dirty
// (500 distinct values, NULLs, spans of 0.00° to 0.55°), and a uniform grid
// gives names that never change.
// ============================================================

import { mapStyleFor, type MapThemeName } from './mapBrand';
import { MAP_STYLE_DARK, MAP_STYLE_LIGHT, MAP_STYLE_NAV_NIGHT } from './mapStyles';

/** Side of a cell in degrees (~13 km in Cuba). The server cuts the same grid (00369). */
export const OFFLINE_GRID_DEG = 0.12;

/** Zooms a pack covers. z17-18, at the pickup, are drawn from the z16 tiles. */
export const OFFLINE_PACK_MIN_ZOOM = 10;
export const OFFLINE_PACK_MAX_ZOOM = 16;

/**
 * Raise it when a style changes under the same URL, or when the zooms above do.
 * Each phone then makes its packs again as the person visits each cell, and the
 * old one stays until the new one is complete. It costs people data: the style and
 * whatever is new, because tiles already on the phone are not fetched again. The
 * numbers are in docs/QA_OFFLINE_MAP.md.
 */
export const OFFLINE_MAP_REVISION = 1;

/**
 * How many different tile packs we keep on a phone. Mapbox stops at 750 and does
 * not say whether a style made of three tilesets counts as one or as three, so
 * this fits both ways with the pack being downloaded on top (14 at most).
 * Havana and its surroundings are 81.
 */
export const OFFLINE_TILE_PACK_BUDGET = 220;

/** Mapbox-style bounds: [lng, lat] corners. */
export interface RegionBounds {
  ne: [number, number];
  sw: [number, number];
}

export interface LatLng {
  lat: number;
  lng: number;
}

// ── The grid ─────────────────────────────────────────────────

/** Stable key of the cell that contains the point: `cell_192_-687`. */
export function gridCellKey(lat: number, lng: number): string {
  return `cell_${Math.floor(lat / OFFLINE_GRID_DEG)}_${Math.floor(lng / OFFLINE_GRID_DEG)}`;
}

/**
 * The middle of a cell. The server is asked for this point and not for where the
 * person is: the answer is the same for the whole cell, and a point on an edge
 * cannot fall in one cell here and in the next one there.
 */
export function cellCenter(cellKey: string): LatLng | null {
  const match = /^cell_(-?\d+)_(-?\d+)$/.exec(cellKey);
  if (!match) return null;
  return { lat: (Number(match[1]) + 0.5) * OFFLINE_GRID_DEG, lng: (Number(match[2]) + 0.5) * OFFLINE_GRID_DEG };
}

/** The whole cell, for a pack whose own bounds cannot be read. */
export function cellBounds(cellKey: string): RegionBounds | null {
  const center = cellCenter(cellKey);
  if (!center) return null;
  const half = OFFLINE_GRID_DEG / 2;
  return { sw: [center.lng - half, center.lat - half], ne: [center.lng + half, center.lat + half] };
}

const MIN_SIDE_DEG = 0.02;

/**
 * What to download for the streets of a cell. 70 of the 514 cells with streets
 * have a single crossing, a point: those get ~2 km around it.
 */
export function packBounds({ ne, sw }: RegionBounds): RegionBounds {
  const grow = (from: number, to: number): [number, number] =>
    to - from >= MIN_SIDE_DEG ? [from, to] : [(from + to - MIN_SIDE_DEG) / 2, (from + to + MIN_SIDE_DEG) / 2];
  const [west, east] = grow(sw[0], ne[0]);
  const [south, north] = grow(sw[1], ne[1]);
  return { sw: [west, south], ne: [east, north] };
}

// ── The name of a pack ───────────────────────────────────────

const STYLE_PREFIX = 'mapbox://styles/mapbox/';

/** `cell_192_-687_dark-v11_r1`. The style is in the name, so two themes never fight for one pack. */
export function offlinePackName(cellKey: string, styleURL: string, revision: number = OFFLINE_MAP_REVISION): string {
  return `${cellKey}_${styleURL.slice(styleURL.lastIndexOf('/') + 1)}_r${revision}`;
}

/**
 * Reads a name back. Before TG-8 a pack was named only by its cell: that is
 * revision 1, and its style is in the pack's own metadata. Anything else (the
 * first builds had one pack for all Havana) is not from the grid.
 */
export function parseOfflinePackName(name: string): { cellKey: string | null; styleURL: string | null; revision: number } {
  const own = /^(cell_-?\d+_-?\d+)_(.+)_r(\d+)$/.exec(name);
  if (own) return { cellKey: own[1]!, styleURL: `${STYLE_PREFIX}${own[2]}`, revision: Number(own[3]) };
  return { cellKey: cellCenter(name) ? name : null, styleURL: null, revision: cellCenter(name) ? 1 : 0 };
}

// ── What counts against the limit ────────────────────────────

/**
 * Mapbox downloads and counts whole tile packs, not tiles: one per tile of the
 * index zoom, with every tile under it down to the last zoom of its group.
 * https://docs.mapbox.com/android/maps/guides/offline/concepts/
 */
const TILE_PACK_GROUPS = [
  { index: 0, from: 0, to: 5 },
  { index: 6, from: 6, to: 10 },
  { index: 11, from: 11, to: 14 },
  { index: 12, from: 15, to: 16 },
];

/**
 * The tilesets each style asks for, with their last zoom (measured 2026-08-20 on
 * the Styles API). light-v11 and dark-v11 ask for the same ones, so two themes of
 * one cell share every tile pack. navigation-night-v1 shares none: no map draws
 * it any more (D22), but its packs are on drivers' phones.
 */
const STYLE_TILESETS: Record<string, { id: string; maxZoom: number }[]> = {
  [MAP_STYLE_LIGHT]: [{ id: 'light-dark', maxZoom: 16 }],
  [MAP_STYLE_DARK]: [{ id: 'light-dark', maxZoom: 16 }],
  [MAP_STYLE_NAV_NIGHT]: [{ id: 'night', maxZoom: 16 }, { id: 'traffic', maxZoom: 14 }, { id: 'incidents', maxZoom: 14 }],
};

/** Slippy-map column of a longitude, and row of a latitude (rows grow southward). */
function tileColumn(lng: number, z: number): number {
  return Math.floor(((lng + 180) / 360) * 2 ** z);
}
function tileRow(lat: number, z: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z);
}

/** Keys of the tile packs that `bounds` needs in `styleURL`. The same key is the same download. */
export function offlineTilePacks(bounds: RegionBounds, styleURL: string): string[] {
  const keys: string[] = [];
  for (const tileset of STYLE_TILESETS[styleURL] ?? [{ id: styleURL, maxZoom: OFFLINE_PACK_MAX_ZOOM }]) {
    const lastZoom = Math.min(OFFLINE_PACK_MAX_ZOOM, tileset.maxZoom);
    for (const { index, from, to } of TILE_PACK_GROUPS) {
      if (to < OFFLINE_PACK_MIN_ZOOM || from > lastZoom) continue;
      for (let x = tileColumn(bounds.sw[0], index); x <= tileColumn(bounds.ne[0], index); x++) {
        for (let y = tileRow(bounds.ne[1], index); y <= tileRow(bounds.sw[1], index); y++) {
          keys.push(`${tileset.id}/${index}/${x}/${y}`);
        }
      }
    }
  }
  return keys;
}

// ── Failures ─────────────────────────────────────────────────

/** `incomplete`: it ended short of tile packs, and the SDK does not say why. `other`: it says something that is none of these. */
export type OfflineFailureReason = 'network' | 'no-space' | 'limit' | 'stalled' | 'incomplete' | 'other';

export interface OfflineFailure {
  reason: OfflineFailureReason;
  /** Failures in a row that got nothing further. */
  attempts: number;
  /** When the last one was, in the `now` of the situation. */
  at: number;
  /** A pack, and not a question to the server or the phone: trying again can cost the person data. */
  download: boolean;
  /** Tries of these failures that did not wait, because the signal was back. */
  quickTries?: number;
}

/**
 * What the SDK's error is about. Only its text reaches JavaScript, so this reads the words of
 * Mapbox's store. A tile pack it cannot fetch is no error for it, and has no words: see `check` in
 * offlineMapSync.ts. `canceled` is not a failure: a newer load of the same pack took its place.
 * `stopped` is a load without room on the phone, or one that was canceled: the store has one text for both.
 */
export function offlineFailureReason(message: string): OfflineFailureReason | 'canceled' | 'stopped' {
  if (/load was cancel/i.test(message)) return 'stopped';
  if (/cancel|same identifier/i.test(message)) return 'canceled';
  if (/no space|disk space|disk quota|disk[ _]?(is )?full|not enough (space|storage)|enospc/i.test(message)) return 'no-space';
  if (/tile.*(limit|exceed|maximum allowed)|(limit|exceed).*tile/i.test(message)) return 'limit';
  if (/network|internet|offline|connect|host|timed? ?out|unreachable|socket|\bdns\b|\bssl\b|\btls\b/i.test(message)) return 'network';
  return 'other';
}

/** Under the 30 s poll of the driver app, so the next poll is already the first retry. */
const RETRY_FIRST_MS = 25_000;
/** The signal comes back, and asking costs nothing. */
const RETRY_MAX_MS = 30 * 60_000;
/** What fails for another reason can fail all day, and every try can fetch what the phone then loses. */
const RETRY_MAX_DOWNLOAD_MS = 6 * 60 * 60_000;
/**
 * What failed for the signal is tried as soon as it is back, up to these times in a row with nothing
 * gained. On a line that falls every minute, all day, each one can fetch what the phone then loses.
 */
const QUICK_TRIES = 3;

/** How long to wait after a failure. A full phone does not get better in seconds. */
export function offlineRetryWaitMs({ reason, attempts, download }: OfflineFailure): number {
  const first = reason === 'no-space' || reason === 'limit' ? RETRY_MAX_MS : RETRY_FIRST_MS;
  const most = download && reason !== 'network' ? RETRY_MAX_DOWNLOAD_MS : RETRY_MAX_MS;
  return Math.min(first * 2 ** (attempts - 1), most);
}

// ── How long the person has been here ────────────────────────

/**
 * A new area is paid for when the person has been in it this long, and not when they come into it. From
 * Havana to Santiago there are 83, some 9 minutes in each (Eduardo, 2026-12-23).
 */
export const STAY_BEFORE_DOWNLOAD_MS = 15 * 60_000;
/**
 * A person who comes back before this goes on counting. It is for whoever works around the edge of two
 * areas, or lives there. Longer, and the way back of a trip would add up with the way there.
 */
const STAY_KEPT_FOR_MS = 60 * 60_000;

/** The time a person has been in a cell, up to STAY_BEFORE_DOWNLOAD_MS. */
export interface CellStay {
  cellKey: string;
  stayedMs: number;
  /** The last moment that counted (epoch ms). */
  until: number;
}

/**
 * The stays, the cell of now first, after one more look at where the person is.
 *
 * The time since the last look counts if the app was awake (`watched`). If it was closed or asleep, the
 * position it finds can be from hours ago and from another place: that time counts when the GPS gives a
 * new one (`isNew`), if it is in the same cell. The time from one cell to another counts for neither.
 */
export function stayIn(stays: CellStay[], cellKey: string, { now, watched, isNew }: { now: number; watched: number; isNew: boolean }): CellStay[] {
  const kept = stays.find((stay) => stay.cellKey === cellKey);
  const others = stays.filter((stay) => stay !== kept && now - stay.until < STAY_KEPT_FOR_MS);
  if (!kept || kept !== stays[0]) {
    const stayedMs = kept && now - kept.until < STAY_KEPT_FOR_MS ? kept.stayedMs : 0;
    return [{ cellKey, stayedMs, until: now }, ...others];
  }
  const until = isNew ? now : Math.min(now, kept.until + watched);
  return [{ cellKey, stayedMs: Math.min(kept.stayedMs + until - kept.until, STAY_BEFORE_DOWNLOAD_MS), until }, ...others];
}

// ── The next step ────────────────────────────────────────────

/** A pack that is on the phone, whole or half. */
export interface OfflinePack {
  name: string;
  /** Null for a pack that is not from the grid. */
  cellKey: string | null;
  styleURL: string;
  revision: number;
  /** The SDK has all its tiles and nothing failed since. Of its style the SDK says nothing: see `provenStyles`. */
  complete: boolean;
  /** All its tiles are here, whatever is known of its style. */
  hasTiles: boolean;
  /** What it adds to the limit (offlineTilePacks). */
  tilePacks: string[];
  /** Epoch ms; 0 when unknown. */
  lastUsedAt: number;
  /** Just completed, at this `onlineFor`: its style can still fail. */
  unsettledSince?: number;
  /**
   * How many times the SDK has gone over it with all its tiles already here, and when it last did (epoch
   * ms). Undefined for a pack made in this session: that is for the next one.
   */
  goneOver?: { times: number; at: number };
  /** Tries to finish it that got nothing further, and not for something that could not be fetched. */
  brokenAttempts?: number;
  /** The phone did not delete it when asked. It keeps counting, and is not asked again until the app restarts. */
  stuck?: boolean;
}

/** The download in progress. The SDK is given one at a time. */
export interface OfflineDownload {
  name: string;
  /** `onlineFor` when the SDK last said anything about it, or when the signal came back. */
  heardAt: number;
  /** `onlineFor` when it last got something further. */
  gainedAt: number;
  /** The SDK said it ended. Its store has the last word. */
  ended: boolean;
}

export interface OfflineMapSituation {
  /** Epoch ms. It never goes back: people in Cuba move their phone's clock by an hour. */
  now: number;
  /**
   * How long this session has had the app running and a connection, in ms. A download is
   * timed with this: it gets nothing in a phone without signal or with the app closed.
   */
  onlineFor: number;
  online: boolean;
  /** When the signal last came back, in the `now` of the situation. */
  signalBackAt: number;
  /** Cell where the person is, null until the first position. */
  cellKey: string | null;
  /** How long they have been in it (stayIn). */
  stayedMs: number;
  /** Style the maps draw, null while it is not known. */
  styleURL: string | null;
  /** Styles that a map has drawn without signal, so they are on the phone. The SDK never says it. */
  provenStyles: string[];
  /** Packs on the phone, null until they have been read. */
  packs: OfflinePack[] | null;
  /** Streets of each cell already asked for; null where there are none. */
  regions: Record<string, RegionBounds | null>;
  download: OfflineDownload | null;
  /** By pack name, `look-up <cell>` or `read-packs`. */
  failures: Record<string, OfflineFailure>;
}

export type OfflineMapAction =
  | { do: 'read-packs' }
  | { do: 'look-up'; cellKey: string }
  | { do: 'download'; name: string; cellKey: string; styleURL: string; bounds: RegionBounds }
  | { do: 'resume'; name: string }
  | { do: 'check'; name: string }
  | { do: 'give-up'; name: string }
  | { do: 'delete'; name: string; why: 'replaced' | 'broken' | 'over-budget' }
  | { do: 'touch'; name: string }
  | { do: 'wait'; why: OfflineMapWait };

export type OfflineMapWait =
  | 'no-position' | 'no-style' | 'offline' | 'just-arrived' | 'no-streets' | 'downloading' | 'retry-later' | 'ready';

/** Quiet time after which the SDK is asked how the download goes: some ends send no event. */
export const CHECK_AFTER_MS = 60_000;
/** A tile pack can be 1 MB, minutes on a bad line, and a resume starts it again. So this is long. */
const STALLED_AFTER_MS = 20 * 60_000;
/** How often the pack in use is marked as used. */
const TOUCH_AFTER_MS = 60 * 60_000;
/** After this without an error the style, whose end nobody announces, is taken as loaded. */
const SETTLES_AFTER_MS = 2 * 60_000;
/**
 * How long until the SDK goes again over a pack whose style nobody has seen drawn. A style cut in the
 * middle takes a few short sessions on a bad line, and one that is here is only checked with the server.
 */
const goOverAgainAfterMs = (times: number): number => (times ? Math.min(60 * 60_000 * 2 ** (times - 1), 24 * 60 * 60_000) : 0);
const BROKEN_AFTER_ATTEMPTS = 2;

/**
 * The next step, from how things are right now. Pure: the runner reads
 * everything again and asks again after each step, so an answer that arrives
 * late never acts on what was true when it was asked.
 *
 * Deleting comes last, when the pack the map needs here is already complete. And one that a map
 * could draw goes only when the style of the new one has been drawn without signal (packToDelete).
 */
export function decideOfflineMapAction(s: OfflineMapSituation): OfflineMapAction {
  const wait = (why: OfflineMapWait): OfflineMapAction => ({ do: 'wait', why });
  const holds = (key: string): boolean => {
    const failure = s.failures[key];
    if (!failure) return false;
    const quick = failure.reason === 'network' && s.signalBackAt > failure.at && (failure.quickTries ?? 0) < QUICK_TRIES;
    return s.now - failure.at < (quick ? RETRY_FIRST_MS : offlineRetryWaitMs(failure));
  };

  // Also without signal: a map has to know what it can draw.
  if (!s.packs) return holds('read-packs') ? wait('retry-later') : { do: 'read-packs' };

  if (s.download) {
    const { name, ended, heardAt, gainedAt } = s.download;
    if (ended || s.onlineFor - heardAt >= CHECK_AFTER_MS) return { do: 'check', name };
    if (s.onlineFor - gainedAt >= STALLED_AFTER_MS) return { do: 'give-up', name };
    return wait('downloading');
  }

  if (!s.cellKey) return wait('no-position');
  if (!s.styleURL) return wait('no-style');
  const { cellKey, styleURL } = s;
  const needed = s.packs.find((p) => p.cellKey === cellKey && p.styleURL === styleURL && p.revision === OFFLINE_MAP_REVISION);

  const name = needed?.name ?? offlinePackName(cellKey, styleURL);
  const phoneIsFull = Object.keys(s.failures).some(
    (key) => (s.failures[key]!.reason === 'no-space' || s.failures[key]!.reason === 'limit') && holds(key),
  );
  const held = phoneIsFull || holds(name);

  if (needed?.complete) {
    const { unsettledSince, lastUsedAt, goneOver } = needed;
    const settling = unsettledSince !== undefined && s.onlineFor - unsettledSince < SETTLES_AFTER_MS;
    // Nothing is deleted on account of a pack that can still turn out to have no style.
    if (settling) return wait('ready');
    if (unsettledSince !== undefined || s.now - lastUsedAt >= TOUCH_AFTER_MS) return { do: 'touch', name };
    const proven = s.provenStyles.includes(styleURL);
    // Its style can have been cut in the middle with nobody to say so. Asking for it again is what brings it.
    const due = !proven && !!goneOver && s.now - goneOver.at >= goOverAgainAfterMs(goneOver.times);
    if (due && s.online && !held) return { do: 'resume', name };
    return packToDelete(s.packs, needed, proven) ?? wait('ready');
  }

  if (!s.online) return wait('offline');
  if (held) return wait('retry-later');

  if (needed) {
    const broken = (needed.brokenAttempts ?? 0) >= BROKEN_AFTER_ATTEMPTS && !needed.stuck;
    return broken ? { do: 'delete', name, why: 'broken' } : { do: 'resume', name };
  }

  // They can be just passing. What is already on the phone is another matter: it was paid for here.
  if (s.stayedMs < STAY_BEFORE_DOWNLOAD_MS) return wait('just-arrived');
  const region = s.regions[cellKey];
  if (region === undefined) return holds(`look-up ${cellKey}`) ? wait('retry-later') : { do: 'look-up', cellKey };
  if (region === null) return wait('no-streets');
  return { do: 'download', name, cellKey, styleURL, bounds: region };
}

/**
 * Called only with `needed`, the pack of this cell that the maps draw, complete and settled. `proven`
 * is whether its style is known to be here. Without that nothing goes that could be drawn when it cannot.
 */
function packToDelete(packs: OfflinePack[], needed: OfflinePack, proven: boolean): OfflineMapAction | null {
  const others = packs.filter((p) => p !== needed && !p.stuck);
  const isDrawn = ({ styleURL }: OfflinePack): boolean =>
    styleURL === needed.styleURL || styleURL === mapStyleFor('light') || styleURL === mapStyleFor('dark');

  // The other theme of this cell stays: its tiles are these same ones, and
  // automatic dark mode asks for it again every evening.
  const replaced = others.find(
    (p) => p.cellKey === needed.cellKey && (!isDrawn(p) || (p.styleURL === needed.styleURL && p.revision !== needed.revision)),
  );
  if (replaced && proven) return { do: 'delete', name: replaced.name, why: 'replaced' };

  if (new Set(packs.flatMap((p) => p.tilePacks)).size <= OFFLINE_TILE_PACK_BUDGET) return null;
  // Mapbox keeps each style once for all the packs: a pack in the style of `needed` can be drawn only if `needed` can.
  const canGo = (p: OfflinePack): boolean => proven || !p.hasTiles || p.styleURL === needed.styleURL;
  const worth = (p: OfflinePack): number => (!p.cellKey ? 0 : !isDrawn(p) ? 1 : !p.hasTiles ? 2 : 3);
  // By cell and not by pack: two themes share their tiles, so one alone frees nothing.
  const cellUsedAt = (p: OfflinePack): number =>
    Math.max(...packs.filter((q) => q.cellKey === p.cellKey).map((q) => q.lastUsedAt));
  const [first] = others
    .filter((p) => p.cellKey !== needed.cellKey && packs.every((q) => q.cellKey !== p.cellKey || canGo(q)))
    .sort((a, b) => worth(a) - worth(b) || cellUsedAt(a) - cellUsedAt(b) || a.lastUsedAt - b.lastUsedAt || (a.name < b.name ? -1 : 1));
  return first ? { do: 'delete', name: first.name, why: 'over-budget' } : null;
}

// ── What a map can draw ──────────────────────────────────────

/** A theme that can be drawn in a cell. */
export interface ThemeInCell {
  theme: MapThemeName;
  cellKey: string | null;
  /** Its tiles are here, and its style may not be: the app was closed before that was known. */
  unsure?: boolean;
}

/**
 * The theme a map should draw. With signal, the one the person has. Without it,
 * the style of a pack that is on the phone instead of a blank map: a style that
 * was never downloaded cannot be drawn, whatever tiles are there.
 *
 * `shown` is what this map has already loaded, and in which cell. It wins over
 * the other theme's pack, so a signal that comes and goes does not flip the
 * colours back and forth.
 *
 * `failed` are the themes that this map asked for without signal and did not get. The SDK does
 * not say whether the style of a pack is on the phone, so the map tries, and then takes the other.
 */
export function drawableMapTheme({ wanted, online, cellKey, ready, shown, failed }: {
  wanted: MapThemeName;
  online: boolean;
  cellKey: string | null;
  ready: ThemeInCell[];
  shown: ThemeInCell | null;
  failed: MapThemeName[];
}): MapThemeName {
  if (online) return wanted;
  const other: MapThemeName = wanted === 'dark' ? 'light' : 'dark';
  const packs = ready.filter((p) => !failed.includes(p.theme));
  const here = (theme: MapThemeName, unsure = false) => packs.some((p) => p.theme === theme && p.cellKey === cellKey && !!p.unsure === unsure);
  const anywhere = (theme: MapThemeName) => packs.some((p) => p.theme === theme);
  if (here(wanted)) return wanted;
  if (shown && shown.cellKey === cellKey) return shown.theme;
  if (here(other)) return other;
  if (here(wanted, true)) return wanted;
  if (shown) return shown.theme;
  return !anywhere(wanted) && anywhere(other) ? other : wanted;
}
