import { expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { AdminBreadcrumb } from '@/components/ui/AdminBreadcrumb';

vi.mock('next/link', () => ({ default: 'a' }));

it('lets large labels flow as text while preserving the keyboard route back', async () => {
  const { container } = await renderScreen(() => (
    <AdminBreadcrumb
      items={[
        { label: 'Revisión de cancelaciones', href: '/cancellations' },
        { label: 'Detalle del caso' },
      ]}
    />
  ));
  const nav = container.querySelector('nav')!;
  // jsdom has no line boxes. TG-407 also checks the actual widths in Chromium.
  expect(nav.classList.contains('flex')).toBe(false);
  expect(nav.textContent).toBe('Revisión de cancelaciones / Detalle del caso');
  const link = nav.querySelector('a')!;
  expect(link.getAttribute('href')).toBe('/cancellations');
  link.focus();
  expect(document.activeElement).toBe(link);
});

it('can wrap an unbroken last label without dropping it or changing the previous links', async () => {
  const current = 'Example'.repeat(8);
  const { container } = await renderScreen(() => (
    <AdminBreadcrumb
      items={[
        { label: 'One', href: '/one' },
        { label: 'Two', href: '/two' },
        { label: current },
      ]}
    />
  ));
  const nav = container.querySelector('nav')!;
  expect(nav.classList.contains('[overflow-wrap:anywhere]')).toBe(true);
  expect(nav.textContent).toBe(`One / Two / ${current}`);
  expect(Array.from(nav.querySelectorAll('a'), (a) => a.getAttribute('href'))).toEqual(['/one', '/two']);
  expect(nav.lastElementChild?.tagName).toBe('SPAN');
});
