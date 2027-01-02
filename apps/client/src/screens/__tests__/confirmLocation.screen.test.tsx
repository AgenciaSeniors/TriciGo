// ============================================================
// "Mueve el mapa para seleccionar": the map where the rider sets a point (TG-8).
//
// Its pin was green for the pickup, a colour the brand does not have, and its tip was not on the
// point: the old PNG has an empty margin under the drawing, so the street under the tip was about
// 11 points (6 metres at the closest zoom, 12 one step out) south of the point that was sent.
//
// The screen runs for real over the stand-in of ./mapStandIn.
// ============================================================

import { act } from 'react';
import * as Location from 'expo-location';
import Toast from 'react-native-toast-message';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { tr } from '@tricigo/screen-test/i18n';
import { camelPaint, CUBA_CENTER, mapBasePaint, mapStyleFor, MAP_PICKUP_SIZE, MIN_PICK_ZOOM, MAP_THEME, type MapThemeName } from '@tricigo/utils';
import { contrast, over, parseColour } from './colour';
import { finishStyle, hasLayer, mapStandIn, moveCamera, paintOf, reduceMotion, resetMapStandIn, shapeOf, touchMap } from './mapStandIn';

vi.mock('@/lib/mapbox', async (original) =>
  (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));

/** The clock and the icons of the phone, over the map. */
const statusBar = vi.hoisted(() => ({ style: undefined as string | undefined }));
vi.mock('react-native', async (original) => ({
  ...(await original<typeof import('react-native')>()),
  StatusBar: ({ barStyle }: { barStyle?: string }) => { statusBar.style = barStyle; return null; },
}));

/** What the geocoder says of the point under the pin: which layer answered decides the note below the address. */
const geocoder = vi.hoisted(() => ({ string: 'Calle 23 e/ L y M, Vedado' as string | null, source: 'cross_streets' as string | null, answer: null as null | ((lat: number) => Promise<string>), neverAnswers: false, pending: null as null | Promise<string | null> }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  reverseGeocode: async () => geocoder.neverAnswers ? new Promise(() => {}) : geocoder.pending ?? geocoder.string,
  reverseGeocodeStructured: async (lat: number) => ({ street: await geocoder.answer?.(lat) ?? 'Calle 23 e/ L y M', municipality: 'Plaza', province: 'La Habana', source: geocoder.source }),
}));

import { ConfirmLocationScreen } from '@/components/ConfirmLocationScreen';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };

const open = (props: Partial<Parameters<typeof ConfirmLocationScreen>[0]> = {}) =>
  renderScreen(ConfirmLocationScreen, { mode: 'pickup', initialLocation: CAPITOLIO, onConfirm: vi.fn(), onClose: vi.fn(), ...props } as never);

const css = (el: Element) => getComputedStyle(el);
const pin = () => document.querySelector<HTMLElement>('[data-testid="picker-pin"]')!;
const confirmButton = () => getButton(tr('ride.confirm_location', { ns: 'rider' }));
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** Every colour written in a style of this part of the screen. */
const coloursIn = (root: Element) => Array.from(root.querySelectorAll('*')).concat(root).flatMap((el) => {
  const { color, backgroundColor, borderTopColor } = css(el);
  return [color, backgroundColor, borderTopColor];
}).filter((c) => c && c.startsWith('rgb'));

const isGreenOrBlue = (colour: string) => {
  const [r, g, b, a] = parseColour(colour);
  return a > 0.05 && Math.max(g, b) - r > 25;
};

beforeEach(() => {
  resetMapStandIn();
  useRideStore.getState().forgetLatestPosition();
  geocoder.string = 'Calle 23 e/ L y M, Vedado';
  geocoder.source = 'cross_streets';
  geocoder.answer = null;
  geocoder.neverAnswers = false;
  geocoder.pending = null;
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
  setSafeAreaInsets({ top: 0, bottom: 0, left: 0, right: 0 });
  themeStore.setState({ resolvedScheme: 'light' });
});

describe.each<MapThemeName>(['light', 'dark'])('in %s', (scheme) => {
  const tokens = MAP_THEME[scheme];
  beforeEach(() => act(async () => { themeStore.setState({ resolvedScheme: scheme }); }));

  it('the map is the brand\'s, and nothing is lost when the style comes after the screen', async () => {
    await open();
    expect(mapStandIn.styleURL).toBe(mapStyleFor(scheme));
    const veil = document.querySelector<HTMLElement>('[data-testid="map-veil"]')!;
    expect(parseColour(css(veil).backgroundColor)).toEqual(parseColour(tokens.base.land));
    await finishStyle();
    for (const layer of mapBasePaint(scheme).filter((l) => l.id !== 'poi-label')) {
      expect({ id: layer.id, paint: paintOf(layer.id) }).toEqual({ id: layer.id, paint: expect.objectContaining(camelPaint(layer.paint)) });
    }
    expect(mapStandIn.puck).toMatchObject({ topImage: `self-${scheme}`, pulsing: { isEnabled: false } });
  });

  // The map reaches the top edge of the phone. Without saying it, the clock stayed white: 1.24:1 on the light map.
  it('the clock and the icons of the phone can be read on the map', async () => {
    statusBar.style = undefined;
    await open();
    expect(statusBar.style).toBe(scheme === 'dark' ? 'light-content' : 'dark-content');
    expect(contrast(statusBar.style === 'light-content' ? '#FFFFFF' : '#000000', tokens.base.water)).toBeGreaterThanOrEqual(4.5);
  });

  it('the pickup is the disc of every other map, and nothing on the screen is green or blue', async () => {
    await open({ mode: 'pickup' });
    await finishStyle();
    await wait(1000);
    expect(coloursIn(pin()).map((c) => parseColour(c).join())).toEqual(expect.arrayContaining([
      parseColour(tokens.pickup.disc).join(), parseColour(tokens.pickup.dot).join(),
    ]));
    expect(coloursIn(document.body).filter(isGreenOrBlue)).toEqual([]);
  });

  it('the button is black on the orange of the brand, for the pickup and for the destination', async () => {
    for (const mode of ['pickup', 'dropoff'] as const) {
      const screen = await open({ mode });
      await finishStyle();
      const button = confirmButton();
      expect(parseColour(css(button).backgroundColor)).toEqual([255, 77, 0, 1]);
      const text = Array.from(button.querySelectorAll('*')).find((el) => el.children.length === 0 && el.textContent)!;
      expect(contrast(css(text).color, css(button).backgroundColor)).toBeGreaterThanOrEqual(4.5);
      await screen.unmount();
    }
  });

  it.each([['cross_streets', 'pin_exact'], ['locality', 'pin_no_street']])('the note about the address can be read (%s)', async (source, key) => {
    geocoder.source = source;
    await open({ mode: 'dropoff' });
    await finishStyle();
    await wait(1000);
    const note = tr(`ride.${key}`, { ns: 'rider' });
    await waitFor(() => expect(screenText()).toContain(note), 3000);
    const el = Array.from(document.querySelectorAll<HTMLElement>('*')).filter((n) => n.textContent === note).at(-1)!;
    let card: HTMLElement | null = el;
    while (card && parseColour(css(card).backgroundColor || 'rgba(0, 0, 0, 0)')[3] === 0) card = card.parentElement;
    expect(contrast(over(css(el).color, css(card!).backgroundColor), css(card!).backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('the pin', () => {
  it.each(['pickup', 'dropoff'] as const)('stands with its tip on the point that is sent: the middle of the map (%s)', async (mode) => {
    await open({ mode });
    // Its box hangs from the exact middle, and its bottom edge is the tip.
    const { left, top } = css(pin().parentElement!);
    expect({ left, top }).toEqual({ left: '50%', top: '50%' });
    const box = css(pin());
    expect(parseFloat(box.top) + parseFloat(box.height)).toBe(0);
    expect(parseFloat(box.left) + parseFloat(box.width) / 2).toBe(0);
  });

  it('the pickup keeps the size of the disc on the other maps', async () => {
    await open({ mode: 'pickup' });
    expect(parseFloat(css(pin()).width)).toBe(MAP_PICKUP_SIZE.disc);
  });

  it('lifts while the map moves, and stays put with "reduce motion"', async () => {
    const lift = async () => {
      await act(async () => (mapStandIn.mapProps.onCameraChanged as () => void)());
      await wait(400);
      return css(pin()).transform;
    };
    const screen = await open();
    expect(await lift()).toMatch(/translateY\(-10px\)/);
    await screen.unmount();
    reduceMotion(true);
    await open();
    await wait(0);
    expect(await lift()).not.toMatch(/translateY\(-\d/);
  });

  it('the other end of the trip is drawn with the same pin as on the ride\'s map', async () => {
    await open({ mode: 'dropoff', counterpart: { location: HOTEL_NACIONAL, mode: 'pickup' } });
    await finishStyle();
    expect(shapeOf('pickup').geometry!.coordinates).toEqual([HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude]);
    expect(paintOf('pickup-disc')).toMatchObject({ circleColor: MAP_THEME.light.pickup.disc });
    expect(hasLayer('dropoff-pin')).toBe(false);
  });
});

describe('the buttons', () => {
  it('the arrow has a name and a touch target of 44 points', async () => {
    await open();
    const back = document.querySelector<HTMLElement>(`[aria-label="${tr('back', { ns: 'common' })}"]`)!;
    expect(back).not.toBeNull();
    const { minWidth, minHeight } = css(back);
    expect(Math.min(parseFloat(minWidth), parseFloat(minHeight))).toBeGreaterThanOrEqual(44);
  });

  it.each([[0, 24], [24, 36], [34, 46], [48, 60]])('"Confirmar" is whole above a navigation bar of %i points', async (inset, bottom) => {
    setSafeAreaInsets({ top: 24, bottom: inset, left: 0, right: 0 });
    await open();
    expect(css(confirmButton().parentElement!).bottom).toBe(`${bottom}px`);
  });

  it('a double tap confirms once, with the address under the pin', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    const button = confirmButton();
    await act(async () => { button.click(); button.click(); });
    await wait(500);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('Calle 23 e/ L y M, Vedado', CAPITOLIO);
  });

  it('keeps its name for a screen reader while it confirms, when only the spinner is seen', async () => {
    geocoder.neverAnswers = true;
    await open();
    await finishStyle();
    const button = confirmButton();
    await act(async () => { button.click(); });
    expect(button.getAttribute('aria-label')).toBe(tr('ride.confirm_location', { ns: 'rider' }));
    expect(button.textContent).toBe('');
  });

  it('and once too when the address is the one that was picked, which has nothing to wait for', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm, initialAddress: 'Hotel Nacional, Calle 21 y O' });
    await finishStyle();
    const button = confirmButton();
    await act(async () => { button.click(); button.click(); });
    // A finger that is slower than the screen that closes.
    await act(async () => { button.click(); });
    await wait(500);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith('Hotel Nacional, Calle 21 y O', CAPITOLIO);
  });

  it('a point that could not be saved can be confirmed again', async () => {
    const onConfirm = vi.fn().mockImplementationOnce(() => { throw new Error('no'); });
    await open({ onConfirm, initialAddress: 'Hotel Nacional, Calle 21 y O' });
    await finishStyle();
    const lost = vi.fn();
    process.on('unhandledRejection', lost);
    await press(confirmButton());
    await wait(100);
    await press(confirmButton());
    await wait(100);
    process.off('unhandledRejection', lost);
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});

describe('the address under the pin', () => {
  it('is the one of the last place, also when the one before answers later', async () => {
    let slow: (street: string) => void = () => undefined;
    geocoder.answer = (lat) => (lat === CAPITOLIO.latitude ? new Promise((resolve) => { slow = resolve; }) : Promise.resolve('Calle 21 e/ O y N'));
    await open();
    await finishStyle();
    await wait(400);
    // The rider moves the map before the first address arrives.
    mapStandIn.center = [HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude];
    await act(async () => (mapStandIn.mapProps.onMapIdle as () => void)());
    await wait(400);
    expect(screenText()).toContain('Calle 21 e/ O y N');
    await act(async () => slow('Paseo de Martí'));
    await wait(100);
    expect(screenText()).toContain('Calle 21 e/ O y N');
    expect(screenText()).not.toContain('Paseo de Martí');
  });
});

describe('"Confirmar" while the map is still loading its streets', () => {
  // Mapbox says it is idle once every tile is down. On a slow network the rider had moved the pin, tapped, and the
  // point sent was the one from before moving, with its address.
  it('sends the point under the pin, not the one from before moving it', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    await wait(1_000);
    expect(screenText()).toContain('Calle 23 e/ L y M');
    geocoder.string = null;
    mapStandIn.center = [HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude];
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const [address, at] = onConfirm.mock.calls[0]!;
    expect(at).toEqual(HOTEL_NACIONAL);
    // No answer from the geocoder: the nearest place we know, never the street of the other point.
    expect(address).not.toContain('Calle 23 e/ L y M');
    expect(address).toMatch(/^Cerca de /);
  });

  // Cross-review of #2074 (rider-map-v4 round 2, B2): moved, and the map did not say where its middle is now.
  // "Confirmar" sent the point from before moving.
  it('sends nothing when the map moved and cannot say where its middle is now, and the new point once it can', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    mapStandIn.center = [CAPITOLIO.longitude, CAPITOLIO.latitude];
    await act(async () => (mapStandIn.mapProps.onMapIdle as () => void)());
    await wait(400);
    // The rider drags the map towards the Hotel Nacional, and the map does not answer where its middle is.
    await act(async () => (mapStandIn.mapProps.onCameraChanged as () => void)());
    mapStandIn.center = null;
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm).not.toHaveBeenCalled();
    mapStandIn.center = [HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude];
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm.mock.calls.map(([, at]) => at)).toEqual([HOTEL_NACIONAL]);
  });

  // rider-map-v5 B2: an answer about the middle asked before the rider moved the map again came back as the point.
  describe('an answer of the map from before it moved again', () => {
    /** Each `getCenter` waits for the test: `answer(i, centre)` answers the i-th one. */
    function slowCenter() {
      const asked: Array<(centre: [number, number] | null) => void> = [];
      mapStandIn.answerCenter = () => new Promise((resolve) => { asked.push(resolve); });
      return async (i: number, centre: [number, number] | null) => { await act(async () => { asked[i]!(centre); }); };
    }
    const stop = async () => { await act(async () => { void (mapStandIn.mapProps.onMapIdle as () => void)(); }); };
    const move = async () => { await act(async () => (mapStandIn.mapProps.onCameraChanged as () => void)()); };
    const at = (point: { latitude: number; longitude: number }): [number, number] => [point.longitude, point.latitude];

    it('is dropped, and "Confirmar" waits for the map to say where its middle is now', async () => {
      const onConfirm = vi.fn();
      await open({ onConfirm, initialLocation: HOTEL_NACIONAL });
      await finishStyle();
      const answer = slowCenter();
      await stop();
      await move();
      await answer(0, at(CAPITOLIO));
      mapStandIn.answerCenter = null;
      await press(confirmButton());
      await wait(4_000);
      expect(onConfirm).not.toHaveBeenCalled();
      mapStandIn.center = at(HOTEL_NACIONAL);
      await press(confirmButton());
      await wait(4_000);
      expect(onConfirm.mock.calls.map(([, point]) => point)).toEqual([HOTEL_NACIONAL]);
    });

    it('arriving after the answer of the new stop does not take its place', async () => {
      const onConfirm = vi.fn();
      await open({ onConfirm, initialLocation: HOTEL_NACIONAL });
      await finishStyle();
      const answer = slowCenter();
      await stop();
      await move();
      await stop();
      await answer(1, at(HOTEL_NACIONAL));
      await answer(0, at(CAPITOLIO));
      mapStandIn.answerCenter = null;
      await press(confirmButton());
      await wait(4_000);
      expect(onConfirm.mock.calls.map(([, point]) => point)).toEqual([HOTEL_NACIONAL]);
    });
  });

  // rider-map-v5 B3: the camera says it changed when it opens, or on a zoom, without moving its middle.
  it.each<[string, () => Promise<[number, number] | null>]>([
    ['cannot say where its middle is', async () => null],
    ['fails when asked', async () => { throw new Error('no'); }],
  ])('a camera change that brings the same middle keeps the point to confirm, also when the map %s', async (_what, answerCenter) => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    mapStandIn.answerCenter = answerCenter;
    await act(async () => (mapStandIn.mapProps.onCameraChanged as (state: unknown) => void)({
      properties: { center: [CAPITOLIO.longitude, CAPITOLIO.latitude], zoom: 17, heading: 0, pitch: 0, bounds: { ne: [0, 0], sw: [0, 0] } },
      gestures: { isGestureActive: false },
    }));
    await act(async () => (mapStandIn.mapProps.onMapIdle as () => void)());
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm.mock.calls.map(([, point]) => point)).toEqual([CAPITOLIO]);
  });

  it('a camera move to another middle sends the middle it says, even when getCenter cannot', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    await act(async () => (mapStandIn.mapProps.onCameraChanged as (state: unknown) => void)({
      properties: { center: [HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude], zoom: 16, heading: 0, pitch: 0, bounds: { ne: [0, 0], sw: [0, 0] } },
      gestures: { isGestureActive: true },
    }));
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm.mock.calls.map(([, point]) => point)).toEqual([HOTEL_NACIONAL]);
  });
});

// Codex on TG-355: what was sent with the map still moving was the point from before, or one on the way.
describe('"Confirmar" with the map still moving', () => {
  const HALFWAY = { latitude: 23.1390, longitude: -82.3713 };
  const at = (point: { latitude: number; longitude: number }): [number, number] => [point.longitude, point.latitude];
  /** One frame: the camera says its middle, and the map answers the same when asked. */
  const frame = async (point: { latitude: number; longitude: number }) => {
    mapStandIn.center = at(point);
    await moveCamera({ zoom: 16, center: at(point) });
  };
  const sent = (onConfirm: ReturnType<typeof vi.fn>) => onConfirm.mock.calls.map(([, point]) => point);
  const locate = () => press(getButton(tr('ride.center_on_me', { ns: 'rider' })));

  beforeEach(() => {
    vi.mocked(Location.getCurrentPositionAsync).mockResolvedValue({ coords: { ...HOTEL_NACIONAL, accuracy: 10 }, timestamp: Date.now() } as never);
  });

  it('on its way to "mi ubicación", from before its first frame: sends where it lands', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    mapStandIn.center = at(CAPITOLIO);
    await locate();
    expect(mapStandIn.setCamera).toHaveLength(1);
    await press(confirmButton());
    // The tap is seen: the button turns while the map arrives.
    expect(document.querySelector('[role="progressbar"]')).not.toBeNull();
    await wait(80);
    await frame(HALFWAY);
    await wait(80);
    expect(onConfirm).not.toHaveBeenCalled();
    await frame(HOTEL_NACIONAL);
    await wait(4_000);
    expect(sent(onConfirm)).toEqual([HOTEL_NACIONAL]);
  });

  // 160 ms between two frames is a slow phone with the map full of names, and 400 a very slow one.
  it.each([16, 160, 400])('after a drag that is still sliding, %i ms a frame: sends where it stops', async (ms) => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    await touchMap();
    await frame(HALFWAY);
    await press(confirmButton());
    await wait(ms);
    await frame(HOTEL_NACIONAL);
    await wait(4_000);
    expect(sent(onConfirm)).toEqual([HOTEL_NACIONAL]);
  });

  it('a finger that stops the trip to "mi ubicación": sends where the finger left it, without waiting for the rest', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    await locate();
    await frame(HALFWAY);
    await touchMap();
    await wait(550);
    await press(confirmButton());
    await wait(50);
    expect(sent(onConfirm)).toEqual([HALFWAY]);
  });

  it('a map that goes on saying the same place has stopped: sends it', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    await frame(HALFWAY);
    await press(confirmButton());
    for (let i = 0; i < 80; i++) { await frame(HALFWAY); await wait(50); }
    expect(sent(onConfirm)).toEqual([HALFWAY]);
  });

  // Codex, second review of TG-355: the end of the wait was taken for a stop, and a point on the way was sent.
  it('a map that does not stop: sends nothing, says so, and the next "Confirmar" sends where it stopped', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    vi.mocked(Toast.show).mockClear();
    const onTheWay = (i: number) => ({ latitude: CAPITOLIO.latitude + i * 0.0002, longitude: CAPITOLIO.longitude - i * 0.0005 });
    await frame(onTheWay(1));
    await press(confirmButton());
    for (let i = 2; i < 50; i++) { await frame(onTheWay(i)); await wait(100); }
    expect(onConfirm).not.toHaveBeenCalled();
    expect(vi.mocked(Toast.show).mock.calls.map(([toast]) => toast.text1)).toEqual([tr('ride.map_still_moving', { ns: 'rider' })]);

    await frame(HOTEL_NACIONAL);
    await wait(300);
    expect(onConfirm).not.toHaveBeenCalled();
    await press(confirmButton());
    await wait(4_000);
    expect(sent(onConfirm)).toEqual([HOTEL_NACIONAL]);
  });

  it('a map that moves again while it says where it is: sends where it stops', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    await frame(HALFWAY);
    await wait(550);
    let answer!: (center: [number, number]) => void;
    mapStandIn.answerCenter = () => new Promise((resolve) => { answer = resolve; });
    await press(confirmButton());
    await frame(CAPITOLIO);
    mapStandIn.answerCenter = null;
    await act(async () => { answer(at(HALFWAY)); });
    await wait(50);
    expect(onConfirm).not.toHaveBeenCalled();
    await frame(HOTEL_NACIONAL);
    await wait(4_000);
    expect(sent(onConfirm)).toEqual([HOTEL_NACIONAL]);
  });

  it.each([
    ['fails', () => Promise.reject(new Error('no map'))],
    ['never answers', () => new Promise<never>(() => undefined)],
  ])('a map that %s when it is asked, and had not said where it is: says so, and "Confirmar" can be tapped again', async (_how, answer) => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    vi.mocked(Toast.show).mockClear();
    await act(async () => (mapStandIn.mapProps.onCameraChanged as (state: unknown) => void)({ properties: {} }));
    mapStandIn.answerCenter = answer;
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(vi.mocked(Toast.show).mock.calls.map(([toast]) => toast.text1)).toEqual([tr('ride.map_no_answer', { ns: 'rider' })]);

    mapStandIn.answerCenter = null;
    mapStandIn.center = at(HOTEL_NACIONAL);
    await press(confirmButton());
    await wait(4_000);
    expect(sent(onConfirm)).toEqual([HOTEL_NACIONAL]);
  });

  it('a position that comes after "Confirmar" does not take the map, or the point, somewhere else', async () => {
    const onConfirm = vi.fn();
    let answer!: (v: unknown) => void;
    vi.mocked(Location.getCurrentPositionAsync).mockReturnValue(new Promise((resolve) => { answer = resolve; }) as never);
    await open({ onConfirm });
    await finishStyle();
    await locate();
    await frame(HALFWAY);
    await press(confirmButton());
    await act(async () => { answer({ coords: { ...HOTEL_NACIONAL, accuracy: 10 }, timestamp: Date.now() }); });
    await wait(4_000);
    expect(mapStandIn.setCamera).toEqual([]);
    expect(sent(onConfirm)).toEqual([HALFWAY]);
  });
});

// Codex on #2143, seventh review: the waits of a confirmation give the screen time to change.
describe('what is sent is what is on screen when it is sent', () => {
  const stillMoving = tr('ride.map_still_moving', { ns: 'rider' });
  const dark = (on: boolean) => act(async () => { themeStore.setState({ resolvedScheme: on ? 'dark' : 'light' }); });
  /** A geocoder that answers when the test says. */
  const holdGeocoder = () => {
    let answer!: (address: string | null) => void;
    geocoder.pending = new Promise((resolve) => { answer = resolve; });
    return async (address: string | null) => { await act(async () => { answer(address); }); await wait(50); };
  };
  beforeEach(() => { vi.mocked(Toast.show).mockClear(); });

  it('the map is loaded again while it says where the pin is: nothing is sent, and the next tap sends', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    await wait(500);
    let say!: (center: [number, number]) => void;
    mapStandIn.answerCenter = () => new Promise((resolve) => { say = resolve; });
    await act(async () => { confirmButton().click(); });
    await dark(true);
    await act(async () => { say([CAPITOLIO.longitude, CAPITOLIO.latitude]); });
    mapStandIn.answerCenter = null;
    await wait(4_000);
    expect(onConfirm).not.toHaveBeenCalled();
    await finishStyle();
    await wait(500);
    mapStandIn.center = [CAPITOLIO.longitude, CAPITOLIO.latitude];
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm.mock.calls.map(([, at]) => at)).toEqual([CAPITOLIO]);
  });

  it.each([['the pin goes somewhere else', false], ['the map is loaded again', true]])('%s while its address is asked: nothing is sent', async (_what, theme) => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    await wait(500);
    const answer = holdGeocoder();
    await act(async () => { confirmButton().click(); });
    await wait(300);
    if (theme) await dark(true);
    else await moveCamera({ zoom: 17, center: [HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude] });
    await answer('Calle 23 e/ L y M, Vedado');
    expect(onConfirm).not.toHaveBeenCalled();
    expect(vi.mocked(Toast.show).mock.calls.map(([toast]) => toast.text1)).toEqual([stillMoving]);
  });

  // Codex, eighth review: a camera on its way somewhere else passes over the point of the tap again.
  it('the camera only passes over the point when its address comes: nothing is sent', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    await wait(500);
    const answer = holdGeocoder();
    await act(async () => { confirmButton().click(); });
    await wait(300);
    await act(async () => { touchMap(); });
    for (const metres of [10, 6, 3, 1]) {
      await moveCamera({ zoom: 17, center: [CAPITOLIO.longitude, CAPITOLIO.latitude + metres / 111_320] });
      await wait(20);
    }
    await answer('Calle 23 e/ L y M, Vedado');
    expect(onConfirm).not.toHaveBeenCalled();
    expect(vi.mocked(Toast.show).mock.calls.map(([toast]) => toast.text1)).toEqual([stillMoving]);
  });

  it('a map that says the same middle again did not move: it is sent', async () => {
    const onConfirm = vi.fn();
    await open({ onConfirm });
    await finishStyle();
    await moveCamera({ zoom: 17, center: [CAPITOLIO.longitude, CAPITOLIO.latitude] });
    await wait(500);
    const answer = holdGeocoder();
    await act(async () => { confirmButton().click(); });
    await wait(300);
    await moveCamera({ zoom: 18, center: [CAPITOLIO.longitude + 1e-6, CAPITOLIO.latitude] });
    await answer('Calle 23 e/ L y M, Vedado');
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  // Codex on #2244 (TG-33): the zoom was looked at only at the tap, and the middle of Cuba was sent as the pickup.
  describe('the map is taken far away after the tap', () => {
    const farAway = async () => {
      mapStandIn.center = [CUBA_CENTER.longitude, CUBA_CENTER.latitude];
      await moveCamera({ zoom: 7, center: mapStandIn.center });
    };
    const thenCloser = async (onConfirm: ReturnType<typeof vi.fn>) => {
      expect(onConfirm).not.toHaveBeenCalled();
      expect(vi.mocked(Toast.show).mock.calls.map(([toast]) => toast.text1)).toEqual([tr('ride.map_come_closer', { ns: 'rider' })]);
      expect(isDisabled(confirmButton())).toBe(true);
      mapStandIn.center = [HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude];
      await moveCamera({ zoom: MIN_PICK_ZOOM, center: mapStandIn.center });
      await press(confirmButton());
      await wait(4_000);
      expect(onConfirm.mock.calls.map(([, at]) => at)).toEqual([HOTEL_NACIONAL]);
    };

    it('while the camera settles: nothing is sent, and closer it confirms', async () => {
      const onConfirm = vi.fn();
      await open({ onConfirm });
      await finishStyle();
      await moveCamera({ zoom: 17, center: [CAPITOLIO.longitude, CAPITOLIO.latitude] });
      await act(async () => { confirmButton().click(); });
      await farAway();
      await wait(4_000);
      await thenCloser(onConfirm);
    });

    it('while its address is asked, over the same point: nothing is sent, and closer it confirms', async () => {
      const onConfirm = vi.fn();
      await open({ onConfirm });
      await finishStyle();
      await moveCamera({ zoom: 17, center: [CAPITOLIO.longitude, CAPITOLIO.latitude] });
      await wait(1_000);
      const answer = holdGeocoder();
      await act(async () => { confirmButton().click(); });
      await wait(300);
      await moveCamera({ zoom: 7, center: [CAPITOLIO.longitude, CAPITOLIO.latitude] });
      await answer('Calle 23 e/ L y M, Vedado');
      await thenCloser(onConfirm);
    });
  });

  it('the address that goes with the point is the one written of it, not the one at the tap', async () => {
    const onConfirm = vi.fn();
    const [b, c] = [{ latitude: 23.0100, longitude: -82.4000 }, { latitude: 23.0101, longitude: -82.4000 }];
    geocoder.answer = (lat) => Promise.resolve(lat === CAPITOLIO.latitude ? 'Calle A' : 'Calle B');
    await open({ onConfirm });
    await finishStyle();
    await wait(500);
    expect(screenText()).toContain('Calle A');
    geocoder.string = null;
    mapStandIn.center = [b.longitude, b.latitude];
    await moveCamera({ zoom: 17, center: [b.longitude, b.latitude] });
    await act(async () => { confirmButton().click(); }); // the map is still on its way
    await act(async () => { void (mapStandIn.mapProps.onMapIdle as () => void)(); });
    for (let i = 0; i < 8; i++) { await moveCamera({ zoom: 17, center: [b.longitude, b.latitude + (i % 2) * 0.00004] }); await wait(100); }
    expect(screenText()).toContain('Calle B');
    mapStandIn.center = [c.longitude, c.latitude];
    await moveCamera({ zoom: 17, center: [c.longitude, c.latitude] });
    await wait(4_000);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0]![0]).toContain('Calle B');
    expect(onConfirm.mock.calls[0]![0]).not.toContain('Calle A');
  });
});

// Codex, eighth review: a municipality is true of a whole town, and «Confirmar» took it for an answer.
describe('an old pickup of which only the municipality is known', () => {
  const anyway = () => getButton(tr('ride.confirm_anyway', { ns: 'rider' }));
  const typeIt = tr('ride.old_pickup_no_map', { ns: 'rider' });
  const openAt = async (street: string, onConfirm = vi.fn()) => {
    geocoder.answer = async () => street;
    geocoder.source = street ? 'road' : 'locality';
    await open({ confirmHint: 'old_pickup', onConfirm } as never);
    await finishStyle();
    await moveCamera({ zoom: 17, center: [CAPITOLIO.longitude, CAPITOLIO.latitude] });
    await wait(1_000);
    return onConfirm;
  };

  it('waits for the streets of the map, and says how to choose another one', async () => {
    const onConfirm = await openAt('');
    expect(screenText()).toContain('Plaza, La Habana');
    expect(screenText()).toContain(typeIt);
    expect(isDisabled(confirmButton())).toBe(true);
    await act(async () => { confirmButton().click(); });
    await wait(4_000);
    expect(onConfirm).not.toHaveBeenCalled();
    await act(async () => { (mapStandIn.mapProps.onMapIdle as () => void)(); });
    await wait(1_000);
    expect(screenText()).not.toContain(typeIt);
    await press(anyway());
    await wait(4_000);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('with a street, or a place, it can be confirmed before that', async () => {
    const onConfirm = await openAt('Calle 23');
    expect(screenText()).not.toContain(typeIt);
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

// TG-33: who had no position opened it on La Habana, from any province.
describe('without a position', () => {
  const comeCloser = tr('ride.map_come_closer', { ns: 'rider' });
  const opened = () => mapStandIn.cameras.at(-1)?.defaultSettings as { centerCoordinate: [number, number]; zoomLevel: number };
  const noPosition = () => vi.spyOn(Location, 'getForegroundPermissionsAsync').mockResolvedValue({ status: 'denied' } as never);

  it('opens on all of Cuba, and confirms nothing until the map comes closer', async () => {
    const permission = noPosition();
    const onConfirm = vi.fn();
    await open({ initialLocation: null, onConfirm });
    expect(opened().centerCoordinate).toEqual([CUBA_CENTER.longitude, CUBA_CENTER.latitude]);
    expect(opened().zoomLevel).toBeLessThan(MIN_PICK_ZOOM);
    await finishStyle();
    mapStandIn.center = opened().centerCoordinate;
    await moveCamera({ zoom: opened().zoomLevel, center: mapStandIn.center });
    await act(async () => { void (mapStandIn.mapProps.onMapIdle as () => void)(); });
    await wait(1_000);
    expect(screenText()).toContain(comeCloser);
    expect(isDisabled(confirmButton())).toBe(true);
    await act(async () => { confirmButton().click(); });
    await wait(4_000);
    expect(onConfirm).not.toHaveBeenCalled();

    const matanzas = { latitude: 23.0467, longitude: -81.5783 };
    mapStandIn.center = [matanzas.longitude, matanzas.latitude];
    await moveCamera({ zoom: 15, center: mapStandIn.center });
    expect(screenText()).not.toContain(comeCloser);
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm.mock.calls.map(([, at]) => at)).toEqual([matanzas]);
    permission.mockRestore();
  });

  it('a rider who takes a known point that far cannot confirm it either', async () => {
    await open();
    await finishStyle();
    expect(screenText()).not.toContain(comeCloser);
    await moveCamera({ zoom: 8, center: [CAPITOLIO.longitude, CAPITOLIO.latitude] });
    expect(screenText()).toContain(comeCloser);
    expect(isDisabled(confirmButton())).toBe(true);
  });
});

describe('without a map', () => {
  it.each(['light', 'dark'] as const)('B2: a late native style event cannot finish the next load, starting in %s', async (resolvedScheme) => {
    await act(async () => { themeStore.setState({ resolvedScheme }); });
    const onConfirm = vi.fn();
    await open({ confirmHint: 'old_pickup', onConfirm });
    const oldFinish = mapStandIn.finish!;
    mapStandIn.center = [HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude];
    await moveCamera({ zoom: 17, center: mapStandIn.center });
    await act(async () => { themeStore.setState({ resolvedScheme: resolvedScheme === 'light' ? 'dark' : 'light' }); });
    expect(mapStandIn.loads).toBe(2);
    expect(mapStandIn.cameras.at(-1)?.defaultSettings).toMatchObject({
      centerCoordinate: [HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude],
    });
    await act(async () => { oldFinish(); });
    await wait(1_000);
    expect(document.querySelector('[data-testid="map-veil"]')).not.toBeNull();
    expect(isDisabled(confirmButton())).toBe(true);
    await act(async () => { confirmButton().click(); });
    expect(onConfirm).not.toHaveBeenCalled();

    await finishStyle();
    await act(async () => { void (mapStandIn.mapProps.onMapIdle as () => void)(); });
    await wait(1_000);
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0]![1]).toEqual(HOTEL_NACIONAL);
  });

  it('says so, does not leave a pin over the message, and asks again', async () => {
    await open();
    await wait(11_000);
    expect(screenText()).toContain(tr('map.load_failed', { ns: 'rider' }));
    expect(pin()).toBeNull();
    const loads = mapStandIn.loads;
    await press(getButton(tr('retry', { ns: 'common' })));
    expect(mapStandIn.loads).toBe(loads + 1);
    await finishStyle();
    await wait(1000);
    expect(screenText()).not.toContain(tr('map.load_failed', { ns: 'rider' }));
    expect(pin()).not.toBeNull();
  });

  // Cross-review of #2074 (rider-map-v4, B2): the pin was gone, and "Confirmar" still sent the middle of a map
  // nobody could see: the Capitolio, for who opened it without a point.
  it.each([['no point to start from', null], ['a point to start from', HOTEL_NACIONAL]])('the button is off and says why, with %s', async (_name, initialLocation) => {
    const onConfirm = vi.fn();
    await open({ mode: 'dropoff', initialLocation, onConfirm });
    await wait(11_000);
    const button = confirmButton();
    const why = tr('ride.confirm_needs_map', { ns: 'rider' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(screenText()).toContain(why);
    // Grey, not the orange of a button that works; both texts can be read.
    expect(parseColour(css(button).backgroundColor)).not.toEqual([255, 77, 0, 1]);
    const texts = [button, document.querySelector('[data-testid="confirm-reason"]')!].map((el) => [el, ...Array.from(el.querySelectorAll('*'))].find((x) => x.children.length === 0 && x.textContent)!);
    expect(contrast(css(texts[0]!).color, css(button).backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(css(texts[1]!).color, MAP_THEME.light.base.land)).toBeGreaterThanOrEqual(4.5);
    await press(button);
    await act(async () => { button.click(); });
    await wait(4_000);
    expect(onConfirm).not.toHaveBeenCalled();

    // "Reintentar" brings the map, the pin and the button.
    if (!initialLocation) mapStandIn.center = [CAPITOLIO.longitude, CAPITOLIO.latitude];
    await press(getButton(tr('retry', { ns: 'common' })));
    await finishStyle();
    expect(screenText()).not.toContain(why);
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0]![1]).toEqual(initialLocation ?? CAPITOLIO);
  });

  // Codex, eighth review: the map and its veil had the same key, and React kept the maps of before.
  it('"Reintentar" leaves one map, and the style of the one before does not uncover it', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onConfirm = vi.fn();
    await open({ onConfirm });
    const maps = () => document.querySelectorAll('[data-map]').length;
    const loaded = [mapStandIn.mapProps.onDidFinishLoadingStyle as () => void];
    for (const again of [1, 2]) {
      await wait(11_000);
      await press(getButton(tr('retry', { ns: 'common' })));
      expect(maps(), `after ${again}`).toBe(1);
      loaded.push(mapStandIn.mapProps.onDidFinishLoadingStyle as () => void);
    }
    expect(errors.mock.calls.filter(([message]) => String(message).includes('same key'))).toEqual([]);
    errors.mockRestore();
    await act(async () => { loaded[0]!(); loaded[1]!(); });
    expect(document.querySelector('[data-testid="map-veil"]')).not.toBeNull();
    expect(confirmButton().getAttribute('aria-disabled')).toBe('true');
    await finishStyle();
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('nor can a point be confirmed before the map is there, or before the map says where its middle is', async () => {
    const onConfirm = vi.fn();
    await open({ mode: 'dropoff', initialLocation: null, onConfirm });
    expect(confirmButton().getAttribute('aria-disabled')).toBe('true');
    await finishStyle();
    // The map opens where the rider was last seen. If it does not say where, this screen only has its own first guess.
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm).not.toHaveBeenCalled();
    mapStandIn.center = [HOTEL_NACIONAL.longitude, HOTEL_NACIONAL.latitude];
    await press(confirmButton());
    await wait(4_000);
    expect(onConfirm.mock.calls.map(([, at]) => at)).toEqual([HOTEL_NACIONAL]);
  });
});
