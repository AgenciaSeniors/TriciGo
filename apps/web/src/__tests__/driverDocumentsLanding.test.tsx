// ============================================================
// /app/driver/profile/documents, the link of the "documento rechazado" e-mail.
//
// The driver app opens the link itself when Android hands it over. Everywhere
// else it reached the web, which had no page there: a 404. The page now says
// where documents are uploaded and opens the app.
//
// The second block checks every tricigo.com link the e-mail templates build
// from WEB_ORIGIN: each one must have a page in the web.
// ============================================================

import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import DriverDocumentsLanding, { metadata } from '../app/app/driver/profile/documents/page';

// jsdom gives import.meta.url a non-file scheme, so resolve from the test's folder.
const REPO = [resolve(__dirname, '../../../..'), resolve(process.cwd(), '../..'), process.cwd()].find((p) =>
  existsSync(join(p, 'supabase/functions/_shared/email-templates')),
)!;
const APP = join(REPO, 'apps/web/src/app');
const TEMPLATES = join(REPO, 'supabase/functions/_shared/email-templates');

describe('the driver documents landing', () => {
  const html = renderToStaticMarkup(<DriverDocumentsLanding />);

  it('says the document is uploaded again from the app', () => {
    expect(html).toContain('<h1');
    expect(html).toContain('Vuelve a subir tu documento desde la app');
    expect(html).toContain('Re-subir documento');
  });

  it("opens the driver app's documents screen", () => {
    expect(html).toContain('href="tricigo-driver://profile/documents"');
    expect(html).toContain('Abrir en TriciGo Conductor');
  });

  it('links the driver app in both stores', () => {
    expect(html).toContain('href="https://play.google.com/store/apps/details?id=app.tricigo.driver"');
    expect(html).toContain('href="https://apps.apple.com/app/id6785157051"');
  });

  it('is not indexed and its title leaves the brand to the template', () => {
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.title).toBe('Volver a subir tu documento');
  });
});

describe('links of the e-mail templates', () => {
  function webLinks(): Array<{ file: string; path: string }> {
    return readdirSync(TEMPLATES)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .flatMap((name) => {
        const src = readFileSync(join(TEMPLATES, name), 'utf8');
        return [...src.matchAll(/\$\{WEB_ORIGIN\}(\/[^`"'\s)<${}]*)/g)].map((m) => ({ file: name, path: m[1]! }));
      })
      .map(({ file, path }) => ({ file, path: path.split(/[?#]/)[0]! }))
      // Files in public/ (the e-mail logo).
      .filter(({ path }) => !/\.[a-z0-9]+$/i.test(path));
  }

  it('finds the links it checks', () => {
    // A pattern that matches nothing would pass forever.
    expect(webLinks()).toContainEqual({ file: 'driver_document_rejected.ts', path: '/app/driver/profile/documents' });
  });

  it('every tricigo.com page an e-mail links to exists in the web', () => {
    const missing = webLinks().filter(
      ({ path }) => !['page.tsx', 'page.ts', 'route.ts'].some((f) => existsSync(join(APP, path, f))),
    );
    expect(missing).toEqual([]);
  });
});
