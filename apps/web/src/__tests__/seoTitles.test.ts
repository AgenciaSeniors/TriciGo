// ============================================================
// Page titles of the web, TG-16.
//
// The root layout's title template already adds " | TriciGo". A page whose
// own title also says TriciGo showed it twice ("Blog — TriciGo | TriciGo").
// A page that needs the brand in its wording uses { absolute: '…' }.
//
// The pages are too heavy to import in a test (they pull in client
// components), so this reads their source: the top-level `title:` of a
// `metadata` object or of what generateMetadata returns, two spaces in.
// ============================================================

import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// jsdom gives import.meta.url a non-file scheme, so resolve from the test's folder.
const APP = [resolve(__dirname, '../app'), resolve(process.cwd(), 'src/app'), resolve(process.cwd(), 'apps/web/src/app')].find((p) =>
  existsSync(join(p, 'blog/layout.tsx')),
)!;

// Still with the brand, left for a change that goes through the review of its
// area (docs/review/areas.json puts these files in money and dispatch).
const PENDING = new Set(['refunds/page.tsx', 'track/share/[token]/layout.tsx']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /^(page|layout)\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('web page titles', () => {
  it('no page title repeats the brand the template adds', () => {
    const offenders: string[] = [];
    for (const file of files(APP)) {
      if (relative(APP, file) === 'layout.tsx') continue; // the template itself
      if (PENDING.has(relative(APP, file))) continue;
      const src = readFileSync(file, 'utf8');
      for (const match of src.matchAll(/\n {2}title: (['"`])([^'"`]*)\1/g)) {
        if (/TriciGo/i.test(match[2]!)) offenders.push(`${relative(APP, file)}: ${match[2]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('finds the titles it checks', () => {
    // A guard that matches nothing would pass forever.
    const blog = readFileSync(join(APP, 'blog/layout.tsx'), 'utf8');
    expect(blog).toMatch(/\n {2}title: 'Blog',/);
  });
});
