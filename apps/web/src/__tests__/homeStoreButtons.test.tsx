// The home page takes its three pairs of store links from one component (TG-14; from Codex's
// draft #1820).
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import HomeClient from '../app/HomeClient';
import { APP_STORE_CLIENT, APP_STORE_DRIVER, PLAY_STORE_CLIENT, PLAY_STORE_DRIVER } from '../lib/storeLinks';

const passenger = [PLAY_STORE_CLIENT, APP_STORE_CLIENT];
const driver = [PLAY_STORE_DRIVER, APP_STORE_DRIVER];

it('sends only the driver card to the driver app, and gives the three pairs the same look', () => {
  const home = document.createElement('main');
  home.innerHTML = renderToStaticMarkup(<HomeClient />);
  const links = Array.from(
    home.querySelectorAll<HTMLAnchorElement>('a[href*="play.google.com"], a[href*="apps.apple.com"]'),
  );
  expect(links.map((link) => link.href)).toEqual([...passenger, ...passenger, ...driver]);
  for (const [index, link] of links.entries()) {
    const store = index % 2 === 0 ? 'Google Play' : 'App Store';
    expect(link.textContent?.trim()).toBe(store);
    expect(link.target).toBe('_blank');
    expect(link.rel).toBe('noopener noreferrer');
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    if (index < 2) expect(link.className).toBe('btn-store');
    else expect(link.closest('article')?.querySelectorAll('a')).toHaveLength(2);
    if (driver.includes(link.href)) {
      expect(link.getAttribute('aria-label')).toBe(`Descarga TriciGo Conductor en ${store}`);
    } else if (index >= 2) {
      expect(link.getAttribute('aria-label')).toBe(`Descarga TriciGo en ${store}`);
    } else {
      expect(link.hasAttribute('aria-label')).toBe(false);
    }
  }
});
