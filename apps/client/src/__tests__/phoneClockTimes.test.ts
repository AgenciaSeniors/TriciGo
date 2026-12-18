// ============================================================
// R9-04 guard: the rider app shows its times on the phone's own clock.
//
// #1319 had app/_layout.tsx install the server's clock (installServerClock) for
// formatArrivalTime and the "hace 5 min" / "Hoy" helpers of @tricigo/utils. That
// clock is the phone's plus an offset guessed from the Date header of each answer,
// and the guess went wrong: after a late answer, a sleep or a change of the hour it
// moved the times until the next quick answer. Decided on 2026-12-10: the rider's
// screens read the phone's clock again. The layout is too large to render in a
// test, so this reads the source: nothing in the app installs a clock of its own,
// and no formatArrivalTime call brings its own "now". What each screen shows is in
// rideActive.screen and searching.screen.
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

const appSources = () => [...sourceFiles(join(APP_ROOT, 'app')), ...sourceFiles(join(APP_ROOT, 'src'))];

describe('rider app times use the phone clock (R9-04)', () => {
  it('nothing in the app installs a clock of its own for the date helpers', () => {
    const offenders: string[] = [];
    for (const file of appSources()) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/\b(installServerClock|setClockSource)\s*\(/.test(line)) offenders.push(`${relative(APP_ROOT, file)}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('no formatArrivalTime call brings its own "now"', () => {
    const offenders: string[] = [];
    let calls = 0;
    for (const file of appSources()) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (!line.includes('formatArrivalTime(') || /\bimport\b/.test(line)) return;
        calls += 1;
        if (/new Date\(|Date\.now\(|serverNowMs\(/.test(line)) offenders.push(`${relative(APP_ROOT, file)}:${i + 1}`);
      });
    }
    expect(calls).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});
