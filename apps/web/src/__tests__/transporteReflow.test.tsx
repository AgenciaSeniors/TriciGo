import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import TransporteHubPage from '../app/transporte/page';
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

it('lets cards grow with the reader’s font or use a single column without losing provinces', async () => {
  const page = await renderHub();
  const grid = page.querySelector('h2 + div')!;
  const links = Array.from(grid.querySelectorAll('a'));
  const provinces = getAllProvinces();
  expect(links.map((link) => link.getAttribute('href'))).toEqual(
    provinces.map(({ slug }) => `/transporte/${slug}`),
  );
  provinces.forEach(({ name, municipios }, index) => {
    expect(links[index]!.textContent).toContain(name);
    expect(links[index]!.querySelector('span')?.textContent).toMatch(
      new RegExp(`^${municipios.length} municipios?$`),
    );
  });
  expect(grid.getAttribute('style')).toContain('minmax(min(100%, 12.5rem), 1fr)');
});
