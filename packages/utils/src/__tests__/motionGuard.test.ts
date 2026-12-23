// ============================================================
// Everything the apps move goes through Motion (TG-457), so "reduce motion" and
// weak phones reach it. A direct Animated.timing, spring, stagger or loop moves
// anyway: 40 of them did when the levels were added.
//
// What informs keeps Animated, with its reason here.
// ============================================================

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
const DIRECT = /\bAnimated\.(?:timing|spring|stagger|loop|decay)\(/g;

/** File, how many direct calls it may have, and why. */
const INFORMS: Record<string, [calls: number, reason: string]> = {
  'apps/client/app/(tabs)/index.tsx': [3, 'the bar of a search that goes on: still, it reads as a search that ended'],
  'apps/client/src/components/SafetySheet.tsx': [1, 'how long the SOS button has been held'],
  'apps/driver/src/components/IncomingRideCard.tsx': [1, 'the time left to answer an offer'],
};
/** The motion base itself: these ask for the level on their own. */
const BASE = 'packages/ui/src/motion/';

function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) ? [relative(ROOT, join(ROOT, path)).replaceAll('\\', '/')] : [];
  });
}

/** Direct calls outside comments. */
export function directCalls(code: string): number {
  return (code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').match(DIRECT) ?? []).length;
}

describe('motion guard', () => {
  it('sees a direct call, not one in a comment nor Motion', () => {
    expect(directCalls('Animated.timing(a, {}).start();\nAnimated.spring(b, {});')).toBe(2);
    expect(directCalls('// Animated.timing(a)\n/* Animated.loop(b) */\nMotion.timing(a, {});\n<Animated.View />')).toBe(0);
  });

  it('no component moves without asking for the level', () => {
    const found = ROOTS.flatMap(sources)
      .filter((file) => !file.startsWith(BASE))
      .map((file) => [file, directCalls(readFileSync(join(ROOT, file), 'utf8'))] as const)
      .filter(([, calls]) => calls > 0);
    const expected = Object.entries(INFORMS).map(([file, [calls]]) => [file, calls]);
    // Use Motion from @tricigo/ui/motion. If it informs, add it to INFORMS with its reason.
    expect(Object.fromEntries(found)).toEqual(Object.fromEntries(expected));
  });
});
