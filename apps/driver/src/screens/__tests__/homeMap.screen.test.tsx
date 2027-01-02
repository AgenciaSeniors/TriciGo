// ============================================================
// What floats over the driver's map, on the light one and on the dark one (TG-8).
//
// The map of the home and of the trip was always dark, and everything over it was made for
// that: glass buttons, a green pill of 15 % green, a banner of 18 % orange. Now the map follows
// the phone. The home screen, its map and its header run for real; the picture under them is the
// colour of the map's land and of its streets.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NetInfo from '@react-native-community/netinfo';
import { Dimensions, StatusBar } from 'react-native';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { i18n } from '@tricigo/i18n';
import { MAP_THEME, mapStyleFor, type MapThemeName } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useLocationStore } from '@/stores/location.store';
import { phoneSchemeStore } from '@/stores/theme.store';
import { contrast, parseColor, type Rgba } from './support/nativewindColors';
import { fakeMap } from './support/fakeMapbox';
import HomeScreen from '../../../app/(tabs)/index';

vi.hoisted(() => { process.env.EXPO_PUBLIC_MAPBOX_TOKEN = 'pk.test'; });
vi.mock('@/lib/nativeMapbox', async () => ({ loadNativeMapbox: (await import('./support/fakeMapbox')).loadFakeMapbox }));
vi.mock('@/hooks/useMapboxReady', () => ({ useMapboxReady: () => ({ ready: true, error: null, retry: () => {} }) }));
vi.mock('@/components/DriverTripView', () => ({
  DriverTripView: () => null,
  useActiveTripMapData: () => ({
    pickupLocation: { latitude: 23.139, longitude: -82.357 }, dropoffLocation: { latitude: 23.143, longitude: -82.382 },
    riderLocation: null, routeCoordinates: null, waypointLocations: [], waypointStatuses: [],
  }),
}));
vi.mock('react-native', async (original) => {
  const actual = await original<typeof import('react-native')>();
  return { ...actual, StatusBar: Object.assign(vi.fn(() => null), actual.StatusBar) };
});
// The shared stand-in has no colour, which is what is measured here.
vi.mock('@expo/vector-icons', async () => {
  const { createElement } = await import('react');
  return { Ionicons: ({ name, color }: { name: string; color?: string }) => createElement('span', { 'data-icon': name, style: { color } }) };
});
// The shared stand-in draws no colours: here they are what hides the names under the clock.
const fades = vi.hoisted(() => [] as { colors: string[]; locations?: number[]; style: { top?: number; left?: number; right?: number; height?: number }; pointerEvents?: string }[]);
vi.mock('expo-linear-gradient', async () => {
  const { createElement } = await import('react');
  const { View } = await import('react-native');
  return {
    LinearGradient: ({ children, ...props }: { children?: never; style: never; pointerEvents?: never }) => {
      fades.push(props as never);
      return createElement(View, { style: props.style, pointerEvents: props.pointerEvents }, children);
    },
  };
});
// The floating bubble is a native module.
vi.mock('../../../modules/driver-overlay', () => ({ isDriverOverlayAvailable: false, DriverOverlay: {} }));
vi.mock('@/hooks/useOverlayBubble', () => ({ useOverlayBubble: () => undefined }));
vi.mock('@/lib/overlayPrompt', () => ({ maybePromptOverlay: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: vi.fn(async () => undefined),
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));

const D = { ns: 'driver' };
const THEMES: MapThemeName[] = ['light', 'dark'];
const USER = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
const PROFILE = { id: '22222222-2222-4222-8222-222222222222', user_id: USER.id, status: 'approved', is_online: true };
const HERE = { latitude: 23.1352, longitude: -82.3597 };

const heard = vi.mocked(NetInfo.addEventListener).mock.calls.map(([listener]) => listener as (state: object) => void);

beforeEach(() => {
  fakeMap.reset();
  fades.length = 0;
  useDriverRideStore.setState({ activeTrip: null });
});
afterEach(() => {
  vi.restoreAllMocks();
  act(() => heard.forEach((listener) => listener({ isConnected: true, isInternetReachable: true })));
});

async function showHome(theme: MapThemeName, { online = true, bell = false } = {}) {
  phoneSchemeStore.setState({ scheme: theme });
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [{ ...PROFILE, is_online: online }]));
  if (bell) backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ key: 'notification_center_enabled', value: true }]));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_demand_hotspots', () => json([
    { id: 'h1', lat: 23.14, lng: -82.36, intensity: 0.8, live_rides_count: 2, historical_rides_count: 9 },
  ]));
  const popular = [{ id: 1, ...HERE, address: 'Prado', type: 'pickup', ride_count: 14, distance_m: 90 }];
  backend.onPath('/rest/v1/rpc/get_popular_locations', () => json(popular));
  backend.onPath('/rest/v1/rpc/get_popular_locations_nearby', () => json(popular));
  await backend.signIn(USER);
  useAuthStore.getState().setUser(USER as never);
  useDriverStore.setState({ profile: { ...PROFILE, is_online: online } as never, isOnline: online, isProfileLoaded: true });
  useLocationStore.getState().setLocation(HERE.latitude, HERE.longitude, 90);
  await renderScreen(HomeScreen);
  await waitFor(() => expect(fakeMap.props).not.toBeNull());
}

/** The colour behind an element: every background from the map up to it. */
function behind(element: Element, map: string): Rgba {
  const layers: Rgba[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.querySelector('[data-testid="map"]')) break;
    const color = parseColor(getComputedStyle(node).backgroundColor);
    if (color && color.a > 0) layers.unshift(color);
  }
  return layers.reduce<Rgba>((under, { r, g, b, a }) => ({
    r: r * a + under.r * (1 - a), g: g * a + under.g * (1 - a), b: b * a + under.b * (1 - a), a: 1,
  }), parseColor(map)!);
}

/** The worst contrast of an element's own colour over the map's land and its streets. */
function reads(element: Element, theme: MapThemeName, color = getComputedStyle(element).color): number {
  const { land, street, arterial, water } = MAP_THEME[theme].base;
  return Math.min(...[land, street, arterial, water].map((map) => contrast(parseColor(color)!, behind(element, map))));
}

const icon = (button: Element) => button.querySelector('[data-icon]')!;

describe('the home over the map', () => {
  it.each(THEMES)('the map is the phone\'s, in %s, and the clock over it reads', async (theme) => {
    await showHome(theme);
    expect(fakeMap.props!.styleURL).toBe(mapStyleFor(theme));
    const bar = vi.mocked(StatusBar as unknown as (props: { barStyle?: string }) => null).mock.calls.at(-1)?.[0];
    expect(bar?.barStyle).toBe(theme === 'dark' ? 'light-content' : 'dark-content');
  });

  it.each([
    ['light', 'home'], ['light', 'trip'], ['dark', 'home'], ['dark', 'trip'],
  ] as const)('no street name is under the clock and the battery, in %s, on the %s', async (theme, place) => {
    const statusBar = 28;
    setSafeAreaInsets({ top: statusBar });
    await showHome(theme);
    if (place === 'trip') {
      fades.length = 0;
      await act(async () => useDriverRideStore.setState({ activeTrip: { id: 'r1', status: 'in_progress', service_type: 'moto_standard' } as never }));
    }
    const land = parseColor(MAP_THEME[theme].base.land)!;
    const isLand = (color: string) => JSON.stringify({ ...parseColor(color)!, a: 1 }) === JSON.stringify(land);
    const fade = fades.filter(({ colors, style: { top, left, right } }) => colors.every(isLand) && top === 0 && left === 0 && right === 0).at(-1);
    expect(fade, 'a fade of the land of the map at the top of the screen').toBeDefined();
    const { colors, style, pointerEvents } = fade!;
    const stops = (fade!.locations ?? colors.map((_, i) => i / (colors.length - 1))).map((share) => share * style.height!);
    const alphas = colors.map((color) => parseColor(color)!.a);
    /** How much of the map the fade covers at a height. */
    const covers = (y: number) => {
      const next = stops.findIndex((stop) => stop >= y);
      if (next <= 0) return next < 0 ? 0 : alphas[0]!;
      const share = (y - stops[next - 1]!) / (stops[next]! - stops[next - 1]!);
      return alphas[next - 1]! + (alphas[next]! - alphas[next - 1]!) * share;
    };
    // Down to the header, 8 points under the status bar: half a name in between reads worse than none.
    for (let y = 0; y <= statusBar + 8; y += 1) expect(covers(y), `at ${y}`).toBeCloseTo(1);
    // Short: it does not take the map away, nor the finger.
    expect(covers(statusBar + 32)).toBe(0);
    expect(pointerEvents).toBe('none');
  });

  it('without signal the header and the sheet say the same as the map', async () => {
    await showHome('light');
    getByText(tr('home.idle_status', D));
    await act(async () => heard.forEach((listener) => listener({ isConnected: false, isInternetReachable: false })));
    await waitFor(() => getByText(tr('map.no_signal_home', D)), 5000);
    // In the header it is an icon: the words did not fit at 360 points. A screen reader hears them.
    const said = [...document.querySelectorAll(`[aria-label="${tr('home.reconnecting', D)}"]`)];
    expect(said.some((element) => element.querySelector('[data-icon="cloud-offline-outline"]'))).toBe(true);
    getByText(tr('home.reconnecting', D));
    expect(screenText()).not.toContain(tr('home.online', D));
    expect(screenText()).not.toContain(tr('home.idle_status', D));
  });

  it.each(THEMES)('the header reads over the map, in %s', async (theme) => {
    await showHome(theme);
    expect(reads(getByText(tr('home.online', D)), theme)).toBeGreaterThanOrEqual(4.5);
    expect(reads(getByText(tr('common.driver_label', D)), theme)).toBeGreaterThanOrEqual(4.5);
    expect(reads(getByText('ES'), theme)).toBeGreaterThanOrEqual(4.5);
  });

  // jsdom gives nothing a size, so this adds up what the styles say. The widths of the words are
  // Inter's at 13 points, measured in a browser: "En línea" whole. Off shift the pill has only its dot (TG-389),
  // which needs less: noSignalNotices.screen.test.tsx.
  it.each([
    ['En línea', true, 360, 50], ['En línea', true, 320, 50],
  ] as const)('the logo, "Conductor", the language, the bell and "%s" fit side by side (online: %s, %i points wide)', async (state, online, width, longestLine) => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 800, scale: 2, fontScale: 1 });
    await showHome('light', { online, bell: true });
    const style = (element: Element) => getComputedStyle(element);
    const px = (value: string) => parseFloat(value) || 0;
    // jsdom does not split `gap` into columnGap: read as such, it counted as 0.
    const gap = (element: Element) => px(style(element).gap);
    /** Padding and border on both sides. */
    const sides = (element: Element) => ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, side) => sum + px(style(element)[side as 'paddingLeft']), 0);
    const bell = await waitFor(() => getButton(tr('notifications.title', D)));
    const actions = bell.parentElement!;
    const row = actions.parentElement!;
    const [card] = [...row.children];
    const role = getByText(tr('common.driver_label', D));
    // The role goes under the wordmark, so the card is as wide as the wordmark, and it does not give way.
    expect(style(role.parentElement!).flexDirection).toBe('column');
    expect(style(card!).flexShrink).toBe('0');
    const logo = role.previousElementSibling!;
    expect(px(style(logo).width)).toBeGreaterThanOrEqual(76);
    const words = getByText(state);
    const pill = words.parentElement!;
    const [dot] = [...pill.children];
    expect([style(actions).flexShrink, style(pill).flexShrink, style(words).flexShrink], 'only the state gives way').toEqual(['1', '1', '1']);
    expect(style(words).getPropertyValue('-webkit-line-clamp')).toBe('2');
    const round = [...actions.children].slice(0, 2).map((child) => px(style(child.matches('[role="button"]') ? child : child.querySelector('[role="button"]')!).width));
    expect(round).toEqual([44, 44]);
    const needs = px(style(logo).width) + sides(card!) + gap(row) + round[0]! + round[1]! + 2 * gap(actions)
      + sides(pill) + px(style(dot!).width) + gap(pill) + longestLine;
    expect([gap(row), gap(actions), gap(pill), sides(card!), sides(pill)].every((space) => space > 0), 'every space was read').toBe(true);
    expect(needs).toBeLessThanOrEqual(width - 2 * 16);
  });

  it('the language is a round button like the bell: it says its name and opens the three languages', async () => {
    await showHome('light');
    const button = getButton(`${tr('onboarding.language', D)}, ES`);
    expect(screenText()).not.toContain(tr('onboarding.lang_en', D));
    await press(button);
    for (const code of ['es', 'en', 'pt']) getByText(tr(`onboarding.lang_${code}`, D));
    try {
      await press(getByText(tr('onboarding.lang_en', D)));
      await waitFor(() => getButton('Language, EN'));
      getByText('Driver');
    } finally {
      await act(async () => { await i18n.changeLanguage('es'); });
    }
  });

  it.each(THEMES)('its round buttons read on and off and stand in one column, in %s', async (theme) => {
    await showHome(theme);
    await waitFor(() => expect(document.querySelector(`[aria-label="${tr('home.popular_zones_toggle', D)}"]`)).not.toBeNull());
    const names = ['home.popular_zones_toggle', 'home.simple_map_toggle'];
    const toggle = (name: string) => document.querySelector<HTMLElement>(`[aria-label="${tr(name, D)}"]`)!;
    const buttons = () => [...names.map(toggle), getButton(tr('home.suggest_poi', D))];
    for (const button of buttons()) expect(reads(icon(button), theme)).toBeGreaterThanOrEqual(4.5);
    expect(new Set(buttons().map((button) => getComputedStyle(button).right))).toEqual(new Set(['16px']));
    // 44 points each, with 8 between them.
    const tops = buttons().map((button) => parseFloat(getComputedStyle(button).top)).sort((a, b) => a - b);
    for (let i = 1; i < tops.length; i += 1) expect(tops[i]! - tops[i - 1]!).toBeGreaterThanOrEqual(52);
    for (const name of names) {
      await press(toggle(name));
      const on = toggle(name);
      if (!on) continue; // The simple map hides the popular places with their button.
      expect(getComputedStyle(on.firstElementChild!).backgroundColor).toBe('rgb(255, 77, 0)');
      expect(reads(icon(on), theme)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(THEMES)('the demand notice reads over the map, in %s', async (theme) => {
    await showHome(theme);
    const notice = await waitFor(() => getByText(tr('home.hotspots_one', D)));
    expect(reads(notice, theme)).toBeGreaterThanOrEqual(4.5);
  });

  it('the demand notice leaves the round buttons their column', async () => {
    await showHome('light');
    const notice = await waitFor(() => getByText(tr('home.hotspots_one', D)));
    let box = notice as HTMLElement;
    while (getComputedStyle(box).position !== 'absolute') box = box.parentElement!;
    const button = getComputedStyle(getButton(tr('home.suggest_poi', D)));
    expect(parseFloat(getComputedStyle(box).right)).toBeGreaterThanOrEqual(parseFloat(button.right) + parseFloat(button.width) + 8);
  });

  it('after ten minutes without a ride, the notice says how far the nearest zone is', async () => {
    const everyMinute = vi.spyOn(globalThis, 'setInterval');
    await showHome('light');
    await waitFor(() => getByText(tr('home.hotspots_one', D)));
    const later = Date.now() + 11 * 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    const ticks = everyMinute.mock.calls.filter(([, ms]) => ms === 60_000).map(([tick]) => tick as () => void);
    await act(async () => ticks.forEach((tick) => tick()));
    getByText(tr('home.hotspot_nearest', { ...D, km: '0.5' }));
  });

  it.each(['home', 'trip'])('without signal what floats goes with the map on screen, which keeps the theme it was drawn in (%s)', async (place) => {
    await showHome('light');
    if (place === 'trip') await act(async () => useDriverRideStore.setState({ activeTrip: { id: 'r1', status: 'in_progress', service_type: 'moto_standard' } as never }));
    await fakeMap.loads();
    await act(async () => heard.forEach((listener) => listener({ isConnected: false, isInternetReachable: false })));
    // Sunset without signal: the dark map is not on this phone.
    await act(async () => phoneSchemeStore.setState({ scheme: 'dark' }));
    const seen = () => ({
      map: fakeMap.props!.styleURL,
      clock: vi.mocked(StatusBar as unknown as (props: { barStyle?: string }) => null).mock.calls.at(-1)?.[0].barStyle,
      // The one that fades to nothing from its own colour, at the top of the screen.
      underTheClock: fades.filter(({ style, colors }) => style.top === 0 && colors.at(-1) === `${colors[0]}00`).at(-1)!.colors[0],
    });
    expect(seen()).toEqual({ map: mapStyleFor('light'), clock: 'dark-content', underTheClock: MAP_THEME.light.base.land });
    await act(async () => heard.forEach((listener) => listener({ isConnected: true, isInternetReachable: true })));
    await waitFor(() => expect(seen()).toEqual({ map: mapStyleFor('dark'), clock: 'light-content', underTheClock: MAP_THEME.dark.base.land }));
  });

  it('a trip changes with the phone too', async () => {
    await showHome('light');
    await act(async () => useDriverRideStore.setState({ activeTrip: { id: 'r1', status: 'accepted', service_type: 'moto_standard' } as never }));
    expect(fakeMap.props!.styleURL).toBe(mapStyleFor('light'));
    await act(async () => phoneSchemeStore.setState({ scheme: 'dark' }));
    expect(fakeMap.props!.styleURL).toBe(mapStyleFor('dark'));
  });
});
