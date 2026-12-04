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
import { metadata as blogLayout } from '../app/blog/layout';
import { metadata as recargarLayout } from '../app/recargar/layout';
import { siteMetadata } from '../lib/siteMetadata';

// jsdom gives import.meta.url a non-file scheme, so resolve from the test's folder.
const APP = [resolve(__dirname, '../app'), resolve(process.cwd(), 'src/app'), resolve(process.cwd(), 'apps/web/src/app')].find((p) =>
  existsSync(join(p, 'blog/layout.tsx')),
)!;

// Still with the brand, left for a change that goes through the review of its
// area (docs/review/areas.json puts this file in dispatch).
const PENDING = new Set(['track/share/[token]/layout.tsx']);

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
    const contact = readFileSync(join(APP, 'contact/page.tsx'), 'utf8');
    expect(contact).toMatch(/\n {2}title: 'Contacto',/);
  });

  // TG-50. A layout whose title is a plain string ends the root template for
  // the pages below it: blog posts showed "TriciCoin: …" with no "| TriciGo".
  it('the blog layout passes the template on to its posts', () => {
    const root = siteMetadata.title as { template: string };
    expect(blogLayout.title).toEqual({ default: 'Blog', template: root.template });
  });

  // TG-50. /recargar is a client page with no metadata of its own, so its tab
  // and its Google result showed the home page's title.
  it('/recargar has its own title and canonical', () => {
    expect(recargarLayout.title).toBe('Recargar billetera');
    expect(recargarLayout.alternates?.canonical).toBe('https://tricigo.com/recargar');
  });
});
