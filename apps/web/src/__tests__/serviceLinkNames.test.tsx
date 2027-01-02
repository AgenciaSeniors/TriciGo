import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ServiceLanding } from '../components/ServiceLanding';
import { getAllServiceSlugs, getOtherServices } from '../lib/services';

vi.mock('@/lib/blog-server', () => ({ getPublishedSlugsServer: async () => [] }));
vi.mock('@/lib/public-fares-server', () => ({ getPublicFaresServer: async () => ({ ok: false, reason: 'empty' }) }));

it.each(getAllServiceSlugs())('names each related service once on /%s', async slug => {
  const page = document.createElement('div');
  page.innerHTML = renderToStaticMarkup(await ServiceLanding({ slug }));
  for (const other of getOtherServices(slug)) {
    const link = page.querySelector(`a[href="/${other.slug}"]`);
    expect(link?.textContent?.trim()).toBe(other.label);
    // The adjacent text already names the destination for screen readers.
    expect(link?.querySelector('img')?.getAttribute('alt')).toBe('');
  }
});

it.each([
  ['triciclo', 'triciclo_basico', 'Pedir un viaje'],
  ['moto', 'moto_standard', 'Pedir un viaje'],
  ['auto', 'auto_standard', 'Pedir un viaje'],
  ['mensajeria', 'mensajeria', 'Enviar un paquete'],
] as const)('keeps the service from /%s in the booking link even without prices', async (slug, service, label) => {
  const page = document.createElement('div');
  page.innerHTML = renderToStaticMarkup(await ServiceLanding({ slug }));
  const scene = page.querySelector('[data-story]')!;
  expect(scene.getAttribute('data-story')).toBe(slug === 'mensajeria' ? 'entrega' : slug);
  expect(scene.querySelector('img[alt=""]')).toBeTruthy();
  const links = page.querySelectorAll('a[href^="/book"]');
  expect(links).toHaveLength(1);
  expect(links[0]?.textContent).toBe(label);
  expect(links[0]?.getAttribute('href')).toBe(`/book?service=${service}`);
});
