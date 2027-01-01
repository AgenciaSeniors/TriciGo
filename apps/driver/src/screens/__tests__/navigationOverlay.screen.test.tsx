// ============================================================
// The navigation banner is read while driving: every text on it has to stand
// out from its dark surface (TG-101).
//
// The banner asked for text-neutral-300, text-neutral-400 and text-error, but
// the Text of @tricigo/ui adds its own color class (text-neutral-950 in the
// driver app, where NativeWind stays light), and NativeWind applies the class
// that sorts last in the compiled stylesheet, not the one written last. The
// distance rendered at 1.05:1, "Luego: …" at 1.25:1 and "Salir" at 1.5:1.
//
// This renders the banner and measures each text the way the phone paints it:
// an inline style, or else the class NativeWind picks (support/nativewindColors),
// over the banner's surfaces, which sit on the trip sheet.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import type { NavigationStep } from '@tricigo/utils';
import type { VehicleRouteNotice } from '@tricigo/types';
import { cubanDark } from '@tricigo/theme';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { NavigationOverlay } from '@/components/NavigationOverlay';
import {
  allClasses,
  backgroundBehind,
  compileNativewind,
  contrast,
  hex,
  over,
  parseColor,
  textColor,
  type NativewindResolver,
  type Rgba,
} from './support/nativewindColors';

vi.mock('react-native', async (importOriginal) =>
  (await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
);
// useInAppNavigation (the maneuver labels) speaks through expo-speech, which has no screen-test stub.
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(), isSpeakingAsync: vi.fn(async () => false) }));

const step = (over: Partial<NavigationStep>): NavigationStep => ({
  distance_m: 350,
  duration_s: 60,
  name: 'Calle 23',
  maneuver_type: 'turn',
  maneuver_modifier: 'right',
  maneuver_location: [23.1352, -82.3597],
  geometry: [],
  ...over,
});

// The banner sits on the trip sheet (DraggableSheet theme="dark"). The worst
// case for light text is a light page under its 95 % surface, so it is measured
// over white and over black.
const BASES: Rgba[] = [parseColor('#FFFFFF')!, parseColor('#000000')!];

async function renderBanner(props: { isRerouting?: boolean; vehicleRoute?: VehicleRouteNotice } = {}) {
  const { container } = await renderScreen(NavigationOverlay, {
    currentStep: step({}),
    nextStep: step({ name: 'Calle L', maneuver_modifier: 'left', distance_m: 120 }),
    // TG-78: what is left of the leg and of the step, measured along the route.
    progress: { distanceM: 4200, durationS: 900, source: 'route' },
    nextManeuverDistance_m: 350,
    leg: 'dropoff',
    vehicleRoute: props.vehicleRoute,
    isRerouting: props.isRerouting ?? false,
    onStop: () => undefined,
    voiceEnabled: true,
    onToggleVoice: () => undefined,
  });
  const nw = await compileNativewind(allClasses(container));
  return { nw };
}

function measure(el: HTMLElement, nw: NativewindResolver) {
  const text = textColor(el, nw, 'light');
  if (!text) throw new Error(`«${el.textContent}» has no color`);
  const ratios = BASES.map((base) => {
    const bg = backgroundBehind(el, nw, 'light', base);
    return { ratio: contrast(text.color, bg), bg: hex(bg) };
  });
  const worst = ratios.reduce((a, b) => (b.ratio < a.ratio ? b : a));
  return { ...worst, text: hex(text.color), from: text.from };
}

describe('navigation banner text', () => {
  it('paints the navy card and next step even with light NativeWind', async () => {
    const { nw } = await renderBanner();
    // NativeWind encodes /95 as an eight-bit alpha channel.
    const surface = { ...parseColor(cubanDark.bg.elev1)!, a: Math.round(0.95 * 255) / 255 };
    for (const base of BASES) {
      const card = backgroundBehind(getByText(/^350 m$/), nw, 'light', base);
      const strip = backgroundBehind(getByText(/^Luego: /), nw, 'light', base);
      expect.soft(card).toEqual(over(surface, base));
      expect.soft(strip).toEqual(parseColor(cubanDark.bg.elev2));
    }
  });

  it.each([
    ['the maneuver', /^Gira a la derecha/],
    ['the distance to the maneuver', /^350 m$/],
    ['the distance and time left', /15 min · 4\.2 km$/],
    ['the next step', /^Luego: /],
    ['the exit button', /^Salir$/],
  ])('%s reads at 4.5:1 or more', async (_what, text) => {
    const { nw } = await renderBanner();
    const m = measure(getByText(text), nw);
    expect(m.ratio, `${m.text} (${m.from}) on ${m.bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('"Recalculando..." reads at 4.5:1 or more', async () => {
    const { nw } = await renderBanner({ isRerouting: true });
    const m = measure(getByText(/^Recalculando/), nw);
    expect(m.ratio, `${m.text} (${m.from}) on ${m.bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('the arrow stands out as much as a sign on the road, and the orange is left to the step\'s button (TG-8)', async () => {
    await renderBanner();
    const banner = document.querySelector<HTMLElement>('[data-testid="nav-banner"]')!;
    const tile = document.querySelector<HTMLElement>('[data-testid="nav-maneuver"]')!;
    expect(contrast(parseColor('#111111')!, parseColor(tile.style.backgroundColor)!)).toBeGreaterThan(15);
    expect(banner.innerHTML).not.toMatch(/255, ?77, ?0|FF4D00|primary-\d/i);
  });

  it('the next street is not cut short: it has a second line in the same row (TG-8)', async () => {
    await renderBanner();
    expect(getComputedStyle(getByText(/^Luego: /)).getPropertyValue('-webkit-line-clamp')).toBe('2');
  });

  // TG-89: what the driver has to know about the route, next to the maneuver.
  it.each<[VehicleRouteNotice['status'], RegExp]>([
    ['avoided', /^Ruta sin pasar por: Túnel de la bahía$/],
    ['unavoidable', /^Túnel de la bahía: tu vehículo no puede pasar por ahí\. Toma otro camino\.$/],
  ])('says it when the vehicle may not use a stretch (%s), at 4.5:1 or more', async (status, text) => {
    const { nw } = await renderBanner({ vehicleRoute: { status, place: 'Túnel de la bahía' } });
    const m = measure(getByText(text), nw);
    expect(m.ratio, `${m.text} (${m.from}) on ${m.bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it('a stretch it could not leave out: the warning instead of the maneuvers, with what is left and the way out', async () => {
    const vehicleRoute = { status: 'unavoidable', place: 'Túnel de la bahía' } as const;
    const { nw } = await renderBanner({ vehicleRoute });
    expect(measure(getByText(/no puede pasar por ahí/), nw).text).not.toBe(measure(getByText(/4\.2 km$/), nw).text);
    expect(document.body.textContent).not.toMatch(/Gira|Luego|Calle|350 m/);
    getByText(/^Salir$/);
    await renderScreen(NavigationOverlay, {
      currentStep: null, nextStep: null, progress: null, nextManeuverDistance_m: null, leg: 'dropoff', vehicleRoute, isRerouting: false, onStop: () => undefined,
    });
    getByText(/no puede pasar por ahí/);
    getByText(/^Salir$/);
  });

  it('while the route of a new stop is on its way: says so once, with the way out and no maneuver', async () => {
    await renderScreen(NavigationOverlay, {
      currentStep: null, nextStep: null, progress: null, nextManeuverDistance_m: null, leg: 'dropoff', vehicleRoute: null, isRerouting: true, isStale: true, onStop: () => undefined,
    });
    expect(document.body.textContent!.match(/Recalculando/g)).toHaveLength(1);
    expect(document.body.textContent).not.toMatch(/Gira|Luego|Calle/);
    getByText(/^Salir$/);
  });

  it('says nothing about it on any other route', async () => {
    const { nw } = await renderBanner();
    expect(nw).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/sin pasar por|no puede pasar/);
  });

  // The cause, so the fix is not undone: a color class on the banner's Text
  // loses to Text's own. This is why the banner colors are inline styles.
  it('a color class on the shared Text loses to its own in the driver (light NativeWind)', async () => {
    const nw = await compileNativewind(['text-neutral-950', 'dark:text-neutral-50', 'text-neutral-300', 'text-error']);
    expect(nw.resolve(['text-neutral-950', 'dark:text-neutral-50', 'text-neutral-300'], 'color', 'light')?.from).toBe('text-neutral-950');
    expect(nw.resolve(['text-neutral-950', 'dark:text-neutral-50', 'text-error'], 'color', 'light')?.from).toBe('text-neutral-950');
  });
});
