// ============================================================
// Canonical URLs of the web, TG-16 (gap 1).
//
// The root layout used to declare https://tricigo.com as the canonical and as
// og:url of every page. Next copies the root's alternates and openGraph into
// any page that does not set its own, so /terms, /support, /book, /recargar
// and the code links all told Google they were duplicates of the home page.
//
// Now the root sets neither. A page that wants a canonical declares its own
// URL; a page without one simply has none, which lets Google use the URL it
// fetched.
// ============================================================

import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Metadata } from 'next';
import nextConfig from '../../next.config';
import { siteMetadata } from '../lib/siteMetadata';
import { metadata as termsMetadata } from '../app/terms/layout';
import { metadata as supportMetadata } from '../app/support/layout';

const require = createRequire(import.meta.url);
const { shouldServeStreamingMetadata } = require('next/dist/server/lib/streaming-metadata.js') as {
  shouldServeStreamingMetadata: (userAgent: string, htmlLimitedBots?: string) => boolean;
};

const SITE = 'https://tricigo.com';

// jsdom gives import.meta.url a non-file scheme, so resolve from the test's folder.
const APP = [resolve(__dirname, '../app'), resolve(process.cwd(), 'src/app'), resolve(process.cwd(), 'apps/web/src/app')].find((p) =>
  existsSync(join(p, 'terms/layout.tsx')),
)!;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /^(page|layout)\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The URL path a page or layout file serves, without route groups. */
function routeOf(file: string): string {
  const dir = relative(APP, dirname(file));
  const parts = dir === '' ? [] : dir.split(sep).filter((p) => !/^\(.*\)$/.test(p));
  return parts.length === 0 ? '' : `/${parts.join('/')}`;
}

function openGraphUrl(meta: Metadata): unknown {
  return (meta.openGraph as { url?: unknown } | undefined)?.url;
}

describe('canonical URLs', () => {
  it('the root layout does not hand the home URL to every page', () => {
    expect(siteMetadata.alternates?.canonical).toBeUndefined();
    expect(openGraphUrl(siteMetadata)).toBeUndefined();
  });

  it('the root layout keeps the defaults the pages inherit', () => {
    expect(String(siteMetadata.metadataBase)).toBe(`${SITE}/`);
    expect(siteMetadata.openGraph).toMatchObject({ type: 'website', locale: 'es', siteName: 'TriciGo' });
  });

  it('terms and support declare their own URL', () => {
    expect(termsMetadata.alternates?.canonical).toBe(`${SITE}/terms`);
    expect(supportMetadata.alternates?.canonical).toBe(`${SITE}/support`);
  });

  // Google only takes a canonical from the <head>. Next streams the metadata of a
  // page it renders per request, such as a blog post, into the <body>.
  it.each([
    ['Googlebot', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'],
    ['a browser', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'],
  ])('the canonical is in the <head> for %s', (_name, userAgent) => {
    expect(shouldServeStreamingMetadata(userAgent, nextConfig.htmlLimitedBots?.source)).toBe(false);
  });

  it('every literal canonical is the URL of the page that declares it', () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const file of files(APP)) {
      const src = readFileSync(file, 'utf8');
      for (const match of src.matchAll(/canonical: (['"])(https:\/\/tricigo\.com[^'"]*)\1/g)) {
        checked += 1;
        if (match[2] !== `${SITE}${routeOf(file)}`) wrong.push(`${relative(APP, file)}: ${match[2]}`);
      }
    }
    expect(wrong).toEqual([]);
    // A rule that matches nothing would pass forever: the home, terms, support,
    // privacy, contact, the blog and the other legal pages write theirs as a literal.
    expect(checked).toBeGreaterThanOrEqual(10);
  });
});
