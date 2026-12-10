// ============================================================
// The language saved in the browser, when it cannot be applied (TG-62, review
// pr1365-r2 of #1365).
//
// On load, the provider (providers.tsx) applies the language saved in
// localStorage, downloading English or Portuguese first. When that download
// fails (no data), the page stays in Spanish and the settings have to mark
// Spanish too: before, they marked Portuguese. The saved language stays saved,
// so the next visit tries it again (Eduardo, 2026-12-09). A saved value that is
// not a web language can never load: it is replaced by Spanish. A choice the
// person made while the download was pending still wins: a failure that comes
// after it changes nothing.
//
// The download is the real one of @tricigo/i18n/web, held and then failed by a
// vi.mock of the JSON module its dynamic import asks for. A mocked module is
// evaluated once per file, so each test uses a different language.
// ============================================================

import type { ComponentType, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { WEB_NAMESPACES } from '@tricigo/i18n/web';
import { flush, getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';

const downloads = vi.hoisted(() => {
  const held = () => {
    let fail = () => {};
    const promise = new Promise<void>((resolve) => {
      fail = resolve;
    });
    return { started: false, failed: false, promise, fail: () => fail() };
  };
  return { en: held(), pt: held() };
});

vi.mock('../../../../../packages/i18n/src/locales/en/common.json', async () => {
  downloads.en.started = true;
  await downloads.en.promise;
  downloads.en.failed = true;
  throw new Error('offline');
});

vi.mock('../../../../../packages/i18n/src/locales/pt/common.json', async () => {
  downloads.pt.started = true;
  await downloads.pt.promise;
  downloads.pt.failed = true;
  throw new Error('offline');
});

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/profile/settings',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import { I18nProvider } from '@/app/providers';
import SettingsPage from '@/app/profile/settings/page';

const RIDER = { id: '5f0c7a51-8d2e-4c43-9a1e-6b2f3c4d5e02', phone: '+5355550198' };
const LABELS = ['Español', 'English', 'Português'] as const;

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/users', (req) =>
    req.method === 'GET'
      ? restRowsResponse(req, [{ id: RIDER.id, full_name: 'Ana Pérez', phone: RIDER.phone, marketing_opt_in: null }])
      : json([]),
  );
  await backend.signIn(RIDER);

  // The screen-test setup loads every language (initI18n). Drop English and
  // Portuguese, so applying them downloads them as on tricigo.com.
  for (const lng of ['en', 'pt']) {
    for (const ns of WEB_NAMESPACES) i18n.removeResourceBundle(lng, ns);
  }
  localStorage.clear();
  document.documentElement.lang = 'es';
});

const WithProvider = () => (
  <I18nProvider>
    <SettingsPage />
  </I18nProvider>
);

/** The rows of the language list that show the check mark. */
function selectedLanguages(): string[] {
  return LABELS.filter((label) => getButton(label).querySelector('svg') !== null);
}

/** Every users.preferred_language the page saved, in order. */
function persistedLanguages(): unknown[] {
  return backend.requests
    .filter((r) => r.method === 'PATCH' && r.path.startsWith('/rest/v1/users'))
    .map((r) => (r.body as { preferred_language?: unknown } | null)?.preferred_language);
}

async function open(Screen: ComponentType) {
  const rendered = await renderScreen(Screen);
  await waitFor(() => getButton('English'));
  return rendered;
}

/** Waits until the download asked for the held file (the import takes a moment to get there). */
async function started(download: { started: boolean }) {
  await waitFor(() => {
    if (!download.started) throw new Error('download not started');
  });
}

/** Fails a held download and lets the page react to it. */
async function fail(download: { fail(): void; failed: boolean }) {
  download.fail();
  await waitFor(() => {
    if (!download.failed) throw new Error('download still pending');
  });
  for (let i = 0; i < 5; i++) await flush();
}

/** The page, its <html lang> and the marked row are Spanish; the saved language is `saved`. */
function expectSpanishPage(saved = 'es') {
  expect(i18n.language).toBe('es');
  expect(selectedLanguages()).toEqual(['Español']);
  expect(document.documentElement.lang).toBe('es');
  expect(localStorage.getItem('tricigo_language')).toBe(saved);
}

describe('web settings, a saved language that cannot be applied', () => {
  it('a saved language whose download fails: the row follows the page, the saved language stays for the next visit', async () => {
    localStorage.setItem('tricigo_language', 'pt');
    const page = await open(WithProvider);
    await started(downloads.pt);
    // While it downloads, the settings show the language on its way.
    expect(selectedLanguages()).toEqual(['Português']);

    await fail(downloads.pt);
    expectSpanishPage('pt');
    // Nobody picked anything: nothing to save in users.preferred_language.
    expect(persistedLanguages()).toEqual([]);

    // Opening the settings again later shows the same.
    await page.unmount();
    await open(SettingsPage);
    expectSpanishPage('pt');
  });

  it('a saved language whose download fails after a later choice changes nothing', async () => {
    localStorage.setItem('tricigo_language', 'en');
    await open(WithProvider);
    await started(downloads.en);
    expect(selectedLanguages()).toEqual(['English']);

    await press(getButton('Español'));
    expectSpanishPage();
    expect(persistedLanguages()).toEqual(['es']);

    await fail(downloads.en);
    expectSpanishPage();
    expect(persistedLanguages()).toEqual(['es']);
  });

  it('a saved value the web does not have is replaced by the language in use', async () => {
    localStorage.setItem('tricigo_language', 'fr');
    await open(WithProvider);
    for (let i = 0; i < 5; i++) await flush();

    expectSpanishPage();
    expect(persistedLanguages()).toEqual([]);
  });
});
