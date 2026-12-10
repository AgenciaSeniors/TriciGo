// ============================================================
// R9-04 guard: the rider app works out its times with the server's clock.
//
// app/_layout.tsx installs it once (installServerClock), and formatArrivalTime and
// the "hace 5 min" / "Hoy" helpers of @tricigo/utils read it from there. The layout is
// too large to render in a test, so this reads the source: the app installs the clock
// before anything renders, and no call hands formatArrivalTime a clock of its own.
// What each screen shows is in rideActive.screen and searching.screen.
// ============================================================

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_ROOT = join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe('rider app times use the server clock (R9-04)', () => {
  it('the root layout installs the server clock at module load', () => {
    const layout = readFileSync(join(APP_ROOT, 'app', '_layout.tsx'), 'utf8');
    expect(layout).toMatch(/^installServerClock\(\);$/m);
  });

  it('no formatArrivalTime call brings its own "now"', () => {
    const offenders: string[] = [];
    let calls = 0;
    for (const file of [...sourceFiles(join(APP_ROOT, 'app')), ...sourceFiles(join(APP_ROOT, 'src'))]) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (!line.includes('formatArrivalTime(') || /\bimport\b/.test(line)) return;
        calls += 1;
        if (/new Date\(|Date\.now\(/.test(line)) offenders.push(`${relative(APP_ROOT, file)}:${i + 1}`);
      });
    }
    expect(calls).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});
