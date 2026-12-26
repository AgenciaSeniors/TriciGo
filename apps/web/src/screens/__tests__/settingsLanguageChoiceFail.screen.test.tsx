// ============================================================
// A language picked in /profile/settings whose download fails (TG-62, review
// pr1365-r2 of #1365).
//
// The page stays in the language in use and the row goes back to it. The
// language saved before the choice stays saved: a language that never loaded
// is never saved (Eduardo, 2026-12-09), and nothing goes to
// users.preferred_language. The page says which language could not be
// downloaded, so the mark going back is not a mystery (review pr1365-r3); a
// choice that a later one overtook says nothing.
//
// The download is the real one of @tricigo/i18n/web, held and then failed by a
// vi.mock of the JSON module its dynamic import asks for. A mocked module is
// evaluated once per file, so each test uses a different language.
// ============================================================

import type { ReactNode } from 'react';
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
import { tr } from '@tricigo/screen-test/i18n';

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

import SettingsPage from '@/app/profile/settings/page';

const RIDER = { id: '5f0c7a51-8d2e-4c43-9a1e-6b2f3c4d5e03', phone: '+5355550199' };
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
  backend.onPath('/rest/v1/customer_profiles', (req) =>
    restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id, default_payment_method: 'cash' }]),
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

async function open() {
  await renderScreen(SettingsPage);
  await waitFor(() => getButton('English'));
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

const failedMessage = (language: string) => tr('web.language_download_failed', { language });

/** The message about a language that could not be downloaded, as a screen reader hears it. */
function alertText(): string | null {
  return document.querySelector('[role="alert"]')?.textContent ?? null;
}

function expectSpanishPage() {
  expect(i18n.language).toBe('es');
  expect(selectedLanguages()).toEqual(['Español']);
  expect(document.documentElement.lang).toBe('es');
}

describe('web settings, a choice whose download fails', () => {
  it('keeps the language saved before it, even one the page could not load', async () => {
    // Portuguese is saved, but its download failed on load: the page is Spanish.
    localStorage.setItem('tricigo_language', 'pt');
    await open();
    expectSpanishPage();

    await press(getButton('English'));
    await started(downloads.en);
    // While it downloads, the row shows it; nothing is saved yet.
    expect(selectedLanguages()).toEqual(['English']);
    expect(localStorage.getItem('tricigo_language')).toBe('pt');
    expect(alertText()).toBeNull();

    await fail(downloads.en);
    expectSpanishPage();
    expect(alertText()).toBe(failedMessage('English'));
    expect(localStorage.getItem('tricigo_language')).toBe('pt');
    expect(persistedLanguages()).toEqual([]);
  });

  it('saves nothing when nothing was saved before', async () => {
    await open();
    await press(getButton('Português'));
    await started(downloads.pt);
    expect(selectedLanguages()).toEqual(['Português']);

    await fail(downloads.pt);
    expectSpanishPage();
    expect(localStorage.getItem('tricigo_language')).toBeNull();
    expect(persistedLanguages()).toEqual([]);
    expect(alertText()).toBe(failedMessage('Português'));

    // Picking a language that works takes the message away.
    await press(getButton('Español'));
    await flush();
    expect(alertText()).toBeNull();
    expectSpanishPage();
  });
});
