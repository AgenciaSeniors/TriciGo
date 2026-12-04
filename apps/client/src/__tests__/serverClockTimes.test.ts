// ============================================================
// R9-04 guard: a time the rider app computes from a server timestamp, or shows
// as "Llegas ~…", uses the server's clock (serverNowMs), never the phone's.
//
// The screens that do it are too large to render in a test, so this reads the
// source: every formatArrivalTime call passes `new Date(serverNowMs())`, and the
// two comparisons with server timestamps found in R9-04 (the offer round's
// earliest_expires_at and the scheduled rides' scheduled_at) use serverNowMs.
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

const files = [...sourceFiles(join(APP_ROOT, 'app')), ...sourceFiles(join(APP_ROOT, 'src'))];

describe('rider app times use the server clock (R9-04)', () => {
  it('every formatArrivalTime call passes the server time', () => {
    const offenders: string[] = [];
    let calls = 0;
    for (const file of files) {
      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!line.includes('formatArrivalTime(') || /\bimport\b/.test(line)) return;
        calls += 1;
        if (!line.includes('new Date(serverNowMs())')) offenders.push(`${relative(APP_ROOT, file)}:${i + 1}`);
      });
    }
    expect(calls).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });

  it('the offer round countdown compares earliest_expires_at with the server clock', () => {
    const src = readFileSync(join(APP_ROOT, 'app', '(tabs)', 'index.tsx'), 'utf8');
    const start = src.indexOf('new Date(offerStats.earliest_expires_at).getTime()');
    expect(start).toBeGreaterThan(-1);
    const block = src.slice(start, start + 400);
    expect(block).toContain('expiresMs - serverNowMs()');
    expect(block).not.toContain('Date.now()');
  });

  it('the scheduled rides filter compares scheduled_at with the server clock', () => {
    const src = readFileSync(join(APP_ROOT, 'app', '(tabs)', 'rides.tsx'), 'utf8');
    const at = src.indexOf('new Date(r.scheduled_at) > now');
    expect(at).toBeGreaterThan(-1);
    const before = src.slice(Math.max(0, at - 400), at);
    expect(before).toContain('const now = new Date(serverNowMs());');
  });
});
