import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import UberCubaPage, { metadata } from '../app/uber-cuba/page';
import { APP_STORE_CLIENT, PLAY_STORE_CLIENT } from '../lib/storeLinks';
import { UBER_CUBA } from '../lib/uber-cuba-content';

vi.mock('@/lib/blog-server', () => ({ getPublishedSlugsServer: async () => [] }));

async function renderPage() {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(await UberCubaPage());
  return container.querySelector('main')!;
}

// jsdom verifies the styling contract. Chromium measurements are in docs/qa/tg17/uber-cuba.
it('lets the full heading and booking link wrap on narrow screens', async () => {
  const page = await renderPage();
  const heading = page.querySelector('h1')!;
  expect(heading.textContent).toBe(UBER_CUBA.h1);
  expect(page.querySelector('a[href="/book"]')).not.toBeNull();
  expect(page.style.overflowWrap).toBe('anywhere');
  expect(page.style.overflowX).not.toBe('hidden');
  expect(page.getAttribute('style')).toContain('padding:3rem min(5vw, 1.5rem)');
  expect(heading.getAttribute('style')).toContain('font-size:clamp(1.5rem, 15vw, 2.25rem)');
});

it('keeps room for the download text and both store links at enlarged sizes', async () => {
  const page = await renderPage();
  const card = page.querySelector('main > div:last-child')!;
  expect(Array.from(card.querySelectorAll('a'), link => link.getAttribute('href'))).toEqual([
    PLAY_STORE_CLIENT,
    APP_STORE_CLIENT,
  ]);
  expect(card.getAttribute('style')).toContain('padding:2rem min(5vw, 2rem)');
});

it('describes an estimate in search and social previews', () => {
  for (const preview of [metadata, metadata.openGraph, metadata.twitter]) {
    expect(preview?.description).toMatch(/estimado en CUP antes de confirmar/);
  }
});

it('explains what can change the estimate without promising a final price', async () => {
  const page = await renderPage();
  const copy = page.textContent!;
  expect(copy).not.toMatch(/cuánto vas a pagar|sin sorpresas al bajarte/i);
  expect(copy).toMatch(/hora del viaje/i);
  expect(copy).toMatch(/espera.*sin costo.*puede aumentar/i);
  const quotes = [...page.querySelectorAll('p')].map((p) => p.textContent!)
    .filter((text) => text.includes('en CUP antes de confirmar'));
  expect(quotes.length).toBeGreaterThan(1);
  for (const quote of quotes) expect(quote).toContain('estimado en CUP antes de confirmar');
});
