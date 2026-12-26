import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAP_ROUTE, MAP_THEME, VEHICLE_MARKER_LENGTH, type MapThemeName } from '@tricigo/utils';
import {
  DROPOFF_LAYER, DROPOFF_PIN, demandLayers, demandShape, haloDiscLayer, haloWaveLayer, nearbyShape, ownVehicleShape,
  pickupLayers, routeLayers, vehicleIcon,
} from '../mapLayers';
import type { RouteKind } from '../routeGeometry';

const THEMES: MapThemeName[] = ['light', 'dark'];

/** WCAG contrast of two opaque colours. */
function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, blue] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * blue!;
  };
  const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
}

/** The width and height in points of a PNG at @1x. */
function pngSize(file: string) {
  const bytes = readFileSync(join(__dirname, '../../../../assets/markers', file));
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('the line of the route', () => {
  it.each(THEMES)('reads over every colour it can cross, in %s', (theme) => {
    const { base, route } = MAP_THEME[theme];
    // The casing is what separates it from a light street and the orange, from a dark one.
    for (const under of [base.land, base.street, base.arterial, base.park, base.water, base.building]) {
      const best = Math.max(contrast(route.center, under), contrast(route.casing, under));
      expect(best, `${under} in ${theme}`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(route.center, route.casing)).toBeGreaterThanOrEqual(3);
  });

  it('shows two of its three strokes, and cuts both at the same place', () => {
    const kinds: RouteKind[] = ['approach', 'navigation', 'preview', 'detail'];
    for (const kind of kinds) {
      const shown = routeLayers('light', kind, 'a', 0.4).filter(({ paint }) => paint['line-opacity'] === 1);
      expect(shown.map(({ id }) => id)).toEqual(['driver-route-a-casing', `driver-route-a-${kind === 'approach' ? 'dashed' : 'solid'}`]);
      expect(shown.map(({ paint }) => paint['line-trim-offset'])).toEqual([[0, 0.4], [0, 0.4]]);
    }
    const none = routeLayers('light', null, 'b', 0.4);
    expect(none.map(({ paint }) => paint['line-opacity'])).toEqual([0, 0, 0]);
  });

  it('is wider for the driver than for the passenger', () => {
    const width = (kind: RouteKind) => routeLayers('light', kind, 'a', 0).find(({ id }) => id.endsWith('solid'))!.paint['line-width'];
    expect(width('navigation')).toBe(MAP_ROUTE.navigation.width);
    expect(width('detail')).toBe(MAP_ROUTE.active.width);
    expect(MAP_ROUTE.navigation.width).toBeGreaterThan(MAP_ROUTE.active.width);
  });
});

describe('the marks', () => {
  it.each(THEMES)('of the pickup and of the driver stand out from the map, in %s', (theme) => {
    const { base, pickup, self } = MAP_THEME[theme];
    const [disc] = pickupLayers(theme);
    expect(contrast(disc!.paint['circle-color'] as string, base.land)).toBeGreaterThanOrEqual(3);
    expect(contrast(pickup.dot, pickup.disc)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(self.fill, self.ring)).toBeGreaterThanOrEqual(4.5);
  });

  it('put the tip of the pin on the place: its picture has air under it', () => {
    expect(pngSize('map-dropoff.png')).toEqual({ width: DROPOFF_PIN.width, height: DROPOFF_PIN.height });
    expect(pngSize('map-dropoff@3x.png')).toEqual({ width: DROPOFF_PIN.width * 3, height: DROPOFF_PIN.height * 3 });
    expect(DROPOFF_LAYER.layout).toMatchObject({ 'icon-anchor': 'bottom', 'icon-offset': [0, DROPOFF_PIN.underTip] });
  });
});

describe('the vehicles', () => {
  it('the triciclo, the moto and the cars face where they go; a cargo box has no front', () => {
    expect(vehicleIcon('moto', 44, 90)).toMatchObject({ icon: 'marker-moto', heading: 90 });
    expect(vehicleIcon('mensajeria', 44, 90)).toMatchObject({ heading: 0 });
    expect(vehicleIcon('auto', 44, -10)!.heading).toBeCloseTo(350);
  });

  it('a type the map has no picture of is a dot, never a car', () => {
    expect(vehicleIcon('avion', 44, 0)).toBeNull();
    expect(vehicleIcon(undefined, 44, 0)).toBeNull();
    const shape = ownVehicleShape({ coordinate: { latitude: 23, longitude: -82 }, heading: 0 }, 'avion');
    expect(shape).toMatchObject({ type: 'Feature', properties: {} });
  });

  it('one that stops keeps the way it faced, and one that never moved faces north', () => {
    const last = new Map<string, number>();
    const vehicle = { driver_profile_id: 'a', latitude: 23, longitude: -82, vehicle_type: 'moto' as const, custom_per_km_rate_cup: null };
    const heading = (value: number | null) => nearbyShape([{ ...vehicle, heading: value }], last).features[0]!.properties;
    expect(heading(null)).toMatchObject({ heading: 0 });
    expect(heading(120)).toMatchObject({ heading: 120 });
    expect(heading(null)).toMatchObject({ heading: 120 });
  });
});

describe('the halo', () => {
  it.each(THEMES)('goes past the vehicle and the wave comes and goes from nothing inside it, in %s', (theme) => {
    const { opacity } = MAP_THEME[theme].halo;
    const disc = haloDiscLayer(theme).paint as Record<string, number>;
    expect(disc['circle-radius']!).toBeGreaterThan(VEHICLE_MARKER_LENGTH.trip / 2);
    for (let wave = 0; wave <= 1; wave += 0.05) {
      const paint = haloWaveLayer(theme, wave).paint as Record<string, number>;
      expect(paint['circle-radius']!).toBeLessThanOrEqual(disc['circle-radius']!);
      expect(paint['circle-opacity']!).toBeLessThanOrEqual(opacity);
    }
    expect(haloWaveLayer(theme, 0).paint['circle-opacity']).toBe(0);
    expect(haloWaveLayer(theme, 1).paint['circle-opacity']).toBe(0);
  });
});

describe('demand', () => {
  it('is one orange, bigger and fuller with more people, and never out of scale', () => {
    for (const theme of THEMES) {
      for (const { paint } of demandLayers(theme)) expect([paint['circle-color'], paint['circle-stroke-color']]).toEqual(['#FF4D00', '#FF4D00']);
    }
    const zone = (intensity: number) => ({ id: 'z', lat: 23, lng: -82, intensity, live_rides_count: 0, historical_rides_count: 0 });
    expect(demandShape([zone(-1), zone(0.4), zone(7)]).features.map(({ properties }) => properties)).toEqual([{ intensity: 0 }, { intensity: 0.4 }, { intensity: 1 }]);
  });
});
