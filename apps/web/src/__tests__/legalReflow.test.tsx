import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

it('leaves space for the wrapping sticky header and focus outline on each index link', () => {
  const page = renderPage(<RefundsPage />);
  const links = page.querySelectorAll<HTMLAnchorElement>('nav a[href^="#"]');
  expect(links.length).toBeGreaterThan(2);
  links.forEach(link => {
    expect(link.getAttribute('style')).toContain('scroll-margin-block:min(6rem, 35vh) 6px');
    expect(page.querySelector<HTMLElement>(link.hash)!.style.scrollMarginTop).toBe('5rem');
  });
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

it('fits HTML figures and preformatted references without changing the document', () => {
  const line = 'Referencia        ' + 'A'.repeat(75);
  const body = `<figure><img src="/figure.png" width="1200" height="675" alt="Figura"></figure><pre>${line}</pre>`;
  const page = renderPage(<CmsLegalPage title="Privacidad" body={body} tocLabel="Índice" />);
  const image = page.querySelector('img')!;
  const pre = page.querySelector('pre')!;
  expect(pre.textContent).toBe(line);
  expect(image.alt).toBe('Figura');
  const css = document.createElement('style');
  const outside = document.createElement('img');
  document.body.append(page, outside);
  try {
    // Measure the server markup against the stylesheet. jsdom has no layout engine.
    expect(page.querySelector('.legal-document')).toBeTruthy();
    css.textContent = readFileSync(join(__dirname, '../components/legal-document.css'), 'utf8');
    document.head.append(css);
    expect(getComputedStyle(image).maxWidth).toBe('100%');
    expect(getComputedStyle(image).height).toBe('auto');
    expect(getComputedStyle(pre).whiteSpace).toBe('pre-wrap');
    expect(getComputedStyle(outside).maxWidth).not.toBe('100%');
  } finally {
    css.remove();
    outside.remove();
    page.remove();
  }
});
