import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import AirportHubPage, { metadata as hubMetadata } from '../app/transporte/aeropuerto-la-habana/page';
import AirportRoutePage, { generateMetadata } from '../app/transporte/aeropuerto-la-habana/[destino]/page';
import { AIRPORT, AIRPORT_ROUTES } from '../lib/airport-routes';

vi.mock('@/lib/blog-server', () => ({ getPublishedSlugsServer: async () => [] }));
// The pages read prices on the server (TG-129); no test contacts a backend. The prices are in airportFares.test.tsx.
vi.mock('@/lib/public-fares-server', () => ({ getPublicFaresServer: async () => ({ ok: false, reason: 'empty' }) }));

function renderPage(element: ReactElement) {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(element);
  return container.querySelector('main')!;
}

// jsdom checks the markup. Browser measurements are in docs/qa/tg17/airport.
function checkReflow(page: HTMLElement, titleLimit: string, actions: number) {
  const route = page.querySelector('[data-route="airport"]');
  if (route) {
    expect(route.getAttribute('aria-hidden')).toBe('true');
    expect(route.querySelector('image')?.getAttribute('href')).toContain('/markers/auto@3x.png');
  } else {
    expect(page.querySelector('[data-story="terminal"] img[alt=""]')).toBeTruthy();
  }
  const crumbs = page.querySelector('nav')!;
  // Each step is an item of its own, so a long path wraps between them. The last one is this page.
  expect(crumbs.querySelectorAll('li')).toHaveLength(crumbs.querySelectorAll('a').length + 1);
  expect(crumbs.querySelector('li:last-child > [aria-current="page"]')).not.toBeNull();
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
  expect([...page.querySelectorAll('nav a')].at(-1)?.getAttribute('href')).toBe(AIRPORT.hubPath);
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

function checkEstimate(page: HTMLElement) {
  const beforeBooking = document.createRange();
  beforeBooking.setStart(page, 0);
  beforeBooking.setEndBefore(page.querySelector('a[href="/book"]')!);
  const summary = beforeBooking.toString();
  expect(summary).toMatch(/estimado en CUP/);
  expect(summary).toContain('un conductor acepte');
  expect(summary).toContain('cada minuto completo');
  expect(summary).toContain('hasta un máximo');
  expect(page.textContent).not.toMatch(/lo que ves es lo que pagas|un conductor verificado te recoge|sin sorpresas|ves el precio de antemano|evitas el sobrecobro/i);
}

it('explains availability and waiting before the airport booking link', async () => {
  checkEstimate(renderPage(await AirportHubPage()));
});

it.each(AIRPORT_ROUTES)('does not promise a fixed total or pickup for $slug', async ({ slug, metaDescription }) => {
  expect(metaDescription).toContain('estimado en CUP');
  checkEstimate(renderPage(await AirportRoutePage({ params: Promise.resolve({ destino: slug }) })));
});

it('describes the published airport routes consistently in search and sharing', () => {
  expect(hubMetadata.title).not.toMatch(/precios|tarifas/i);
  expect(hubMetadata.title).toMatch(/rutas y distancias/i);
  expect(hubMetadata.openGraph?.title).toBe(hubMetadata.title);
  expect(hubMetadata.twitter?.title).toBe(hubMetadata.title);
  expect(hubMetadata.alternates?.canonical).toBe('https://tricigo.com' + AIRPORT.hubPath);
});

it('gives concrete pickup steps before booking even without published guides', async () => {
  const page = renderPage(await AirportHubPage());
  const section = page.querySelector('section[aria-labelledby="airport-pickup"]');
  expect(section?.querySelector('h2')?.id).toBe('airport-pickup');
  const steps = Array.from(section!.querySelectorAll('ol li'), item => item.textContent);
  expect(steps).toEqual([expect.stringMatching(/terminal/i), expect.stringMatching(/punto de recogida/i),
    expect.stringMatching(/matrícula/i)]);
  expect(section!.compareDocumentPosition(page.querySelector('a[href="/book"]')!))
    .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});


it.each(AIRPORT_ROUTES)('shares the actual destination and how to check an estimate for $slug', async route => {
  const metadata = await generateMetadata({ params: Promise.resolve({ destino: route.slug }) });
  expect(metadata.description).toContain(route.destino);
  expect(metadata.description).not.toMatch(/precio orientativo|tarifa fija/i);
  expect(metadata.description).toMatch(/estimado en CUP/i);
  expect(metadata.openGraph?.description).toBe(metadata.description);
  expect(metadata.twitter?.description).toBe(metadata.description);
  expect(metadata.alternates?.canonical).toBe(`https://tricigo.com${AIRPORT.hubPath}/${route.slug}`);
});

it.each(AIRPORT_ROUTES)('makes no live inventory promise for the static $slug route', async route => {
  const main = renderPage(await AirportRoutePage({ params: Promise.resolve({ destino: route.slug }) }));
  const entities = Array.from(main.querySelectorAll('script[type="application/ld+json"]'),
    script => JSON.parse(script.textContent!));
  const service = entities.find(item => item['@type'] === 'Service');
  expect(service?.name).toContain(route.destino);
  expect(service?.offers).toMatchObject({ '@type': 'Offer', priceCurrency: 'CUP' });
  expect(service.offers).not.toHaveProperty('availability');
  expect(service.offers).not.toHaveProperty('price');
});

it.each(AIRPORT_ROUTES)('does not compare $slug with an unpriced ride or attribute fares to supply', async route => {
  const main = renderPage(await AirportRoutePage({ params: Promise.resolve({ destino: route.slug }) }));
  expect(main.textContent).not.toMatch(/cuesta más que|rango orientativo|hora y (?:la )?disponibilidad/i);
  expect(main.textContent).toContain('estimado en CUP');
});
