// ============================================================
// The language of the web, /profile/settings (TG-62, review of #1365).
//
// English and Portuguese download the first time someone picks them. While a
// download is pending, the person can pick another language. Only the latest
// choice may change the page: the language, the selected row, the saved
// language (localStorage), <html lang> and users.preferred_language. A download
// that finishes after a later choice changes nothing, and neither does the
// saved language the provider applies on load (providers.tsx).
//
// The download is the real one of @tricigo/i18n/web, held until the test lets
// it finish: vi.mock wraps the JSON module its dynamic import asks for. A hold
// works once per file (vitest evaluates a mocked module once), so each test
// holds a different language.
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
    let release = () => {};
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { started: false, finished: false, promise, release: () => release() };
  };
  return { en: held(), pt: held() };
});

vi.mock('../../../../../packages/i18n/src/locales/en/common.json', async (importOriginal) => {
  downloads.en.started = true;
  await downloads.en.promise;
  const mod = await importOriginal();
  downloads.en.finished = true;
  return mod;
});

vi.mock('../../../../../packages/i18n/src/locales/pt/common.json', async (importOriginal) => {
  downloads.pt.started = true;
  await downloads.pt.promise;
  const mod = await importOriginal();
  downloads.pt.finished = true;
  return mod;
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

const RIDER = { id: '5f0c7a51-8d2e-4c43-9a1e-6b2f3c4d5e01', phone: '+5355550197' };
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
  // Portuguese, so picking them downloads them as on tricigo.com.
  for (const lng of ['en', 'pt']) {
    for (const ns of WEB_NAMESPACES) i18n.removeResourceBundle(lng, ns);
  }
  localStorage.clear();
  document.documentElement.lang = 'es';
});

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
  await renderScreen(Screen);
  await waitFor(() => getButton('English'));
}

/** Waits until the download asked for the held file (the import takes a moment to get there). */
async function started(download: { started: boolean }) {
  await waitFor(() => {
    if (!download.started) throw new Error('download not started');
  });
}

/** Lets a held download finish and the page react to it. */
async function finish(download: { release(): void; finished: boolean }) {
  download.release();
  await waitFor(() => {
    if (!download.finished) throw new Error('download still pending');
  });
  await flush();
  await flush();
}

function expectSpanishEverywhere() {
  expect(i18n.language).toBe('es');
  expect(selectedLanguages()).toEqual(['Español']);
  expect(localStorage.getItem('tricigo_language')).toBe('es');
  expect(document.documentElement.lang).toBe('es');
  expect(persistedLanguages().at(-1)).toBe('es');
}

describe('web settings, the language', () => {
  it('a download that finishes after a later choice changes nothing', async () => {
    await open(SettingsPage);

    await press(getButton('English'));
    await started(downloads.en);
    expect(i18n.language).toBe('es');

    await press(getButton('Español'));
    expectSpanishEverywhere();

    await finish(downloads.en);
    expectSpanishEverywhere();
    expect(persistedLanguages()).toEqual(['es']);
  });

  it('the saved language the provider applies on load does not override a later choice', async () => {
    localStorage.setItem('tricigo_language', 'pt');
    const Page = () => (
      <I18nProvider>
        <SettingsPage />
      </I18nProvider>
    );
    await open(Page);
    await started(downloads.pt);
    expect(i18n.language).toBe('es');
    expect(selectedLanguages()).toEqual(['Português']);

    await press(getButton('Español'));
    expectSpanishEverywhere();

    await finish(downloads.pt);
    expectSpanishEverywhere();
    expect(persistedLanguages()).toEqual(['es']);
  });
});
