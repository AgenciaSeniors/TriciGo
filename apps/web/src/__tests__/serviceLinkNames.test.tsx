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
