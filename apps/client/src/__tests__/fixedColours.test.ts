// ============================================================
// TG-7 guard — the colours written by hand can only go down.
//
// A screen takes its colours from @tricigo/theme, so the two themes and the next
// change of palette reach it. 650 were written by hand when this was added
// (2027-01-02), and fixedColours.json says how many each file had. Replacing them
// all at once would move screens nobody asked to move, so the list only keeps
// them from growing:
// - a file over its number, or a new file with one, fails: use a token;
// - a file under its number fails too, so the room it left is not used again:
//   write the new number in fixedColours.json, or take the file out at 0.
//
// Scanned: apps/client, apps/driver and packages/ui, without tests. The theme is
// where colours are written, so packages/theme is not. `rgb()` is not counted.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixedColours } from './fixedColours';

const REPO = join(__dirname, '..', '..', '..', '..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
const LIST = JSON.parse(readFileSync(join(__dirname, 'fixedColours.json'), 'utf8')) as Record<string, number>;

/**
 * #2238 moves the assistant's characters from the driver to packages/ui, and may be merged before or after this
 * list: until then both numbers are right. Delete this once it is in `master`, with the numbers it left.
 */
const MOVING_IN_2238: Record<string, number> = {
  'apps/client/src/components/assistant/AssistantEntry.tsx': 1,
  'apps/driver/src/components/assistant/CharacterStage.tsx': 0,
  'apps/driver/src/components/assistant/StreetPicker.tsx': 0,
  'apps/driver/src/components/assistant/parts.tsx': 0,
  'packages/ui/src/character/CharacterPicker.tsx': 2,
  'packages/ui/src/character/CharacterStage.tsx': 1,
  'packages/ui/src/character/colors.ts': 2,
};

function sources(dir: string): string[] {
  return readdirSync(join(REPO, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('the counter of fixed colours', () => {
  it.each<[string, string, number]>([
    ['a style', "const a = { color: '#FF4D00', backgroundColor: '#fff' };", 2],
    ['a class and an attribute', '<View className="bg-[#0a0a0f]"><Icon color="#FF4D0080" /></View>', 2],
    ['every piece of a template', 'const g = `linear-gradient(#111, ${x} 20%, #222222)`;', 2],
    ['a colour in a comment', "// was #0a0a0a\n/* and #ff6a00 */ const a = colors.brand.orange;", 0],
    ['a token, a text on screen and an anchor', "<Text style={{ color: tokens.ink.primary }} href=\"#faq-1\">#302 apto 4</Text>", 0],
  ])('%s', (_name, code, count) => {
    expect(fixedColours('x.tsx', code)).toBe(count);
  });
});

describe('the fixed colours of the apps', () => {
  const found = new Map(ROOTS.flatMap(sources).map((path) => [path, fixedColours(path, readFileSync(join(REPO, path), 'utf8'))]));

  it('are the ones in the list, or fewer once the list says so', () => {
    expect(found.size).toBeGreaterThan(500); // the scan found the files
    const wrong: string[] = [];
    for (const path of new Set([...found.keys(), ...Object.keys(LIST)])) {
      const [now, listed] = [found.get(path) ?? 0, LIST[path] ?? 0];
      if (now === listed || now === MOVING_IN_2238[path]) continue;
      wrong.push(now > listed
        ? `${path}: ${now} fixed colours, ${listed} allowed. Take the new one from @tricigo/theme.`
        : `${path}: ${now} fixed colours, the list says ${listed}. Write ${now} in fixedColours.json.`);
    }
    expect(wrong).toEqual([]);
  });
});
