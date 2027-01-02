// ============================================================
// A saved language does not break hydration (TG-63).
//
// The server renders the web in Spanish. With English or Portuguese saved,
// I18nProvider used to switch the shared i18next instance as soon as the outer
// layout hydrated. A part of the page that hydrates later (inside a Suspense
// boundary whose code had not arrived yet) then read the new language, its text
// no longer matched the server HTML, and React logged error #418 and redrew it.
// Now the web's useTranslation (@tricigo/i18n/web) reads the language with
// useSyncExternalStore: while React hydrates a component it gets the server's
// language (Spanish), and the language in use right after.
//
// Holding the switch in a transition does not work in React 19: a context
// change does not reach a boundary that has not hydrated yet (it has no known
// consumers), so the transition commits and the boundary hydrates later with
// the new value. Tried and measured with this test.
// ============================================================

import { act, lazy, Suspense, type ComponentType } from 'react';
import { renderToString } from 'react-dom/server';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { i18n } from '@tricigo/i18n';
import { useTranslation } from '@tricigo/i18n/web';
import { waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
}));

import { I18nProvider } from '@/app/providers';

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const SPANISH = 'Cargando...';
const ENGLISH = 'Loading...';

function Loading({ id }: { id: string }) {
  const { t } = useTranslation('common');
  return <p id={id}>{t('loading')}</p>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function text(id: string): string | null | undefined {
  return document.getElementById(id)?.textContent;
}

let container: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  installFakeSupabase();
  localStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  container.remove();
  localStorage.clear();
});

describe('a saved language and hydration', () => {
  it('hydrates a late part of the page in Spanish, then shows English, without a mismatch', async () => {
    function page(Inside: ComponentType<{ id: string }>) {
      return (
        <I18nProvider>
          <Loading id="outside" />
          <Suspense fallback={null}>
            <Inside id="inside" />
          </Suspense>
        </I18nProvider>
      );
    }

    // What the server sends: everything in Spanish.
    container.innerHTML = renderToString(page(Loading));
    expect(text('outside')).toBe(SPANISH);
    expect(text('inside')).toBe(SPANISH);

    // The browser has English saved, and the code inside the boundary arrives late.
    localStorage.setItem('tricigo_language', 'en');
    const chunk = deferred<{ default: ComponentType<{ id: string }> }>();
    const LateLoading = lazy(() => chunk.promise);
    const errors: unknown[] = [];
    await act(async () => {
      root = hydrateRoot(container, page(LateLoading), { onRecoverableError: (error) => errors.push(error) });
    });

    // The saved language is applied while the boundary is still waiting for its code.
    await waitFor(() => expect(i18n.language).toBe('en'));
    await act(async () => chunk.resolve({ default: Loading }));

    await waitFor(() => {
      expect(text('outside')).toBe(ENGLISH);
      expect(text('inside')).toBe(ENGLISH);
    });
    expect(errors).toEqual([]);
  });
});

describe('useTranslation for the web', () => {
  it('a component mounted after the switch shows English from its first render', async () => {
    await i18n.changeLanguage('en');
    const rendered: string[] = [];
    function Probe() {
      const { t } = useTranslation('common');
      const text = t('loading');
      rendered.push(text);
      return <p id="probe">{text}</p>;
    }
    await act(async () => {
      root = createRoot(container);
      root.render(<Probe />);
    });

    expect(rendered[0]).toBe(ENGLISH);
    expect(text('probe')).toBe(ENGLISH);
  });

  it('follows a later change of language', async () => {
    function Probe() {
      const { t } = useTranslation('common');
      return <p id="probe">{t('loading')}</p>;
    }
    await act(async () => {
      root = createRoot(container);
      root.render(<Probe />);
    });
    expect(text('probe')).toBe(SPANISH);

    await act(async () => {
      await i18n.changeLanguage('en');
    });
    await waitFor(() => expect(text('probe')).toBe(ENGLISH));
  });

  it('is the only useTranslation the web code imports', () => {
    const offenders = sourceFiles(SRC).filter((path) =>
      /import\s*{[^}]*\buseTranslation\b[^}]*}\s*from\s*'(@tricigo\/i18n|react-i18next)'/.test(readFileSync(path, 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
