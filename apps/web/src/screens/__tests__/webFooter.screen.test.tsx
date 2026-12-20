// ============================================================
// The web's footer, on every page (TG-135, footer part).
//
// - D60: the Instagram account tricigo_app does not exist. D61: the Facebook
//   page is abandoned. Neither is linked any more (nor declared in the JSON-LD,
//   see src/__tests__/siteJsonLd.test.tsx).
// - D50: the NETOPIA badge loaded from mny.ro, which got the IP of every
//   visitor of every page. The same two images are now served by the site.
// - V26: the footer is in Spanish: «Enlaces» instead of «Links», and the ANPC
//   dispute links no longer in Romanian (their legal names, ANPC, SAL and SOL,
//   stay).
// ============================================================

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

import { WebFooter } from '@/app/web-footer';

const PUBLIC_DIR = join(__dirname, '..', '..', '..', 'public');

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
});

async function render() {
  await renderScreen(WebFooter);
  await waitFor(() => {
    if (!document.querySelector('a[href="/recargar"]')) throw new Error('flag not loaded');
  });
}

function hrefs(): string[] {
  return Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href') ?? '');
}

describe('web footer', () => {
  it('distinguishes the inline store links from surrounding text without relying on color', async () => {
    const css = document.createElement('style');
    css.textContent = readFileSync(join(__dirname, '../../app/globals.css'), 'utf8');
    document.head.append(css);
    try {
      await render();
      const links = document.querySelectorAll('.footer-stores a');
      expect(links).toHaveLength(2);
      for (const link of links) {
        expect(getComputedStyle(link).textDecoration).toContain('underline');
      }
    } finally {
      css.remove();
    }
  });

  it('links no Instagram and no Facebook account', async () => {
    await render();
    expect(hrefs().filter((h) => /instagram\.com/i.test(h))).toEqual([]);
    expect(hrefs().filter((h) => /facebook\.com/i.test(h))).toEqual([]);
    // The support address stays.
    expect(hrefs()).toContain('mailto:soporte@tricigo.com');
  });

  it('serves the NETOPIA badge from the site, not from mny.ro', async () => {
    await render();
    const badges = Array.from(document.querySelectorAll<HTMLImageElement>('img[alt="NETOPIA Payments"]'));
    expect(badges).toHaveLength(2);
    for (const img of badges) {
      const src = img.getAttribute('src') ?? '';
      expect(src).toMatch(/^\/[^/]/);
      expect(existsSync(join(PUBLIC_DIR, src)), `${src} is not in apps/web/public`).toBe(true);
    }
    expect(document.body.innerHTML).not.toMatch(/mny\.ro/);
  });

  it('is in Spanish, keeping the legal names ANPC, SAL and SOL', async () => {
    await render();
    const text = screenText();
    expect(text).toContain(tr('footer.quick_links', { ns: 'web' }));
    expect(text).not.toMatch(/\bLinks\b/);
    expect(text).not.toMatch(/Soluționarea/);
    expect(text).toContain(tr('footer.anpc_sal', { ns: 'web' }));
    expect(text).toContain(tr('footer.sol', { ns: 'web' }));
    expect(tr('footer.anpc_sal', { ns: 'web' })).toMatch(/ANPC.*\(SAL\)/);
    expect(tr('footer.sol', { ns: 'web' })).toMatch(/\(SOL\)/);
    // D62: the SOL link stays until legal decides (see the PR's open questions).
    expect(hrefs()).toContain('https://ec.europa.eu/consumers/odr');
    expect(hrefs()).toContain('https://anpc.ro/ce-este-sal/');
  });

  it('lets the narrow layout hide just the decorative store separator (TG-314)', async () => {
    await render();
    const stores = document.querySelector('.footer-stores');
    const separator = stores?.querySelector('.footer-store-separator[aria-hidden="true"]');
    expect(separator?.textContent?.trim()).toBe('·');
    expect(separator?.previousElementSibling?.textContent).toBe('Google Play');
    expect(separator?.nextElementSibling?.textContent).toBe('App Store');
  });

  it('keeps both store links in one group in reading order', async () => {
    await render();
    const stores = document.querySelector('.footer-stores');
    expect(stores).not.toBeNull();
    expect(Array.from(stores!.querySelectorAll('a')).map((a) => a.textContent)).toEqual(['Google Play', 'App Store']);
  });
});
