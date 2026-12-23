/**
 * The driver's cream page (`palette.bg.paper`) runs to the edges of the phone:
 * its Screen is `padded={false}` and the page carries the 20 pt gutter. Inside a
 * padded Screen it leaves a white strip on each side, and each state a screen
 * returns early (loading, a failed read) has its own Screen (TG-104).
 *
 * ALLOWED lists the tabs left for later, each with its reason. An entry that no
 * longer finds anything fails, so the list only shrinks.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const APP = path.resolve(__dirname, '../../app');

const ALLOWED: Record<string, string> = {
  '(tabs)/earnings.tsx': 'Ganancias, left for later',
  '(tabs)/trips.tsx': 'Viajes, left for later',
};

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : entry.name.endsWith('.tsx') ? [full] : [];
  });
}

/** How many Screens of the file draw the cream page right inside them with the Screen's own padding. */
function stripped(source: string): number {
  return source.split(/<Screen\b/).slice(1).filter((chunk) => {
    const page = chunk.indexOf('backgroundColor: palette.bg.paper');
    return page >= 0 && page < 800 && !chunk.slice(0, page).includes('padded={false}');
  }).length;
}

const found = walk(APP)
  .map((f) => path.relative(APP, f).split(path.sep).join('/'))
  .filter((f) => stripped(fs.readFileSync(path.join(APP, f), 'utf8')) > 0);

describe('the cream page has no white strips (TG-104)', () => {
  it('reads a padded Screen and an unpadded one', () => {
    const page = '<View style={{ flex: 1, backgroundColor: palette.bg.paper }}>';
    expect(stripped(`<Screen bg="white" padded>${page}`)).toBe(1);
    expect(stripped(`<Screen bg="white">${page}`)).toBe(1);
    expect(stripped(`<Screen bg="white" padded={false}>${page}`)).toBe(0);
  });

  it('no screen draws it inside a padded Screen', () => {
    expect(found.filter((f) => !(f in ALLOWED))).toEqual([]);
  });

  it('every allowed entry still finds something', () => {
    expect(Object.keys(ALLOWED).filter((f) => !found.includes(f))).toEqual([]);
  });
});
