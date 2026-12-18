import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import AirportHubPage from '../app/transporte/aeropuerto-la-habana/page';
import AirportRoutePage from '../app/transporte/aeropuerto-la-habana/[destino]/page';
import { AIRPORT, AIRPORT_ROUTES } from '../lib/airport-routes';

vi.mock('@/lib/blog-server', () => ({ getPublishedSlugsServer: async () => [] }));

function renderPage(element: ReactElement) {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(element);
  return container.querySelector('main')!;
}

// jsdom checks the markup. Browser measurements are in docs/qa/tg17/airport.
function checkReflow(page: HTMLElement, titleLimit: string, actions: number) {
  const crumbs = page.querySelector('nav')!;
  expect(crumbs.querySelectorAll('wbr')).toHaveLength(crumbs.querySelectorAll('a').length);
  expect(page.style.overflowWrap).toBe('anywhere');
  expect(page.querySelector('h1')?.getAttribute('style')).toContain(
    `clamp(1.5rem, 15vw, ${titleLimit})`,
  );
  const links = page.querySelectorAll('a[href="/book"]');
  expect(links).toHaveLength(actions);
  for (const link of links) {
    expect(link.textContent).toBe('Pedir mi viaje');
    expect(link.getAttribute('style')).toContain('padding:0.85rem min(5vw, 1.75rem)');
  }
}

it('keeps every airport destination and lets the route grid shrink to the reading width', async () => {
  const page = renderPage(await AirportHubPage());
  const grid = page.querySelector('h2 + div')!;
  expect(Array.from(grid.querySelectorAll('a'), link => link.getAttribute('href'))).toEqual(
    AIRPORT_ROUTES.map(({ slug }) => `${AIRPORT.hubPath}/${slug}`),
  );
  for (const { slug, destino, distancia } of AIRPORT_ROUTES) {
    const link = grid.querySelector(`a[href="${AIRPORT.hubPath}/${slug}"]`)!;
    expect(link.firstChild?.textContent?.trim()).toBe(destino);
    expect(link.querySelector('span')?.textContent).toBe(distancia);
  }
  expect(grid.getAttribute('style')).toContain('minmax(min(100%, 13.75rem), 1fr)');
  checkReflow(page, '2.25rem', 1);
});

it.each(AIRPORT_ROUTES)('keeps both actions and a wrapping return path for $slug', async route => {
  const page = renderPage(await AirportRoutePage({ params: Promise.resolve({ destino: route.slug }) }));
  expect(page.querySelector('h1')?.textContent).toContain(route.destino);
  expect(page.querySelector('nav a:last-of-type')?.getAttribute('href')).toBe(AIRPORT.hubPath);
  checkReflow(page, '2rem', 2);
});

it.each(AIRPORT_ROUTES)('links $slug to every other airport destination exactly once', async route => {
  const page = renderPage(await AirportRoutePage({ params: Promise.resolve({ destino: route.slug }) }));
  const links = page.querySelectorAll(`a[href^="${AIRPORT.hubPath}/"]`);
  expect(Array.from(links, link => [link.textContent, link.getAttribute('href')])).toEqual(
    AIRPORT_ROUTES.filter(other => other.slug !== route.slug)
      .map(other => [other.destino, `${AIRPORT.hubPath}/${other.slug}`]),
  );
});

it('uses the same transport breadcrumb on the hub and every destination', async () => {
  const label = (page: HTMLElement) => page.querySelector('nav a[href="/transporte"]')?.textContent;
  const hub = label(renderPage(await AirportHubPage()));
  expect(hub).toBe('Transporte en Cuba');
  for (const { slug } of AIRPORT_ROUTES) {
    expect(label(renderPage(await AirportRoutePage({ params: Promise.resolve({ destino: slug }) })))).toBe(hub);
  }
});
