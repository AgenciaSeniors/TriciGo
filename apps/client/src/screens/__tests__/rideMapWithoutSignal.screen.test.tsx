// ============================================================
// What the rider sees when the map does not come: no signal, a slow one, or a build without the
// Mapbox token (TG-8).
//
// The style is one download. Until it is on the phone the map was a blank or black rectangle, and
// when it failed it stayed like that for the whole ride, with nothing to press.
//
// The packs of the offline map come in one theme (#2042): without signal the map draws the one that
// is on the phone. Which one it is, is decided by the real rule (useDrawableTheme) over the packs
// that each test puts on the phone.
// ============================================================

import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { camelPaint, mapBasePaint, mapStyleFor, MAP_THEME, type MapThemeName } from '@tricigo/utils';
import { themeStore } from '@/stores/theme.store';
import { finishStyle, mapStandIn, paintOf, resetMapStandIn, shapeOf, stack, styleOf } from './mapStandIn';

const token = vi.hoisted(() => ({ there: true }));
vi.mock('@/lib/mapbox', async (original) => {
  const real = await original<typeof import('@/lib/mapbox')>();
  const standIn = (await import('./mapStandIn')).mapboxModule(real as never) as unknown as typeof real;
  // Without a token it is the app's own answer, not the stand-in's.
  return { ...standIn, getMapboxGL: () => (token.there ? standIn.getMapboxGL() : real.getMapboxGL()) };
});

/** The phone: whether it has signal, and the themes of the packs it holds of this area. */
const phone = vi.hoisted(() => {
  const start = { online: true, cut: null as number | null, packs: { cellKey: 'here', ready: [] as { theme: 'light' | 'dark'; cellKey: string }[] } };
  return { ...start, told: [] as [string, boolean][], reset: () => Object.assign(phone, start, { told: [] }) };
});
vi.mock('@/hooks/useDynamicOfflineMap', async () => {
  const { useDrawableTheme } = await import('@tricigo/utils/useDrawableTheme');
  const packs = {
    subscribe: () => () => undefined,
    getSnapshot: () => phone.packs,
    cutOff: () => phone.cut,
    drewWithoutSignal: (theme: string, drew: boolean) => { phone.told.push([theme, drew]); },
  };
  return { useDrawableMapTheme: (wanted: MapThemeName) => useDrawableTheme(packs as never, wanted, phone.online) };
});

import { ConfirmLocationScreen } from '@/components/ConfirmLocationScreen';
import { RideMapView } from '@/components/RideMapView';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
const failed = tr('map.load_failed', { ns: 'rider' });
const loading = tr('ride.loading_map', { ns: 'rider' });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const spinner = () => document.querySelector(`[aria-label="${loading}"]`);
const veil = () => document.querySelector<HTMLElement>('[data-testid="map-veil"]');

const ride = () => renderScreen(() => createElement(RideMapView, {
  pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, driverLocation: CAPITOLIO, vehicleType: 'triciclo', rideStatus: 'in_progress',
  routeCoordinates: [CAPITOLIO, HOTEL_NACIONAL],
}));

beforeEach(() => {
  resetMapStandIn();
  token.there = true;
  phone.reset();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  themeStore.setState({ resolvedScheme: 'light' });
});

describe('the ride\'s map while its style does not come', () => {
  it.each(['light', 'dark'] as const)('waits on the colour of the land, and the spinner comes only if it takes a while (%s)', async (theme) => {
    themeStore.setState({ resolvedScheme: theme });
    await ride();
    expect(veil()?.style.backgroundColor).toBeTruthy();
    const land = document.createElement('i');
    land.style.backgroundColor = MAP_THEME[theme].base.land;
    expect(veil()?.style.backgroundColor.replace(/, 1(\.0+)?\)$/, ')').replace('rgba', 'rgb')).toBe(land.style.backgroundColor);
    await wait(1000);
    expect(spinner()).toBeNull();
    await wait(1000);
    expect(spinner()).not.toBeNull();
    await finishStyle();
    await wait(1000);
    expect(veil()).toBeNull();
  });

  it('says it did not load, and "Reintentar" builds it again with the whole ride', async () => {
    await ride();
    await wait(11_000);
    expect(screenText()).toContain(failed);
    expect(spinner()).toBeNull();
    const loads = mapStandIn.loads;
    await press(getButton(tr('retry', { ns: 'common' })));
    expect(mapStandIn.loads).toBe(loads + 1);
    expect(screenText()).not.toContain(failed);
    await finishStyle();
    await wait(1000);
    expect(veil()).toBeNull();
    expect(styleOf('driver-marker-icon').iconImage).toBeTruthy();
    expect(stack()).toContain('routeLine');
    expect(shapeOf('dropoff')).toBeTruthy();
  });

  it('a style that comes after the message takes the message away', async () => {
    await ride();
    await wait(20_000);
    expect(screenText()).toContain(failed);
    await finishStyle();
    await wait(1000);
    expect(screenText()).not.toContain(failed);
    expect(styleOf('driver-marker-icon').iconImage).toBeTruthy();
  });

  it('the message is about the last try: a second one that fails says it again', async () => {
    await ride();
    await wait(11_000);
    await press(getButton(tr('retry', { ns: 'common' })));
    await wait(5000);
    expect(screenText()).not.toContain(failed);
    await wait(6000);
    expect(screenText()).toContain(failed);
  });
});

describe('without signal, and the app in a theme that is not on the phone', () => {
  const picker = () => renderScreen(ConfirmLocationScreen, { mode: 'pickup', initialLocation: CAPITOLIO, onConfirm: vi.fn(), onClose: vi.fn() } as never);
  const cutOffWith = (...themes: MapThemeName[]) => {
    phone.online = false;
    phone.cut = 1;
    phone.packs = { cellKey: 'here', ready: themes.map((theme) => ({ theme, cellKey: 'here' })) };
  };

  it.each([
    ['the ride', 'dark', 'light', ride], ['the ride', 'light', 'dark', ride],
    ['the point picker', 'dark', 'light', picker], ['the point picker', 'light', 'dark', picker],
  ] as const)('%s, with the app in %s, draws the whole map in %s, which is the one there is', async (_name, app, there, open) => {
    themeStore.setState({ resolvedScheme: app });
    cutOffWith(there);
    await open();
    expect(mapStandIn.styleURL).toBe(mapStyleFor(there));
    await finishStyle();
    await wait(1000);
    // The paint is the one of the style that is drawn: the dark one over the light style has no names.
    const land = mapBasePaint(there)[0]!;
    expect(paintOf(land.id)).toMatchObject(camelPaint(land.paint));
    if (open === picker) expect(mapStandIn.puck).toMatchObject({ topImage: `self-${there}` });
    else expect(styleOf('routeCasing').lineColor).toBe(MAP_THEME[there].route.casing);
    expect(veil()).toBeNull();
  });

  it.each([['the ride', ride], ['the point picker', picker]] as const)('%s tells the packs that the style came with the phone cut off', async (_name, open) => {
    cutOffWith('light');
    await open();
    expect(phone.told).toEqual([]);
    await finishStyle();
    await wait(0);
    expect(phone.told).toEqual([['light', true]]);
  });

  it('a style that is not on the phone after all gives way to the other, and the message goes with it', async () => {
    themeStore.setState({ resolvedScheme: 'dark' });
    cutOffWith('light', 'dark');
    await ride();
    expect(mapStandIn.styleURL).toBe(mapStyleFor('dark'));
    await wait(11_000);
    expect(screenText()).toContain(failed);
    await wait(5000);
    expect(mapStandIn.styleURL).toBe(mapStyleFor('light'));
    expect(screenText()).not.toContain(failed);
    await finishStyle();
    await wait(1000);
    expect(veil()).toBeNull();
    expect(styleOf('driver-marker-icon').iconImage).toBeTruthy();
    expect(stack()).toContain('routeLine');
  });
});

describe('a build without the Mapbox token', () => {
  beforeEach(() => {
    token.there = false;
    vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', '');
  });

  it('the ride says there is no map: Android closes the app if one is mounted without a token', async () => {
    await ride();
    expect(document.querySelector('[data-map]')).toBeNull();
    expect(screenText()).toContain(tr('map.unavailable', { ns: 'rider' }));
  });

  it('the point picker says it too, and can be left', async () => {
    const onClose = vi.fn();
    await renderScreen(ConfirmLocationScreen, { mode: 'pickup', initialLocation: CAPITOLIO, onConfirm: vi.fn(), onClose } as never);
    expect(document.querySelector('[data-map]')).toBeNull();
    expect(screenText()).toContain(tr('map.unavailable', { ns: 'rider' }));
    await press(getButton(tr('common.close', { ns: 'rider' })));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
