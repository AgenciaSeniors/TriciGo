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
const DIRECT = /\bAnimated\.(?:timing|spring|delay|stagger|loop|decay)\(/g;

/** File, how many direct calls it may have, and why. */
const INFORMS: Record<string, [calls: number, reason: string]> = {
  'apps/client/app/(tabs)/index.tsx': [3, 'the bar of a search that goes on: still, it reads as a search that ended'],
  'apps/client/src/components/SafetySheet.tsx': [1, 'how long the SOS button has been held'],
  'apps/driver/src/components/IncomingRideCard.tsx': [1, 'the time left to answer an offer'],
  'packages/ui/src/motion/motionAnimated.ts': [4, 'Motion itself'],
  'packages/ui/src/motion/OpeningSplash.tsx': [3, 'asks for the level, and stops when it changes'],
};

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

/** A function that moves something and calls itself. */
export function repeatsItself(code: string): boolean {
  return [...code.matchAll(/^([ \t]*)const (\w+) = (?:useCallback\()?\([^)]*\) => \{\n([\s\S]*?)\n\1\}/gm)]
    .some(([, , name, body]) => /\bMotion\./.test(body!) && new RegExp(`\\b${name}\\(\\)`).test(body!));
}

describe('motion guard', () => {
  it('sees a direct call, not one in a comment nor Motion', () => {
    expect(directCalls('Animated.timing(a, {}).start();\nAnimated.spring(b, {});')).toBe(2);
    expect(directCalls('// Animated.timing(a)\n/* Animated.loop(b) */\nMotion.timing(a, {});\n<Animated.View />')).toBe(0);
  });

  it('no component moves without asking for the level', () => {
    const found = ROOTS.flatMap(sources)
      .map((file) => [file, directCalls(readFileSync(join(ROOT, file), 'utf8'))] as const)
      .filter(([, calls]) => calls > 0);
    const expected = Object.entries(INFORMS).map(([file, [calls]]) => [file, calls]);
    // Use Motion from @tricigo/ui/motion. If it informs, add it to INFORMS with its reason.
    expect(Object.fromEntries(found)).toEqual(Object.fromEntries(expected));
  });

  // At the basic level an animation ends as it starts: one that calls itself
  // when it ends never returns, and the app closes. The radar of a search did,
  // which only its own check of the level held back.
  it('nothing starts itself again when it ends: what repeats is a loop', () => {
    expect(repeatsItself('const beat = () => {\n  Motion.timing(a, {}).start(({ finished }) => { if (finished) beat(); });\n};')).toBe(true);
    expect(repeatsItself('const show = () => {\n  Motion.timing(a, {}).start(() => hide());\n};')).toBe(false);
    expect(ROOTS.flatMap(sources).filter((file) => repeatsItself(readFileSync(join(ROOT, file), 'utf8')))).toEqual([]);
  });
});

// The native splash fades for 400 ms by default when it hides, over the opening
// that is already moving: half of it was never seen.
describe('from the native splash to the opening', () => {
  it.each(['client', 'driver'])('%s: the native splash goes at once', (app) => {
    const layout = readFileSync(join(ROOT, `apps/${app}/app/_layout.tsx`), 'utf8');
    expect(layout).toContain('SplashScreen.setOptions({ duration: 0, fade: false });');
  });

  it('nothing at the start opens a window over the opening', () => {
    // These open by themselves. What a tap opens has no opening to cover.
    for (const app of ['client', 'driver']) {
      for (const sheet of ['NotificationPermissionSheet', 'UpdateAvailableSheet']) {
        const code = readFileSync(join(ROOT, `apps/${app}/src/components/${sheet}.tsx`), 'utf8');
        expect(code, `${app} ${sheet}`).toContain('if (!visible || openingCovers) return null;');
      }
      const layout = readFileSync(join(ROOT, `apps/${app}/app/_layout.tsx`), 'utf8');
      // ensureForegroundLocationPermission asks, once the opening has left.
      expect(layout, `${app} layout`).not.toContain('requestForegroundPermissionsAsync');
    }
    // The tour of the first time, also a Modal.
    expect(readFileSync(join(ROOT, 'apps/client/app/(tabs)/index.tsx'), 'utf8')).toContain("onboardingState === 'showing' && !openingCovers");
  });
});
