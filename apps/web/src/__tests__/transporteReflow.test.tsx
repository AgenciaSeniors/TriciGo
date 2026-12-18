import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import TransporteHubPage from '../app/transporte/page';
import { getAllProvinces } from '../lib/coverage';

function renderHub() {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(<TransporteHubPage />);
  return container.querySelector('main')!;
}

it('bounds the coverage heading and gutters on narrow screens while keeping a scalable text floor', () => {
  const page = renderHub();
  const heading = page.querySelector('h1')!;
  expect(heading.textContent).toContain('Transporte en Cuba');
  // jsdom does not perform layout. Real font measurements are in docs/qa/tg17/province-index.
  expect(heading.getAttribute('style')).toContain('font-size:clamp(1.5rem, 15vw, 2.25rem)');
  expect(page.getAttribute('style')).toContain('padding:3rem min(5vw, 1.5rem)');
  expect(page.style.overflowWrap).toBe('anywhere');
  expect(page.style.overflowX).not.toBe('hidden');
});

it('lets cards grow with the reader’s font or use a single column without losing provinces', () => {
  const page = renderHub();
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
