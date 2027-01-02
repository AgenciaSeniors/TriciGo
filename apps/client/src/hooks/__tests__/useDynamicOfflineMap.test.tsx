/**
 * The rider's offline map packs, from the app root to the phone: the real hook,
 * its real theme store, position cache and server call, and the library's real
 * offline manager over a fake of its native module (tools/vitest/fake-mapbox-offline.ts).
 *
 * The first eight cases are the ones reproduced in draft #1930 (TG-8); six of
 * them failed before the shared runner. How a pack is downloaded, finished,
 * retried and deleted is tested in packages/utils (offlineMapSync, offlineMapRaces).
 */
import { act, useEffect } from 'react';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { json } from '@tricigo/screen-test/fakeSupabase';
import { MAP_STYLE_DARK, MAP_STYLE_LIGHT } from '@tricigo/utils/mapStyles';
import { gridCellKey } from '../../../../../packages/utils/src/offlineRegion';
import { FakePhone, loadOfflineManager, restartManager, usePhone } from '../../../../../tools/vitest/fake-mapbox-offline';

vi.mock('react-native', async (original) => {
  const { fakeReactNative } = await import('../../../../../tools/vitest/fake-mapbox-offline');
  const { NativeModules, NativeEventEmitter } = fakeReactNative();
  return { ...(await original<typeof import('react-native')>()), NativeModules, NativeEventEmitter };
});

const CELL = 'cell_192_-687'; // Capitolio, Havana
const NE: [number, number] = [-82.32, 23.15983];
const SW: [number, number] = [-82.44, 23.04001];
const LIGHT_PACK = `${CELL}_light-v11_r1`;
const DARK_PACK = `${CELL}_dark-v11_r1`;
const META = '@tricigo/offline-pack-meta';
/** The person has been a while where the app opens. */
const LIVES_HERE = { '@tricigo/offline-stays': [{ cellKey: CELL, stayedMs: 15 * 60_000, until: Date.UTC(2026, 11, 23, 12) }] };
const RPC = '/rest/v1/rpc/get_offline_region_for_point';

// The hook loads Mapbox with a native require, which vi.mock does not reach.
const local = createRequire(import.meta.url);
const mapbox = local.resolve('@rnmapbox/maps');
const before = local.cache[mapbox];
let manager: unknown;
const setLogCallback = vi.fn<(taken: (log: { message: string }) => boolean) => void>();
beforeAll(async () => {
  manager = await loadOfflineManager();
  const library = { offlineManager: manager, setAccessToken: () => phone.setAccessToken(), Logger: { setLogCallback } };
  local.cache[mapbox] = { loaded: true, exports: { default: library } } as NodeModule;
});
afterAll(() => {
  if (before) local.cache[mapbox] = before;
  else delete local.cache[mapbox];
});

let phone: FakePhone;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 23, 12) });
  phone = usePhone(new FakePhone());
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'pk.test');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  expect(phone.crash).toBeNull();
  vi.unstubAllEnvs();
});

type Answer = () => Response | Promise<Response>;

/** Opens the app: every module starts from nothing, as after a cold start. `saved` is what AsyncStorage kept. */
async function openApp({ theme = 'light', chosen, saved = {}, server, online = true }: {
  theme?: 'light' | 'dark'; chosen?: 'light' | 'dark'; saved?: Record<string, unknown>; server?: Answer; online?: boolean;
} = {}) {
  vi.resetModules();
  restartManager(manager);
  const { default: storage } = await import('@react-native-async-storage/async-storage');
  await storage.setItem('last_known_location', JSON.stringify({ latitude: 23.1357, longitude: -82.3666 }));
  if (chosen) await storage.setItem('@tricigo/theme_mode', chosen);
  for (const [key, value] of Object.entries({ ...LIVES_HERE, ...saved })) await storage.setItem(key, JSON.stringify(value));
  const { setOnlineStatus } = await import('@tricigo/api');
  const { installFakeSupabase } = await import('@tricigo/screen-test/fakeSupabase');
  const { themeStore, useThemeStore } = await import('@/stores/theme.store');
  const { useDynamicOfflineMap, useDrawableMapTheme } = await import('@/hooks/useDynamicOfflineMap');
  const { default: NetInfo } = await import('@react-native-community/netinfo');
  // As NetInfo does: whoever starts to listen hears how things are right away.
  const heard: ((state: object) => void)[] = [];
  let last: object = { isConnected: true, isInternetReachable: null };
  vi.mocked(NetInfo.addEventListener).mockImplementation((listener) => {
    heard.push(listener as (state: object) => void);
    heard.at(-1)!(last);
    return () => {};
  });
  const network = (isConnected: boolean | null, isInternetReachable = isConnected) => {
    last = { isConnected, isInternetReachable };
    heard.forEach((listener) => listener(last));
  };
  // The map can hear of it before the rest of the app does: both listen to NetInfo.
  const signal = (is: boolean) => { phone.online = is; network(is); setOnlineStatus(is); };
  // It asks our server again, and takes a moment. The network is there all along.
  const lookAgain = () => { network(true, phone.online); setOnlineStatus(phone.online); };
  vi.mocked(NetInfo.refresh).mockImplementation(async () => { setTimeout(lookAgain, 2_000); return {} as never; });
  const phoneTheme = (scheme: 'light' | 'dark') => themeStore.getState().setSystemScheme(scheme);
  phoneTheme(theme);
  signal(online);
  const streets = () => json([{ cell_key: CELL, sw_lng: SW[0], sw_lat: SW[1], ne_lng: NE[0], ne_lat: NE[1] }]);
  const backend = installFakeSupabase();
  backend.onPath(RPC, async () => (server ? await server() : streets()));

  const map = { theme: '', styleLoaded: () => {} };
  function Root() {
    useDynamicOfflineMap();
    return null;
  }
  /** As RideMapView will use it: the style it is given finishes loading if the phone can draw it. */
  function Map() {
    const { mapTheme, onStyleLoaded } = useDrawableMapTheme(useThemeStore((s) => s.resolvedScheme));
    map.theme = mapTheme;
    map.styleLoaded = onStyleLoaded;
    useEffect(() => {
      if (phone.online || phone.styles.has(mapTheme === 'dark' ? MAP_STYLE_DARK : MAP_STYLE_LIGHT)) onStyleLoaded();
    }, [mapTheme, onStyleLoaded]);
    return null;
  }
  return {
    storage, streets, backend, Root, Map, map,
    lookUps: () => backend.requests.filter((r) => r.path.startsWith(RPC)),
    signal: (is: boolean) => act(async () => signal(is)),
    /** NetInfo asks once more. Meanwhile it does not know, and for the rider's banner that is to be online. */
    asksAgain: () => act(async () => { network(true, null); setOnlineStatus(true); setTimeout(lookAgain, 10_000); }),
    internetIsBack: () => act(async () => { phone.online = true; lookAgain(); }),
    /** Our server does not answer, and the phone has a network all the same, or does not know. */
    serverDown: (isConnected: true | null) => act(async () => { setOnlineStatus(false); network(isConnected, false); }),
    phoneTheme: (scheme: 'light' | 'dark') => act(async () => phoneTheme(scheme)),
    remembered: async () => JSON.parse((await storage.getItem(META)) ?? '{}') as Record<string, unknown>,
  };
}
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const poll = () => pass(45_000);
const created = () => phone.names('createPack');

describe('the cases of #1930', () => {
  it('creates light once while the rider stays still', async () => {
    const app = await openApp();
    await renderScreen(app.Root);
    await poll();
    await poll();
    expect(created()).toEqual([LIGHT_PACK]);
    expect(phone.complete).toEqual([LIGHT_PACK]);
    expect(app.lookUps()).toHaveLength(1);
  });

  it('adopts a legacy light pack without a redundant download', async () => {
    phone.store(CELL, MAP_STYLE_LIGHT, NE, SW);
    const app = await openApp();
    await renderScreen(app.Root);
    await poll();
    expect(created()).toEqual([]);
    expect(phone.names('deletePack')).toEqual([]);
    expect(phone.fetched).toEqual([]);
  });

  it('starts in dark mode without downloading light first', async () => {
    const app = await openApp({ theme: 'dark' });
    await renderScreen(app.Root);
    await poll();
    expect(phone.calls.filter((c) => c.op === 'createPack').map((c) => c.styleURL)).toEqual([MAP_STYLE_DARK]);
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('keeps an existing matching dark pack on a dark restart', async () => {
    phone.store(DARK_PACK, MAP_STYLE_DARK, NE, SW);
    const app = await openApp({ theme: 'dark', saved: { [META]: { [DARK_PACK]: { styleURL: MAP_STYLE_DARK, lastUsedAt: 0 } } } });
    await renderScreen(app.Root);
    await poll();
    expect(phone.names('deletePack')).toEqual([]);
    expect(created()).toEqual([]);
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('responds to a theme switch without requiring GPS movement', async () => {
    const app = await openApp();
    await renderScreen(app.Root);
    await poll();
    await app.phoneTheme('dark');
    await poll();
    await poll();
    expect(created()).toEqual([LIGHT_PACK, DARK_PACK]);
    expect(phone.complete).toEqual([LIGHT_PACK, DARK_PACK]);
  });

  it('keeps light while offline and downloads dark once when connectivity returns', async () => {
    const app = await openApp();
    await renderScreen(app.Root);
    await poll();
    await app.signal(false);
    await app.phoneTheme('dark');
    await poll();
    await poll();
    expect(created()).toEqual([LIGHT_PACK]);
    expect(phone.names('deletePack')).toEqual([]);
    expect(phone.complete).toEqual([LIGHT_PACK]);
    await app.signal(true);
    await poll();
    await poll();
    expect(created()).toEqual([LIGHT_PACK, DARK_PACK]);
    expect(phone.complete).toContain(DARK_PACK);
  });

  it('finishes a download that lost the signal as soon as it is back, not at the next poll', async () => {
    const app = await openApp();
    await renderScreen(app.Root);
    await pass(4_500);
    await app.signal(false);
    // Polls at 45 and 90 s. The SDK ends short of tile packs, and says nothing of why.
    await pass(70_000);
    expect(phone.downloading).toEqual([]);
    expect(phone.complete).toEqual([]);
    await app.signal(true);
    await pass(8_000);
    expect(phone.complete).toEqual([LIGHT_PACK]);
    expect(new Set(phone.fetched).size).toBe(phone.fetched.length);
  });

  it('does not take NetInfo asking again for the signal that is back', async () => {
    const app = await openApp();
    await renderScreen(app.Root);
    await pass(4_500);
    phone.online = false;
    await pass(60_000);
    // Any request of the app that fails has it ask again.
    for (let i = 0; i < 20; i++) {
      await app.asksAgain();
      await pass(30_000);
    }
    expect(phone.names('resumePackDownload')).toEqual([]);
    await app.internetIsBack();
    await pass(8_000);
    expect(phone.complete).toEqual([LIGHT_PACK]);
  });

  it('with a network that has no internet behind it, it does not try over and over, and finishes when there is', async () => {
    const app = await openApp();
    await renderScreen(app.Root);
    await pass(4_500);
    // The app goes on believing that there is signal, as with the signal cut by iptables.
    phone.online = false;
    await pass(10 * 60_000);
    expect(phone.names('resumePackDownload')).toEqual([]);
    await app.internetIsBack();
    await pass(8_000);
    expect(phone.complete).toEqual([LIGHT_PACK]);
    expect(phone.names('resumePackDownload')).toEqual([LIGHT_PACK]);
    expect(new Set(phone.fetched).size).toBe(phone.fetched.length);
  });

  it('uses the latest theme if a pending region lookup completes after a switch', async () => {
    let release!: () => void;
    const app = await openApp({ server: () => new Promise((resolve) => { release = () => resolve(app.streets()); }) });
    await renderScreen(app.Root);
    await pass(100);
    expect(app.lookUps()).toHaveLength(1);
    await app.phoneTheme('dark');
    await act(async () => release());
    await poll();
    expect(created()).toEqual([DARK_PACK]);
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('defers a pending lookup result if offline at the time of the theme change', async () => {
    let release!: () => void;
    const app = await openApp({ server: () => new Promise((resolve) => { release = () => resolve(app.streets()); }) });
    await renderScreen(app.Root);
    await pass(100);
    await app.signal(false);
    await app.phoneTheme('dark');
    await act(async () => release());
    await poll();
    expect(created()).toEqual([]);
    await app.signal(true);
    await poll();
    await poll();
    expect(created()).toEqual([DARK_PACK]);
    expect(phone.complete).toEqual([DARK_PACK]);
  });
});

describe('what is downloaded', () => {
  it('is the theme chosen in the app when it is not the phone\'s, from the first download', async () => {
    const app = await openApp({ theme: 'light', chosen: 'dark' });
    await renderScreen(app.Root);
    await poll();
    await poll();
    expect(created()).toEqual([DARK_PACK]);
  });

  it('is nothing in a build without the Mapbox token, and the SDK is not touched', async () => {
    vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', '');
    const app = await openApp();
    await renderScreen(app.Root);
    await poll();
    expect(phone.calls).toEqual([]);
    expect(app.lookUps()).toEqual([]);
  });
});

describe('a new area', () => {
  // The home screen and the address search leave each position of the GPS here.
  const rideFor = async (app: Awaited<ReturnType<typeof openApp>>, cell: number, minutes: number) => {
    for (let minute = 0; minute < minutes; minute++) {
      await app.storage.setItem('last_known_location', JSON.stringify({ latitude: 23.1, longitude: -82.43 + 0.12 * cell + 0.008 * minute }));
      await pass(60_000);
    }
  };
  const openOnTheRoad = async () => {
    const app = await openApp({ saved: { '@tricigo/offline-stays': [] } });
    app.backend.onPath(RPC, async ({ body }) => {
      const { p_lat: lat, p_lng: lng } = body as { p_lat: number; p_lng: number };
      return json([{ cell_key: gridCellKey(lat, lng), sw_lng: lng - 0.05, sw_lat: lat - 0.05, ne_lng: lng + 0.05, ne_lat: lat + 0.05 }]);
    });
    await renderScreen(app.Root);
    return app;
  };

  it('is not downloaded by a rider who crosses five in an hour', async () => {
    const app = await openOnTheRoad();
    for (let cell = 0; cell < 5; cell++) await rideFor(app, cell, 12);
    expect(created()).toEqual([]);
    expect(app.lookUps()).toEqual([]);
  });

  it('is downloaded when the rider has been there for 15 minutes', async () => {
    const app = await openOnTheRoad();
    for (let cell = 0; cell < 4; cell++) await rideFor(app, cell, 12);
    await rideFor(app, 4, 1);
    await pass(13 * 60_000);
    expect(created()).toEqual([]);
    await pass(3 * 60_000);
    expect(created()).toEqual(['cell_192_-683_light-v11_r1']);
  });
});

describe('what the phone keeps', () => {
  it('finishes the half pack a killed app left, which until now counted as good', async () => {
    phone.store(CELL, MAP_STYLE_LIGHT, NE, SW, 3);
    const app = await openApp({ saved: { [META]: { [CELL]: { tiles: 748, lastUsedAt: 1, styleURL: MAP_STYLE_LIGHT } } } });
    await renderScreen(app.Root);
    await poll();
    await poll();
    expect(phone.complete).toEqual([CELL]);
  });

  it('tries again when the phone fails in the middle of a download, with the rider in the same place', async () => {
    const app = await openApp();
    await renderScreen(app.Root);
    await pass(3_000);
    for (const name of phone.regions.keys()) phone.failLoads.set(name, 'Connection timed out');
    await pass(2_000);
    phone.failLoads.clear();
    await poll();
    await poll();
    expect(phone.complete).toHaveLength(1);
  });

  it('asks the server for the middle of the cell, not for where the rider is', async () => {
    const app = await openApp();
    await renderScreen(app.Root);
    await pass(100);
    const { p_lat, p_lng } = app.lookUps()[0]!.body as { p_lat: number; p_lng: number };
    expect(p_lat).toBeCloseTo(23.1, 9);
    expect(p_lng).toBeCloseTo(-82.38, 9);
  });
});

describe('the theme the rider\'s maps draw', () => {
  it('is the phone\'s, and without signal the one whose pack is there', async () => {
    phone.store(DARK_PACK, MAP_STYLE_DARK, NE, SW);
    const app = await openApp({ online: false });
    await renderScreen(app.Root);
    await renderScreen(app.Map);
    await pass(3_000);
    expect(app.map.theme).toBe('dark');
    await app.signal(true);
    await pass(3_000);
    expect(app.map.theme).toBe('light');
  });

  it('gives way to the other one when its style is not on the phone, and is asked for with signal', async () => {
    phone.store(LIGHT_PACK, MAP_STYLE_LIGHT, NE, SW);
    phone.store(DARK_PACK, MAP_STYLE_DARK, NE, SW);
    phone.styles.delete(MAP_STYLE_DARK); // the SDK calls the pack complete all the same
    const app = await openApp({ theme: 'dark', online: false });
    await renderScreen(app.Root);
    await renderScreen(app.Map);
    await pass(14_000);
    expect(app.map.theme).toBe('dark');
    await pass(2_000);
    expect(app.map.theme).toBe('light');
    await poll();
    expect(app.map.theme).toBe('light');
    await app.signal(true);
    await pass(60_000);
    expect(app.map.theme).toBe('dark');
    expect(phone.complete).toEqual([LIGHT_PACK, DARK_PACK]);
    expect(phone.fetched).toEqual([MAP_STYLE_DARK]);
  });

  it('that did not come is asked for with the next signal, even if the SDK has just gone over its pack', async () => {
    phone.store(DARK_PACK, MAP_STYLE_DARK, NE, SW);
    phone.styles.clear();
    const goneOver = { times: 9, at: Date.now() - 1 };
    const app = await openApp({ theme: 'dark', online: false, saved: { [META]: { [DARK_PACK]: { lastUsedAt: Date.now(), goneOver } } } });
    await renderScreen(app.Root);
    await renderScreen(app.Map);
    await pass(20_000);
    await app.signal(true);
    await pass(60_000);
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  describe('is proof that its style is on the phone', () => {
    const OLD_PACK = `${CELL}_light-v11_r0`;
    const proof = () => phone.names('deletePack').length > 0;
    beforeEach(() => phone.store(OLD_PACK, MAP_STYLE_LIGHT, NE, SW));

    it('when all of it was drawn without signal', async () => {
      phone.store(LIGHT_PACK, MAP_STYLE_LIGHT, NE, SW);
      const app = await openApp({ online: false });
      await renderScreen(app.Root);
      await renderScreen(app.Map);
      await pass(3_000);
      expect(phone.complete).toEqual([LIGHT_PACK]);
    });

    it.each([true, null] as const)('not when it is only our server that does not answer (a network: %s)', async (isConnected) => {
      phone.store(LIGHT_PACK, MAP_STYLE_LIGHT, NE, SW);
      const app = await openApp({ online: false });
      await app.serverDown(isConnected);
      await renderScreen(app.Root);
      await renderScreen(app.Map);
      await pass(60_000);
      expect(proof()).toBe(false);
    });

    it('not when there was signal at some point since it was asked for', async () => {
      phone.store(LIGHT_PACK, MAP_STYLE_LIGHT, NE, SW);
      phone.styles.clear();
      const app = await openApp({ online: false });
      await renderScreen(app.Root);
      await renderScreen(app.Map);
      await app.signal(true);
      await app.signal(false);
      await act(async () => app.map.styleLoaded());
      await pass(60_000);
      expect(proof()).toBe(false);
    });

    it('not when its pack was not there yet: Mapbox can keep a style from a map drawn with signal', async () => {
      phone.regions.clear();
      phone.store(OLD_PACK, MAP_STYLE_DARK, NE, SW);
      phone.styles.add(MAP_STYLE_LIGHT);
      const app = await openApp({ online: false });
      await renderScreen(app.Map);
      await pass(3_000);
      await app.signal(true);
      await renderScreen(app.Root);
      await pass(10 * 60_000);
      expect(phone.complete).toContain(LIGHT_PACK);
      await app.signal(false);
      await pass(10 * 60_000);
      expect((await app.storage.getItem('@tricigo/offline-style-drawn:light')) ?? '').toBe('');
    });
  });

  it('does not flip when the signal drops on a map that is already drawn', async () => {
    phone.store(DARK_PACK, MAP_STYLE_DARK, NE, SW);
    const app = await openApp();
    phone.failLoads.set(LIGHT_PACK, 'Connection timed out'); // the light one never arrives
    await renderScreen(app.Root);
    await renderScreen(app.Map);
    await pass(3_000);
    expect(app.map.theme).toBe('light');
    await app.signal(false);
    await pass(10_000);
    expect(app.map.theme).toBe('light');
  });
});

it('takes what the library would write on its own about the packs: on iPhone, their cell', async () => {
  vi.stubGlobal('__DEV__', false);
  await openApp();
  const [taken] = setLogCallback.mock.lastCall!;
  expect(taken({ message: `Unable to fetch region for ${LIGHT_PACK}` })).toBe(true);
  vi.unstubAllGlobals();
});

/**
 * The maps belong to another branch of TG-8. From the moment one takes its style from mapStyleFor it has
 * to ask here which theme can be drawn, or it goes blank without signal when only the other one is on the phone.
 */
it('whatever draws a native map in a theme draws the one useDrawableMapTheme gives, and tells it when it is drawn', () => {
  const app = join(__dirname, '../../..');
  const files = ['src', 'app'].flatMap((dir) => readdirSync(join(app, dir), { recursive: true, encoding: 'utf8' }).map((file) => join(dir, file)));
  // By what it calls and not by its name: the style of a map can be chosen in one file for all of them.
  const draws = files.filter((file) => {
    if (!/\.tsx?$/.test(file) || file.includes('__tests__') || file.endsWith(join('hooks', 'useDynamicOfflineMap.ts'))) return false;
    // The maps of the web (WebMapView, SavedLocationsMapWeb) have no packs.
    return !/Web/.test(basename(file)) && readFileSync(join(app, file), 'utf8').includes('mapStyleFor(');
  });
  const forgets = draws.filter((file) => {
    const source = readFileSync(join(app, file), 'utf8');
    return !source.includes('useDrawableMapTheme(') || !source.includes('onStyleLoaded()');
  });
  expect(forgets).toEqual([]);
});
