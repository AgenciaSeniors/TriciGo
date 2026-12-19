import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import RefundsPage from '../app/refunds/page';
import { CmsLegalPage } from '../components/CmsLegalPage';

// jsdom checks the server markup. Browser measurements are in docs/qa/tg17/legal.
function renderPage(element: ReactElement) {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(element);
  return host.querySelector('main')!;
}

function expectWrapping(page: HTMLElement) {
  expect(page.style.overflowWrap).toBe('anywhere');
  expect(page.style.overflowX).not.toBe('hidden');
  expect(page.getAttribute('style')).toContain('padding:3rem min(5vw, 1.5rem)');
}

it('leaves room for long words in the refunds heading and section links', () => {
  const page = renderPage(<RefundsPage />);
  expect(page.querySelector('h1')!.textContent).toContain('Cancelaciones');
  const nav = page.querySelector('nav')!;
  const links = Array.from(nav.querySelectorAll('a'));
  expect(links.length).toBeGreaterThan(2);
  expect(links.map(a => a.hash)).toEqual(Array.from(page.querySelectorAll('section'), s => '#' + s.id));
  expectWrapping(page);
  expect(nav.getAttribute('style')).toContain('padding:1.25rem min(5vw, 1.5rem)');
});

const reference = 'referencia'.repeat(10);

it.each([
  ['plain text', '1. Condiciones\n' + reference],
  ['HTML', '<p><strong>' + reference + '</strong></p>'],
])('wraps an unbroken %s CMS reference without changing the text', (_, body) => {
  const page = renderPage(<CmsLegalPage title="Privacidad" body={body} tocLabel="Índice" />);
  expect(page.textContent).toContain(reference);
  expectWrapping(page);
});
