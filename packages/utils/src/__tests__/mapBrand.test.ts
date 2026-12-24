import { describe, it, expect } from 'vitest';
import {
  MAP_THEME,
  MAP_ROUTE,
  MAP_PICKUP_SIZE,
  VEHICLE_MARKER_LENGTH,
  VEHICLE_ARTWORK_LENGTH,
  mapStyleFor,
  mapBasePaint,
  camelPaint,
  routeDashArray,
  vehicleIconSize,
  type MapThemeName,
} from '../mapBrand';
import v11Layers from './mapbox-v11-layers.json';

const THEMES: MapThemeName[] = ['light', 'dark'];

function channels(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Hue in degrees and saturation (0–1) of the HSL colour. */
function hueAndSaturation(hex: string): { hue: number; saturation: number } {
  const [r, g, b] = channels(hex).map((value) => value / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return { hue: 0, saturation: 0 };
  const lightness = (max + min) / 2;
  const sector = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return {
    hue: (sector * 60 + 360) % 360,
    saturation: delta / (1 - Math.abs(2 * lightness - 1)),
  };
}

const surfaces = (theme: MapThemeName) => {
  const { land, building, park, water, street, arterial } = MAP_THEME[theme].base;
  return { land, building, park, water, street, arterial };
};

describe('the map in the brand colours (TG-8, D21)', () => {
  it.each(THEMES)('%s: the visible part of the route reaches 3:1 on every surface', (theme) => {
    const { center, casing } = MAP_THEME[theme].route;
    for (const [name, surface] of Object.entries(surfaces(theme))) {
      // The casing carries the line on light ground, the orange on dark.
      const best = Math.max(contrast(center, surface), contrast(casing, surface));
      expect(best, `${theme} route on ${name}`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(center, casing)).toBeGreaterThanOrEqual(3);
  });

  it.each(THEMES)('%s: every name reaches 4.5:1 on every surface and on its halo', (theme) => {
    const { label, labelStrong, labelHalo } = MAP_THEME[theme].base;
    for (const [name, surface] of Object.entries({ ...surfaces(theme), labelHalo })) {
      expect(contrast(label, surface), `${theme} label on ${name}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(labelStrong, surface), `${theme} city on ${name}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(THEMES)('%s: the pickup, the drop pin and the person stand out from the ground', (theme) => {
    const { pickup, dropoff, self } = MAP_THEME[theme];
    for (const [name, surface] of Object.entries(surfaces(theme))) {
      expect(contrast(pickup.disc, surface), `${theme} pickup on ${name}`).toBeGreaterThanOrEqual(3);
      expect(contrast(self.fill, surface), `${theme} self on ${name}`).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(pickup.dot, pickup.disc)).toBeGreaterThanOrEqual(3);
    expect(contrast(dropoff.glyph, dropoff.fill)).toBeGreaterThanOrEqual(3);
    expect(contrast(self.ring, self.fill)).toBeGreaterThanOrEqual(3);
  });

  it('uses no blue, green or yellow, except the night blue of the dark app', () => {
    const colours = THEMES.flatMap((theme) =>
      Object.entries(MAP_THEME[theme]).flatMap(([group, values]) =>
        Object.entries(values as Record<string, unknown>)
          .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
          .map(([key, hex]) => ({ key: `${theme}.${group}.${key}`, hex })),
      ),
    );
    expect(colours.length).toBeGreaterThan(30);
    const forbidden = colours.filter(({ key, hex }) => {
      const { hue, saturation } = hueAndSaturation(hex);
      const coloured = saturation > 0.25;
      if (key.startsWith('dark.base.')) return false; // #14141F and its family
      return coloured && ((hue >= 190 && hue <= 260) || (hue >= 80 && hue <= 170) || (hue >= 45 && hue <= 65));
    });
    expect(forbidden).toEqual([]);
  });

  it.each(THEMES)('%s: paints only layers that light-v11 and dark-v11 have, each once', (theme) => {
    const known = new Map(v11Layers as unknown as Array<[string, string]>);
    const painted = mapBasePaint(theme);
    for (const { id, type } of painted) expect(known.get(id), id).toBe(type);
    expect(new Set(painted.map(({ id }) => id)).size).toBe(painted.length);
    // Every name on the map: one left out would keep Mapbox's pale grey.
    const names = [...known].filter(([, type]) => type === 'symbol').map(([id]) => id);
    expect(painted.filter(({ type }) => type === 'symbol').map(({ id }) => id).sort()).toEqual(names.sort());
  });

  it('follows the phone theme with the two styles the base paint is made for', () => {
    expect(mapStyleFor('light')).toBe('mapbox://styles/mapbox/light-v11');
    expect(mapStyleFor('dark')).toBe('mapbox://styles/mapbox/dark-v11');
  });

  it('turns style-spec names into the ones the native map takes', () => {
    expect(camelPaint({ 'text-halo-color': '#111111', 'fill-color': '#FFFFFF' })).toEqual({
      textHaloColor: '#111111',
      fillColor: '#FFFFFF',
    });
  });

  it('keeps a casing on both sides of every stroke, and dashes in line widths', () => {
    for (const stroke of Object.values(MAP_ROUTE)) expect(stroke.casing - stroke.width).toBe(3);
    expect(routeDashArray(MAP_ROUTE.approach)).toEqual([2, 1.5]);
    expect(routeDashArray(MAP_ROUTE.active)).toBeUndefined();
  });

  it('draws a vehicle at the size a person can recognise', () => {
    expect(VEHICLE_MARKER_LENGTH).toEqual({ trip: 44, nearby: 28 });
    for (const artwork of Object.values(VEHICLE_ARTWORK_LENGTH)) {
      expect(vehicleIconSize(VEHICLE_MARKER_LENGTH.trip, artwork) * artwork).toBeCloseTo(44, 6);
    }
    expect(vehicleIconSize(44, 0)).toBe(1);
    expect(MAP_PICKUP_SIZE.disc).toBeLessThan(VEHICLE_MARKER_LENGTH.trip);
  });
});
