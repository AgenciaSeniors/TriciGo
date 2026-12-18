// ============================================================
// The web's JSON-LD (lib/siteJsonLd.ts), TG-16.
//
// The blocks name one Organization by @id, every @id reference points at a
// block that exists, there is no LocalBusiness with the company's Romanian
// address (2026-12-05), the passenger app is declared for both stores, and a
// blog post's Article always has an image (Google does not show one
// without it as a rich result).
// ============================================================

import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { JsonLd } from '../components/JsonLd';
import {
  APP_STORE_CLIENT,
  ORGANIZATION_ID,
  PLAY_STORE_CLIENT,
  articleImages,
  articlePublisher,
  corporateServiceJsonLd,
  organizationJsonLd,
  siteJsonLd,
} from '../lib/siteJsonLd';

type Node = Record<string, unknown>;

/** Every `{ '@id': x }` object (a reference, with no other key than @type) inside `value`. */
function references(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => references(v, out));
  else if (value && typeof value === 'object') {
    const node = value as Node;
    const keys = Object.keys(node).filter((k) => k !== '@type');
    if (keys.length === 1 && keys[0] === '@id') out.push(node['@id'] as string);
    else Object.values(node).forEach((v) => references(v, out));
  }
  return out;
}

const declared = [...siteJsonLd, corporateServiceJsonLd].map((b) => b['@id']);

describe('site JSON-LD', () => {
  it('every block has its own @id', () => {
    expect(new Set(declared).size).toBe(declared.length);
    for (const id of declared) expect(id).toMatch(/^https:\/\/tricigo\.com\/.*#[a-z-]+$/);
  });

  it('every @id reference points at a declared block', () => {
    const refs = references([...siteJsonLd, corporateServiceJsonLd]);
    expect(refs.length).toBeGreaterThanOrEqual(4);
    for (const ref of refs) expect(declared).toContain(ref);
    expect(refs.every((r) => r === ORGANIZATION_ID)).toBe(true);
  });

  it('has no LocalBusiness; the Organization keeps the legal address and serves Cuba', () => {
    const types = (siteJsonLd as Node[]).map((b) => b['@type']);
    expect(types).not.toContain('LocalBusiness');
    expect(types).toEqual(['Organization', 'WebSite', 'MobileApplication', 'MobileApplication']);
    expect(organizationJsonLd.address).toMatchObject({ addressCountry: 'RO' });
    expect(organizationJsonLd.areaServed).toEqual({ '@type': 'Country', name: 'Cuba' });
  });

  it('declares the passenger app in both stores', () => {
    const apps = (siteJsonLd as Node[]).filter((b) => b['@type'] === 'MobileApplication');
    expect(apps.map((a) => [a.operatingSystem, a.url])).toEqual([
      ['ANDROID', PLAY_STORE_CLIENT],
      ['IOS', APP_STORE_CLIENT],
    ]);
    expect(organizationJsonLd.sameAs).toEqual(expect.arrayContaining([PLAY_STORE_CLIENT, APP_STORE_CLIENT]));
  });

  // TG-135 (D60, D61): the Instagram account tricigo_app does not exist and the
  // Facebook page is abandoned, so neither is declared as an official profile.
  it('declares no Instagram or Facebook profile', () => {
    expect(organizationJsonLd.sameAs.filter((url) => /instagram\.com|facebook\.com/i.test(url))).toEqual([]);
  });

  it('an Article has an image with or without a cover', () => {
    expect(articleImages({ slug: 'x', cover_image_url: 'https://cdn.example/cover.jpg' })).toEqual([
      'https://cdn.example/cover.jpg',
    ]);
    expect(articleImages({ slug: 'como-pedir', cover_image_url: null })).toEqual([
      'https://tricigo.com/blog/como-pedir/opengraph-image',
    ]);
    expect(articlePublisher['@id']).toBe(ORGANIZATION_ID);
    expect(articlePublisher.logo.url).toMatch(/^https:\/\/tricigo\.com\//);
  });

  it('each block renders as one JSON-LD script that parses back', () => {
    for (const block of [...siteJsonLd, corporateServiceJsonLd]) {
      const html = renderToString(<JsonLd data={block} />);
      const json = html.replace(/^<script type="application\/ld\+json">/, '').replace(/<\/script>$/, '');
      expect(JSON.parse(json)).toEqual(block);
    }
  });
});
