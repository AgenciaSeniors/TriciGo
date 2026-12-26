// ============================================================
// Every map of the web wears the colours of the brand (TG-8).
//
// The colours, the widths and the sizes of a map are in one place for the apps,
// the web and the panel: packages/utils/src/mapBrand.ts. A colour written by
// hand in a map is how the four maps ended up with four looks (blue, green,
// amber and three oranges), and a style URL written by hand is how two of them
// stayed in Mapbox's streets while the page was dark.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sources(path);
    return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

/** The code without its comments: a comment can name an old colour. */
const code = (path: string) => readFileSync(path, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:"'`])\/\/[^\n]*/g, '$1');

const files = sources(SRC).map((path) => ({ file: relative(SRC, path).replaceAll('\\', '/'), text: code(path) }));
/** A map, and what is drawn on it or in its place. */
const maps = files.filter(({ file, text }) =>
  file.startsWith('lib/map/') || /components\/Map|lib\/(mapAppearance|createWebMap|driverMarkerGlow)/.test(file)
  || (file.endsWith('.tsx') && /from 'mapbox-gl'/.test(text)));

/** The lines of a file that match, with their number: what to fix, and where. */
const lines = (list: typeof files, pattern: RegExp) => list.flatMap(({ file, text }) =>
  text.split('\n').flatMap((line, i) => (pattern.test(line) ? [`${file}:${i + 1}: ${line.trim().slice(0, 120)}`] : [])));

describe('the maps of the web', () => {
  it('are the four the web has, with their shared modules', () => {
    expect(maps.map(({ file }) => file)).toEqual(expect.arrayContaining([
      'app/book/BookingMap.tsx',
      'app/track/TrackingMap.tsx',
      'app/track/[id]/StopPickerMap.tsx',
      'app/profile/saved-locations/SavedLocationsMap.tsx',
      'lib/map/map.css',
      'lib/map/route.ts',
      'lib/mapAppearance.ts',
      'lib/driverMarkerGlow.ts',
    ]));
  });

  it('take every colour from mapBrand.ts or from the tokens of the page', () => {
    // A shadow is black at some opacity in both themes: the only one that is not a token.
    const shadow = /rgba\(0,\s*0,\s*0,\s*[\d.]+\)/g;
    const plain = maps.map(({ file, text }) => ({ file, text: text.replace(shadow, '') }));
    expect(lines(plain, /#[0-9a-f]{3,8}\b(?!["'`]?\s*\))|\b(rgb|hsl)a?\(/i)).toEqual([]);
    expect(lines(plain, /['"`: ](white|black|red|green|blue|orange|gray|grey|yellow)['"`;]/)).toEqual([]);
  });

  it('take no blue, green or amber token of the page either', () => {
    expect(lines(maps, /var\(--(success|error|warning|info|accent)[\w-]*/)).toEqual([]);
  });

  it('are created in one place, with the style of the theme', () => {
    expect(lines(files, /new [\w.]*\bMap\((?=\{|options)/)).toEqual([]);
    expect(lines(files, /createMapboxWebMap\(/).map((line) => line.split(':')[0])).toEqual(['lib/createWebMap.ts']);
    expect(lines(files, /createWebMap\(/).map((line) => line.split(':')[0]).sort()).toEqual(['lib/createWebMap.ts', 'lib/map/useWebMap.ts']);
    expect(lines(maps, /style: (?!pageMapStyle\(\))/).filter((line) => line.includes('useWebMap.ts'))).toEqual([]);
  });

  // Mapbox and OpenStreetMap ask for their credit on every map, and two of the four had none
  // (mapCredit.screen.test.tsx opens them). Here: a fifth one has it too, and nothing covers it.
  it('show the credit, from the place that creates them, over the sheet and the pins', () => {
    // createMapboxWebMap adds it (packages/utils/src/mapOrnaments.ts): a second one would say it twice.
    expect(lines(files, /AttributionControl\(/)).toEqual([]);
    const css = files.find(({ file }) => file === 'lib/map/map.css')!.text;
    const corner = /\.map-frame \.mapboxgl-ctrl-bottom-right \{([^}]*)\}/.exec(css)![1]!;
    expect(corner).toContain('bottom: max(var(--map-covered-bottom, 0px), var(--map-past-view, 0px));');
    const pins = [...css.matchAll(/\.map-(?:self|vehicle|stop|place|place--selected|pickup|dropoff) \{[^}]*?z-index: (\d+)/g)]
      .map((match) => Number(match[1]));
    expect(pins.length).toBeGreaterThanOrEqual(6);
    expect(Number(/z-index: (\d+)/.exec(corner)![1])).toBeGreaterThan(Math.max(...pins));
  });

  it('no file of the web writes the URL of a map style', () => {
    expect(lines(files, /mapbox:\/\/styles|streets-v\d+|(light|dark)-v\d+|navigation-(day|night)/)).toEqual([]);
  });

  // The buttons of the map were on top of "No pudimos cargar el mapa" at 360 px.
  it('hide their buttons while there is no map', () => {
    const css = files.find(({ file }) => file === 'lib/map/map.css')!.text;
    expect(css).toMatch(/\.map-frame:has\(> \.map-status\) \.mapboxgl-ctrl-top-right \{\s*display: none;/);
  });
});

describe('the page of a ride', () => {
  const css = files.find(({ file }) => file === 'app/track/[id]/track.css')!.text;

  // The state is words and small bars (RideStatusCard, TG-18): there is no badge any more.
  it('says the state of the ride in the tokens of the page, not in blue', () => {
    const state = [...css.matchAll(/\.track-status[^{}]*\{([^}]*)\}/g)].flatMap(([, body]) => [...body!.matchAll(/(?:color|background): ([^;]+);/g)].map((m) => m[1]!));
    expect(state.length).toBeGreaterThanOrEqual(6);
    expect(state.filter((colour) => !/^var\(--(?:text-(?:primary|secondary|tertiary)|switch-off|primary(?:-text)?)\)$/.test(colour))).toEqual([]);
    expect(css).not.toMatch(/#3b82f6|59, 130, 246/);
  });

  it('takes its colours from the theme: no green, red or amber written by hand', () => {
    const page = files.filter(({ file }) => file.startsWith('app/track/[id]/') && file.endsWith('.tsx'));
    expect(lines(page, /#(?!fff\b)[0-9a-f]{3,8}['"]|rgba\((?!0, ?0, ?0)/i)).toEqual([]);
    expect(css).not.toMatch(/#(16a34a|22c55e|00c853|dc2626|ef4444|f59e0b|fef2f2)|rgba\((0, 200, 83|16, 185, 129)/i);
  });
});

// The dots of an address are the pins of the map: with the page's green and red they were others, and
// without the <style> of the colours of the map they are not drawn at all (/rides has no map).
it('the dots next to the addresses are the pins of the map', () => {
  const text = (name: string) => files.find(({ file }) => file === name)!.text;
  for (const [css, dot] of [['app/track/[id]/track.css', '.track-route-dot'], ['app/book/book.css', '.book-endpoint-dot']] as const) {
    expect(text(css).split(`\n${dot}--pickup {`)[1]!.split('}')[0]).toContain('var(--map-pickup-disc)');
    expect(text(css).split(`\n${dot}--dropoff {`)[1]!.split('}')[0]).toContain('var(--map-dropoff-fill)');
  }
  for (const page of ['app/track/RouteCard.tsx', 'app/book/page.tsx']) expect(text(page)).toContain('<MapThemeStyle />');
});

// With the text at 200 % the promo field was 571 px wide on a 360 px phone, and
// the fixed bar with "Solicitar viaje" grew with it, out of the screen.
it('the promo field of /book lets its button go to the next line', () => {
  const book = files.find(({ file }) => file === 'app/book/page.tsx')!.text;
  const field = book.slice(book.lastIndexOf('<div', book.indexOf('value={promoCode}')), book.indexOf("t('rider:ride.apply_promo'"));
  expect(field).toMatch(/^<div className="book-promo">\s*<input\b[^>]*className="input-base"/);
  const css = files.find(({ file }) => file === 'app/book/book.css')!.text;
  const rule = (selector: string) => css.split(`\n${selector} {`)[1]!.split('}')[0];
  expect(rule('.book-promo')).toContain('flex-wrap: wrap;');
  expect(rule('.book-promo .input-base')).toContain('min-width: 0;');
});
