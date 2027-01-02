import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import GlobalError from '@/app/global-error';

vi.mock('next/font/local', () => ({
  default: ({ src }: { src: string }) => ({ className: src.includes('latin-ext') ? 'extended' : 'local-latin' }),
}));

it('loads the bundled font even when the root layout has failed (TG-17)', () => {
  const html = renderToStaticMarkup(<GlobalError error={new Error('test')} reset={vi.fn()} />);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect(doc.body.classList.contains('local-latin')).toBe(true);
  expect(doc.querySelector('button')?.classList.contains('local-latin')).toBe(true);
});
