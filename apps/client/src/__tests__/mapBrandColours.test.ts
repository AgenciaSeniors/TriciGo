// ============================================================
// The rider's maps take every colour from packages/utils/src/mapBrand.ts (TG-8).
//
// The old palette was blue for the route, green for the pickup and red for the destination, written
// in four files. This fails when one of those colours, or a constant of the old palette, comes back
// to a map, and when a pin drawn as a picture is not in the colours it was made from.
// ============================================================

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAP_THEME, type MapThemeName } from '@tricigo/utils';

const SRC = join(__dirname, '..');
const read = (file: string) => readFileSync(join(SRC, file), 'utf8');
/** What runs: the comments say which colours are gone. */
const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const MAP_FILES = [
  'components/RideMapView.tsx',
  'components/ConfirmLocationScreen.tsx',
  'components/SearchingDriverMarkers.tsx',
  'components/WebMapView.tsx',
  'components/SavedLocationsMapWeb.tsx',
  'components/PlacesLayer.tsx',
  'components/ProximityBanner.tsx',
  'lib/webMap.ts',
  'lib/routeLines.ts',
  'lib/dropShape.ts',
  ...readdirSync(join(SRC, 'components/map')).filter((f) => /\.tsx?$/.test(f)).map((f) => `components/map/${f}`),
];

const OLD_COLOURS = [
  '#3b82f6', '#93c5fd', '#22c55e', '#EF4444', '#38a169', '#3182ce', '#1a1a2e', '#0EA5E9', '#8B5CF6',
  '34,197,94', '239,68,68', '59,130,246',
].map((c) => c.toLowerCase());
const OLD_NAMES = /\b(MAP_COLORS|MARKER|ROUTE|MAP_STYLE_LIGHT|MAP_STYLE_DARK)\b/;

describe('the rider\'s maps', () => {
  it.each(MAP_FILES)('%s has no colour or constant of the old palette', (file) => {
    const text = code(file).toLowerCase().replace(/\s+/g, '');
    expect(OLD_COLOURS.filter((colour) => text.includes(colour))).toEqual([]);
    expect(OLD_NAMES.exec(code(file))?.[0] ?? null).toBeNull();
  });

  it.each(MAP_FILES)('%s writes no colour of its own: only black for shadows', (file) => {
    const own = code(file).match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi) ?? [];
    expect(own.filter((c) => !/^#0{3}(0{3})?$|^rgba\(0, ?0, ?0, ?0?\.\d+\)$/i.test(c))).toEqual([]);
  });
});

/** Share of the picture's opaque pixels in each of its colours. */
async function coloursOf(file: string): Promise<Map<string, number>> {
  const sharp = createRequire(join(SRC, '../../../package.json'))('sharp');
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const found = new Map<string, number>();
  let opaque = 0;
  for (let i = 0; i < info.width * info.height * 4; i += 4) {
    if (data[i + 3] < 250) continue;
    opaque += 1;
    const hex = `#${[data[i], data[i + 1], data[i + 2]].map((v: number) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
    found.set(hex, (found.get(hex) ?? 0) + 1);
  }
  for (const [hex, n] of found) found.set(hex, n / opaque);
  return found;
}

describe('the pins drawn as pictures', () => {
  const markers = join(SRC, '../assets/markers');
  const share = async (file: string, ...colours: string[]) => {
    const found = await coloursOf(join(markers, file));
    return colours.map((c) => found.get(c.toUpperCase()) ?? 0);
  };

  it('the drop is the orange and the white of the tokens, the same in both themes', async () => {
    expect(MAP_THEME.dark.dropoff).toEqual(MAP_THEME.light.dropoff);
    const [fill, glyph] = await share('dropoff-drop@3x.png', MAP_THEME.light.dropoff.fill, MAP_THEME.light.dropoff.glyph);
    expect(fill).toBeGreaterThan(0.5);
    expect(glyph).toBeGreaterThan(0.1);
  });

  it.each<MapThemeName>(['light', 'dark'])('the rider\'s own dot is the one of the tokens in %s', async (theme) => {
    const { fill, ring } = MAP_THEME[theme].self;
    const [inside, around] = await share(`self-${theme}@3x.png`, fill, ring);
    expect(inside).toBeGreaterThan(0.3);
    expect(around).toBeGreaterThan(0.2);
  });

  it('every picture has its three sizes', () => {
    for (const name of ['dropoff-drop', 'self-light', 'self-light-bearing', 'self-dark', 'self-dark-bearing']) {
      for (const scale of ['', '@2x', '@3x']) expect({ name, scale, there: existsSync(join(markers, `${name}${scale}.png`)) }).toEqual({ name, scale, there: true });
    }
  });
});
