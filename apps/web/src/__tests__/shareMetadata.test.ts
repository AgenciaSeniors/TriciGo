import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pageShareMetadata, SITE_SHARE_IMAGE, siteMetadata } from '../lib/siteMetadata';

const SRC = join(__dirname, '..');

// TG-16, gap 5. A page's openGraph replaces the root layout's whole: siteName,
// type and locale were lost, an openGraph set in a page.tsx also lost the share
// image, and X showed the home page's title for every page (no page set twitter).
describe('pageShareMetadata', () => {
  const share = pageShareMetadata({
    title: 'Hazte conductor de TriciGo',
    description: 'Tú eliges cuándo manejar.',
    url: 'https://tricigo.com/conductores',
  });
  const og = share.openGraph as Record<string, unknown>;
  const tw = share.twitter as Record<string, unknown>;

  it('keeps the fields every share card needs', () => {
    expect(og).toMatchObject({
      type: 'website',
      locale: 'es',
      siteName: 'TriciGo',
      title: 'Hazte conductor de TriciGo',
      description: 'Tú eliges cuándo manejar.',
      url: 'https://tricigo.com/conductores',
    });
    expect(og.images).toEqual([SITE_SHARE_IMAGE]);
  });

  it('gives X the page title, not the home page one', () => {
    expect(tw).toEqual({
      card: 'summary_large_image',
      title: 'Hazte conductor de TriciGo',
      description: 'Tú eliges cuándo manejar.',
      images: [{ url: SITE_SHARE_IMAGE.url, alt: SITE_SHARE_IMAGE.alt }],
    });
  });

  it('leaves og:url out when the page gives none', () => {
    const noUrl = pageShareMetadata({ title: 'Soporte — TriciGo', description: 'Ayuda.' });
    expect(noUrl.openGraph).not.toHaveProperty('url');
  });

  it('uses the same site fields as the root layout', () => {
    expect(siteMetadata.openGraph).toMatchObject({ type: og.type, locale: og.locale, siteName: og.siteName });
  });
});

describe('SITE_SHARE_IMAGE', () => {
  it('describes the image app/opengraph-image.tsx draws', () => {
    const file = readFileSync(join(SRC, 'app', 'opengraph-image.tsx'), 'utf8');
    expect(file).toContain(`export const alt = '${SITE_SHARE_IMAGE.alt}';`);
    expect(file).toContain(
      `export const size = { width: ${SITE_SHARE_IMAGE.width}, height: ${SITE_SHARE_IMAGE.height} };`,
    );
    expect(file).toContain(`export const contentType = '${SITE_SHARE_IMAGE.type}';`);
    expect(SITE_SHARE_IMAGE.url).toBe('/opengraph-image');
  });
});

// Files that set openGraph by hand, and why.
const OWN_SHARE_CARD: Record<string, string> = {
  // An article, with its own image (blog/[slug]/opengraph-image.tsx).
  'app/blog/[slug]/page.tsx': 'article',
  // In a review area (money, dispatch): they change with a cross-reviewed PR.
  'app/refunds/page.tsx': 'review area',
  'app/track/share/[token]/layout.tsx': 'review area',
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('share cards in the site', () => {
  const files = [...sourceFiles(join(SRC, 'app')), ...sourceFiles(join(SRC, 'components'))].map((f) =>
    relative(SRC, f).split(sep).join('/'),
  );

  it('every page that sets its own share card goes through pageShareMetadata', () => {
    const byHand = files.filter((f) => /\bopenGraph\s*:/.test(readFileSync(join(SRC, f), 'utf8')));
    expect(byHand.sort()).toEqual(Object.keys(OWN_SHARE_CARD).sort());
  });

  it('checks the pages it should', () => {
    const using = files.filter((f) => readFileSync(join(SRC, f), 'utf8').includes('pageShareMetadata('));
    expect(using.length).toBeGreaterThanOrEqual(15);
  });
});
