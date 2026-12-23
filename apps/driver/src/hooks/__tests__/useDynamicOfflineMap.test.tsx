/**
 * The driver's offline map packs, from the app root to the phone: the real hook,
 * its real location store, connectivity and server call, and the library's real
 * offline manager over a fake of its native module (tools/vitest/fake-mapbox-offline.ts).
 *
 * The first eight cases are the ones reproduced in draft #1985 (TG-8); four of
 * them failed before the shared runner. How a pack is downloaded, finished,
 * retried and deleted is tested in packages/utils (offlineMapSync, offlineMapRaces).
 */
import { act, useEffect } from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { MAP_STYLE_DARK, MAP_STYLE_LIGHT, MAP_STYLE_NAV_NIGHT } from '@tricigo/utils/mapStyles';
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
async function openApp({ saved = {}, server, online = true }: { saved?: Record<string, unknown>; server?: Answer; online?: boolean } = {}) {
  vi.resetModules();
  restartManager(manager);
  const { default: storage } = await import('@react-native-async-storage/async-storage');
  for (const [key, value] of Object.entries(saved)) await storage.setItem(key, JSON.stringify(value));
  const { default: NetInfo } = await import('@react-native-community/netinfo');
  const { installFakeSupabase, json } = await import('@tricigo/screen-test/fakeSupabase');
  const { useLocationStore } = await import('@/stores/location.store');
  const { useDynamicOfflineMap, useDrawableMapTheme } = await import('@/hooks/useDynamicOfflineMap');
  // The app hears about the signal from NetInfo (src/lib/connectivity.ts).
  const heard = vi.mocked(NetInfo.addEventListener).mock.calls.map(([listener]) => listener as (state: object) => void);
  const signal = (is: boolean) => {
    phone.online = is;
    heard.forEach((listener) => listener({ isConnected: is, isInternetReachable: is }));
  };
  signal(online);
  useLocationStore.getState().setLocation(23.1357, -82.3666, null);
  const streets = () => json([{ cell_key: CELL, sw_lng: SW[0], sw_lat: SW[1], ne_lng: NE[0], ne_lat: NE[1] }]);
  const backend = installFakeSupabase();
  backend.onPath(RPC, async () => (server ? await server() : streets()));

  const map = { theme: '' };
  function Root() {
    useDynamicOfflineMap();
    return null;
  }
  /** As RideMapView will use it: the style it is given finishes loading if the phone can draw it. */
  function Map({ theme }: { theme: 'light' | 'dark' }) {
    const { mapTheme, onStyleLoaded } = useDrawableMapTheme(theme);
    map.theme = mapTheme;
    useEffect(() => {
      if (phone.online || phone.styles.has(mapTheme === 'dark' ? MAP_STYLE_DARK : MAP_STYLE_LIGHT)) onStyleLoaded();
    }, [mapTheme, onStyleLoaded]);
    return null;
  }
  return {
    streets, backend, Root, Map, map,
    lookUps: () => backend.requests.filter((r) => r.path.startsWith(RPC)),
    signal: (is: boolean) => act(async () => signal(is)),
    /** The home screen, whose map says which theme it draws, over the app root. */
    show: async (theme: 'light' | 'dark') => {
      const home = await renderScreen(Map, { theme });
      const root = await renderScreen(Root);
      return { root, home };
    },
  };
}
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const poll = () => pass(30_000);
const created = () => phone.names('createPack');

describe('the cases of #1985', () => {
  it('avoids duplicate downloads on a stationary successful lookup', async () => {
    const app = await openApp();
    await app.show('dark');
    await poll();
    await poll();
    expect(phone.complete).toEqual([DARK_PACK]);
    expect(created()).toEqual([DARK_PACK]);
    expect(app.lookUps()).toHaveLength(1);
  });

  it('waits for a connection on a cold start', async () => {
    const app = await openApp({ online: false });
    await app.show('dark');
    await poll();
    expect(app.lookUps()).toEqual([]);
    await app.signal(true);
    await poll();
    await poll();
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('reuses a matching pack after restart', async () => {
    phone.store(DARK_PACK, MAP_STYLE_DARK, NE, SW);
    const app = await openApp({ saved: { [META]: { [DARK_PACK]: { styleURL: MAP_STYLE_DARK, lastUsedAt: 0 } } } });
    await app.show('dark');
    await poll();
    expect(phone.names('deletePack')).toEqual([]);
    expect(created()).toEqual([]);
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('retries a rejected region lookup at the next poll', async () => {
    let answers = 0;
    const app = await openApp({ server: () => { if (answers++ === 0) throw new TypeError('Network request failed'); return app.streets(); } });
    await app.show('dark');
    await pass(1_000);
    expect(created()).toEqual([]);
    await poll();
    expect(created()).toEqual([DARK_PACK]);
    await poll();
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('defers a late result received offline and resumes when stationary', async () => {
    let release!: () => void;
    const app = await openApp({ server: () => new Promise((resolve) => { release = () => resolve(app.streets()); }) });
    await app.show('dark');
    await pass(100);
    await app.signal(false);
    await act(async () => release());
    await poll();
    expect(created()).toEqual([]);
    await app.signal(true);
    await poll();
    await poll();
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('does not start new downloads after unmount', async () => {
    let release!: () => void;
    const app = await openApp({ server: () => new Promise((resolve) => { release = () => resolve(app.streets()); }) });
    const { root } = await app.show('dark');
    await pass(100);
    await root.unmount();
    await act(async () => release());
    await poll();
    await poll();
    expect(created()).toEqual([]);
  });

  it('recovers after pack creation fails without movement', async () => {
    phone.rejectNext.createPack = 'Something went wrong';
    const app = await openApp();
    await app.show('dark');
    await pass(1_000);
    expect(phone.complete).toEqual([]);
    await poll();
    await poll();
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('does not erase an existing pack after losing network during lookup', async () => {
    phone.store(CELL, MAP_STYLE_LIGHT, NE, SW);
    let release!: () => void;
    const app = await openApp({ server: () => new Promise((resolve) => { release = () => resolve(app.streets()); }) });
    await app.show('dark');
    await pass(100);
    await app.signal(false);
    await act(async () => release());
    await poll();
    await poll();
    expect(phone.names('deletePack')).toEqual([]);
    expect(phone.complete).toEqual([CELL]);
  });
});

describe('the theme the driver\'s maps draw', () => {
  it('is the one that is downloaded, and nothing is until a map says it', async () => {
    const app = await openApp();
    await renderScreen(app.Root);
    await poll();
    await poll();
    expect(created()).toEqual([]);
    await renderScreen(app.Map, { theme: 'light' });
    await poll();
    expect(created()).toEqual([LIGHT_PACK]);
  });

  it('is not downloaded in a build without the Mapbox token, and the SDK is not touched', async () => {
    vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', '');
    const app = await openApp();
    await app.show('dark');
    await poll();
    expect(phone.calls).toEqual([]);
  });

  it('replaces the navigation-night pack of before only when the new one is whole', async () => {
    phone.store(CELL, MAP_STYLE_NAV_NIGHT, NE, SW);
    const app = await openApp({ saved: { [META]: { [CELL]: { tiles: 900, lastUsedAt: 1, styleURL: MAP_STYLE_NAV_NIGHT } } } });
    const whole: string[][] = [];
    phone.onCall = ({ op }) => { if (op === 'deletePack') whole.push(phone.complete); };
    await app.show('dark');
    await poll();
    await poll();
    expect(whole).toEqual([]); // its style can still fail for two minutes
    await pass(3 * 60_000);
    expect(whole).toEqual([[CELL, DARK_PACK]]);
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('is the one whose pack is there when the signal is gone', async () => {
    phone.store(LIGHT_PACK, MAP_STYLE_LIGHT, NE, SW);
    const app = await openApp({ online: false });
    await app.show('dark');
    await pass(1_000);
    expect(app.map.theme).toBe('light');
    await app.signal(true);
    await pass(1_000);
    expect(app.map.theme).toBe('dark');
  });
});

it('takes what the library would write on its own about the packs: on iPhone, their cell', async () => {
  vi.stubGlobal('__DEV__', false);
  await openApp();
  const [taken] = setLogCallback.mock.lastCall!;
  expect(taken({ message: `Unable to fetch region for ${DARK_PACK}` })).toBe(true);
  vi.unstubAllGlobals();
});

/**
 * RideMapView belongs to another branch of TG-8. From the moment it takes its style from the theme it has
 * to ask here which theme can be drawn. That call is also what makes the driver's packs download at all.
 */
describe('RideMapView', () => {
  const source = readFileSync(join(__dirname, '../../components/RideMapView.tsx'), 'utf8');

  it.skipIf(!source.includes('mapStyleFor('))('draws the theme useDrawableMapTheme gives, and tells it when it is drawn', () => {
    expect(source.includes('useDrawableMapTheme('), 'missing: const { mapTheme, onStyleLoaded } = useDrawableMapTheme(phoneTheme);').toBe(true);
    expect(source.includes('onStyleLoaded()'), 'missing: onStyleLoaded(), inside onDidFinishLoadingStyle').toBe(true);
  });
});
