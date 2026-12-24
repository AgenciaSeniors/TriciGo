// ============================================================
// TG-8: every map of the two apps shows the Mapbox logo and the "i".
//
// The native maps take both from `mapCredit`, so they sit above whatever
// covers the bottom edge. The Expo-web maps keep what mapbox-gl draws on its
// own. This reads the sources of both apps and fails on a map that does not
// spread `mapCredit`, or on code that places, hides or restyles the two.
// The web and the admin panel have their own guard.
// ============================================================
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src'];

/**
 * The code without its comments, with every line where it was. A `/*` right
 * after a word or a star is a MIME type ('image/*'), not a comment.
 */
function withoutComments(code: string): string {
  return code
    .replace(/(?<![\w*])\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ''))
    .replace(/(^|[^:'"`\w])\/\/[^\n]*/gm, '$1');
}

/** `file:line: text` for each line of the code that matches. */
function linesWith(pattern: RegExp, file: string, text: string): string[] {
  return withoutComments(text)
    .split('\n')
    .flatMap((line, i) => (pattern.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : []));
}

// Not `</MapboxGL.MapView>`, nor the type in `useRef<MapboxGL.MapView>`.
const NATIVE_MAP = /(?<![\w$])<MapboxGL\.MapView\b/;
const CREDIT_SPREAD = /\{\.\.\.mapCredit\(/;

function count(pattern: RegExp, text: string): number {
  return withoutComments(text).match(new RegExp(pattern, 'g'))?.length ?? 0;
}

const RULES = {
  mapWithoutCredit: (file: string, text: string): string[] =>
    count(NATIVE_MAP, text) === count(CREDIT_SPREAD, text) ? [] : linesWith(NATIVE_MAP, file, text),
  ornamentByHand: (file: string, text: string): string[] =>
    linesWith(/\b(logoEnabled|attributionEnabled|logoPosition|attributionPosition)\b/, file, text),
  attributionOff: (file: string, text: string): string[] => linesWith(/\battributionControl\s*:\s*false\b/, file, text),
  ornamentRestyled: (file: string, text: string): string[] => linesWith(/mapboxgl-ctrl-(logo|attrib)/, file, text),
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return ['__tests__', 'node_modules'].includes(entry.name) ? [] : sourceFiles(path);
    return /\.(tsx?|css)$/.test(entry.name) ? [path] : [];
  });
}

const SOURCES = ROOTS.flatMap((root) => sourceFiles(join(REPO, root))).map((path) => ({
  file: relative(REPO, path).replace(/\\/g, '/'),
  text: readFileSync(path, 'utf8'),
}));

const offenders = (rule: (file: string, text: string) => string[]) => SOURCES.flatMap(({ file, text }) => rule(file, text));

describe('TG-8: the maps of the apps show the logo and the credit of Mapbox', () => {
  it('every native map spreads mapCredit', () => {
    const maps = SOURCES.reduce((sum, { text }) => sum + count(NATIVE_MAP, text), 0);
    expect(maps).toBeGreaterThanOrEqual(3);
    expect(offenders(RULES.mapWithoutCredit)).toEqual([]);
  });

  it('nobody places or switches off the two by hand', () => {
    expect(offenders(RULES.ornamentByHand)).toEqual([]);
  });

  it('no web map turns the credit off', () => {
    expect(offenders(RULES.attributionOff)).toEqual([]);
  });

  it('nobody restyles them', () => {
    expect(offenders(RULES.ornamentRestyled)).toEqual([]);
  });
});

describe('TG-8: each rule sees what breaks it', () => {
  const at = (rule: (file: string, text: string) => string[], text: string) => rule('x.tsx', text);

  it('a native map without mapCredit', () => {
    const spread = '<MapboxGL.MapView\n  {...mapCredit()}\n/>';
    expect(at(RULES.mapWithoutCredit, '<MapboxGL.MapView style={s} />')).toHaveLength(1);
    expect(at(RULES.mapWithoutCredit, `${spread}\n<MapboxGL.MapView>\n</MapboxGL.MapView>`)).toEqual([
      'x.tsx:1: <MapboxGL.MapView',
      'x.tsx:4: <MapboxGL.MapView>',
    ]);
    expect(at(RULES.mapWithoutCredit, '<MapboxGL.MapView />\n// {...mapCredit()}')).toHaveLength(1);
    expect(at(RULES.mapWithoutCredit, `const ref = useRef<MapboxGL.MapView>(null);\n${spread}`)).toEqual([]);
  });

  it.each(['logoEnabled={false}', 'attributionEnabled={false}', 'logoPosition={{ top: 8, left: 8 }}', 'attributionPosition={p}'])(
    'an ornament written by hand: %s',
    (prop) => {
      expect(at(RULES.ornamentByHand, `<Map\n  ${prop}\n/>`)).toEqual([`x.tsx:2: ${prop}`]);
    },
  );

  it('a web map without the credit', () => {
    expect(at(RULES.attributionOff, 'new mapboxgl.Map({\n  attributionControl: false,\n});')).toEqual([
      'x.tsx:2: attributionControl: false,',
    ]);
  });

  it('a style over the logo or the credit', () => {
    expect(at(RULES.ornamentRestyled, '.mapboxgl-ctrl-logo { display: none; }')).toHaveLength(1);
    expect(at(RULES.ornamentRestyled, "css = '.mapboxgl-ctrl-attrib{opacity:0}';")).toHaveLength(1);
  });

  it('comments do not count, and a MIME type does not open one', () => {
    const code = "// attributionControl: false\n/* logoEnabled\n */\nconst type = 'image/*';\nlogoEnabled; /* end */";
    expect(at(RULES.attributionOff, code)).toEqual([]);
    expect(at(RULES.ornamentByHand, code)).toEqual(['x.tsx:5: logoEnabled;']);
  });
});
