// ============================================================
// The routes of the live trip survive a change of theme (TG-125).
//
// A new theme is a new map style, and while it downloads the map has no sources.
// A route that arrives in that moment, or one that ends, has to be right when
// the style is there: the first live route was lost, and the driver's way to the
// pickup came back after the trip had started.
//
// The real component and lib/mapAppearance, with a map whose styles load when
// the test says so and routes that answer when the test says so.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

type Data = { type: string; features?: unknown[]; geometry?: { coordinates: number[][] } };
type Source = { type: string; data: Data };
type Layer = { id: string; source?: string };

const fake = vi.hoisted(() => ({
  sources: {} as Record<string, Source>,
  layers: [] as Layer[],
  images: new Set<string>(),
  imageLoads: [] as (() => void)[],
  handlers: [] as [string, () => void][],
  requests: [] as { from: { lat: number; lng: number }; to: { lat: number; lng: number }; answer: (r: unknown) => void }[],
  mapOptions: undefined as Record<string, unknown> | undefined,
  controls: [] as [unknown, string | undefined][],
}));

vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
const corner = vi.hoisted(() => ({ follow: vi.fn(() => () => undefined) }));
vi.mock('@/lib/siteTopCorner', () => ({ keepCornerUnderSiteTop: corner.follow }));
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: (from: never, to: never) => new Promise((answer) => { fake.requests.push({ from, to, answer }); }),
}));
vi.mock('mapbox-gl', () => {
  class FakeMap {
    constructor(options: Record<string, unknown>) { fake.mapOptions = options; }
    addControl(control: unknown, position?: string) { fake.controls.push([control, position]); }
    remove() {}
    fitBounds() {}
    on(event: string, fn: () => void) { fake.handlers.push([event, fn]); }
    off(event: string, fn: () => void) { fake.handlers = fake.handlers.filter(([e, f]) => e !== event || f !== fn); }
    getStyle() { return { sources: { ...fake.sources }, layers: [...fake.layers] }; }
    addSource(id: string, source: Source) { fake.sources[id] = { ...source }; }
    addLayer(layer: Layer, beforeId?: string) {
      const before = beforeId ? fake.layers.findIndex((l) => l.id === beforeId) : fake.layers.length;
      fake.layers.splice(before, 0, layer);
    }
    removeLayer(id: string) { fake.layers = fake.layers.filter((l) => l.id !== id); }
    removeSource(id: string) { delete fake.sources[id]; }
    hasImage(id: string) { return fake.images.has(id); }
    addImage(id: string) { fake.images.add(id); }
    loadImage(_url: string, done: (error: null, image: object) => void) { fake.imageLoads.push(() => done(null, {})); }
    getLayer(id: string) { return fake.layers.find((l) => l.id === id); }
    getSource(id: string) {
      const source = fake.sources[id];
      return source && { setData: (data: Data) => { source.data = data; } };
    }
    setStyle() { fake.sources = {}; fake.layers = []; fake.images.clear(); }
  }
  class Marker {
    private at = { lng: 0, lat: 0 };
    private turn: number;
    constructor({ rotation = 0 }: { rotation?: number } = {}) { this.turn = rotation; }
    setLngLat([lng, lat]: [number, number]) { this.at = { lng, lat }; return this; }
    getLngLat() { return this.at; }
    setRotation(turn: number) { this.turn = turn; return this; }
    getRotation() { return this.turn; }
    addTo() { return this; }
    remove() {}
  }
  class Control {}
  class AttributionControl { constructor(public options: unknown) {} }
  class LngLatBounds { extend() { return this; } }
  return { default: { supported: () => true, accessToken: '', Map: FakeMap, Marker, NavigationControl: Control, AttributionControl, LngLatBounds } };
});

import TrackingMap from '@/app/track/TrackingMap';
import { setThemePreference } from '@/lib/webTheme';
import { MAP_STYLE_FIRST_LABEL_LAYER_ID } from '@tricigo/utils';
import { DRIVER_GLOW_LAYER_ID, DRIVER_GLOW_SOURCE_ID, driverGlowFeature } from '@/lib/driverMarkerGlow';

const PICKUP = { lat: 23.1352, lng: -82.3597 };
const DROPOFF = { lat: 23.1436, lng: -82.3815 };
const DRIVER = { lat: 23.125, lng: -82.35 };

let setStatus: (status: string) => void;
let setDriver: (driver: { lat: number; lng: number; heading: number }) => void;

function Trip({ status, vehicleType }: { status: string; vehicleType?: string }) {
  const [rideStatus, set] = useState(status);
  const [driver, moveDriver] = useState({ ...DRIVER, heading: 90 });
  setStatus = set;
  setDriver = moveDriver;
  return (
    <TrackingMap
      pickupLat={PICKUP.lat} pickupLng={PICKUP.lng} dropoffLat={DROPOFF.lat} dropoffLng={DROPOFF.lng}
      driverLat={driver.lat} driverLng={driver.lng} driverHeading={driver.heading} vehicleType={vehicleType} rideStatus={rideStatus}
    />
  );
}

const fire = (event: string) => act(async () => {
  // Both styles of the page have this layer, the lowest of the street names.
  if (event === 'style.load') fake.layers = [{ id: MAP_STYLE_FIRST_LABEL_LAYER_ID }];
  for (const [e, fn] of [...fake.handlers]) if (e === event) fn();
});
const changeTheme = () => act(async () => setThemePreference('dark'));
const requestTo = (to: { lat: number; lng: number }, from: { lat: number; lng: number }) =>
  fake.requests.filter((r) => r.to.lat === to.lat && r.from.lat === from.lat);
const answer = (request: (typeof fake.requests)[number] | undefined, middle: [number, number]) => act(async () => {
  request!.answer({ coordinates: [[request!.from.lat, request!.from.lng], middle, [request!.to.lat, request!.to.lng]], distance_m: 3000, duration_s: 600 });
});
/** The points of a source on the map, as [lng, lat]; [] when it is empty. */
const drawn = (id: string) => fake.sources[id]!.data.geometry?.coordinates ?? [];

async function openTrip(status: string, vehicleType?: string) {
  await renderScreen(Trip, { status, vehicleType });
  await fire('style.load');
  await fire('load');
}

beforeEach(() => {
  fake.sources = {};
  fake.layers = [];
  fake.images.clear();
  fake.imageLoads = [];
  fake.handlers = [];
  fake.requests = [];
  setThemePreference('light');
  // jsdom has no layout, and the map waits for a container with a size.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(390);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setThemePreference('system');
});

it('the first live route that arrives while the style downloads is drawn with it', async () => {
  await openTrip('in_progress');
  const [live] = requestTo(DROPOFF, DRIVER);
  await changeTheme();
  expect(fake.sources).toEqual({});
  await answer(live, [23.13, -82.36]);
  await fire('style.load');
  expect(drawn('route')).toContainEqual([-82.36, 23.13]);
  expect(fake.layers.map((l) => l.id)).toEqual(expect.arrayContaining(['route-shadow', 'route-line', 'approach-route-line']));
  // It was kept, not asked for again.
  expect(fake.requests).toHaveLength(1);
});

it("the driver's way to the pickup does not come back if the trip started meanwhile", async () => {
  await openTrip('accepted');
  await answer(requestTo(PICKUP, DRIVER)[0], [23.13, -82.355]);
  expect(drawn('approach-route')).toHaveLength(3);
  await changeTheme();
  await act(async () => setStatus('in_progress'));
  await fire('style.load');
  expect(drawn('approach-route')).toEqual([]);
});

it('the way to the pickup and the trip that arrive while the style downloads are drawn with it', async () => {
  await openTrip('accepted');
  await changeTheme();
  await answer(requestTo(PICKUP, DRIVER)[0], [23.13, -82.355]);
  await answer(requestTo(DROPOFF, PICKUP)[0], [23.14, -82.37]);
  await fire('style.load');
  expect(drawn('approach-route')).toContainEqual([-82.355, 23.13]);
  expect(drawn('route')).toContainEqual([-82.37, 23.14]);
  expect(fake.requests).toHaveLength(2);
});

it('routes already drawn stay after the change', async () => {
  await openTrip('accepted');
  await answer(requestTo(PICKUP, DRIVER)[0], [23.13, -82.355]);
  await answer(requestTo(DROPOFF, PICKUP)[0], [23.14, -82.37]);
  await changeTheme();
  await fire('style.load');
  expect(drawn('approach-route')).toContainEqual([-82.355, 23.13]);
  expect(drawn('route')).toContainEqual([-82.37, 23.14]);
});

describe('the tracking map shows the Mapbox logo and attribution (TG-8)', () => {
  // TG-8 sweep: in a page's flow (/rides/[id]) the corner follows the sticky header;
  // inside .track-map-hero track.css places it.
  it('follows the sticky header only outside the tracking pages', async () => {
    corner.follow.mockClear();
    await openTrip('in_progress');
    expect(corner.follow).toHaveBeenCalledTimes(1);
    corner.follow.mockClear();
    await renderScreen(() => <div className="track-map-hero"><Trip status="in_progress" /></div>);
    await fire('load');
    expect(corner.follow).not.toHaveBeenCalled();
  });

  it('puts the logo and one compact attribution top-left, clear of the panel and the trip bar', async () => {
    fake.controls = [];
    await openTrip('in_progress');
    expect(fake.mapOptions).toEqual(expect.objectContaining({ logoPosition: 'top-left' }));
    const attribution = fake.controls.filter(([control]) => (control as { options?: unknown }).options !== undefined);
    expect(attribution).toEqual([[expect.objectContaining({ options: { compact: true } }), 'top-left']]);
  });
});

describe('the glow of the Moto Deportiva (TG-66)', () => {
  const loadImages = () => act(async () => { for (const done of fake.imageLoads.splice(0)) done(); });
  const order = () => fake.layers.map((l) => l.id);

  it('comes back under the street names, where the moto waits', async () => {
    await openTrip('arrived_at_pickup', 'moto_deportiva');
    await loadImages();
    const before = order();
    expect(before.indexOf(DRIVER_GLOW_LAYER_ID)).toBeLessThan(before.indexOf(MAP_STYLE_FIRST_LABEL_LAYER_ID));
    expect(fake.sources[DRIVER_GLOW_SOURCE_ID]!.data).toEqual(driverGlowFeature(DRIVER.lng, DRIVER.lat, 90));

    await changeTheme();
    await fire('style.load');
    await loadImages();
    expect(order()).toEqual(before);
    expect(fake.sources[DRIVER_GLOW_SOURCE_ID]!.data).toEqual(driverGlowFeature(DRIVER.lng, DRIVER.lat, 90));
  });

  it('is at the last position when the moto moved while the style downloaded', async () => {
    // Reduced motion: the marker jumps instead of gliding.
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }));
    await openTrip('in_progress', 'moto_deportiva');
    await loadImages();
    await changeTheme();
    await act(async () => setDriver({ lat: 23.13, lng: -82.36, heading: 45 }));
    await fire('style.load');
    await loadImages();
    expect(order()).toContain(DRIVER_GLOW_LAYER_ID);
    expect(fake.sources[DRIVER_GLOW_SOURCE_ID]!.data).toEqual(driverGlowFeature(-82.36, 23.13, 45));
  });

  it('is not added to another vehicle', async () => {
    await openTrip('in_progress', 'moto');
    await changeTheme();
    await fire('style.load');
    expect(fake.imageLoads).toEqual([]);
    expect(fake.sources[DRIVER_GLOW_SOURCE_ID]).toBeUndefined();
  });
});

// TG8-C4-04 (cross-review tg8-map-attribution-c4): inside .track-map-hero the map kept its
// 250 px minimum, so on a low desktop window it was taller than the hero and its bottom
// corner (the logo and the "i", track.css) fell under the window's bottom edge. The test
// renders the map with the style each tracking page gives it and reads the minimum the
// real element gets.
describe('the tracking pages let the map shrink to the hero (TG8-C4-04)', () => {
  const pages = ['app/track/[id]/page.tsx', 'app/track/share/[token]/page.tsx'];
  const pageStyle = (file: string): Record<string, string | number> => {
    const src = readFileSync(join(__dirname, '../..', file), 'utf8');
    const body = /<TrackingMap[\s\S]*?style=\{\{([^}]*)\}\}/.exec(src)?.[1] ?? '';
    const style: Record<string, string | number> = {};
    for (const [, k, v] of body.matchAll(/(\w+):\s*('[^']*'|\d+)/g)) style[k!] = v!.startsWith("'") ? v!.slice(1, -1) : Number(v);
    return style;
  };

  it.each(pages.flatMap((p) => [[p, 844, 320, 104], [p, 900, 280, 68], [p, 1024, 300, 104]] as const))(
    '%s at %d×%d with a %d px header: the logo corner is inside the window',
    async (file, _w, view, header) => {
      const style = pageStyle(file);
      expect(style.height).toBe('100%');
      await renderScreen(() => (
        <div className="track-map-hero">
          <TrackingMap pickupLat={PICKUP.lat} pickupLng={PICKUP.lng} dropoffLat={DROPOFF.lat} dropoffLng={DROPOFF.lng} style={style} />
        </div>
      ));
      const map = document.querySelector('.track-map-hero > div') as HTMLElement;
      const min = Number.parseFloat(map.style.minHeight || '0') || 0;
      // track.css: the hero is the window under the header; the map fills it, or its minimum.
      const heroH = view - header;
      const mapBottom = header + Math.max(heroH, min);
      // The corner: bottom 0, mapbox-gl's 10 px margin, the 24 px "i".
      expect(mapBottom - 10).toBeLessThanOrEqual(view);
      expect(mapBottom - 10 - 24).toBeGreaterThanOrEqual(header);
    },
  );
});
