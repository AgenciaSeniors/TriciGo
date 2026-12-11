// ============================================================
// A page that calls notFound() answers 404, TG-16.
//
// Next sends the status with the first byte of the response. Inside a
// <Suspense> boundary a page streams: the 200 has already gone out when it
// calls notFound(), and Google gets a "soft 404". The root layout wrapped
// every page in one, so https://tricigo.com/blog/no-existe answered 200.
//
// The boundary now sits only around what reads useSearchParams(), and
// `next build` fails when one of those is left without it. This guards the
// other direction: nothing may put a boundary back above every page. A
// loading.tsx is one too: Next wraps its segment's pages in <Suspense>.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { i18n } from '@tricigo/i18n';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children),
}));

// jsdom gives import.meta.url a non-file scheme, so resolve from the test's folder.
const APP = [resolve(__dirname, '../app'), resolve(process.cwd(), 'src/app'), resolve(process.cwd(), 'apps/web/src/app')].find((p) =>
  existsSync(join(p, 'layout.tsx')),
)!;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

describe('not-found pages answer 404', () => {
  it('the root layout does not wrap the pages in <Suspense>', () => {
    const layout = readFileSync(join(APP, 'layout.tsx'), 'utf8');
    expect(layout).toContain('{children}');
    expect(layout).not.toMatch(/<Suspense\b/);
  });

  it('no loading.tsx wraps the pages of a segment in <Suspense>', () => {
    const loading = files(APP).filter((f) => /[/\\]loading\.tsx?$/.test(f)).map((f) => relative(APP, f));
    expect(loading).toEqual([]);
  });

  // Next's default not-found page is in English and titles the tab
  // "404: This page could not be found.". The site's own page is in the web's
  // language; its tab title is the server's, in Spanish.
  it('the site has its own not-found page, in the web language', async () => {
    const { metadata, default: NotFound } = await import('../app/not-found');
    expect(metadata.title).toBe('Página no encontrada');
    await renderScreen(NotFound);
    expect(screenText()).toContain('No encontramos esta página');
    await i18n.changeLanguage('en');
    await renderScreen(NotFound);
    expect(screenText()).toContain("We couldn't find this page");
  });

  it('the blog post page still calls notFound() for a slug that does not exist', () => {
    // The page this protects. If it stops calling notFound(), the guard above means nothing.
    const page = readFileSync(join(APP, 'blog/[slug]/page.tsx'), 'utf8');
    expect(page).toMatch(/\bnotFound\(\)/);
  });
});
