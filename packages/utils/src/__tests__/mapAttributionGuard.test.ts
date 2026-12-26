// ============================================================
// TG-8: every Mapbox map shows the Mapbox logo and the text attribution.
//
// Mapbox's terms (docs.mapbox.com/help/getting-started/attribution): a map that
// uses a Mapbox style or Mapbox data shows both the logo and the attribution
// ("© Mapbox © OpenStreetMap Improve this map"). They may move to another
// corner, but they stay on the map. Until TG-8 most of our maps hid them.
//
// This reads the source of the apps and fails on:
// the rules in mapAttributionRules.ts (read with the TypeScript parser), and
// mapAttributionRules.test.ts shows each rule failing on the ways the
// cross-review found to get past the first, line-based version.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkFile } from './mapAttributionRules';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = [
  'apps/client/src', 'apps/client/app',
  'apps/driver/src', 'apps/driver/app',
  'apps/web/src',
  // Mapbox's tiles over Leaflet. That every map of the panel draws them with the logo and the credits
  // is checked next to them, in PanelTiles.test.tsx.
  'apps/admin/src',
  'packages/ui/src',
  'packages/utils/src',
];
const SKIP_DIRS = new Set(['node_modules', '.next', '.expo']);
/** These files name the patterns they look for. */
const SELF = new Set([
  'packages/utils/src/__tests__/mapAttributionGuard.test.ts',
  'packages/utils/src/__tests__/mapAttributionRules.ts',
  'packages/utils/src/__tests__/mapAttributionRules.test.ts',
]);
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
  .filter(({ file }) => !SELF.has(file))
  // Tests build fake maps and pass the options under test on purpose; they draw nothing on screen.
  .filter(({ file }) => !file.includes('/__tests__/') && !/\.test\.[cm]?[jt]sx?$/.test(file));

describe('Mapbox logo and attribution stay on every map (TG-8)', { timeout: 30_000 }, () => {
  it('reads the app sources', () => {
    const names = new Set(SOURCES.map(({ file }) => file));
    for (const f of [
      'apps/client/src/components/RideMapView.tsx',
      'apps/client/src/components/WebMapView.tsx',
      'apps/driver/src/components/RideMapView.tsx',
      'apps/web/src/lib/createWebMap.ts',
      'apps/web/src/lib/map/useWebMap.ts',
      'apps/web/src/lib/map/map.css',
      'apps/web/src/app/track/[id]/track.css',
      'apps/admin/src/components/maps/PanelTiles.tsx',
      'apps/admin/src/components/maps/panelTiles.css',
    ]) expect(names.has(f), f).toBe(true);
  });

  it('every map keeps them, and no code or CSS hides them', () => {
    expect(SOURCES.flatMap(({ file, text }) => checkFile(file, text))).toEqual([]);
  });

  it('the native MapViews and web maps it checks are really there', () => {
    // A rule that finds nothing to check passes for the wrong reason.
    const having = (pattern: RegExp) => SOURCES.filter(({ text }) => pattern.test(text)).map(({ file }) => file);
    expect(having(/<\w+\.MapView\b/)).toEqual(expect.arrayContaining([
      'apps/client/src/components/ConfirmLocationScreen.tsx',
      'apps/client/src/components/RideMapView.tsx',
      'apps/driver/src/components/RideMapView.tsx',
    ]));
    expect(having(/createMapboxWebMap(?:<\w+>)?\(/)).toEqual(expect.arrayContaining([
      'apps/client/src/components/SavedLocationsMapWeb.tsx',
      'apps/client/src/components/WebMapView.tsx',
      'apps/driver/src/components/RideMapView.tsx',
      // Every map of the web: useWebMap builds its map with it.
      'apps/web/src/lib/createWebMap.ts',
    ]));
    expect(having(/createWebMap\(/)).toContain('apps/web/src/lib/map/useWebMap.ts');
    expect(having(/<MapContainer\b/)).toEqual(expect.arrayContaining(['apps/admin/src/app/live-map/page.tsx']));
  });
});
