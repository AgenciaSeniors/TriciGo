import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ServiceLanding } from '../components/ServiceLanding';
import { getAllServiceSlugs, getOtherServices, getService } from '../lib/services';

vi.mock('@/lib/blog-server', () => ({ getPublishedSlugsServer: async () => [] }));
vi.mock('@/lib/public-fares-server', () => ({ getPublicFaresServer: async () => ({ ok: false, reason: 'empty' }) }));

async function renderService(slug: string) {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(await ServiceLanding({ slug }));
  return container.querySelector('main')!;
}

// jsdom checks the layout rules. See docs/qa/tg17/services for the browser measurements.
it.each(getAllServiceSlugs())('lets the full /%s heading and long words fit narrow screens', async slug => {
  const page = await renderService(slug);
  const heading = page.querySelector('h1')!;
  expect(heading.textContent).toBe(getService(slug)!.content.h1);
  expect(page.style.overflowWrap).toBe('anywhere');
  expect(page.style.overflowX).not.toBe('hidden');
  expect(heading.getAttribute('style')).toContain('font-size:clamp(1.5rem, 15vw, 2.25rem)');
  expect(page.getAttribute('style')).toContain('padding:3rem min(5vw, 1.5rem)');
});

it.each(getAllServiceSlugs())('keeps every related service visible as the /%s grid reflows', async slug => {
  const page = await renderService(slug);
  const grid = page.querySelector('h2 + div[style*="display:grid"]')!;
  expect(Array.from(grid.querySelectorAll('a'), a => [a.getAttribute('href'), a.textContent])).toEqual(
    getOtherServices(slug).map(({ slug, label }) => ['/' + slug, label]),
  );
  expect(grid.getAttribute('style')).toContain('minmax(min(100%, 12rem), 1fr)');
});
