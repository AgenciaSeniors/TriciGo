import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import TransporteHubPage from '../app/transporte/page';
import HomePage from '../app/page';
import { getAllCityParams, getCitiesForProvince } from '../lib/cities';
import { getAllProvinces } from '../lib/coverage';

// The hub reads prices on the server (TG-129); no test contacts a backend.
vi.mock('@/lib/public-fares-server', () => ({ getPublicFaresServer: async () => ({ ok: false, reason: 'empty' }) }));

async function renderHub() {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(await TransporteHubPage());
  return container.querySelector('main')!;
}

it('bounds the coverage heading and gutters on narrow screens while keeping a scalable text floor', async () => {
  const page = await renderHub();
  const heading = page.querySelector('h1')!;
  const map = page.querySelector('[data-region="la_habana"]')!;
  const note = page.querySelector('#donde-funciona')!;
  expect(note.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(page.querySelectorAll('[data-province]')).toHaveLength(getAllProvinces().length);
  expect(heading.textContent).toContain('Transporte en Cuba');
  // jsdom does not perform layout. Real font measurements are in docs/qa/tg17/province-index.
  expect(heading.getAttribute('style')).toContain('font-size:clamp(1.5rem, 15vw, 2.25rem)');
  expect(page.getAttribute('style')).toContain('padding:3rem min(5vw, 1.5rem)');
  expect(page.style.overflowWrap).toBe('anywhere');
  expect(page.style.overflowX).not.toBe('hidden');
});

// The header is sticky: going back with Shift+Tab left "Google Play" under it. Measured in
// Chrome with 32 px text at 320 px; jsdom only checks that the rule reaches the links.
it('leaves room for the sticky header when the focus goes back to a link', async () => {
  const page = await renderHub();
  const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');
  expect(css).toMatch(/\.transport-hub a \{\s*scroll-margin-block: min\(6rem, 35vh\) 6px;\s*\}/);
  expect(page.classList.contains('transport-hub')).toBe(true);
});

it('the store buttons start where the paragraph above them starts', async () => {
  const buttons = (await renderHub()).querySelector('a[aria-label="TriciGo · Google Play"]')!.parentElement!;
  expect(buttons.style.justifyContent).toBe('flex-start');
});

it('links each province and the special municipality directly in the home HTML', () => {
  const home = document.createElement('div');
  home.innerHTML = renderToStaticMarkup(<HomePage />);
  const links = Array.from(home.querySelectorAll('a[href^="/transporte/"]'));
  expect(links.map((link) => link.getAttribute('href'))).toEqual(
    getAllProvinces().map(({ slug }) => `/transporte/${slug}`),
  );
  expect(links.map((link) => link.textContent)).toEqual(getAllProvinces().map(({ name }) => name));
  expect(home.querySelector('a[href="/transporte"]')).not.toBeNull();
});

it('lets cards grow with the reader’s font or use a single column without losing provinces', async () => {
  const page = await renderHub();
  const grid = page.querySelector('[data-provinces]')!;
  const links = Array.from(grid.querySelectorAll('h3 a'));
  const provinces = getAllProvinces();
  expect(links.map((link) => link.getAttribute('href'))).toEqual(
    provinces.map(({ slug }) => `/transporte/${slug}`),
  );
  provinces.forEach(({ name, municipios }, index) => {
    expect(links[index]!.textContent).toContain(name);
    expect(links[index]!.closest('li')?.querySelector('span')?.textContent).toMatch(
      new RegExp(`^${municipios.length} municipios?$`),
    );
  });
  expect(grid.getAttribute('style')).toContain('minmax(min(100%, 12.5rem), 1fr)');
});

it('links only published municipalities under the right province, with distinct labels', async () => {
  const grid = (await renderHub()).querySelector('[data-provinces]')!;
  const expected = getAllCityParams().map(({ provincia, ciudad }) => `/transporte/${provincia}/${ciudad}`);
  // The directory itself is a ul. Only its nested lists hold municipality links.
  const cities = Array.from(grid.querySelectorAll(':scope > li > ul a'));
  expect(cities.map((link) => link.getAttribute('href')).sort()).toEqual(expected.sort());
  for (const p of getAllProvinces()) {
    const card = grid.querySelector(`h3 a[href="/transporte/${p.slug}"]`)!.closest('li')!;
    const published = getCitiesForProvince(p.value);
    expect(card.querySelectorAll('ul')).toHaveLength(published.length ? 1 : 0);
    for (const c of published) {
      const link = card.querySelector(`ul a[href="/transporte/${p.slug}/${c.citySlug}"]`)!;
      expect(link.textContent).toContain(c.cityName);
      expect(link.textContent).not.toBe(p.name);
    }
  }
});
