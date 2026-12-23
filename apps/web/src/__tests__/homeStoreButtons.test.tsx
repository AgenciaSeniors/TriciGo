// The home page takes its four pairs of store links from one component (TG-14; from Codex's
// draft #1820).
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import HomeClient from '../app/HomeClient';
import { APP_STORE_CLIENT, APP_STORE_DRIVER, PLAY_STORE_CLIENT, PLAY_STORE_DRIVER } from '../lib/storeLinks';

const passenger = [PLAY_STORE_CLIENT, APP_STORE_CLIENT];
const driver = [PLAY_STORE_DRIVER, APP_STORE_DRIVER];

it('sends only the driver card to the driver app, and keeps the look of the four pairs', () => {
  const home = document.createElement('main');
  home.innerHTML = renderToStaticMarkup(<HomeClient />);
  const links = Array.from(home.querySelectorAll<HTMLAnchorElement>('a[href*="play.google.com"], a[href*="apps.apple.com"]'));
  expect(links.map((link) => link.href)).toEqual([...passenger, ...passenger, ...driver, ...passenger]);
  for (const [index, link] of links.entries()) {
    const store = index % 2 === 0 ? 'Google Play' : 'App Store';
    expect(link.textContent?.trim()).toBe(store);
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener noreferrer');
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    if (driver.includes(link.href)) {
      expect(link.className).toBe('bento-btn bento-btn--white');
      expect(link.getAttribute('aria-label')).toBe(`Descarga TriciGo Conductor en ${store}`);
      expect(link.parentElement?.querySelector('a[href="/conductores"]')).not.toBeNull();
    } else {
      expect(link.className).toBe(index < 2 ? 'btn-store' : 'btn-store btn-store--white');
      expect(link.hasAttribute('aria-label')).toBe(false);
      expect(link.parentElement?.className).toBe(index < 4 ? 'hero__store-buttons' : 'download-cta__buttons');
    }
  }
});
