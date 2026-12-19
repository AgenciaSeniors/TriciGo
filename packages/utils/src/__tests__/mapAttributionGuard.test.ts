// ============================================================
// TG-8: every Mapbox map shows the Mapbox logo and the text attribution.
//
// Mapbox's terms (docs.mapbox.com/help/getting-started/attribution): a map that
// uses a Mapbox style or Mapbox data shows both the logo and the attribution
// ("© Mapbox © OpenStreetMap Improve this map"). They may move to another
// corner, but they stay on the map. Until TG-8 most of our maps hid them.
//
// This reads the source of the apps and fails on:
//   - a native map that turns them off (`logoEnabled={false}`, `attributionEnabled={false}`);
//   - a native `MapView` that does not take its ornaments from `mapboxOrnaments()`;
//   - a web map that turns the attribution off (`attributionControl: false`) outside
//     `packages/utils/src/mapOrnaments.ts`, the one place that does it and adds it back;
//   - a web map built without `mapboxWebOrnaments()`;
//   - CSS that hides the logo or the attribution.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = [
  'apps/client/src', 'apps/client/app',
  'apps/driver/src', 'apps/driver/app',
  'apps/web/src',
  'packages/ui/src',
  'packages/utils/src',
];
const SKIP_DIRS = new Set(['node_modules', '.next', '.expo']);
/** The helper that owns the web attribution: it turns the default control off and adds a compact one. */
const HELPER = 'packages/utils/src/mapOrnaments.ts';
/** This file names the patterns it looks for. */
const SELF = 'packages/utils/src/__tests__/mapAttributionGuard.test.ts';
const EXTENSIONS = /\.(?:tsx?|css|mjs|js)$/;

function files(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path));
    else if (EXTENSIONS.test(name)) out.push(path);
  }
  return out;
}

const SOURCES = ROOTS.flatMap((root) => files(join(REPO, root)))
  .map((path) => ({ file: relative(REPO, path).replace(/\\/g, '/'), text: readFileSync(path, 'utf8') }))
  .filter(({ file }) => file !== SELF);

/** Every match of `re` in the sources, as `file:line: text`. */
function hits(re: RegExp, keep: (file: string) => boolean = () => true): string[] {
  const out: string[] = [];
  for (const { file, text } of SOURCES) {
    if (!keep(file)) continue;
    text.split(/\r?\n/).forEach((line, i) => {
      if (re.test(line)) out.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  return out;
}

const isTest = (file: string) => file.includes('/__tests__/');
/** The text without its comment lines: a comment that names `new mapboxgl.Map(` builds nothing. */
const code = (text: string) => text.split(/\r?\n/).filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line)).join('\n');

describe('Mapbox logo and attribution stay on every map (TG-8)', () => {
  it('reads the app sources', () => {
    expect(SOURCES.some(({ file }) => file === 'apps/client/src/components/RideMapView.tsx')).toBe(true);
    expect(SOURCES.some(({ file }) => file === 'apps/web/src/app/book/BookingMap.tsx')).toBe(true);
  });

  it('no native map turns the logo or the attribution off', () => {
    expect(hits(/\b(?:logoEnabled|attributionEnabled)\s*(?:=\s*\{\s*false\s*\}|:\s*false\b)/)).toEqual([]);
  });

  it('no web map turns the attribution off, except the helper that adds it back', () => {
    expect(hits(/\battributionControl\s*:\s*false\b/, (file) => file !== HELPER)).toEqual([]);
  });

  it('every native MapView takes its ornaments from mapboxOrnaments()', () => {
    const missing = SOURCES
      .filter(({ file, text }) => !isTest(file) && /<MapboxGL\.MapView\b/.test(code(text)))
      .filter(({ text }) => {
        const views = code(text).match(/<MapboxGL\.MapView\b/g)?.length ?? 0;
        const spreads = text.match(/\{\s*\.\.\.mapboxOrnaments\(/g)?.length ?? 0;
        return spreads < views;
      })
      .map(({ file }) => file);
    expect(missing).toEqual([]);
  });

  it('every web map is built with mapboxWebOrnaments()', () => {
    const missing = SOURCES
      .filter(({ file, text }) => !isTest(file) && file !== HELPER && /new\s+(?:mapboxgl|\(mapboxgl as any\))\.Map\s*\(/.test(code(text)))
      .filter(({ text }) => !/mapboxWebOrnaments\(/.test(text))
      .map(({ file }) => file);
    expect(missing).toEqual([]);
  });

  it('no CSS hides the Mapbox logo or the attribution', () => {
    const hidden: string[] = [];
    for (const { file, text } of SOURCES) {
      const re = /mapboxgl-ctrl-(?:logo|attrib)[^{}]*\{([^}]*)\}/g;
      for (let m = re.exec(text); m; m = re.exec(text)) {
        if (/display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.\d])/.test(m[1] ?? '')) hidden.push(`${file}: ${m[0].slice(0, 80)}`);
      }
    }
    expect(hidden).toEqual([]);
  });
});
