/**
 * The driver's offline map packs, from the app root to the phone: the real hook,
 * its real location store, connectivity and server call, and the library's real
 * offline manager over a fake of its native module (tools/vitest/fake-mapbox-offline.ts).
 *
 * The first eight cases are the ones reproduced in draft #1985 (TG-8); four of
 * them failed before the shared runner. How a pack is downloaded, finished,
 * retried and deleted is tested in packages/utils (offlineMapSync, offlineMapRaces).
 */
import { act, createElement, forwardRef, useEffect, useState, type ComponentType } from 'react';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { json } from '@tricigo/screen-test/fakeSupabase';
import { mapStyleFor } from '@tricigo/utils/mapBrand';
import { MAP_STYLE_DARK, MAP_STYLE_LIGHT, MAP_STYLE_NAV_NIGHT } from '@tricigo/utils/mapStyles';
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
/** The styles the native map was asked to draw, in order. */
let drawn: string[] = [];
interface NativeMapProps {
  styleURL?: string;
  onDidFinishLoadingStyle?: () => void;
}
/** The library's own map: a style finishes loading if there is signal, or if it is on the phone. */
const NativeMap = forwardRef<unknown, NativeMapProps>(function MapView({ styleURL = '', onDidFinishLoadingStyle }, _ref) {
  useEffect(() => {
    drawn.push(styleURL);
    const timer = setTimeout(() => {
      if (phone.online || phone.styles.has(styleURL)) onDidFinishLoadingStyle?.();
    }, 500);
    return () => clearTimeout(timer);
    // The callback is a new one on every render, and only a new style makes the map load again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleURL]);
  return null;
});
const setLogCallback = vi.fn<(taken: (log: { message: string }) => boolean) => void>();
beforeAll(async () => {
  manager = await loadOfflineManager();
  const library = new Proxy({
    offlineManager: manager,
    setAccessToken: () => phone.setAccessToken(),
    Logger: { setLogCallback },
    MapView: NativeMap,
  } as Record<string, unknown>, {
    // Whatever else of the library a map uses: the camera, its sources and its layers.
    get: (own, name) => own[name as string] ?? forwardRef(() => null),
  });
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
  drawn = [];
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
  for (const [key, value] of Object.entries({ ...LIVES_HERE, ...saved })) await storage.setItem(key, JSON.stringify(value));
  const { default: NetInfo } = await import('@react-native-community/netinfo');
  // As NetInfo does: whoever starts to listen hears how things are right away. The app hears about the signal
  // from there (src/lib/connectivity.ts).
  const heard: ((state: object) => void)[] = [];
  vi.mocked(NetInfo.addEventListener).mockImplementation((listener) => {
    heard.push(listener as (state: object) => void);
    heard.at(-1)!({ isConnected: phone.online, isInternetReachable: phone.online });
    return () => {};
  });
  const { installFakeSupabase } = await import('@tricigo/screen-test/fakeSupabase');
  const { useLocationStore } = await import('@/stores/location.store');
  const { useDynamicOfflineMap, useDrawableMapTheme } = await import('@/hooks/useDynamicOfflineMap');
  const { loadNativeMapbox } = await import('@/lib/nativeMapbox');
  const MapView = (loadNativeMapbox() as unknown as { MapView: ComponentType<NativeMapProps> }).MapView;
  const signal = (is: boolean) => {
    phone.online = is;
    heard.forEach((listener) => listener({ isConnected: is, isInternetReachable: is }));
  };
  // It asks our server again, and takes a moment. The network is there all along.
  const lookAgain = () => heard.forEach((listener) => listener({ isConnected: true, isInternetReachable: phone.online }));
  vi.mocked(NetInfo.refresh).mockImplementation(async () => { setTimeout(lookAgain, 2_000); return {} as never; });
  signal(online);
  useLocationStore.getState().setLocation(23.1357, -82.3666, null);
  const streets = () => json([{ cell_key: CELL, sw_lng: SW[0], sw_lat: SW[1], ne_lng: NE[0], ne_lat: NE[1] }]);
  const backend = installFakeSupabase();
  backend.onPath(RPC, async () => (server ? await server() : streets()));

  function Root() {
    useDynamicOfflineMap();
    return null;
  }
  /** A map that follows the theme, as RideMapView does from #2052 on. */
  function Map({ theme }: { theme: 'light' | 'dark' }) {
    const { mapTheme, onStyleLoaded } = useDrawableMapTheme(theme);
    return createElement(MapView, { styleURL: mapStyleFor(mapTheme), onDidFinishLoadingStyle: onStyleLoaded });
  }
  return {
    streets, backend, Root, Map, MapView,
    lookUps: () => backend.requests.filter((r) => r.path.startsWith(RPC)),
    signal: (is: boolean) => act(async () => signal(is)),
    /** NetInfo asks once more, and meanwhile it does not know. */
    asksAgain: () => act(async () => { heard.forEach((listener) => listener({ isConnected: true, isInternetReachable: null })); setTimeout(lookAgain, 10_000); }),
    internetIsBack: () => act(async () => { phone.online = true; lookAgain(); }),
    /** A new position of the GPS. */
    drive: (lat: number, lng: number) => act(async () => useLocationStore.getState().setLocation(lat, lng, null)),
    /** The home screen over the app root. */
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

  it('finishes a download that lost the signal as soon as it is back, not at the next poll', async () => {
    const app = await openApp();
    await app.show('dark');
    await pass(4_500);
    await app.signal(false);
    // Polls at 60 and 90 s. The SDK ends short of tile packs, and says nothing of why.
    await pass(70_000);
    expect(phone.downloading).toEqual([]);
    expect(phone.complete).toEqual([]);
    await app.signal(true);
    await pass(8_000);
    expect(phone.complete).toEqual([DARK_PACK]);
    expect(new Set(phone.fetched).size).toBe(phone.fetched.length);
  });

  it('does not take NetInfo asking again for the signal that is back', async () => {
    const app = await openApp();
    await app.show('dark');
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
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('with a network that has no internet behind it, it does not try over and over, and finishes when there is', async () => {
    const app = await openApp();
    await app.show('dark');
    await pass(4_500);
    // The app goes on believing that there is signal, as with the signal cut by iptables.
    phone.online = false;
    await pass(10 * 60_000);
    expect(phone.names('resumePackDownload')).toEqual([]);
    await app.internetIsBack();
    await pass(8_000);
    expect(phone.complete).toEqual([DARK_PACK]);
    expect(phone.names('resumePackDownload')).toEqual([DARK_PACK]);
    expect(new Set(phone.fetched).size).toBe(phone.fetched.length);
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

/** The map of the home screen as it is in this branch, whichever it is, with what the home gives it. */
describe('a new area', () => {
  const driveFor = async (app: Awaited<ReturnType<typeof openApp>>, cell: number, minutes: number) => {
    for (let minute = 0; minute < minutes; minute++) {
      await app.drive(23.1, -82.43 + 0.12 * cell + 0.008 * minute);
      await pass(60_000);
    }
  };
  const openOnTheRoad = async () => {
    const app = await openApp({ saved: { '@tricigo/offline-stays': [] } });
    app.backend.onPath(RPC, async ({ body }) => {
      const { p_lat: lat, p_lng: lng } = body as { p_lat: number; p_lng: number };
      return json([{ cell_key: gridCellKey(lat, lng), sw_lng: lng - 0.05, sw_lat: lat - 0.05, ne_lng: lng + 0.05, ne_lat: lat + 0.05 }]);
    });
    await app.show('dark');
    return app;
  };

  it('is not downloaded by a driver who crosses five in an hour', async () => {
    const app = await openOnTheRoad();
    for (let cell = 0; cell < 5; cell++) await driveFor(app, cell, 12);
    expect(created()).toEqual([]);
    expect(app.lookUps()).toEqual([]);
  });

  it('is downloaded when the driver has been there for 15 minutes', async () => {
    const app = await openOnTheRoad();
    for (let cell = 0; cell < 4; cell++) await driveFor(app, cell, 12);
    await driveFor(app, 4, 1);
    // Stopped, waiting for rides: the GPS says nothing new.
    await pass(13 * 60_000);
    expect(created()).toEqual([]);
    await pass(3 * 60_000);
    expect(created()).toEqual(['cell_192_-683_dark-v11_r1']);
  });
});

describe('the driver\'s own map', () => {
  const openHome = async (left: (style: string) => void = () => {}) => {
    const app = await openApp();
    const { RideMapView } = await import('@/components/RideMapView');
    await renderScreen(RideMapView as ComponentType<Record<string, unknown>>, { darkStyle: true, driverLocation: { latitude: 23.1357, longitude: -82.3666 } });
    await pass(6_000);
    expect(drawn.length).toBeGreaterThan(0);
    const style = drawn.at(-1)!;
    left(style);
    await renderScreen(app.Root);
    return { app, style };
  };
  const styles = () => phone.complete.map((name) => phone.regions.get(name)!.styleURI);

  it('has a pack in the style it draws, half an hour after the app opens', async () => {
    const { style } = await openHome();
    await pass(30 * 60_000);
    expect(styles()).toEqual([style]);
  });

  it('if it follows the theme, draws the one useDrawableMapTheme gives and tells it when it is drawn', () => {
    const source = readFileSync(join(__dirname, '../../components/RideMapView.tsx'), 'utf8');
    const missing = ['useDrawableMapTheme(', 'onStyleLoaded()'].filter((call) => !source.includes(call));
    expect(source.includes('mapStyleFor(') ? missing : []).toEqual([]);
  });

  it('has the half pack of its style finished', async () => {
    let name = '';
    const { style } = await openHome((is) => { name = `${CELL}_${is.split('/').at(-1)}_r1`; phone.store(name, is, NE, SW, 2); });
    await pass(30 * 60_000);
    expect(phone.names('resumePackDownload')).toContain(name);
    expect(created()).toEqual([]);
    expect(styles()).toEqual([style]);
  });
});

describe('the style of the map on screen', () => {
  it('is the one that is downloaded, and nothing is until there is a map', async () => {
    const app = await openApp();
    await renderScreen(app.Root);
    await poll();
    await poll();
    expect(created()).toEqual([]);
    await renderScreen(app.Map, { theme: 'light' });
    await poll();
    expect(created()).toEqual([LIGHT_PACK]);
  });

  it('is the home\'s, whatever map is opened on top of it', async () => {
    const app = await openApp();
    await app.show('dark');
    const past = await renderScreen(app.MapView, { styleURL: MAP_STYLE_LIGHT });
    await poll();
    await poll();
    expect(created()).toEqual([DARK_PACK]);
    await past.unmount();
    await poll();
    expect(created()).toEqual([DARK_PACK]);
  });

  it('is not downloaded in a build without the Mapbox token, and the SDK is not touched', async () => {
    vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', '');
    const app = await openApp();
    await app.show('dark');
    await poll();
    expect(phone.calls).toEqual([]);
  });

  it('replaces the navigation-night pack of before when a map has drawn the new one without signal', async () => {
    phone.store(CELL, MAP_STYLE_NAV_NIGHT, NE, SW);
    const app = await openApp({ saved: { [META]: { [CELL]: { tiles: 900, lastUsedAt: 1, styleURL: MAP_STYLE_NAV_NIGHT } } } });
    const { home } = await app.show('dark');
    await pass(1_000);
    await pass(10 * 60_000);
    // The map on screen got its style with signal, so when that goes it says nothing.
    await app.signal(false);
    await pass(60_000);
    expect(phone.complete).toEqual([CELL, DARK_PACK]);
    await home.unmount();
    await renderScreen(app.Map, { theme: 'dark' });
    await pass(1_000);
    expect(phone.complete).toEqual([DARK_PACK]);
  });

  it('is the one whose pack is there when the signal is gone', async () => {
    phone.store(LIGHT_PACK, MAP_STYLE_LIGHT, NE, SW);
    const app = await openApp({ online: false });
    await app.show('dark');
    await pass(1_000);
    expect(drawn.at(-1)).toBe(MAP_STYLE_LIGHT);
    await app.signal(true);
    await pass(1_000);
    expect(drawn.at(-1)).toBe(MAP_STYLE_DARK);
    await poll();
    expect(created()).toEqual([DARK_PACK]);
  });

  it('changes with the map', async () => {
    const app = await openApp();
    let draw!: (styleURL: string) => void;
    await renderScreen(function Home() {
      const [styleURL, setStyleURL] = useState(MAP_STYLE_LIGHT);
      draw = setStyleURL;
      return createElement(app.MapView, { styleURL });
    });
    await renderScreen(app.Root);
    await poll();
    await act(async () => draw(MAP_STYLE_DARK));
    await poll();
    expect(created()).toEqual([LIGHT_PACK, DARK_PACK]);
  });

  it('is the one of the map that is open now, and not of one that was closed', async () => {
    const app = await openApp();
    const first = await renderScreen(app.MapView, { styleURL: MAP_STYLE_LIGHT });
    await first.unmount();
    await app.show('dark');
    await poll();
    expect(created()).toEqual([DARK_PACK]);
  });
});

it('takes what the library would write on its own about the packs: on iPhone, their cell', async () => {
  vi.stubGlobal('__DEV__', false);
  await openApp();
  const [taken] = setLogCallback.mock.lastCall!;
  expect(taken({ message: `Unable to fetch region for ${DARK_PACK}` })).toBe(true);
  vi.unstubAllGlobals();
});
