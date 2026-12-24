import { describe, it, expect } from 'vitest';
import {
  OFFLINE_GRID_DEG,
  OFFLINE_MAP_REVISION,
  OFFLINE_TILE_PACK_BUDGET,
  STAY_BEFORE_DOWNLOAD_MS,
  cellCenter,
  decideOfflineMapAction,
  drawableMapTheme,
  gridCellKey,
  offlineFailureReason,
  offlinePackName,
  offlineRetryWaitMs,
  offlineTilePacks,
  packBounds,
  parseOfflinePackName,
  stayIn,
  type CellStay,
  type OfflineDownload,
  type OfflineFailure,
  type OfflineMapSituation,
  type OfflinePack,
  type RegionBounds,
} from '../offlineRegion';
import { mapStyleFor } from '../mapBrand';
import { MAP_STYLE_DARK as DARK, MAP_STYLE_LIGHT as LIGHT, MAP_STYLE_NAV_NIGHT as NIGHT } from '../mapStyles';
import { tilePacksOf, tilesOf } from '../../../../tools/vitest/fake-mapbox-offline';

// Capitolio, Havana, and the streets of its cell as production answers them (2026-12-23).
const HAV = { lat: 23.1357, lng: -82.3666 };
const HAV_CELL = 'cell_192_-687';
const HAV_STREETS: RegionBounds = { sw: [-82.44, 23.04001], ne: [-82.32, 23.15983] };
const NOW = Date.UTC(2026, 11, 23, 12);
const MIN = 60_000;
/** The session has had two hours of signal, with the app open. */
const UP = 120 * MIN;

describe('the grid', () => {
  it('gives the same cell to two points close together, and another one past its edge', () => {
    expect(gridCellKey(HAV.lat, HAV.lng)).toBe(HAV_CELL);
    expect(gridCellKey(HAV.lat + 0.01, HAV.lng - 0.01)).toBe(HAV_CELL);
    expect(gridCellKey(HAV.lat + OFFLINE_GRID_DEG, HAV.lng)).toBe('cell_193_-687');
    expect(gridCellKey(-0.01, -0.01)).toBe('cell_-1_-1');
  });

  it('asks the server for the centre of the cell, which is in that cell and is not where the person is', () => {
    const center = cellCenter(HAV_CELL)!;
    expect(gridCellKey(center.lat, center.lng)).toBe(HAV_CELL);
    expect(center.lat).toBeCloseTo(23.1, 9);
    expect(center.lng).toBeCloseTo(-82.38, 9);
    expect(cellCenter('havana-primary')).toBeNull();
  });

  // The server floors in double precision too. A point on an edge could fall in one cell
  // here and in the next one there, and the pack would cover the wrong 13 km.
  it('never lands on an edge, for any cell of Cuba', () => {
    for (let lat = 165; lat <= 193; lat++) {
      for (let lng = -708; lng <= -617; lng++) {
        const center = cellCenter(`cell_${lat}_${lng}`)!;
        expect(gridCellKey(center.lat, center.lng)).toBe(`cell_${lat}_${lng}`);
      }
    }
  });
});

describe('the name of a pack', () => {
  it.each(['light', 'dark'] as const)('says the cell, the style and the revision, and reads back (%s)', (theme) => {
    const styleURL = mapStyleFor(theme);
    const name = offlinePackName(HAV_CELL, styleURL);
    expect(name).toBe(`cell_192_-687_${theme}-v11_r${OFFLINE_MAP_REVISION}`);
    expect(parseOfflinePackName(name)).toEqual({ cellKey: HAV_CELL, styleURL, revision: OFFLINE_MAP_REVISION });
    // The packs already on people's phones use these characters, so the SDK takes them.
    expect(name).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('knows a pack of an earlier build, whose style is not in the name', () => {
    expect(parseOfflinePackName(HAV_CELL)).toEqual({ cellKey: HAV_CELL, styleURL: null, revision: 1 });
  });

  it('knows nothing about a pack that is not from the grid', () => {
    expect(parseOfflinePackName('havana-primary')).toEqual({ cellKey: null, styleURL: null, revision: 0 });
  });
});

describe('what counts against the limit of the phone', () => {
  // Real street bounds of five cells, read from production on 2026-12-23.
  const cells: [string, RegionBounds][] = [
    ['Havana', HAV_STREETS],
    ['Havana, to the west', { sw: [-82.55971, 23.04023], ne: [-82.44, 23.10928] }],
    ['Santiago de Cuba', { sw: [-75.83998, 19.98412], ne: [-75.72062, 20.03999] }],
    ['Holguín', { sw: [-76.28568, 20.88002], ne: [-76.20079, 20.94841] }],
    ['a village with one crossing', { sw: [-76.49249, 20.51637], ne: [-76.49249, 20.51637] }],
  ];

  it.each(cells)('%s: the tile packs are the ones a count tile by tile gives', (_name, bounds) => {
    for (const style of [LIGHT, DARK, NIGHT]) {
      const counted = tilePacksOf(style, bounds.ne, bounds.sw, 10, 16);
      expect(offlineTilePacks(bounds, style)).toHaveLength(counted.length);
      expect(new Set(offlineTilePacks(bounds, style)).size).toBe(counted.length);
    }
  });

  it('counts tile packs, not tiles: the cell of the Capitolio is 748 tiles and 7 packs', () => {
    expect(tilesOf(HAV_STREETS.ne, HAV_STREETS.sw, 10, 16)).toHaveLength(748);
    expect(offlineTilePacks(HAV_STREETS, LIGHT)).toHaveLength(7);
  });

  it('light and dark share theirs, navigation-night shares nothing with them', () => {
    const light = offlineTilePacks(HAV_STREETS, LIGHT);
    expect(offlineTilePacks(HAV_STREETS, DARK)).toEqual(light);
    const night = offlineTilePacks(HAV_STREETS, NIGHT);
    expect(night.length).toBeGreaterThan(light.length);
    expect(night.filter((p) => light.includes(p))).toEqual([]);
  });

  it('two cells that touch share the tile packs on the border', () => {
    const next: RegionBounds = { sw: [-82.31999, 23.04008], ne: [-82.20082, 23.15998] };
    const both = new Set([...offlineTilePacks(HAV_STREETS, LIGHT), ...offlineTilePacks(next, LIGHT)]);
    expect(both.size).toBeLessThan(offlineTilePacks(HAV_STREETS, LIGHT).length + offlineTilePacks(next, LIGHT).length);
  });

  it('stays under the 750 of Mapbox even if a style of three tilesets counted three times, with one more pack coming in', () => {
    expect((OFFLINE_TILE_PACK_BUDGET + 14) * 3).toBeLessThanOrEqual(750);
  });

  it('gives a cell with one crossing something to download', () => {
    const { ne, sw } = packBounds({ sw: [-76.49249, 20.51637], ne: [-76.49249, 20.51637] });
    expect(ne[0] - sw[0]).toBeCloseTo(0.02, 9);
    expect(ne[1] - sw[1]).toBeCloseTo(0.02, 9);
    expect((ne[0] + sw[0]) / 2).toBeCloseTo(-76.49249, 9);
    // Streets with a real extent are left as they are.
    expect(packBounds(HAV_STREETS)).toEqual(HAV_STREETS);
  });
});

describe('the wait after a failure', () => {
  const waits = (reason: OfflineFailure['reason'], download = true) =>
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 50].map((attempts) => offlineRetryWaitMs({ reason, attempts, at: 0, download }) / 1000);

  it('grows, up to half an hour when it is the signal or a question that costs nothing', () => {
    expect(waits('network')).toEqual([25, 50, 100, 200, 400, 800, 1600, 1800, 1800, 1800]);
    expect(waits('other', false)).toEqual(waits('network'));
  });

  it('grows up to six hours for a pack that fails for another reason: each try can cost data', () => {
    expect(waits('stalled')).toEqual([25, 50, 100, 200, 400, 800, 1600, 3200, 6400, 21_600]);
    expect(waits('other')).toEqual(waits('stalled'));
    expect(waits('incomplete')).toEqual(waits('stalled'));
    expect(waits('no-space')).toEqual([1800, 3600, 7200, 14_400, 21_600, 21_600, 21_600, 21_600, 21_600, 21_600]);
  });

  it('the first one is over by the next poll of either app (30 s)', () => {
    expect(offlineRetryWaitMs({ reason: 'network', attempts: 1, at: 0, download: true })).toBeLessThan(30_000);
  });

  it('is the long one from the start where trying again soon changes nothing', () => {
    expect(waits('no-space')[0]).toBe(1800);
    expect(waits('limit')[0]).toBe(1800);
  });

  it.each([
    ['No space left on device', 'no-space'],
    ['Disk is full', 'no-space'],
    ['SQLite error: database or disk is full', 'no-space'],
    // Read in the binary of Mapbox's store (offlineManagerFacts.test.ts says which and how).
    ["The tile region 'cell_192_-687_dark-v11_r1' can't be loaded because it would increase the number of mapbox tiles to 751, which is beyond the maximum allowed 750 tiles. Please contact Mapbox if your use case requires a larger region size.", 'limit'],
    ['Group load with same identifier started', 'canceled'],
    // A full phone, and also a load that was canceled: offlineMapSync.ts knows which.
    ['Load was canceled', 'stopped'],
    ['Failed to resolve tileset descriptors: The available space on disk [8388608] is lower than low disk space abort threshold [12582912] and that does not allow to download file', 'no-space'],
    ['Tile store disk quota, including partial downloads, does not allow to download file', 'no-space'],
    ['Disk quota exceeded, failed to update entry', 'no-space'],
    ['Not enough disk space: 1024 bytes available but required 4096', 'no-space'],
    ["Failed to resolve tileset descriptors: Couldn't connect to server: net::ERR_INTERNET_DISCONNECTED", 'network'],
    ['Not connected', 'network'],
    ['Connection lost', 'network'],
    ['TILE_COUNT_EXCEEDED', 'limit'],
    ['Cancelled', 'canceled'],
    ['The Internet connection appears to be offline.', 'network'],
    ['Failed to resolve host', 'network'],
    ['Connection timed out', 'network'],
    ['TypeError: Network request failed', 'network'],
    ['Unexpected style response', 'other'],
    ['', 'other'],
  ])('reads "%s" as %s', (message, reason) => {
    expect(offlineFailureReason(message)).toBe(reason);
  });
});

// ── How long the person has been here ────────────────────────

describe('how long the person has been in a cell', () => {
  const NEXT = 'cell_192_-686';
  const stay = (cellKey: string, minutes: number, until = NOW): CellStay => ({ cellKey, stayedMs: minutes * MIN, until });
  const awake = (now: number) => ({ now, watched: 0.5 * MIN, isNew: false });
  const asleep = (now: number, isNew: boolean) => ({ now, watched: 0, isNew });

  it('is zero when they arrive, and the last cell is kept behind', () => {
    expect(stayIn([], HAV_CELL, awake(NOW))).toEqual([stay(HAV_CELL, 0)]);
    expect(stayIn([stay(HAV_CELL, 3)], NEXT, awake(NOW + MIN))).toEqual([stay(NEXT, 0, NOW + MIN), stay(HAV_CELL, 3)]);
  });

  it('grows with each look of an app that is awake, also if the position is the same', () => {
    expect(stayIn([stay(HAV_CELL, 3)], HAV_CELL, awake(NOW + 0.5 * MIN))).toEqual([stay(HAV_CELL, 3.5, NOW + 0.5 * MIN)]);
  });

  it('takes the time the app was asleep only with a new position', () => {
    const old = [stay(HAV_CELL, 3)];
    expect(stayIn(old, HAV_CELL, asleep(NOW + 8 * MIN, false))).toEqual(old);
    expect(stayIn(old, HAV_CELL, asleep(NOW + 8 * MIN, true))).toEqual([stay(HAV_CELL, 11, NOW + 8 * MIN)]);
  });

  it('takes it too when the new position comes after some looks at the old one, and only once', () => {
    let stays = stayIn([stay(HAV_CELL, 1)], HAV_CELL, asleep(NOW + 8 * MIN, false));
    stays = stayIn(stays, HAV_CELL, awake(NOW + 8.5 * MIN));
    expect(stays[0]!.stayedMs).toBe(1.5 * MIN);
    stays = stayIn(stays, HAV_CELL, { ...awake(NOW + 9 * MIN), isNew: true });
    expect(stays).toEqual([stay(HAV_CELL, 10, NOW + 9 * MIN)]);
  });

  it('goes on where it was after less than an hour away, and starts again after more', () => {
    const away = [stay(NEXT, 5, NOW + 59 * MIN), stay(HAV_CELL, 9)];
    expect(stayIn(away, HAV_CELL, awake(NOW + 59.5 * MIN))).toEqual([stay(HAV_CELL, 9, NOW + 59.5 * MIN), stay(NEXT, 5, NOW + 59 * MIN)]);
    expect(stayIn(away, HAV_CELL, awake(NOW + 60 * MIN))[0]).toEqual(stay(HAV_CELL, 0, NOW + 60 * MIN));
  });

  it('forgets the cells of a trip, so the list does not grow', () => {
    let stays: CellStay[] = [];
    for (let i = 0; i < 83; i++) stays = stayIn(stays, `cell_190_${i}`, awake(NOW + i * 9 * MIN));
    expect(stays).toHaveLength(7);
  });

  it('stops at what is needed, and a clock that goes back takes nothing off', () => {
    expect(stayIn([stay(HAV_CELL, 14.8)], HAV_CELL, awake(NOW + 0.5 * MIN))[0]!.stayedMs).toBe(STAY_BEFORE_DOWNLOAD_MS);
    expect(stayIn([stay(HAV_CELL, 3)], HAV_CELL, awake(NOW))).toEqual([stay(HAV_CELL, 3)]);
  });
});

// ── The next step ────────────────────────────────────────────

const pack = (over: Partial<OfflinePack> = {}): OfflinePack => {
  const cellKey = over.cellKey === undefined ? HAV_CELL : over.cellKey;
  const styleURL = over.styleURL ?? LIGHT;
  return {
    name: cellKey ? offlinePackName(cellKey, styleURL) : 'havana-primary',
    cellKey,
    styleURL,
    revision: OFFLINE_MAP_REVISION,
    complete: true,
    hasTiles: over.complete ?? true,
    tilePacks: offlineTilePacks(HAV_STREETS, styleURL),
    lastUsedAt: NOW,
    ...over,
  };
};
const situation = (over: Partial<OfflineMapSituation> = {}): OfflineMapSituation => ({
  now: NOW,
  onlineFor: UP,
  online: true,
  signalBackAt: NOW - UP,
  cellKey: HAV_CELL,
  stayedMs: STAY_BEFORE_DOWNLOAD_MS,
  styleURL: LIGHT,
  provenStyles: [LIGHT, DARK],
  packs: [],
  regions: { [HAV_CELL]: HAV_STREETS },
  download: null,
  failures: {},
  ...over,
});
const download = (over: Partial<OfflineDownload> = {}): OfflineDownload => ({
  name: offlinePackName(HAV_CELL, LIGHT), heardAt: UP, gainedAt: UP, ended: false, ...over,
});

describe('what to do next', () => {
  it('waits to see if the person stays before asking for the streets of a new area or downloading it', () => {
    const passing = { stayedMs: STAY_BEFORE_DOWNLOAD_MS - 1 };
    const wait = { do: 'wait', why: 'just-arrived' };
    expect(decideOfflineMapAction(situation(passing))).toEqual(wait);
    expect(decideOfflineMapAction(situation({ ...passing, regions: {} }))).toEqual(wait);
    // With the light one here the dark one is almost free, but an old one in a style nobody draws is no help. So all wait.
    expect(decideOfflineMapAction(situation({ ...passing, packs: [pack({ styleURL: DARK })] }))).toEqual(wait);
    expect(decideOfflineMapAction(situation({ ...passing, packs: [pack({ styleURL: NIGHT })] }))).toEqual(wait);
    expect(decideOfflineMapAction(situation({ stayedMs: STAY_BEFORE_DOWNLOAD_MS })).do).toBe('download');
  });

  it('does not wait for what was already started there, nor to take care of it', () => {
    const passing = { stayedMs: 0 };
    expect(decideOfflineMapAction(situation({ ...passing, packs: [pack({ complete: false })] })).do).toBe('resume');
    expect(decideOfflineMapAction(situation({ ...passing, packs: [pack()] }))).toEqual({ do: 'wait', why: 'ready' });
  });

  it('first reads what is on the phone, even without signal: the maps need to know', () => {
    expect(decideOfflineMapAction(situation({ packs: null, online: false, cellKey: null, styleURL: null }))).toEqual({ do: 'read-packs' });
  });

  it('waits, and says why', () => {
    expect(decideOfflineMapAction(situation({ cellKey: null }))).toEqual({ do: 'wait', why: 'no-position' });
    expect(decideOfflineMapAction(situation({ styleURL: null }))).toEqual({ do: 'wait', why: 'no-style' });
    expect(decideOfflineMapAction(situation({ online: false }))).toEqual({ do: 'wait', why: 'offline' });
    expect(decideOfflineMapAction(situation({ regions: { [HAV_CELL]: null } }))).toEqual({ do: 'wait', why: 'no-streets' });
    expect(decideOfflineMapAction(situation({ packs: [pack()] }))).toEqual({ do: 'wait', why: 'ready' });
    expect(decideOfflineMapAction(situation({ download: download() }))).toEqual({ do: 'wait', why: 'downloading' });
  });

  it('looks the cell up once, and only when its pack is missing', () => {
    expect(decideOfflineMapAction(situation({ regions: {} }))).toEqual({ do: 'look-up', cellKey: HAV_CELL });
    expect(decideOfflineMapAction(situation({ regions: {}, packs: [pack()] }))).toEqual({ do: 'wait', why: 'ready' });
  });

  it.each(['light', 'dark'] as const)('downloads the active theme (%s) and no other', (theme) => {
    expect(decideOfflineMapAction(situation({ styleURL: mapStyleFor(theme) }))).toEqual({
      do: 'download', name: offlinePackName(HAV_CELL, mapStyleFor(theme)), cellKey: HAV_CELL, styleURL: mapStyleFor(theme), bounds: HAV_STREETS,
    });
  });

  it('downloads the new theme next to the one that is there, and deletes neither', () => {
    const light = pack();
    expect(decideOfflineMapAction(situation({ styleURL: DARK, packs: [light] }))).toMatchObject({ do: 'download', styleURL: DARK });
    expect(decideOfflineMapAction(situation({ styleURL: DARK, packs: [light, pack({ styleURL: DARK })] }))).toEqual({ do: 'wait', why: 'ready' });
  });

  it('finishes a half pack instead of counting it as good', () => {
    const half = pack({ complete: false });
    expect(decideOfflineMapAction(situation({ packs: [half] }))).toEqual({ do: 'resume', name: half.name });
    expect(decideOfflineMapAction(situation({ packs: [half], online: false }))).toEqual({ do: 'wait', why: 'offline' });
  });

  it('starts a pack over when finishing it twice got nowhere', () => {
    const broken = pack({ complete: false, brokenAttempts: 2 });
    expect(decideOfflineMapAction(situation({ packs: [broken] }))).toEqual({ do: 'delete', name: broken.name, why: 'broken' });
    // Nothing to gain offline: the half that is there may still draw something.
    expect(decideOfflineMapAction(situation({ packs: [broken], online: false }))).toEqual({ do: 'wait', why: 'offline' });
    expect(decideOfflineMapAction(situation({ packs: [{ ...broken, stuck: true }] }))).toEqual({ do: 'resume', name: broken.name });
  });

  it('downloads one pack at a time, whatever else is needed', () => {
    const light = download();
    expect(decideOfflineMapAction(situation({ styleURL: DARK, download: light }))).toEqual({ do: 'wait', why: 'downloading' });
    expect(decideOfflineMapAction(situation({ cellKey: 'cell_1_1', regions: {}, download: light }))).toEqual({ do: 'wait', why: 'downloading' });
  });

  it('asks the SDK when it says it ended or has been quiet, and gives up on one that gets nowhere', () => {
    const at = (over: Partial<OfflineDownload>, more: Partial<OfflineMapSituation> = {}) =>
      decideOfflineMapAction(situation({ download: download(over), ...more }));
    expect(at({ ended: true })).toEqual({ do: 'check', name: offlinePackName(HAV_CELL, LIGHT) });
    expect(at({ heardAt: UP - 59_000 })).toEqual({ do: 'wait', why: 'downloading' });
    expect(at({ heardAt: UP - 60_000 })).toEqual({ do: 'check', name: offlinePackName(HAV_CELL, LIGHT) });
    // 1 MB takes a while at 2G speed: a download that is moving is left alone.
    expect(at({ gainedAt: UP - 19 * MIN })).toEqual({ do: 'wait', why: 'downloading' });
    expect(at({ gainedAt: UP - 20 * MIN })).toEqual({ do: 'give-up', name: offlinePackName(HAV_CELL, LIGHT) });
    // It is asked first: it may have ended without a word.
    expect(at({ heardAt: UP - 20 * MIN, gainedAt: UP - 20 * MIN })).toMatchObject({ do: 'check' });
    // The clock of the wall says nothing about what it could have downloaded.
    expect(at({}, { now: NOW + 10 * 60 * MIN })).toEqual({ do: 'wait', why: 'downloading' });
  });

  it('waits after a failure and then tries again, with the person in the same place', () => {
    const name = offlinePackName(HAV_CELL, LIGHT);
    const failed = (ago: number, attempts = 1) => situation({ failures: { [name]: { reason: 'network', attempts, at: NOW - ago, download: true } } });
    expect(decideOfflineMapAction(failed(24_000))).toEqual({ do: 'wait', why: 'retry-later' });
    expect(decideOfflineMapAction(failed(25_000))).toMatchObject({ do: 'download' });
    expect(decideOfflineMapAction(failed(60_000, 3))).toEqual({ do: 'wait', why: 'retry-later' });
    expect(decideOfflineMapAction(failed(100_000, 3))).toMatchObject({ do: 'download' });
  });

  it('tries what failed for the signal as soon as it is back, and nothing else', () => {
    const name = offlinePackName(HAV_CELL, LIGHT);
    const after = (reason: 'network' | 'other', failedAgo: number, backAgo: number, quickTries?: number) => decideOfflineMapAction(situation({
      signalBackAt: NOW - backAgo, failures: { [name]: { reason, attempts: 9, at: NOW - failedAgo, download: true, quickTries } },
    }));
    expect(after('network', MIN, 1_000)).toMatchObject({ do: 'download' });
    expect(after('other', MIN, 1_000)).toEqual({ do: 'wait', why: 'retry-later' });
    // It failed with the signal already back: that wait is another one.
    expect(after('network', MIN, 2 * MIN)).toEqual({ do: 'wait', why: 'retry-later' });
    // A line that comes and goes does not make a try each time.
    expect(after('network', 24_000, 1_000)).toEqual({ do: 'wait', why: 'retry-later' });
    expect(after('network', 25_000, 1_000)).toMatchObject({ do: 'download' });
    // Nor does one that falls all day: after three in a row it is the wait of any other failure.
    expect(after('network', MIN, 1_000, 2)).toMatchObject({ do: 'download' });
    expect(after('network', MIN, 1_000, 3)).toEqual({ do: 'wait', why: 'retry-later' });
    expect(after('network', 30 * MIN, 1_000, 3)).toMatchObject({ do: 'download' });
    const asking = { reason: 'network' as const, attempts: 9, at: NOW - MIN, download: false };
    expect(decideOfflineMapAction(situation({ regions: {}, signalBackAt: NOW - 1_000, failures: { [`look-up ${HAV_CELL}`]: asking } }))).toEqual({ do: 'look-up', cellKey: HAV_CELL });
  });

  it('the failure of one pack does not hold another one, but a full phone holds them all', () => {
    const other = offlinePackName('cell_1_1', LIGHT);
    expect(decideOfflineMapAction(situation({ failures: { [other]: { reason: 'network', attempts: 9, at: NOW, download: true } } }))).toMatchObject({ do: 'download' });
    expect(decideOfflineMapAction(situation({ failures: { [other]: { reason: 'no-space', attempts: 1, at: NOW, download: true } } }))).toEqual({ do: 'wait', why: 'retry-later' });
    expect(decideOfflineMapAction(situation({ failures: { [other]: { reason: 'limit', attempts: 1, at: NOW - 30 * MIN, download: true } } }))).toMatchObject({ do: 'download' });
  });

  it('waits before asking the server or the phone again when that is what failed', () => {
    const failure = { reason: 'network' as const, attempts: 1, at: NOW, download: false };
    expect(decideOfflineMapAction(situation({ regions: {}, failures: { [`look-up ${HAV_CELL}`]: failure } }))).toEqual({ do: 'wait', why: 'retry-later' });
    expect(decideOfflineMapAction(situation({ packs: null, failures: { 'read-packs': failure } }))).toEqual({ do: 'wait', why: 'retry-later' });
  });

  it('marks a pack as used, not on every poll', () => {
    expect(decideOfflineMapAction(situation({ packs: [pack({ lastUsedAt: NOW - 59 * MIN })] }))).toEqual({ do: 'wait', why: 'ready' });
    const old = pack({ lastUsedAt: NOW - 60 * MIN });
    expect(decideOfflineMapAction(situation({ packs: [old], online: false }))).toEqual({ do: 'touch', name: old.name });
  });

  it('takes a pack as settled after two minutes without its style failing, and deletes nothing before', () => {
    const night = pack({ name: HAV_CELL, styleURL: NIGHT, revision: 1 });
    const at = (ago: number) => pack({ unsettledSince: UP - ago });
    expect(decideOfflineMapAction(situation({ packs: [night, at(119_000)] }))).toEqual({ do: 'wait', why: 'ready' });
    expect(decideOfflineMapAction(situation({ packs: [night, at(120_000)] }))).toEqual({ do: 'touch', name: at(0).name });
    expect(decideOfflineMapAction(situation({ packs: [night, pack()] }))).toEqual({ do: 'delete', name: HAV_CELL, why: 'replaced' });
  });
});

describe('a pack whose style nobody has seen drawn', () => {
  const never = { times: 0, at: 0 };
  const at = (goneOver: OfflinePack['goneOver'], over: Partial<OfflineMapSituation> = {}) =>
    decideOfflineMapAction(situation({ packs: [pack({ goneOver })], provenStyles: [DARK], ...over }));

  it('is gone over from the next session on, and never after it was seen', () => {
    expect(at(undefined)).toEqual({ do: 'wait', why: 'ready' });
    expect(at(never)).toEqual({ do: 'resume', name: pack().name });
    expect(at(never, { provenStyles: [LIGHT] })).toEqual({ do: 'wait', why: 'ready' });
  });

  it.each([[1, 1], [2, 2], [3, 4], [5, 16], [6, 24], [40, 24]])('after %i times, again in %i hours', (times, hours) => {
    const ago = hours * 60 * MIN;
    expect(at({ times, at: NOW - ago + 1 })).toEqual({ do: 'wait', why: 'ready' });
    expect(at({ times, at: NOW - ago })).toEqual({ do: 'resume', name: pack().name });
  });

  it('not without signal, nor while a failure or a full phone says to wait', () => {
    expect(at(never, { online: false })).toEqual({ do: 'wait', why: 'ready' });
    const failure = { reason: 'network' as const, attempts: 1, at: NOW, download: true };
    expect(at(never, { failures: { [pack().name]: failure } })).toEqual({ do: 'wait', why: 'ready' });
    expect(at(never, { failures: { other: { ...failure, reason: 'no-space' } } })).toEqual({ do: 'wait', why: 'ready' });
    expect(at(never, { failures: { other: failure } })).toMatchObject({ do: 'resume' });
  });
});

describe('deleting', () => {
  const legacyNight = pack({ name: HAV_CELL, styleURL: NIGHT, revision: 1 });

  it('waits for the style of the new pack to be seen drawn, however long ago its tiles arrived', () => {
    const old = pack({ name: 'cell_192_-687_light-v11_r0', revision: 0 });
    for (const packs of [[old, pack()], [legacyNight, pack()]]) {
      expect(decideOfflineMapAction(situation({ packs, provenStyles: [DARK] }))).toEqual({ do: 'wait', why: 'ready' });
      expect(decideOfflineMapAction(situation({ packs, provenStyles: [LIGHT] }))).toMatchObject({ do: 'delete', why: 'replaced' });
    }
  });

  it('leaves navigation-night alone while it is what the driver\'s map draws', () => {
    const at = (packs: OfflinePack[]) => decideOfflineMapAction(situation({ styleURL: NIGHT, provenStyles: [LIGHT, DARK, NIGHT], packs }));
    expect(at([])).toMatchObject({ do: 'download', styleURL: NIGHT });
    expect(at([{ ...legacyNight, complete: false }])).toEqual({ do: 'resume', name: HAV_CELL });
    expect(at([legacyNight, pack({ styleURL: DARK })])).toEqual({ do: 'wait', why: 'ready' });
  });

  it('a new revision renews the pack, and the old one goes only when the new one is complete', () => {
    const old = pack({ name: 'cell_192_-687_light-v11_r0', revision: 0 });
    expect(decideOfflineMapAction(situation({ packs: [old] }))).toMatchObject({ do: 'download' });
    expect(decideOfflineMapAction(situation({ packs: [old, pack({ complete: false })] }))).toMatchObject({ do: 'resume' });
    expect(decideOfflineMapAction(situation({ packs: [old, pack()] }))).toEqual({ do: 'delete', name: old.name, why: 'replaced' });
  });

  it('the driver\'s navigation-night pack goes when this cell has the one its map draws', () => {
    expect(decideOfflineMapAction(situation({ styleURL: DARK, packs: [legacyNight] }))).toMatchObject({ do: 'download', styleURL: DARK });
    expect(decideOfflineMapAction(situation({ styleURL: DARK, packs: [legacyNight, pack({ styleURL: DARK })] }))).toEqual({
      do: 'delete', name: HAV_CELL, why: 'replaced',
    });
    // Another cell keeps its own until the person goes there.
    const elsewhere = pack({ name: 'cell_1_1', cellKey: 'cell_1_1', styleURL: NIGHT });
    expect(decideOfflineMapAction(situation({ packs: [elsewhere, pack()] }))).toEqual({ do: 'wait', why: 'ready' });
  });

  it('is not tried again on a pack the phone could not delete', () => {
    expect(decideOfflineMapAction(situation({ packs: [{ ...legacyNight, stuck: true }, pack()] }))).toEqual({ do: 'wait', why: 'ready' });
  });

  // One tile pack per number, so a set of cells can be made of any size.
  const cell = (key: string, size: number, over: Partial<OfflinePack> = {}): OfflinePack =>
    pack({ cellKey: key, name: offlinePackName(key, over.styleURL ?? LIGHT), tilePacks: Array.from({ length: size }, (_, i) => `${key}/${i}`), ...over });
  const nextDelete = (packs: OfflinePack[], over: Partial<OfflineMapSituation> = {}) =>
    decideOfflineMapAction(situation({ packs, ...over }));

  it('over the budget the least recently used cell goes first, both its themes', () => {
    const here = pack();
    const recent = cell('cell_2_2', 100, { lastUsedAt: NOW - 5 * MIN });
    const old = cell('cell_1_1', 120, { lastUsedAt: NOW - 90 * MIN });
    const oldDark = cell('cell_1_1', 120, { styleURL: DARK, lastUsedAt: NOW - 80 * MIN });
    expect(nextDelete([here, recent, old, oldDark])).toEqual({ do: 'delete', name: old.name, why: 'over-budget' });
    // Its tiles are still there for the other theme: that one goes next, not another cell.
    expect(nextDelete([here, recent, oldDark])).toEqual({ do: 'delete', name: oldDark.name, why: 'over-budget' });
    expect(nextDelete([here, recent])).toEqual({ do: 'wait', why: 'ready' });
  });

  // The light pack of a cell used today is old if the phone has been in dark for a week.
  it('looks at the cell and not at each pack: one theme alone frees nothing', () => {
    const day = 24 * 60 * MIN;
    const today = [cell('cell_1_1', 120, { lastUsedAt: NOW - 7 * day }), cell('cell_1_1', 120, { styleURL: DARK, lastUsedAt: NOW - MIN })];
    const yesterday = cell('cell_2_2', 120, { lastUsedAt: NOW - day });
    expect(nextDelete([pack(), ...today, yesterday])).toEqual({ do: 'delete', name: yesterday.name, why: 'over-budget' });
  });

  describe('over the budget, with the style of the new pack not seen yet', () => {
    const over = { provenStyles: [DARK] };

    it('goes what could not be drawn without that same style, and half packs', () => {
      expect(nextDelete([pack(), cell('cell_1_1', 300)], over)).toMatchObject({ name: cell('cell_1_1', 1).name, why: 'over-budget' });
      const half = cell('cell_1_1', 300, { styleURL: DARK, complete: false });
      expect(nextDelete([pack(), half], over)).toMatchObject({ name: half.name });
      // Whole, whatever is known of it since: it may draw.
      expect(nextDelete([pack(), { ...half, hasTiles: true }], over)).toEqual({ do: 'wait', why: 'ready' });
    });

    it('stays a good pack in another style, and the pack that shares its tiles', () => {
      const dark = cell('cell_1_1', 300, { styleURL: DARK });
      expect(nextDelete([pack(), dark], over)).toEqual({ do: 'wait', why: 'ready' });
      expect(nextDelete([pack(), dark, cell('cell_1_1', 300)], over)).toEqual({ do: 'wait', why: 'ready' });
      expect(nextDelete([pack(), dark])).toMatchObject({ name: dark.name });
    });
  });

  it('before a good pack go the ones no map draws and the half ones', () => {
    const here = pack();
    const good = cell('cell_1_1', 80, { lastUsedAt: 0 });
    const half = cell('cell_2_2', 80, { complete: false });
    const night = cell('cell_3_3', 80, { styleURL: NIGHT });
    const havana = pack({ cellKey: null, tilePacks: Array.from({ length: 80 }, (_, i) => `h/${i}`) });
    const order: string[] = [];
    let packs = [good, half, night, havana, here];
    for (;;) {
      const action = nextDelete(packs);
      if (action.do !== 'delete') break;
      order.push(action.name);
      packs = packs.filter((p) => p.name !== action.name);
    }
    expect(order).toEqual([havana.name, night.name]);
    expect(nextDelete([good, half, cell('cell_4_4', 100), here])).toMatchObject({ name: half.name });
    // With all its tiles it is as good as the others, whatever is still asked of its style.
    expect(nextDelete([good, { ...half, hasTiles: true }, cell('cell_4_4', 100), here])).toMatchObject({ name: good.name });
    // And navigation-night too, while it is what the driver's map draws.
    const nightHere = pack({ styleURL: NIGHT });
    expect(nextDelete([night, half, cell('cell_4_4', 100), nightHere], { styleURL: NIGHT })).toMatchObject({ name: half.name });
  });

  it('never to make room before the download: the new pack comes first', () => {
    const packs = [cell('cell_1_1', 200), cell('cell_2_2', 200)];
    expect(nextDelete(packs)).toMatchObject({ do: 'download' });
    expect(nextDelete(packs, { online: false })).toEqual({ do: 'wait', why: 'offline' });
    expect(nextDelete([...packs, pack({ complete: false })])).toMatchObject({ do: 'resume' });
  });

  it('never the cell where the person is, even alone and over the budget', () => {
    const here = pack({ tilePacks: Array.from({ length: 400 }, (_, i) => `x/${i}`) });
    const hereDark = pack({ styleURL: DARK, tilePacks: Array.from({ length: 400 }, (_, i) => `y/${i}`) });
    expect(nextDelete([here, hereDark])).toEqual({ do: 'wait', why: 'ready' });
  });

  // The whole of Havana and its surroundings fits. Counting tiles, the limit let about 7 cells in.
  it('keeps the 27 cells of Havana', () => {
    const packs: OfflinePack[] = [];
    for (let lat = 190; lat <= 192; lat++) {
      for (let lng = -692; lng <= -684; lng++) {
        const key = `cell_${lat}_${lng}`;
        const center = cellCenter(key)!;
        const half = OFFLINE_GRID_DEG / 2;
        const bounds: RegionBounds = { sw: [center.lng - half, center.lat - half], ne: [center.lng + half, center.lat + half] };
        for (const styleURL of [LIGHT, DARK]) {
          packs.push(pack({ cellKey: key, styleURL, name: offlinePackName(key, styleURL), tilePacks: offlineTilePacks(bounds, styleURL) }));
        }
      }
    }
    expect(packs).toHaveLength(54);
    expect(nextDelete(packs)).toEqual({ do: 'wait', why: 'ready' });
  });
});

describe('the theme a map can draw', () => {
  const at = (theme: 'light' | 'dark', cellKey = HAV_CELL) => ({ theme, cellKey });
  const draw = (over: Partial<Parameters<typeof drawableMapTheme>[0]> = {}) =>
    drawableMapTheme({ wanted: 'dark', online: false, cellKey: HAV_CELL, ready: [], shown: null, failed: [], ...over });

  it('with signal, always the one the person has', () => {
    expect(draw({ online: true, ready: [at('light')], shown: at('light') })).toBe('dark');
  });

  it('without signal, the wanted one when its pack is here', () => {
    expect(draw({ ready: [at('light'), at('dark')], shown: at('light') })).toBe('dark');
  });

  it('a pack whose style is not known to be here counts when there is nothing better', () => {
    const unsure = (theme: 'light' | 'dark') => ({ ...at(theme), unsure: true });
    expect(draw({ ready: [unsure('light')] })).toBe('light');
    expect(draw({ ready: [unsure('light'), unsure('dark')] })).toBe('dark');
    expect(draw({ ready: [at('light'), unsure('dark')] })).toBe('light');
    expect(draw({ ready: [unsure('light'), at('dark')] })).toBe('dark');
    // What the map has already drawn is sure.
    expect(draw({ ready: [unsure('light')], shown: at('dark') })).toBe('dark');
  });

  it('one that was asked for without signal and did not come gives way to the other', () => {
    const unsure = { ...at('light'), unsure: true };
    expect(draw({ ready: [at('light'), at('dark')], failed: ['dark'] })).toBe('light');
    expect(draw({ ready: [unsure, at('dark')], failed: ['dark'] })).toBe('light');
    expect(draw({ ready: [at('light', 'cell_1_1'), at('dark')], failed: ['dark'] })).toBe('light');
    // Neither came: the one the person has, and no more going back and forth.
    expect(draw({ ready: [at('light'), at('dark')], failed: ['dark', 'light'] })).toBe('dark');
    expect(draw({ online: true, ready: [at('light'), at('dark')], failed: ['dark'] })).toBe('dark');
  });

  it('without signal and without its pack, the one that is here instead of a blank map', () => {
    expect(draw({ ready: [at('light')] })).toBe('light');
    expect(draw({ wanted: 'light', ready: [at('dark')] })).toBe('dark');
  });

  it('does not change a map that is already drawn here when the signal drops', () => {
    expect(draw({ ready: [at('light')], shown: at('dark') })).toBe('dark');
  });

  it('a map drawn in another cell gives way to the pack of this one', () => {
    expect(draw({ ready: [at('light')], shown: at('dark', 'cell_1_1') })).toBe('light');
  });

  it('with nothing for this cell, any style that is on the phone, the wanted one first', () => {
    expect(draw({ ready: [at('light', 'cell_1_1')] })).toBe('light');
    expect(draw({ ready: [at('light', 'cell_1_1'), at('dark', 'cell_2_2')] })).toBe('dark');
    expect(draw({ cellKey: null, ready: [at('light')] })).toBe('light');
    expect(draw({ ready: [at('light', 'cell_1_1')], shown: at('dark', 'cell_1_1') })).toBe('dark');
  });

  it('with no pack at all, the one the person has', () => {
    expect(draw()).toBe('dark');
    expect(draw({ wanted: 'light' })).toBe('light');
  });
});
