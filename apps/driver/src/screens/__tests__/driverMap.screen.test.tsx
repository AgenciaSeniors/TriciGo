// ============================================================
// The driver's map: read in the sun, at night, at arm's length and without signal (TG-8).
//
// Drivers complained that they could not see the line of the route in the sun, and the moto of
// a trip was drawn 13 × 20 points. RideMapView runs for real; @rnmapbox/maps is a stand-in that
// stacks, delays and takes pictures as the real one does (support/fakeMapbox).
// ============================================================

import { act, createRef, useState } from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { AccessibilityInfo, Animated, Dimensions } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playAnimations } from '@tricigo/screen-test/animated';
import { advance, getButton, getByText, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { MAP_STYLE_DARK, MAP_STYLE_LIGHT } from '@tricigo/utils/mapStyles';
import {
  CUBA_CENTER,
  CUBA_DEFAULT_ZOOM,
  MAP_PICKUP_SIZE,
  MAP_ROUTE,
  MAP_THEME,
  VEHICLE_ARTWORK_LENGTH,
  VEHICLE_MARKER_LENGTH,
  camelPaint,
  haversineDistance,
  mapBasePaint,
  type GeoPoint,
  type MapThemeName,
} from '@tricigo/utils';
import { configureMotion, openingEnds, openingStarts, resetMotionForTests, startMotion } from '@tricigo/ui/motion';
import { phoneSchemeStore } from '@/stores/theme.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useTripSheetStore } from '@/stores/tripSheet.store';
import { RideMapView, type RideMapViewRef } from '@/components/RideMapView';
import { fakeMap, type FakeFeature, type FakeLayer } from './support/fakeMapbox';

vi.mock('@/lib/nativeMapbox', async () => ({
  loadNativeMapbox: (await import('./support/fakeMapbox')).loadFakeMapbox,
}));
const prewarm = vi.hoisted(() => ({ ready: true, error: null as string | null, retry: vi.fn() }));
vi.mock('@/hooks/useMapboxReady', () => ({ useMapboxReady: () => prewarm }));

// The app hears about the signal from NetInfo (src/lib/connectivity.ts), from the moment it loads.
const heard = vi.mocked(NetInfo.addEventListener).mock.calls.map(([listener]) => listener as (state: object) => void);
const signal = (is: boolean) =>
  act(async () => heard.forEach((listener) => listener({ isConnected: is, isInternetReachable: is })));

const D = { ns: 'driver' };
const THEMES: MapThemeName[] = ['light', 'dark'];
const STYLE = { light: MAP_STYLE_LIGHT, dark: MAP_STYLE_DARK };

// Streets of Centro Habana, in metres from the Capitolio.
const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const EAST_M = 111_195 * Math.cos((CAPITOLIO.latitude * Math.PI) / 180);
const at = (east: number, north: number): GeoPoint => ({
  latitude: CAPITOLIO.latitude + north / 111_195,
  longitude: CAPITOLIO.longitude + east / EAST_M,
});
const PICKUP = at(300, 400);
const DROPOFF = at(1500, 900);
/** To the pickup: north, then east. */
const TO_PICKUP = [at(0, 0), at(0, 400), at(300, 400)];
/** The ride: two corners. */
const RIDE = [at(300, 400), at(900, 400), at(900, 900), at(1500, 900)];

type Props = Record<string, unknown>;
let setProps: (props: Props) => Promise<void>;

async function renderMap(initial: Props) {
  let known = initial;
  let set: (props: Props) => void = () => undefined;
  const screen = await renderScreen(() => {
    const [props, setState] = useState(initial);
    set = setState;
    return <RideMapView height={800} {...props} />;
  });
  setProps = async (props) => {
    known = { ...known, ...props };
    await act(async () => set(known));
  };
  return screen;
}

const detail = { pickupLocation: PICKUP, dropoffLocation: DROPOFF, routeCoordinates: RIDE, height: 180 };
const tripAt = (rideStatus: string, driver: GeoPoint, more: Props = {}): Props => ({
  rideStatus,
  driverLocation: driver,
  driverHeading: null,
  pickupLocation: PICKUP,
  dropoffLocation: DROPOFF,
  routeCoordinates: rideStatus === 'accepted' || rideStatus === 'driver_en_route' ? TO_PICKUP : RIDE,
  vehicleType: 'moto',
  followMode: true,
  onUserInteraction: vi.fn(),
  ...more,
});

// ── What is on the map, whatever its layers are called ───────

const num = (value: unknown) => value as number;

/** The strokes of the route that are drawn, from the bottom up. */
function strokes() {
  return fakeMap
    .layersOf('LineLayer')
    .filter(({ style }) => style.lineOpacity !== 0)
    .map(({ style, source }) => ({
      source: source!,
      color: style.lineColor,
      width: num(style.lineWidth),
      opacity: style.lineOpacity ?? 1,
      dash: style.lineDasharray,
      driven: (style.lineTrimOffset as number[] | undefined)?.[1] ?? 0,
    }));
}

const features = (source: string): FakeFeature[] => {
  const shape = fakeMap.shape(source);
  return shape.type === 'Feature' ? [shape] : shape.features;
};

const vehicleLayers = () => fakeMap.layersOf('SymbolLayer').filter(({ style }) => Array.isArray(style.iconImage));
/** The driver's vehicle has a source for itself; the others share one. */
function ownVehicle(): { layer: FakeLayer; feature: FakeFeature } {
  const layer = vehicleLayers().find(({ source }) => fakeMap.shape(source!).type === 'Feature' && features(source!)[0]!.properties.icon);
  if (!layer) throw new Error('The driver has no vehicle on the map');
  return { layer, feature: features(layer.source!)[0]! };
}
const nearbyVehicles = () => {
  const layer = vehicleLayers().find(({ source }) => fakeMap.shape(source!).type === 'FeatureCollection');
  return layer ? features(layer.source!).map((feature) => ({ layer, feature })) : [];
};

const valueOf = (value: unknown, feature: FakeFeature) =>
  Array.isArray(value) && value[0] === 'get' ? feature.properties[value[1] as string] : value;

/** Nose to tail in points, as the driver sees it with the map tilted `pitch` degrees. */
function lengthOnScreen({ layer, feature }: { layer: FakeLayer; feature: FakeFeature }, pitch: number): number {
  const image = fakeMap.images[valueOf(layer.style.iconImage, feature) as string];
  const drawing = VEHICLE_ARTWORK_LENGTH[basename(image!.uri).replace(/(@\dx)?\.png.*$/, '')]!;
  const lying = layer.style.iconPitchAlignment === 'map' ? Math.cos((pitch * Math.PI) / 180) : 1;
  return num(valueOf(layer.style.iconSize, feature)) * drawing * lying;
}

const headingOf = ({ layer, feature }: { layer: FakeLayer; feature: FakeFeature }) => num(valueOf(layer.style.iconRotate, feature));
const placeOf = (feature: FakeFeature): GeoPoint => {
  const [longitude, latitude] = feature.geometry.coordinates as unknown as [number, number];
  return { latitude, longitude };
};

/** Where Mapbox starts to draw a line it was told to trim: on the flat Mercator map. */
function startOfLine(source: string, driven: number, shape = fakeMap.shape(source)): GeoPoint {
  const line = (shape as FakeFeature).geometry.coordinates as unknown as [number, number][];
  const flat = line.map(([lng, lat]) => [(lng * Math.PI) / 180, Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))] as const);
  const lengths = flat.slice(1).map(([x, y], i) => Math.hypot(x - flat[i]![0], y - flat[i]![1]));
  let left = driven * lengths.reduce((sum, length) => sum + length, 0);
  let i = 0;
  while (i < lengths.length - 1 && left > lengths[i]!) left -= lengths[i++]!;
  const t = left / lengths[i]!;
  const [a, b] = [line[i]!, line[i + 1]!];
  return { longitude: a[0] + (b[0] - a[0]) * t, latitude: a[1] + (b[1] - a[1]) * t };
}

type Box = { left: number; right: number; top: number; bottom: number };

/** The places are in this part of a map of this size. */
function expectInside(places: GeoPoint[], size: { width: number; height: number }, free: Box) {
  for (const place of places) {
    const { x, y } = fakeMap.onScreen(place, size);
    expect(x).toBeGreaterThanOrEqual(free.left - 0.5);
    expect(x).toBeLessThanOrEqual(free.right + 0.5);
    expect(y).toBeGreaterThanOrEqual(free.top - 0.5);
    expect(y).toBeLessThanOrEqual(free.bottom + 0.5);
  }
}

/** How much of the map the places take, in points. */
function spanOf(places: GeoPoint[], size: { width: number; height: number }) {
  const seen = places.map((place) => fakeMap.onScreen(place, size));
  const span = (axis: 'x' | 'y') => Math.max(...seen.map((at) => at[axis])) - Math.min(...seen.map((at) => at[axis]));
  return { x: span('x'), y: span('y') };
}

/** Every 16 ms for `ms`: what one frame of the phone shows. */
async function eachFrame(ms: number, look: () => void) {
  for (let passed = 0; passed < ms; passed += 16) {
    await advance(16);
    look();
  }
}

let nextTrip = 0;
let turnReduceMotion: (on: boolean) => void;
beforeEach(async () => {
  vi.useFakeTimers({
    now: Date.UTC(2026, 11, 23, 12),
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  });
  fakeMap.reset();
  process.env.EXPO_PUBLIC_MAPBOX_TOKEN = 'pk.test';
  Object.assign(prewarm, { ready: true, error: null });
  phoneSchemeStore.setState({ scheme: 'light' });
  nextTrip += 1;
  useDriverRideStore.setState({ activeTrip: { id: `trip-${nextTrip}` } as never });
  useTripSheetStore.setState({ rideId: `trip-${nextTrip}`, place: { px: 260 } });
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 800, scale: 2, fontScale: 1 });
  // Under react-native-web in jsdom the phone always asks for less motion.
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  vi.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((_name: string, handler: (on: boolean) => void) => {
    turnReduceMotion = handler;
    return { remove: () => {} };
  }) as never);
  resetMotionForTests();
  configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null } });
  await act(async () => { startMotion(); });
});
afterEach(async () => {
  await signal(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the theme', () => {
  it.each(THEMES)('follows the phone in %s: style, streets and names in the brand\'s colours', async (theme) => {
    phoneSchemeStore.setState({ scheme: theme });
    await renderMap(detail);
    expect(fakeMap.props?.styleURL).toBe(STYLE[theme]);
    for (const { id, paint } of mapBasePaint(theme)) {
      expect(fakeMap.layer(id)).toMatchObject({ existing: true, style: camelPaint(paint) });
    }
  });

  it('changes in the middle of a trip without losing the route, what was driven, the vehicle or the camera', async () => {
    await renderMap(tripAt('in_progress', at(300, 400)));
    await fakeMap.loads();
    await setProps({ driverLocation: at(700, 400), driverHeading: 90 });
    await advance(4000);
    const before = { driven: strokes()[0]!.driven, vehicle: ownVehicle().feature };
    expect(before.driven).toBeGreaterThan(0.2);

    await act(async () => phoneSchemeStore.setState({ scheme: 'dark' }));
    expect(fakeMap.props?.styleURL).toBe(STYLE.dark);
    // The step stays in view while the other map loads, and the new one opens where the driver is.
    expect(screenText()).toContain(tr('trip.step_in_progress', D));
    expect(fakeMap.camera().defaultSettings).toMatchObject({
      centerCoordinate: before.vehicle.geometry.coordinates, zoomLevel: 17.5, pitch: 45,
    });
    expect(strokes().map(({ color, driven }) => ({ color, driven }))).toEqual([
      { color: MAP_THEME.dark.route.casing, driven: before.driven },
      { color: MAP_THEME.dark.route.center, driven: before.driven },
    ]);
    expect(ownVehicle().feature).toEqual(before.vehicle);

    await fakeMap.loads();
    expect(screenText()).not.toContain(tr('trip.step_in_progress', D));
    expect(fakeMap.starts).toBe(2);
    expect(fakeMap.deletedFromStyle).toEqual([]);
  });
});

describe('the route', () => {
  const { navigation, active, preview, approach } = MAP_ROUTE;

  it.each(THEMES)('is opaque and 7 points wide over a casing of 10 while driving it, in %s', async (theme) => {
    phoneSchemeStore.setState({ scheme: theme });
    await renderMap(tripAt('in_progress', at(300, 400)));
    const { casing, center } = MAP_THEME[theme].route;
    expect(strokes()).toEqual([
      expect.objectContaining({ color: casing, width: navigation.casing, opacity: 1, dash: undefined }),
      expect.objectContaining({ color: center, width: navigation.width, opacity: 1, dash: undefined }),
    ]);
  });

  it.each(['accepted', 'driver_en_route'])('is dashed over a solid casing on the way to the pickup (%s)', async (status) => {
    await renderMap(tripAt(status, at(0, 0)));
    const [casing, center] = strokes();
    expect(casing).toMatchObject({ width: navigation.casing, dash: undefined });
    // Mapbox measures a dash in line widths: 8 on and 6 off at 4 points, whatever the width.
    expect(center).toMatchObject({ width: navigation.width, dash: approach.dash!.map((length) => length / approach.width) });
    expect(strokes()).toHaveLength(2);
  });

  it('is solid and thinner while it is only the ride that comes next', async () => {
    await renderMap(tripAt('accepted', at(0, 0), { routeCoordinates: RIDE }));
    expect(strokes()).toMatchObject([{ width: preview.casing }, { width: preview.width, dash: undefined, driven: 0 }]);
  });

  it.each(THEMES)('of a finished ride reads in its small map, in %s', async (theme) => {
    phoneSchemeStore.setState({ scheme: theme });
    await renderMap(detail);
    expect(strokes()).toMatchObject([
      { color: MAP_THEME[theme].route.casing, width: active.casing, opacity: 1 },
      { color: MAP_THEME[theme].route.center, width: active.width, opacity: 1 },
    ]);
  });

  it('starts under the vehicle in every frame, also round the corners and with a bad fix', async () => {
    await renderMap(tripAt('in_progress', at(300, 400)));
    await fakeMap.loads();
    const drive: GeoPoint[] = [];
    for (let east = 340; east <= 900; east += 40) drive.push(at(east, 400 + (east % 80 ? 6 : -5)));
    for (let north = 440; north <= 900; north += 40) drive.push(at(900 + (north % 80 ? 5 : -7), north));
    drive.splice(8, 0, at(1400, 100)); // One fix half a kilometre away.
    let frames = 0;
    for (const fix of drive) {
      await setProps({ driverLocation: fix, driverHeading: null });
      await eachFrame(992, () => {
        const vehicle = placeOf(ownVehicle().feature);
        const shown = strokes();
        expect(shown).toHaveLength(2);
        for (const { source, driven } of shown) expect(haversineDistance(startOfLine(source, driven), vehicle)).toBeLessThan(0.5);
        frames += 1;
      });
    }
    expect(frames).toBeGreaterThan(1000);
    expect(strokes()[0]!.driven).toBeGreaterThan(0.6);
  }, 60_000);

  it('worked out again takes the place of the old one without showing what was driven', async () => {
    await renderMap(tripAt('in_progress', at(300, 400)));
    await fakeMap.loads();
    await setProps({ driverLocation: at(800, 400) });
    await advance(4000);
    const here = at(800, 400);
    // Off by the next street: the new route starts at the vehicle.
    await act(async () => { void setProps({ routeCoordinates: [here, at(800, 900), at(1500, 900)] }); });
    await eachFrame(1500, () => {
      const [casing, center] = strokes();
      const onScreen = fakeMap.shapeOnScreen(casing!.source);
      expect(onScreen, 'the line on screen has a shape').toBeDefined();
      expect(center).toMatchObject({ source: casing!.source, driven: casing!.driven });
      expect(haversineDistance(startOfLine(casing!.source, casing!.driven, onScreen!), here)).toBeLessThan(1);
    });
    expect(strokes()[0]!.driven).toBeLessThan(0.01);
  });

  it('is given to the phone once: driving over a long one does not write it again in every frame', async () => {
    const long = Array.from({ length: 5000 }, (_, i) => at(300 + i, 400 + (i % 2)));
    await renderMap(tripAt('in_progress', long[0]!, { routeCoordinates: long }));
    await fakeMap.loads();
    await advance(2000);
    const route = () => Object.entries(fakeMap.written).filter(([id]) => id.startsWith('driver-route')).reduce((sum, [, chars]) => sum + chars, 0);
    const [before, start] = [route(), strokes()[0]!.driven];
    expect(before).toBeGreaterThan(100_000);
    for (const east of [310, 320, 330]) {
      await setProps({ driverLocation: at(east, 400), driverHeading: 90 });
      await advance(1000);
    }
    expect(strokes()[0]!.driven, 'the line did wear away').toBeGreaterThan(start);
    expect(route() - before).toBe(0);
  });

  it('is not drawn at the destination: every metre of it was driven', async () => {
    await renderMap(tripAt('arrived_at_destination', DROPOFF));
    expect(strokes()).toEqual([]);
  });
});

describe('the names of the streets', () => {
  it.each(['accepted', 'in_progress'])('are written over the route: the driver reads the one they are on (%s)', async (status) => {
    await renderMap(tripAt(status, at(300, 400)));
    const lines = fakeMap.layersOf('LineLayer');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line.belowLayerID, line.id).toBe('road-label-simple');
  });

  it('are written over the zones with demand too', async () => {
    await renderMap({ driverLocation: at(0, 0), demandHotspots: [{ id: 'z', lat: 23.14, lng: -82.36, intensity: 1, live_rides_count: 0, historical_rides_count: 4 }] });
    const zones = fakeMap.layersOf('CircleLayer').filter(({ id }) => id.includes('demand'));
    expect(zones.map(({ belowLayerID }) => belowLayerID)).toEqual(['road-label-simple']);
  });
});

describe('the vehicles', () => {
  const TYPES = ['moto', 'triciclo', 'auto', 'confort', 'bicicleta', 'mensajeria'];

  it.each([
    ['flat', 'arrived_at_pickup'],
    ['tilted', 'in_progress'],
  ])('are 44 points long, and 28 the others, with the map %s', async (_how, status) => {
    const nearbyDrivers = TYPES.map((vehicle_type, i) => ({ driver_profile_id: `d${i}`, vehicle_type, ...at(i * 50, 0), heading: 90 }));
    await renderMap(tripAt(status, at(300, 400), { nearbyDrivers }));
    const pitch = num(fakeMap.camera().pitch);
    expect(pitch).toBe(status === 'in_progress' ? 45 : 0);
    for (const vehicleType of TYPES) {
      await setProps({ vehicleType });
      expect(lengthOnScreen(ownVehicle(), pitch), vehicleType).toBeCloseTo(VEHICLE_MARKER_LENGTH.trip, 1);
    }
    expect(nearbyVehicles()).toHaveLength(TYPES.length);
    for (const other of nearbyVehicles()) expect(lengthOnScreen(other, pitch)).toBeCloseTo(VEHICLE_MARKER_LENGTH.nearby, 1);
  });

  it('turn with the street, not with the screen', async () => {
    await renderMap(tripAt('in_progress', at(300, 400), { nearbyDrivers: [{ driver_profile_id: 'd1', vehicle_type: 'auto', ...at(0, 0), heading: 45 }] }));
    for (const { layer } of [ownVehicle(), nearbyVehicles()[0]!]) expect(layer.style.iconRotationAlignment).toBe('map');
  });

  it('keep the way they face when they stop', async () => {
    const other = { driver_profile_id: 'd1', vehicle_type: 'auto', ...at(0, 0), heading: 45 as number | null };
    await renderMap({ driverLocation: at(0, 0), driverHeading: null, vehicleType: 'moto', nearbyDrivers: [other] });
    await advance(2000);
    await setProps({ driverLocation: at(30, 0), driverHeading: 90 });
    await advance(2000);
    expect(headingOf(ownVehicle())).toBeCloseTo(90);
    expect(headingOf(nearbyVehicles()[0]!)).toBeCloseTo(45);
    // At a red light the GPS wanders and says 0, or nothing.
    await setProps({ driverLocation: at(31, 1), driverHeading: 0, nearbyDrivers: [{ ...other, heading: null }] });
    await advance(2000);
    expect(headingOf(ownVehicle())).toBeCloseTo(90);
    expect(headingOf(nearbyVehicles()[0]!)).toBeCloseTo(45);
  });

  it('is a neutral dot while the type is not known: a car would be a guess', async () => {
    await renderMap({ driverLocation: at(0, 0), vehicleType: undefined });
    expect(() => ownVehicle()).toThrow();
    const dot = fakeMap.layersOf('CircleLayer').find(({ style }) => style.circleColor === MAP_THEME.light.self.fill);
    expect(dot?.style).toMatchObject({ circleStrokeColor: MAP_THEME.light.self.ring });
  });

  it.each(THEMES)('have an orange halo under them that stays faint, in %s', async (theme) => {
    phoneSchemeStore.setState({ scheme: theme });
    await renderMap({ driverLocation: at(0, 0), vehicleType: 'moto' });
    const { color, opacity } = MAP_THEME[theme].halo;
    const own = ownVehicle().layer;
    const halo = () => fakeMap.layersOf('CircleLayer').filter(({ source, filter }) => source === own.source && !filter);
    expect(halo().length).toBeGreaterThan(0);
    await eachFrame(3000, () => {
      for (const circle of halo()) {
        expect(circle.style.circleColor).toBe(color);
        expect(num(circle.style.circleOpacity)).toBeLessThanOrEqual(opacity);
        expect(fakeMap.stack.indexOf(circle.id)).toBeLessThan(fakeMap.stack.indexOf(own.id));
      }
    });
  });
});

describe('the marks of a trip', () => {
  it.each(THEMES)('are the passenger\'s own: disc, pin and numbers, in %s', async (theme) => {
    phoneSchemeStore.setState({ scheme: theme });
    await renderMap(tripAt('in_progress', at(300, 400), { waypointLocations: [at(900, 600)], waypointStatuses: ['current'] }));
    const { pickup } = MAP_THEME[theme];
    const disc = fakeMap.layersOf('CircleLayer').find(({ style }) => style.circleColor === pickup.disc && style.circleStrokeColor === pickup.rim);
    expect(disc, 'the pickup disc').toBeDefined();
    expect(2 * (num(disc!.style.circleRadius) + num(disc!.style.circleStrokeWidth))).toBe(MAP_PICKUP_SIZE.disc);
    const pin = fakeMap.layersOf('SymbolLayer').find(({ style }) => typeof style.iconImage === 'string');
    expect(basename(fakeMap.images[pin!.style.iconImage as string]!.uri)).toMatch(/^map-dropoff/);
    expect(placeOf(features(pin!.source!)[0]!)).toEqual(DROPOFF);
    expect(pin!.style.iconAnchor).toBe('bottom');
    expect(fakeMap.annotation('waypoint-0').textContent).toBe('1');
  });

  it('are drawn whole: every one is a single view for the phone (PR 1993, the number without its circle)', async () => {
    await renderMap(tripAt('driver_en_route', at(0, 0), {
      riderLocation: at(310, 405),
      waypointLocations: [at(900, 600), at(1200, 900)],
      waypointStatuses: ['pending', 'pending'],
      demandHotspots: [{ id: 'h1', lat: CAPITOLIO.latitude, lng: CAPITOLIO.longitude, intensity: 0.5, live_rides_count: 3 }],
      popularLocations: [{ id: 'p1', type: 'pickup', ...at(100, 100), ride_count: 12 }],
    }));
    const drawn = [...fakeMap.annotations()].map(([id, { oneView }]) => ({ id, oneView }));
    expect(drawn.length).toBeGreaterThanOrEqual(5);
    expect(drawn.filter(({ oneView }) => !oneView)).toEqual([]);
  });

  it('show a stop that was reached: the phone keeps the first picture it takes', async () => {
    await renderMap(tripAt('in_progress', at(300, 400), { waypointLocations: [at(900, 600)], waypointStatuses: ['current'] }));
    expect(screenText()).toContain('1');
    await setProps({ waypointStatuses: ['completed'] });
    expect(screenText()).not.toContain('1');
  });

  it('stay under the vehicle when the route, the pickup or a stop comes later', async () => {
    await renderMap(tripAt('accepted', at(0, 0), { routeCoordinates: null, pickupLocation: null, dropoffLocation: null }));
    const before = [...fakeMap.stack];
    const own = ownVehicle().layer.id;
    expect(before.at(-1)).toBe(own);
    await setProps({ routeCoordinates: TO_PICKUP, pickupLocation: PICKUP, dropoffLocation: DROPOFF });
    await advance(500);
    expect(strokes()).toHaveLength(2);
    expect(fakeMap.stack).toEqual(before);
    const over = (a: string, b: string) => expect(fakeMap.stack.indexOf(a)).toBeGreaterThan(fakeMap.stack.indexOf(b));
    for (const line of fakeMap.layersOf('LineLayer')) over(own, line.id);
    for (const buildings of fakeMap.layersOf('FillExtrusionLayer')) for (const line of fakeMap.layersOf('LineLayer')) over(line.id, buildings.id);
  });

  // On a phone the line of the route covered the vehicle: a layer goes on top when it is added,
  // and the route of a trip is added after the vehicle.
  it.each([
    ['comes late', async () => {
      await renderMap(tripAt('in_progress', at(300, 400), { routeCoordinates: null }));
      await setProps({ routeCoordinates: RIDE });
    }],
    ['is worked out again', async () => {
      await renderMap(tripAt('in_progress', at(300, 400)));
      await setProps({ routeCoordinates: null });
      await advance(500);
      await setProps({ routeCoordinates: [RIDE[0]!, at(300, 900), at(1500, 900)] });
    }],
    ['is there when the theme changes', async () => {
      await renderMap(tripAt('in_progress', at(300, 400)));
      await act(async () => phoneSchemeStore.setState({ scheme: 'dark' }));
      await fakeMap.loads();
      expect(fakeMap.props!.styleURL).toBe(STYLE.dark);
    }],
    ['comes with the signal, in a trip that was opened without it', async () => {
      await signal(false);
      await renderMap(tripAt('in_progress', at(300, 400), { routeCoordinates: null }));
      await signal(true);
      await fakeMap.loads();
      await setProps({ routeCoordinates: RIDE });
    }],
  ] as const)('the route goes under the vehicle and the street names when it %s', async (_when, happens) => {
    await happens();
    await advance(500);
    expect(strokes()).toHaveLength(2);
    expect(fakeMap.stack.at(-1), 'the last thing drawn').toBe(ownVehicle().layer.id);
    const lines = fakeMap.layersOf('LineLayer');
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.belowLayerID, line.id).toBe('road-label-simple');
  });

  it('a position the server does not know is not a place: nothing at 0,0', async () => {
    await renderMap(tripAt('in_progress', at(300, 400), {
      pickupLocation: { latitude: 0, longitude: 0 },
      dropoffLocation: { latitude: Number.NaN, longitude: Number.NaN },
      riderLocation: { latitude: null, longitude: null },
      waypointLocations: [{ latitude: Number.NaN, longitude: Number.NaN }],
      routeCoordinates: [...RIDE.slice(0, 2), { latitude: null, longitude: null }, ...RIDE.slice(2)],
    }));
    const drawn = fakeMap.stack.flatMap((id) => {
      const { source } = fakeMap.layer(id);
      return source && source !== 'composite' ? features(source) : [];
    });
    expect(JSON.stringify(drawn)).not.toMatch(/null|\[0,0\]/);
    expect(fakeMap.annotations().size).toBe(0);
  });
});

describe('the buildings', () => {
  it('are low and faint, only close up, and under the names and the route', async () => {
    await renderMap(tripAt('in_progress', at(300, 400)));
    const [buildings, ...others] = fakeMap.layersOf('FillExtrusionLayer');
    expect(others).toEqual([]);
    expect(buildings).toMatchObject({ minZoomLevel: 16, belowLayerID: 'road-label-simple' });
    expect(buildings!.style.fillExtrusionHeight).toEqual(['min', expect.any(Number), ['get', 'height']]);
    expect(num((buildings!.style.fillExtrusionHeight as unknown[])[1])).toBeLessThanOrEqual(8);
    expect(buildings!.style.fillExtrusionColor).toBe(MAP_THEME.light.base.building);
    // Mapbox shades the walls: at 0.7 they were the darkest thing of the light map.
    expect(num((buildings!.style.fillExtrusionOpacity as unknown[]).at(-1))).toBeLessThanOrEqual(0.4);
  });
});

/** The card of the detail on a phone of 360: 14 points of page on each side. */
const CARD_SIZE = { width: 332, height: 180 };

describe('the camera', () => {
  it('goes with the vehicle at its pace, in the map the header and the sheet leave free', async () => {
    await renderMap(tripAt('driver_en_route', at(0, 0)));
    await fakeMap.loads();
    await advance(1500);
    await setProps({ driverLocation: at(0, 60), driverHeading: 0 });
    const stop = fakeMap.camera();
    expect(stop).toMatchObject({ zoomLevel: 16.5, pitch: 45, animationMode: 'linearTo' });
    expect(num(stop.animationDuration)).toBeLessThanOrEqual(1000);
    expect(stop.padding).toMatchObject({ paddingLeft: 24, paddingRight: 24, paddingBottom: 276 });
    // The way ahead gets more room than the way behind.
    expect(num((stop.padding as Record<string, number>).paddingTop)).toBeGreaterThan(72);
    expect(fakeMap.orders).toEqual([]);
  });

  it('changes from one step to the next without swinging to the north', async () => {
    await renderMap(tripAt('in_progress', at(300, 400)));
    await setProps({ driverLocation: at(600, 400), driverHeading: 90 });
    await advance(3000);
    expect(num(fakeMap.camera().heading)).toBeCloseTo(90);
    await setProps({ rideStatus: 'arrived_at_destination' });
    expect(fakeMap.camera()).toMatchObject({ animationMode: 'easeTo', pitch: 0 });
    expect(fakeMap.camera().heading, 'the map stays turned as it was').toBeUndefined();
    expect(fakeMap.orders).toEqual([]);
  });

  it('belongs to the driver while they look around: a new position gives it no order', async () => {
    await renderMap(tripAt('in_progress', at(300, 400)));
    await fakeMap.loads();
    await fakeMap.touch();
    await setProps({ followMode: false });
    const given = fakeMap.camera();
    for (let east = 340; east < 600; east += 40) {
      await setProps({ driverLocation: at(east, 400), driverHeading: 90 });
      await advance(1000);
      expect(fakeMap.camera()).toEqual(given);
    }
    for (const key of ['centerCoordinate', 'zoomLevel', 'heading', 'pitch', 'bounds']) expect(given).not.toHaveProperty(key);
    expect(fakeMap.orders).toEqual([]);
  });

  it.each([true, false])('stays where it was when the GPS is lost (following: %s), and goes on when it is back', async (followMode) => {
    await renderMap(tripAt('in_progress', at(300, 400)));
    await fakeMap.loads();
    await setProps({ driverLocation: at(600, 400), driverHeading: 90 });
    await advance(3000);
    await setProps({ followMode });
    await advance(3000);
    const orders = fakeMap.cameras.length;
    await setProps({ driverLocation: null });
    // A stop is added meanwhile: that is no reason to show the whole trip.
    await setProps({ waypointLocations: [at(900, 650)] });
    await advance(5000);
    const told = () => fakeMap.cameras.slice(orders).flatMap((stop) => Object.keys(stop)).filter((key) => key !== 'defaultSettings');
    expect(told()).toEqual([]);
    await setProps({ driverLocation: at(620, 400), driverHeading: 90 });
    if (followMode) expect(fakeMap.camera()).toMatchObject({ centerCoordinate: [at(620, 400).longitude, expect.closeTo(at(620, 400).latitude, 6)], animationMode: 'linearTo' });
    else expect(told().filter((key) => ['bounds', 'centerCoordinate', 'zoomLevel'].includes(key))).toEqual([]);
  });

  it('follows the sheet also while the GPS is lost', async () => {
    await renderMap(tripAt('in_progress', at(600, 400)));
    await fakeMap.loads();
    await advance(3000);
    const { paddingTop } = fakeMap.camera().padding as Record<string, number>;
    await setProps({ driverLocation: null });
    await act(async () => useTripSheetStore.setState({ place: { px: 420 } }));
    const { padding, ...rest } = fakeMap.camera();
    expect(padding).toMatchObject({ paddingBottom: 436 });
    // What was in the lower part of the free map stays there.
    expect((padding as Record<string, number>).paddingTop).toBeLessThan(paddingTop!);
    expect((padding as Record<string, number>).paddingTop).toBeGreaterThan(72);
    for (const key of ['centerCoordinate', 'bounds', 'zoomLevel']) expect(rest).not.toHaveProperty(key);
    await act(async () => useTripSheetStore.setState({ place: { px: 260 } }));
    expect(fakeMap.camera().padding, 'and back').toMatchObject({ paddingTop, paddingBottom: 276 });
  });

  it('opens again where the driver was when the theme changes without GPS', async () => {
    await renderMap(tripAt('in_progress', at(600, 400)));
    await fakeMap.loads();
    await setProps({ driverLocation: null });
    await act(async () => phoneSchemeStore.setState({ scheme: 'dark' }));
    const { defaultSettings, bounds } = fakeMap.camera() as { defaultSettings: { centerCoordinate: number[] }; bounds?: unknown };
    expect(defaultSettings.centerCoordinate[0]).toBeCloseTo(at(600, 400).longitude, 5);
    expect(bounds).toBeUndefined();
  });

  // Found by the cross-review of #2053: the phone goes dark at its own hour, and the map that the driver
  // was looking around went back to the vehicle, close up and tilted.
  describe('when another theme makes another map', () => {
    const LOOKED = { center: [-82.3912, 23.1183] as [number, number], zoom: 13.4, heading: 37, pitch: 12 };
    const goDark = async () => {
      const { starts } = fakeMap;
      await act(async () => phoneSchemeStore.setState({ scheme: 'dark' }));
      expect(fakeMap.starts, 'another map').toBe(starts + 1);
    };

    it.each<[string, Props]>([
      ['a trip', tripAt('in_progress', at(600, 400))],
      ['a trip on the way to the pickup', tripAt('accepted', at(0, 100))],
      ['a trip that opened without a position', tripAt('in_progress', at(0, 0), { driverLocation: null })],
      ['the home', { driverLocation: at(0, 0), vehicleType: 'moto', recenterBottom: 376 }],
      ['a finished ride', detail],
    ])('it opens where the driver was looking: %s', async (_place, props) => {
      await renderMap(props);
      await fakeMap.loads();
      await advance(3000);
      await fakeMap.touch();
      await setProps({ followMode: false });
      await fakeMap.drags(LOOKED);
      const before = fakeMap.view();
      expect(before).toMatchObject(LOOKED);
      await goDark();
      expect(fakeMap.view(), 'in its first picture').toEqual(before);
      await fakeMap.loads();
      await advance(3000);
      expect(fakeMap.view()).toEqual(before);
      // And with another one after it.
      await act(async () => phoneSchemeStore.setState({ scheme: 'light' }));
      expect(fakeMap.view()).toEqual(before);
    });

    it('goes on as before: the sheet moves it, and the driver takes it back', async () => {
      await renderMap(tripAt('in_progress', at(600, 400)));
      await fakeMap.loads();
      await advance(3000);
      await fakeMap.touch();
      await setProps({ followMode: false });
      await fakeMap.drags(LOOKED);
      await goDark();
      await fakeMap.loads();
      await setProps({ driverLocation: at(640, 400) });
      expect(fakeMap.view(), 'a position of the driver does not').toMatchObject(LOOKED);
      await act(async () => useTripSheetStore.setState({ place: { px: 420 } }));
      expect(fakeMap.view()).toMatchObject({ ...LOOKED, padding: { paddingBottom: 436 } });
      await setProps({ followMode: true });
      await advance(3000);
      const { center, zoom, pitch } = fakeMap.view();
      expect(center[0]).toBeCloseTo(at(640, 400).longitude, 5);
      expect([zoom, pitch]).toEqual([17.5, 45]);
    });

    it('obeys what it is told in that same moment', async () => {
      await renderMap({ ...detail, routeCoordinates: null });
      await fakeMap.loads();
      await advance(3000);
      await fakeMap.drags(LOOKED);
      const detour = [PICKUP, at(300, 4000), at(5000, 4000), DROPOFF];
      await act(async () => {
        phoneSchemeStore.setState({ scheme: 'dark' });
        void setProps({ routeCoordinates: detour });
      });
      expect(fakeMap.starts).toBe(2);
      expectInside(detour, CARD_SIZE, { left: 36, right: 296, top: 56, bottom: 152 });
    });

    it('stays with the vehicle while the camera goes with it, whatever a map said before', async () => {
      await renderMap(tripAt('in_progress', at(600, 400)));
      await fakeMap.loads();
      await fakeMap.touch();
      await setProps({ followMode: false });
      await fakeMap.drags(LOOKED);
      await setProps({ followMode: true });
      await advance(3000);
      expect(fakeMap.props!.onCameraChanged, 'and nobody asks for every frame of it').toBeUndefined();
      await goDark();
      expect(fakeMap.view().center[0]).toBeCloseTo(at(600, 400).longitude, 5);
      expect(fakeMap.view().zoom).toBe(17.5);
    });

    it('does not take for the driver\'s what a map says while it opens', async () => {
      await renderMap(detail);
      const before = fakeMap.view(CARD_SIZE);
      await fakeMap.tell('onCameraChanged', { properties: { center: [0, 0], zoom: 0, heading: 0, pitch: 0 } });
      await fakeMap.tell('onCameraChanged', {});
      await goDark();
      expect(fakeMap.view(CARD_SIZE)).toEqual(before);
    });

    it('keeps the place it was taken to from the home', async () => {
      const map = createRef<RideMapViewRef>();
      await renderMap({ driverLocation: at(0, 0), vehicleType: 'moto', recenterBottom: 376, ref: map });
      await fakeMap.loads();
      await act(async () => map.current!.flyTo(PICKUP.latitude, PICKUP.longitude, 16));
      expect(fakeMap.orders.at(-1)!.method).toBe('setCamera');
      await goDark();
      expect(fakeMap.view()).toMatchObject({ center: [PICKUP.longitude, PICKUP.latitude], zoom: 16, padding: { paddingBottom: 376 } });
    });
  });

  it('shows the whole trip when it opens without a position, unless a finger is on the map', async () => {
    await renderMap(tripAt('in_progress', at(0, 0), { driverLocation: null }));
    const PHONE = { width: 360, height: 800 };
    // Under the header (60 + 12) and over the sheet (260 + 16).
    const free = { left: 24, right: 336, top: 72, bottom: 524 };
    const look = () => {
      expectInside(RIDE, PHONE, free);
      expect(spanOf(RIDE, PHONE).x).toBeGreaterThan(300);
    };
    look();
    await fakeMap.loads();
    look();
    await fakeMap.touch();
    await setProps({ followMode: false });
    const before = fakeMap.onScreen(PICKUP, PHONE);
    await setProps({ waypointLocations: [at(2500, 2500)] });
    expect(fakeMap.onScreen(PICKUP, PHONE)).toEqual(before);
  });

  it('of a finished ride has the corners of the cards around it, and a trip none', async () => {
    const corners = () => getComputedStyle(document.querySelector('[role="img"]')!).borderTopLeftRadius;
    const { unmount } = await renderMap(detail);
    expect(corners()).toBe('16px');
    // Android cuts the corners of a TextureView only.
    expect(fakeMap.props!.surfaceView).toBe(false);
    await unmount();
    await renderMap(tripAt('in_progress', at(300, 400)));
    expect(corners()).toBe('0px');
    expect(fakeMap.props!.surfaceView).toBe(true);
  });

  const CARD = CARD_SIZE;
  /** What the pin (48 over its point) and the discs leave. */
  const FREE = { left: 36, right: 296, top: 56, bottom: 152 };
  const SANTIAGO = { latitude: 20.0217, longitude: -75.8294 };

  it.each<[string, GeoPoint[]]>([
    ['across the neighbourhood', RIDE],
    ['straight north', [at(0, 0), at(0, 4000)]],
    ['to another province', [at(0, 0), { latitude: 22.4, longitude: -79.96 }, SANTIAGO]],
    ['with its GPS trail in it', [at(0, 0), at(-900, 300), at(1500, 900), at(1400, 2000)]],
  ])('opens on a finished ride, as big as the card allows: %s', async (_where, route) => {
    await renderMap({ ...detail, pickupLocation: route[0], dropoffLocation: route.at(-1), routeCoordinates: route });
    const look = () => {
      expectInside(route, CARD, FREE);
      const { x, y } = spanOf(route, CARD);
      expect(Math.max(x / (FREE.right - FREE.left), y / (FREE.bottom - FREE.top))).toBeGreaterThan(0.95);
    };
    // From the first picture, before the phone knows how big the map is.
    look();
    const { defaultSettings, centerCoordinate, zoomLevel } = fakeMap.camera();
    expect(defaultSettings, 'it opens there, with no journey from the whole city').toMatchObject({ centerCoordinate, zoomLevel });
    await fakeMap.loads();
    look();
    // Another theme is another map.
    await act(async () => phoneSchemeStore.setState({ scheme: 'dark' }));
    look();
  });

  it.each([60, 5, 0])('a ride of %i metres is seen with its streets, not with its paving stones', async (metres) => {
    const route = [at(0, 0), at(metres, 0)];
    await renderMap({ ...detail, pickupLocation: route[0], dropoffLocation: route[1], routeCoordinates: route });
    await fakeMap.loads();
    expectInside(route, CARD, FREE);
    // At most a point per metre, like the drawing without a map.
    expect(spanOf([at(0, 0), at(100, 0)], CARD).x).toBeLessThanOrEqual(100);
    expect(spanOf([at(0, 0), at(100, 0)], CARD).x).toBeGreaterThan(50);
  });

  it('makes room for the route when it comes after the map, and for a card that is not as wide', async () => {
    await renderMap({ ...detail, routeCoordinates: null });
    await fakeMap.loads();
    expectInside([PICKUP, DROPOFF], CARD, FREE);
    const detour = [PICKUP, at(300, 4000), at(5000, 4000), DROPOFF];
    await setProps({ routeCoordinates: detour });
    expectInside(detour, CARD, FREE);
    const card = document.querySelector('[role="img"]') as unknown as { __reactLayoutHandler: (event: object) => void };
    await act(async () => card.__reactLayoutHandler({ nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 180 } } }));
    expectInside(detour, { width: 200, height: 180 }, { ...FREE, right: 164 });
  });

  it('a fix without numbers in the trail does not take the ride to the middle of the ocean', async () => {
    await renderMap({ ...detail, routeCoordinates: [RIDE[0], { latitude: 0, longitude: 0 }, ...RIDE.slice(1)] });
    await fakeMap.loads();
    expectInside(RIDE, CARD, FREE);
    expect(spanOf(RIDE, CARD).x).toBeGreaterThan(200);
    expect(features(strokes()[0]!.source)[0]!.geometry.coordinates).toHaveLength(RIDE.length);
  });

  it('a finished ride that is read again does not take the map from the finger that moved it', async () => {
    await renderMap(detail);
    await fakeMap.loads();
    const orders = fakeMap.cameras.length;
    // The first second is when the view of a new step is on its way: here there is no step.
    await advance(3000);
    await setProps({ pickupLocation: { ...PICKUP }, dropoffLocation: { ...DROPOFF } });
    expect(fakeMap.cameras).toHaveLength(orders);
  });

  it('goes back to the driver from the home map with the sheet out of the way', async () => {
    const onRecenter = vi.fn();
    await renderMap({ driverLocation: at(0, 0), vehicleType: 'moto', recenterBottom: 376, onRecenter });
    await fakeMap.loads();
    const button = getButton(tr('map.recenter', D));
    expect(parseFloat(button.style.bottom)).toBe(376);
    expect([parseFloat(button.style.width), parseFloat(button.style.height)]).toEqual([44, 44]);
    await press(button);
    expect(onRecenter).toHaveBeenCalledTimes(1);
    expect(fakeMap.camera().defaultSettings).toMatchObject({ padding: { paddingBottom: 376 } });
  });
});

// TG-110: the sheet of the home opens at the height of what it shows and the driver can raise it. The
// recenter button can sit on a tall sheet, so what is covered comes apart from its place.
describe('the home map with its sheet', () => {
  const PHONE = { width: 360, height: 800 };
  const covered = (paddingBottom: number) => ({ recenterBottom: paddingBottom + 16, idleCameraPadding: { paddingTop: 84, paddingBottom } });
  const LOOKED = { center: [-82.3912, 23.1183] as [number, number], zoom: 13.4, heading: 0, pitch: 0 };

  it('keeps what the driver looks at in the middle of the map the sheet leaves, whatever its height', async () => {
    await renderMap({ driverLocation: at(0, 0), vehicleType: 'moto', recenterBottom: 80 });
    await fakeMap.loads();
    await fakeMap.drags(LOOKED);
    for (const paddingBottom of [314, 560, 314]) {
      await setProps(covered(paddingBottom));
      const { x, y } = fakeMap.onScreen({ longitude: LOOKED.center[0], latitude: LOOKED.center[1] }, PHONE);
      expect(x).toBeCloseTo(PHONE.width / 2);
      expect(y, `under the header and over a sheet of ${paddingBottom}`).toBeCloseTo((84 + PHONE.height - paddingBottom) / 2);
      for (const key of ['centerCoordinate', 'bounds', 'zoomLevel']) expect(fakeMap.camera()).not.toHaveProperty(key);
    }
  });

  // TG-33: it opened on La Habana, for the drivers of every province.
  it('without a position it opens on all of Cuba', async () => {
    await renderMap({ driverLocation: null, vehicleType: 'moto', ...covered(314) });
    const { centerCoordinate, zoomLevel } = fakeMap.camera().defaultSettings as { centerCoordinate: number[]; zoomLevel: number };
    expect(centerCoordinate).toEqual([CUBA_CENTER.longitude, CUBA_CENTER.latitude]);
    expect(zoomLevel).toBeLessThanOrEqual(CUBA_DEFAULT_ZOOM);
  });

  it('a sheet that moves while the map goes to the driver does not stop it half way', async () => {
    const map = createRef<RideMapViewRef>();
    await renderMap({ driverLocation: null, vehicleType: 'moto', ref: map, ...covered(314) });
    await fakeMap.loads();
    await act(async () => map.current!.flyTo(PICKUP.latitude, PICKUP.longitude, 15));
    await advance(200);
    await setProps(covered(380));
    expect(fakeMap.camera()).toMatchObject({ centerCoordinate: [PICKUP.longitude, PICKUP.latitude], zoomLevel: 15, padding: { paddingBottom: 380 } });
    // Arrived: from here a new height moves only the margins, and the end of the journey is no order.
    const orders = () => JSON.stringify(fakeMap.camera());
    const last = orders();
    await advance(1000);
    expect(orders()).toBe(last);
    await setProps(covered(314));
    expect(fakeMap.camera()).toMatchObject({ padding: { paddingBottom: 314 } });
    for (const key of ['centerCoordinate', 'zoomLevel']) expect(fakeMap.camera()).not.toHaveProperty(key);
  });

  // Found by the cross-review: the order that the sheet repeated kept the place of a journey already over,
  // and each position of the driver wrote it over what a finger did after it.
  it('another theme opens where a finger left the map, not on the last journey', async () => {
    const map = createRef<RideMapViewRef>();
    await renderMap({ driverLocation: at(0, 0), vehicleType: 'moto', ref: map, ...covered(314) });
    await fakeMap.loads();
    await act(async () => map.current!.flyTo(PICKUP.latitude, PICKUP.longitude, 15));
    await advance(200);
    await setProps(covered(380));
    await advance(1400);
    await fakeMap.drags(LOOKED);
    await setProps({ driverLocation: at(40, 0), ...covered(380) });
    await act(async () => phoneSchemeStore.setState({ scheme: 'dark' }));
    expect(fakeMap.starts, 'another map').toBe(2);
    expect(fakeMap.view()).toMatchObject({ ...LOOKED, padding: { paddingBottom: 380 } });
  });

  it('a sheet of the same height gives no order: a finger keeps the map', async () => {
    await renderMap({ driverLocation: at(0, 0), vehicleType: 'moto', ...covered(314) });
    await fakeMap.loads();
    const orders = () => fakeMap.cameras.filter((stop) => 'padding' in stop).length;
    const before = orders();
    await fakeMap.drags(LOOKED);
    await setProps({ driverLocation: at(40, 0), ...covered(314) });
    expect(orders()).toBe(before);
    expect(fakeMap.view()).toMatchObject({ ...LOOKED, padding: { paddingTop: 84, paddingBottom: 314 } });
  });
});

describe('demand', () => {
  const zone = (id: string, intensity: number, live_rides_count: number, east: number) => ({
    id, intensity, live_rides_count, lat: at(east, 0).latitude, lng: at(east, 0).longitude,
  });

  it.each(THEMES)('is orange circles that grow with it, and a number only where someone is asking now, in %s', async (theme) => {
    phoneSchemeStore.setState({ scheme: theme });
    await renderMap({ driverLocation: at(0, 0), demandHotspots: [zone('a', 0.9, 4, 500), zone('b', 0.2, 0, 900)] });
    const circles = fakeMap.layersOf('CircleLayer').filter(({ source }) => features(source!).length === 2);
    expect(circles.length).toBeGreaterThan(0);
    for (const { style } of circles) {
      expect(style.circleColor).toBe(MAP_THEME[theme].halo.color);
      expect(JSON.stringify(style.circleRadius)).toContain('intensity');
    }
    expect([...fakeMap.annotations().keys()]).toEqual([expect.stringContaining('a')]);
    expect(screenText()).toContain('4');
  });

  it('leaves the middle of the circle to the name of the neighbourhood: the number is on its top edge', async () => {
    await renderMap({ driverLocation: at(0, 0), demandHotspots: [zone('a', 0.5, 3, 500)] });
    // The phone centres the picture of a view on its place, so the air under the number lifts it.
    const above = () => {
      const count = fakeMap.annotation('demand-a').querySelector<HTMLElement>('[data-testid="map-demand"]')!;
      const [picture, chip] = [count.parentElement!, count].map((view) => parseFloat(getComputedStyle(view).height));
      return (picture! - chip!) / 2;
    };
    const { circleRadius } = fakeMap.layersOf('CircleLayer').find(({ id }) => id.includes('demand'))!.style;
    const [, , , , least, , most] = circleRadius as number[];
    expect(above()).toBe((least! + most!) / 2);
    // Another demand is another circle, and the phone keeps the first picture it takes.
    await setProps({ demandHotspots: [zone('a', 1, 3, 500)] });
    expect(above()).toBe(most);
  });

  it('does not beat, and the halo stops too when the phone asks for less motion', async () => {
    await act(async () => { turnReduceMotion(true); });
    await renderMap({ driverLocation: at(0, 0), vehicleType: 'moto', demandHotspots: [zone('a', 0.9, 4, 500)] });
    await advance(100);
    const loop = vi.spyOn(Animated, 'loop');
    const circles = () => fakeMap.layersOf('CircleLayer').map(({ id, style }) => ({ id, style }));
    const still = circles();
    await eachFrame(2000, () => expect(circles()).toEqual(still));
    expect(loop).not.toHaveBeenCalled();
  });

  it('the halo stops there and then when that is turned on with the map open', async () => {
    playAnimations();
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // "useNativeDriver is not supported" in a browser
    await renderMap({ driverLocation: at(0, 0), vehicleType: 'moto' });
    const circles = () => fakeMap.layersOf('CircleLayer').map(({ id, style }) => ({ id, style }));
    await advance(400);
    const beating = circles();
    await advance(300);
    expect(circles()).not.toEqual(beating);
    await act(async () => { turnReduceMotion(true); });
    const still = circles();
    await eachFrame(2000, () => expect(circles()).toEqual(still));
  });
});

describe('without a map', () => {
  const vehicleOf = () => document.querySelector<HTMLElement>('[data-testid="map-vehicle"]')!;
  const noFakes = () => {
    expect(screenText()).not.toContain('LA HABANA');
    expect(document.querySelector('[data-testid="map"]')).toBeNull();
  };

  it('says so when the build has no Mapbox token, and draws the route it does have', async () => {
    delete process.env.EXPO_PUBLIC_MAPBOX_TOKEN;
    await renderMap(tripAt('in_progress', at(600, 400)));
    noFakes();
    expect(screenText()).toContain(tr('common.map_unavailable', D));
    expect(screenText()).toContain(tr('trip.step_in_progress', D));
    expect(document.querySelectorAll('polyline')).toHaveLength(2);
  });

  it('is not built under the opening, which it would freeze, and only then starts to wait (TG-457)', async () => {
    openingStarts();
    await signal(false);
    await renderMap(detail);
    await advance(2100);
    expect(document.querySelector('[data-testid="map"]')).toBeNull();
    expect(screenText()).toContain(tr('map.preparing', D));
    expect(screenText()).not.toContain(tr('map.no_signal', D));

    await act(async () => openingEnds());
    expect(document.querySelector('[data-testid="map"]')).not.toBeNull();
    await advance(2100);
    expect(screenText()).toContain(tr('map.no_signal', D));
  });

  it('while the map of a finished ride loads, the wheel and its words are in the middle of the card', async () => {
    await renderMap(detail);
    const words = getByText(tr('map.preparing', D));
    const wheel = document.querySelector<HTMLElement>('[data-testid="trip-map-spinner"]')!;
    const line = wheel.parentElement!;
    expect(line.contains(words), 'side by side').toBe(true);
    expect(getComputedStyle(line).justifyContent).toBe('center');
    // Words as wide as the card push the wheel to its edge.
    expect(getComputedStyle(words).flexGrow).not.toBe('1');
    expect(getComputedStyle(line.parentElement!).justifyContent).toBe('center');
    // Nothing over them that sends them to the bottom of the card.
    expect(line.parentElement!.children).toHaveLength(1);
    await fakeMap.loads();
    expect(document.querySelector('[data-testid="trip-map-spinner"]')).toBeNull();
  });

  it('a finished ride without signal shows its route, with the reason and the button under it', async () => {
    await signal(false);
    await renderMap(detail);
    await advance(2100);
    expect(document.querySelectorAll('polyline').length).toBeGreaterThan(0);
    expect(screenText()).toContain(tr('map.no_signal', D));
    expect(getButton(tr('common.retry', D))).toBeTruthy();
  });

  it('without signal: the route, the live position on it, why and what to do', async () => {
    await signal(false);
    await renderMap(tripAt('in_progress', at(300, 400)));
    expect(screenText()).toContain(tr('map.preparing', D));
    await advance(2100);
    for (const key of ['map.no_signal', 'map.no_signal_line', 'trip.step_in_progress']) expect(screenText()).toContain(tr(key, D));
    expect(screenText()).not.toContain('LA HABANA');
    const vehicleX = () => parseFloat(vehicleOf().parentElement!.style.left);
    const line = () => document.querySelector('polyline')!.getAttribute('points');
    const before = { x: vehicleX(), line: line() };
    await setProps({ driverLocation: at(700, 400), driverHeading: 90 });
    await advance(4000);
    expect(line(), 'what was driven goes').not.toBe(before.line);
    expect(vehicleX()).not.toBe(before.x);
  });

  it('without signal and with the GPS lost, what was driven does not come back', async () => {
    await signal(false);
    await renderMap(tripAt('in_progress', at(300, 400)));
    await setProps({ driverLocation: at(700, 400), driverHeading: 90 });
    await advance(4000);
    // The line starts where the driver was last, and not at the pickup.
    const line = document.querySelector('polyline')!.getAttribute('points');
    await setProps({ driverLocation: null });
    await advance(1000);
    expect(vehicleOf()).toBeNull();
    expect(document.querySelector('polyline')!.getAttribute('points')).toBe(line);
  });

  it.each([
    ['offline', 'map.no_signal', 'map.no_signal_no_gps'],
    ['failed', 'map.not_loading', 'map.no_gps'],
    ['unavailable', 'common.map_unavailable', 'map.no_gps'],
  ])('says the position is live only when there is one (%s)', async (state, title, noGps) => {
    if (state === 'offline') await signal(false);
    if (state === 'failed') Object.assign(prewarm, { ready: false, error: 'timeout' });
    if (state === 'unavailable') delete process.env.EXPO_PUBLIC_MAPBOX_TOKEN;
    const live = ['map.no_signal_line', 'map.no_signal_position', 'map.not_loading_line'].map((key) => tr(key, D));
    await renderMap(tripAt('in_progress', at(300, 400), { driverLocation: null }));
    await advance(12_000);
    expect(screenText()).toContain(tr(title, D));
    expect(screenText()).toContain(tr(noGps, D));
    for (const text of live) expect(screenText()).not.toContain(text);
    await setProps({ routeCoordinates: null });
    expect(screenText(), 'without a route neither').toContain(tr(noGps, D));
    await setProps({ driverLocation: at(300, 400), routeCoordinates: RIDE });
    expect(screenText()).not.toContain(tr(noGps, D));
    expect(live.some((text) => screenText().includes(text))).toBe(true);
  });

  it.each(['trip.step_en_route', 'trip.step_in_progress'])('without signal the driver is the same vehicle as on the map: %s', async (step) => {
    const toPickup = step === 'trip.step_en_route';
    await signal(false);
    // North on the way to the pickup, east on the ride.
    await renderMap(tripAt(toPickup ? 'driver_en_route' : 'in_progress', toPickup ? at(0, 200) : at(600, 400), { vehicleType: 'triciclo' }));
    await advance(2100);
    expect(screenText()).toContain(tr(step, D));
    const vehicle = vehicleOf();
    expect(vehicle.innerHTML).toContain('triciclo');
    // The drawing is as tall as its file: a box of 44 with the whole picture in it draws it 44 long.
    expect([vehicle.style.width, vehicle.style.height]).toEqual([VEHICLE_MARKER_LENGTH.trip, VEHICLE_MARKER_LENGTH.trip].map((size) => `${size}px`));
    expect(getComputedStyle(vehicle.firstElementChild!).backgroundSize).toBe('contain');
    const turn = Number(/rotate\((-?[\d.]+)deg\)/.exec(vehicle.style.transform)![1]);
    expect(turn).toBeCloseTo(toPickup ? 0 : 90, 0);
    expect(document.querySelectorAll('circle'), 'the halo, and no dot under the vehicle').toHaveLength(1);
  });

  it('without signal, a vehicle of an unknown type is a dot, as on the map', async () => {
    await signal(false);
    await renderMap(tripAt('in_progress', at(600, 400), { vehicleType: undefined }));
    await advance(2100);
    expect(document.querySelector('[data-testid="map-vehicle"]')).toBeNull();
    expect([...document.querySelectorAll('circle')].at(-1)!.getAttribute('fill')).toBe(MAP_THEME.light.self.fill);
  });

  it('says there is no signal only when the header and the sheet do: the phone has one answer', async () => {
    // The network was not up yet when the map asked, and nobody asks again: the driver has signal,
    // the header says "En línea", and the map said that no rides would come.
    Object.assign(prewarm, { ready: false, error: 'no_network' });
    await renderMap({ driverLocation: at(0, 0), recenterBottom: 376 });
    await advance(12_000);
    expect(screenText()).not.toContain(tr('map.no_signal', D));
    expect(screenText()).toContain(tr('map.not_loading', D));
    await signal(false);
    expect(screenText()).toContain(tr('map.no_signal_home', D));
  });

  it('comes back by itself with the signal', async () => {
    await signal(false);
    await renderMap(tripAt('in_progress', at(300, 400)));
    await advance(2100);
    const starts = fakeMap.starts;
    await signal(true);
    expect(fakeMap.starts).toBe(starts + 1);
    await fakeMap.loads();
    expect(screenText()).toBe('');
  });

  it('on the home map says what no signal means for a driver', async () => {
    await signal(false);
    await renderMap({ driverLocation: at(0, 0), recenterBottom: 376 });
    await advance(2100);
    expect(screenText()).toContain(tr('map.no_signal_home', D));
    expect(queryAllButtons(tr('map.recenter', D))).toEqual([]);
    // The home's round buttons stand 16 from the right and are 44 wide: the words stay clear of them.
    let box = getByText(tr('map.no_signal_home', D)) as HTMLElement;
    while (getComputedStyle(box).position !== 'absolute') box = box.parentElement!;
    expect(parseFloat(getComputedStyle(box).right)).toBeGreaterThanOrEqual(16 + 44 + 8);
    const starts = fakeMap.starts;
    await press(getButton(tr('common.retry', D)));
    expect(fakeMap.starts).toBe(starts + 1);
  });

  it('a tile that does not come does not take the map away', async () => {
    await renderMap(tripAt('in_progress', at(300, 400)));
    await fakeMap.loads();
    await fakeMap.tell('onMapLoadingError', { error: 'Failed to load tile', tileId: { x: 1, y: 2, z: 3 }, sourceId: 'composite' });
    await advance(20_000);
    expect(fakeMap.starts).toBe(1);
    expect(screenText()).toBe('');
  });

  it('a map saved on the phone is drawn without signal, in the theme it was saved in', async () => {
    await renderMap(detail);
    await fakeMap.loads();
    await signal(false);
    await act(async () => phoneSchemeStore.setState({ scheme: 'dark' }));
    // The dark one is not on the phone: the light one that is on screen stays.
    expect(fakeMap.props?.styleURL).toBe(STYLE.light);
    expect(fakeMap.starts).toBe(1);
  });
});

describe('guards', () => {
  const root = join(__dirname, '../../components');
  const files = ['RideMapView.tsx', 'MapRoundButton.tsx', 'NavigationOverlay.tsx', ...readdirSync(join(root, 'map')).filter((file) => /\.tsx?$/.test(file)).map((file) => `map/${file}`)];
  const code = Object.fromEntries(files.map((file) => [file, readFileSync(join(root, file), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')]));

  it.each(files)('%s has none of the colours of the old map', (file) => {
    const colours = /#(3b82f6|93c5fd|1d4ed8|22c55e|16a34a|ef4444|eab308)|34, ?197, ?94|234, ?179, ?8/gi;
    // The palette of mapStyles.ts, which goes away with the last map that uses it.
    const palette = /\b(MAP_COLORS|MARKER|ROUTE|MAP_STYLE_NAV_NIGHT)\b|navigation-night|LA HABANA/g;
    expect([...(code[file]!.match(colours) ?? []), ...(code[file]!.match(palette) ?? [])]).toEqual([]);
  });

  it('views are put on the map in one place only, the one that makes them a single view', () => {
    const users = files.filter((file) => /<MapboxGL\.(PointAnnotation|MarkerView)/.test(code[file]!));
    expect(users).toEqual(['map/NativeLayers.tsx']);
    expect(code['map/NativeLayers.tsx']!.match(/<MapboxGL\.(PointAnnotation|MarkerView)/g)).toHaveLength(1);
  });
});
