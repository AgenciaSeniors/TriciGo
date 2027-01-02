// TG-8: each rule of mapAttributionRules.ts fails on the ways round 1 of the cross-review
// (tg8-map-attribution, TG8-07) got past the first, line-based guard, one test each.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HELPER_FILE, checkFile } from './mapAttributionRules';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const read = (f: string) => readFileSync(join(REPO, f), 'utf8');

const NATIVE_OK = `
export function M() {
  return (
    <MapboxGL.MapView
      style={{ flex: 1 }}
      {...mapboxOrnaments(cover)}
      compassEnabled={false}
    />
  );
}`;

describe('native MapView rules', () => {
  it('pass a MapView with the spread', () => {
    expect(checkFile('apps/x/A.tsx', NATIVE_OK)).toEqual([]);
  });

  it('fail on logoEnabled={false} split over several lines', () => {
    const src = NATIVE_OK.replace('compassEnabled={false}', 'logoEnabled={\n        false\n      }');
    const v = checkFile('apps/x/A.tsx', src);
    expect(v.some((x) => /sets logoEnabled itself/.test(x))).toBe(true);
    expect(v.some((x) => /logoEnabled turned off/.test(x))).toBe(true);
  });

  it('fail on attributionEnabled={!1}', () => {
    expect(checkFile('apps/x/A.tsx', NATIVE_OK.replace('compassEnabled={false}', 'attributionEnabled={!1}'))).not.toEqual([]);
  });

  it('fail when the spread is commented out', () => {
    for (const commented of ['{/* {...mapboxOrnaments(cover)} */}', '// {...mapboxOrnaments(cover)}\n']) {
      const src = NATIVE_OK.replace('{...mapboxOrnaments(cover)}', commented);
      expect(checkFile('apps/x/A.tsx', src).some((x) => /without \{\.\.\.mapboxOrnaments/.test(x)), commented).toBe(true);
    }
  });

  it('fail on a position set after the spread', () => {
    const src = NATIVE_OK.replace('compassEnabled={false}', 'logoPosition={{ bottom: -100, left: 8 }}');
    expect(checkFile('apps/x/A.tsx', src).some((x) => /sets logoPosition itself/.test(x))).toBe(true);
  });

  it('fail on an object that turns them off', () => {
    expect(checkFile('apps/x/A.ts', 'const p = { logoEnabled: false };')).not.toEqual([]);
    expect(checkFile('apps/x/A.ts', 'const p = { attributionEnabled: 0 as const };')).not.toEqual([]);
  });
});

describe('web map rules', () => {
  const WEB_OK = `const map = createMapboxWebMap(mapboxgl, { container, style }, 'top-left');`;

  it('pass a map built by the helper', () => {
    expect(checkFile('apps/x/W.tsx', WEB_OK)).toEqual([]);
  });

  it('fail when the attribution control is no longer added (the map built by hand)', () => {
    // The first version spread the helper's options and added the control in a second call;
    // removing that call left the attribution off with zero failures.
    const src = `const map = new mapboxgl.Map({ ...mapboxWebOrnaments('bottom-left').options, style });`;
    expect(checkFile('apps/x/W.tsx', src).some((x) => /without createMapboxWebMap/.test(x))).toBe(true);
    expect(checkFile('apps/x/W.tsx', 'const m = new (mapboxgl as any).Map({});')).not.toEqual([]);
    expect(checkFile('apps/x/W.tsx', "const m = new gl['Map']({});")).not.toEqual([]);
  });

  it('fail on the real WebMapView built by hand', () => {
    const real = read('apps/client/src/components/WebMapView.tsx');
    expect(checkFile('apps/client/src/components/WebMapView.tsx', real)).toEqual([]);
    const mutated = real.replace(/createMapboxWebMap\(\s*gl\s*,/, 'new gl.Map(');
    expect(mutated).not.toBe(real);
    expect(checkFile('apps/client/src/components/WebMapView.tsx', mutated)).not.toEqual([]);
  });

  it('fail on attributionControl: false outside the helper', () => {
    expect(checkFile('apps/x/W.ts', 'const o = { attributionControl: false };')).not.toEqual([]);
    expect(checkFile('apps/x/W.ts', 'opts.attributionControl = false;')).not.toEqual([]);
    expect(checkFile(HELPER_FILE, read(HELPER_FILE))).toEqual([]);
  });

  it('do not mistake the built-in Map for a web map', () => {
    expect(checkFile('apps/x/W.ts', 'const m = new Map<string, number>();')).toEqual([]);
  });
});

describe('CSS rules', () => {
  it.each([
    ['display:none', '.mapboxgl-ctrl-logo{display:none}'],
    ['visibility:hidden', '.mapboxgl-ctrl-attrib { visibility: hidden; }'],
    ['visibility:collapse', '.mapboxgl-ctrl-attrib { visibility: collapse }'],
    ['opacity:0.0!important', '.mapboxgl-ctrl-logo {opacity:0.0!important}'],
    ['opacity: .0', '.mapboxgl-ctrl-logo { opacity: .0 }'],
    ['opacity: 0%', '.mapboxgl-ctrl-logo { opacity: 0% }'],
    ['opacity: 0.00 !important', '.mapboxgl-ctrl-logo { opacity: 0.00 !important }'],
    ['opacity: 0e0', '.mapboxgl-ctrl-logo { opacity: 0e0 }'],
    ['the corner hidden', '.mapboxgl-ctrl-bottom-left { display: none }'],
    ['inside @media', '@media (max-width: 768px) { .x .mapboxgl-ctrl-logo { display: none } }'],
  ])('fail on %s', (_label, css) => {
    expect(checkFile('apps/x/a.css', css)).not.toEqual([]);
  });

  it('read a comment as nothing, not as the end of a rule', () => {
    expect(checkFile('apps/x/a.css', '.mapboxgl-ctrl-logo { /* display: none */ opacity: 0.5 }')).toEqual([]);
    expect(checkFile('apps/x/a.css', '.mapboxgl-ctrl-top-left { top: 64px }')).toEqual([]);
  });

  it('leave the corner of the zoom buttons alone, but not the logo inside it', () => {
    expect(checkFile('apps/x/a.css', '.loading .mapboxgl-ctrl-top-right { display: none }')).toEqual([]);
    expect(checkFile('apps/x/a.css', '.mapboxgl-ctrl-top-right .mapboxgl-ctrl-logo { display: none }')).not.toEqual([]);
    expect(checkFile('apps/x/a.css', '.mapboxgl-ctrl-top-right, .mapboxgl-ctrl-bottom-left { display: none }')).not.toEqual([]);
  });

  it('fail on the same CSS inside a .tsx string or template', () => {
    expect(checkFile('apps/x/A.tsx', "const css = '.mapboxgl-ctrl-logo { opacity: 0 }';")).not.toEqual([]);
    expect(checkFile('apps/x/A.tsx', 'const css = `.mapboxgl-ctrl-attrib { display: ${"none"}; display: none }`;')).not.toEqual([]);
  });
});

describe("the panel's maps, Mapbox's tiles over Leaflet", () => {
  const TILES = 'apps/admin/src/components/maps/PanelTiles.tsx';
  const CSS = 'apps/admin/src/components/maps/panelTiles.css';
  const PAGE = 'apps/admin/src/app/live-map/page.tsx';

  it('pass as they are', () => {
    for (const file of [TILES, CSS, PAGE]) expect(checkFile(file, read(file)), file).toEqual([]);
  });

  it('fail when the CSS of the ground hides the logo or the credits', () => {
    for (const hide of ['display: none;', 'opacity: 0;', 'visibility: hidden;', 'width: 0;', 'background: none;']) {
      const mutated = read(CSS).replace(/(\.panel-map-logo \{)/, `$1 ${hide}`);
      expect(mutated).not.toBe(read(CSS));
      expect(checkFile(CSS, mutated), hide).not.toEqual([]);
    }
    expect(checkFile('apps/admin/src/app/globals.css', '.leaflet-container .leaflet-control-attribution { display: none }')).not.toEqual([]);
    expect(checkFile('apps/admin/src/app/x.tsx', "const css = '.leaflet-control-attribution{font-size:0;opacity:0}';")).not.toEqual([]);
  });

  it('fail on a map without the control of the credits', () => {
    const mutated = read(PAGE).replace(/<MapContainer\b/, '<MapContainer attributionControl={false}');
    expect(mutated).not.toBe(read(PAGE));
    expect(checkFile(PAGE, mutated)).not.toEqual([]);
  });
});

// Cycle 2, round 1, TG8-09: shapes the rules above let through.
describe('TG8-09: overrides and nested CSS', () => {
  it('fail on any spread after the ornaments spread', () => {
    const src = NATIVE_OK.replace('compassEnabled={false}', '{...{ attributionPosition: { left: 8, bottom: -200 } }}');
    expect(checkFile('apps/x/A.tsx', src).some((x) => /spread after/.test(x))).toBe(true);
    const later = NATIVE_OK.replace('compassEnabled={false}', '{...extraProps}');
    expect(checkFile('apps/x/A.tsx', later).some((x) => /spread after/.test(x))).toBe(true);
    // A spread before it is fine: the ornaments override it.
    const before = NATIVE_OK.replace('style={{ flex: 1 }}', '{...extraProps}');
    expect(checkFile('apps/x/A.tsx', before)).toEqual([]);
  });

  it('fail on a switch turned off through a string key', () => {
    expect(checkFile('apps/x/W.ts', 'opts["attributionControl"] = false;')).not.toEqual([]);
    expect(checkFile('apps/x/W.ts', "props['logoEnabled'] = 0;")).not.toEqual([]);
    expect(checkFile('apps/x/W.ts', "props['attributionEnabled'] = true;")).toEqual([]);
  });

  it('fail on a declaration before a nested block', () => {
    expect(checkFile('apps/x/a.css', '.mapboxgl-ctrl-attrib {opacity:0; &:hover{opacity:1} }')).not.toEqual([]);
    expect(checkFile('apps/x/a.css', '.mapboxgl-ctrl-attrib { &:hover { opacity: 1 } display: none }')).not.toEqual([]);
    expect(checkFile('apps/x/a.css', '.wrap { .mapboxgl-ctrl-logo { display: none } }')).not.toEqual([]);
    expect(checkFile('apps/x/a.css', '.mapboxgl-ctrl-attrib { opacity: 0.6; &:hover { opacity: 1 } }')).toEqual([]);
  });

  it('fail on a template that interpolates inside a rule on a Mapbox control', () => {
    expect(checkFile('apps/x/A.tsx', 'const css = `.mapboxgl-ctrl-attrib { display: ${hide ? "none" : "block"} }`;')).not.toEqual([]);
    expect(checkFile('apps/x/A.tsx', 'const css = `.mapboxgl-ctrl-top-left { top: ${h}px }`;')).not.toEqual([]);
    expect(checkFile('apps/x/A.tsx', 'const css = `.mapboxgl-ctrl-logo { opacity: 1 } .x { top: ${h}px }`;')).toEqual([]);
  });
});

// TG8-C3-09 (cross-review tg8-map-attribution-c3): the reviewer's mutations, each next to a
// valid map or rule that must still pass.
describe('TG8-C3-09: sizes, transforms, fallbacks, computed keys and aliases', () => {
  it.each([
    '.mapboxgl-ctrl-logo { width: 0 !important; }',
    '.mapboxgl-ctrl-logo { height: 0px; }',
    '.mapboxgl-ctrl-attrib { max-width: 0; }',
    '.mapboxgl-ctrl-attrib { max-height: 0 }',
    '.mapboxgl-ctrl-attrib { transform: scale(0); }',
    '.mapboxgl-ctrl-logo { transform: translateX(4px) scaleX(0); }',
    '.mapboxgl-ctrl-logo { transform: scale3d(0, 0, 1); }',
    '.mapboxgl-ctrl-logo { opacity: var(--logo-opacity, 0); }',
    '.mapboxgl-ctrl-logo { width: var(--w, 0px); }',
  ])('fail on %s', (css) => {
    expect(checkFile('apps/x/a.css', css)).not.toEqual([]);
  });

  it.each([
    '.mapboxgl-ctrl-logo { width: 88px; }',
    '.mapboxgl-ctrl-attrib { transform: scale(1); }',
    '.mapboxgl-ctrl-logo { transform: translateY(0); }',
    '.mapboxgl-ctrl-logo { opacity: var(--logo-opacity, 1); }',
    '.mapboxgl-ctrl-top-left { top: 0; bottom: auto; }',
  ])('pass %s', (css) => {
    expect(checkFile('apps/x/a.css', css)).toEqual([]);
  });

  it('fail on a computed literal key', () => {
    expect(checkFile('apps/x/A.ts', "const o = { ['attributionControl']: false };")).not.toEqual([]);
    expect(checkFile('apps/x/A.ts', 'const o = { [`logoEnabled`]: 0 };')).not.toEqual([]);
    expect(checkFile('apps/x/A.ts', "const o = { ['attributionControl']: true };")).toEqual([]);
  });

  it('fail on mapbox-gl’s Map imported under another name', () => {
    expect(checkFile('apps/x/A.ts', "import { Map as GlMap } from 'mapbox-gl';\nconst m = new GlMap({ container });")).not.toEqual([]);
    expect(checkFile('apps/x/A.ts', "import mapboxgl from 'mapbox-gl';\nconst { Map: GlMap } = mapboxgl;\nconst m = new GlMap({ container });")).not.toEqual([]);
    expect(checkFile('apps/x/A.ts', "const { Map: GlMap } = await import('mapbox-gl');\nconst m = new GlMap({ container });")).not.toEqual([]);
    // A valid map next to it, and the built-in Map.
    expect(checkFile('apps/x/A.ts', "import mapboxgl from 'mapbox-gl';\nconst m = createMapboxWebMap(mapboxgl, { container }, 'top-left');\nconst seen = new Map<string, number>();")).toEqual([]);
  });
});

// TG8-C4-06 (cross-review tg8-map-attribution-c4): the six mutations the reviewer ran,
// each next to a legitimate rule or map that must still pass.
describe('TG8-C4-06: the logo image, scale, clip-path, calc() and Map aliases', () => {
  it.each([
    '.mapboxgl-ctrl-logo { background-image: none !important }',
    '.mapboxgl-ctrl-logo { background: transparent }',
    '.mapboxgl-ctrl-logo { scale: 0 }',
    '.mapboxgl-ctrl-attrib { scale: 1 0 }',
    '.mapboxgl-ctrl-attrib { clip-path: inset(100%) }',
    '.mapboxgl-ctrl-logo { opacity: calc(0) }',
    '.mapboxgl-ctrl-logo { opacity: calc(1 - 1) }',
    '.mapboxgl-ctrl-logo { width: calc(10px * 0) }',
  ])('fail on %s', (css) => {
    expect(checkFile('apps/x/a.css', css)).not.toEqual([]);
  });

  it.each([
    '.mapboxgl-ctrl-attrib { background: rgba(255, 255, 255, 0.8) }',
    '.mapboxgl-ctrl-attrib { background-color: var(--bg-card) }',
    '.mapboxgl-ctrl-logo { scale: 1.1 }',
    '.mapboxgl-ctrl-attrib { clip-path: none }',
    '.mapboxgl-ctrl-logo { opacity: calc(1 - 0.2) }',
    '.mapboxgl-ctrl-top-left { top: calc(var(--site-top-h) + 8px) }',
    '.x { scale: 0; background-image: none }',
  ])('pass %s', (css) => {
    expect(checkFile('apps/x/a.css', css)).toEqual([]);
  });

  it('fail on mapboxgl.Map kept under another name', () => {
    expect(checkFile('apps/x/A.ts', 'const GM = mapboxgl.Map;\nconst m = new GM({ container });')).not.toEqual([]);
    expect(checkFile('apps/x/A.ts', "const GM = gl['Map'];\nconst m = new GM({ container });")).not.toEqual([]);
    expect(checkFile('apps/x/A.ts', 'const { Map } = mapboxgl;\nconst m = new Map({ container });')).not.toEqual([]);
  });

  it('do not mistake JavaScript’s own Map for mapbox-gl’s', () => {
    expect(checkFile('apps/x/A.ts', 'const cache = new Map<string, number>();\nconst Other = Map;\nconst m = new Other();')).toEqual([]);
    expect(checkFile('apps/x/A.ts', "const { Set } = globalThis;\nconst s = new Set();\nconst m = new Map();")).toEqual([]);
  });
});
