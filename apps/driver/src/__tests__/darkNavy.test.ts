import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// The driver app had nine darks of its own (greys and violets) beside the brand's navy (TG-101). A dark surface is
// `cubanDark` or `midnightEmber`; apps/client/src/__tests__/darkGreys.test.ts does the same for the rider app.
const LOOSE = /#(?:0d0d1a|1a1a2e|141418|181818|171717|262626|1c1c24|19343e|3e1e14)\b|rgba\(\s*13,\s*13,\s*26\b/gi;

const APP = join(__dirname, '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === '__tests__') return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const looseDarks = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '').match(LOOSE) ?? [];

describe('the dark surfaces of the driver app', () => {
  it('are found in a style and in a class, never in a comment', () => {
    expect(looseDarks("const a = { backgroundColor: '#1A1A2E' }; // was #141418")).toEqual(['#1A1A2E']);
    expect(looseDarks('/* #171717 */ const a = <View className="bg-[#0d0d1a]" />;')).toEqual(['#0d0d1a']);
  });

  it('are the navy of the brand', () => {
    // Screen draws the page of most of them.
    const files = [...['app', 'src'].flatMap((dir) => sources(join(APP, dir))), join(APP, '..', '..', 'packages', 'ui', 'src', 'Screen.tsx')];
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap((path) => looseDarks(readFileSync(path, 'utf8')).map((hex) => `${relative(APP, path)} ${hex}`))).toEqual([]);
  });
});
