import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { captureException } from '@sentry/nextjs';
import GlobalError from '@/app/global-error';
import { THEME_STORAGE_KEY } from '@/lib/themeScript';
import { LANGUAGE_STORAGE_KEY } from '@/lib/webLanguage';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/font/local', () => ({ default: () => ({ className: 'local' }) }));

let root: Root | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

async function showError() {
  const doc = document.implementation.createHTMLDocument();
  const reset = vi.fn();
  const error = new Error('private diagnostic');
  root = createRoot(doc);
  await act(async () => root!.render(<GlobalError error={error} reset={reset} />));
  return { doc, reset, error };
}

it.each([
  ['es', 'Algo salió mal', 'Vuelve a intentarlo en unos instantes.', 'Intentar de nuevo'],
  ['en', 'Something went wrong', 'Try again in a moment.', 'Try again'],
  ['pt', 'Algo deu errado', 'Tente novamente em alguns instantes.', 'Tentar novamente'],
])('recovers in %s without a provider or a language download', async (language, title, message, action) => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  const { doc, reset, error } = await showError();
  expect(doc.documentElement.lang).toBe(language);
  expect(doc.title).toBe(title);
  expect(doc.querySelector('main h1')?.textContent).toBe(title);
  expect(doc.querySelector('[role="alert"]')?.textContent).toContain(message);
  expect(doc.body.textContent).not.toContain(error.message);
  expect(captureException).toHaveBeenCalledWith(error);
  const button = doc.querySelector('button')!;
  expect(button.textContent).toBe(action);
  expect(reset).not.toHaveBeenCalled();
  await act(async () => button.click());
  expect(reset).toHaveBeenCalledTimes(1);
});

it('keeps Spanish for invalid saved values without overwriting them', async () => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, 'constructor');
  const { doc } = await showError();
  expect(doc.documentElement.lang).toBe('es');
  expect(doc.querySelector('button')?.textContent).toBe('Intentar de nuevo');
  expect(localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('constructor');
});

it('still follows the system when storage is blocked', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const { doc } = await showError();
  expect(doc.documentElement.lang).toBe('es');
  expect(doc.documentElement.dataset.theme).toBe('dark');
  expect(doc.body.style.backgroundColor).toBe('rgb(13, 13, 26)');
});

it('honors saved light mode over a dark system without global CSS', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  localStorage.setItem(THEME_STORAGE_KEY, 'light');
  const { doc } = await showError();
  expect(doc.documentElement.dataset.theme).toBe('light');
  expect(doc.body.style.backgroundColor).toBe('rgb(255, 255, 255)');
});

it('renders a Spanish document on the server even with a different browser preference', () => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, 'pt');
  const html = renderToStaticMarkup(<GlobalError error={new Error('test')} reset={vi.fn()} />);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect(doc.documentElement.lang).toBe('es');
  expect(doc.querySelector('main h1')?.textContent).toBe('Algo salió mal');
});

// See docs/qa/tg17/global-error-reflow for measurements without the layout.
it('leaves room for the enlarged title and retry label without global CSS', () => {
  const html = renderToStaticMarkup(<GlobalError error={new Error('test')} reset={vi.fn()} />);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const main = doc.querySelector('main')!;
  expect(main.style.overflowWrap).toBe('anywhere');
  expect(main.style.paddingInline).toBe('min(5vw, 2rem)');
  expect(main.querySelector('h1')!.getAttribute('style')).toContain('font-size:clamp(');
  const button = main.querySelector('button')!;
  expect(button.getAttribute('style')).toContain('padding-inline:min(5vw, 2rem)');
  expect(button.getAttribute('style')).toContain('min-height:48px');
});
