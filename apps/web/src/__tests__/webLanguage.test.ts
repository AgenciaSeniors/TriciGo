// ============================================================
// lib/webLanguage.ts: every language request of the web keeps the page
// consistent with the language it shows (TG-62, review pr1365-r2 of #1365).
//
// The real changeWebLanguage runs, with a download the test finishes or fails
// when it wants. After every sequence, <html lang> and the row the settings
// mark agree with the language in use, unless a request is still pending (then
// the row is that request's language). The saved language changes only when a
// request applies its language: a failed download keeps the one saved before
// (Eduardo, 2026-12-09), except a saved value the web does not have.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n, WEB_NAMESPACES, type WebLanguageLoader } from '@tricigo/i18n/web';

const net = vi.hoisted(() => {
  const pending = new Map<string, { resolve(modules: Record<string, unknown>[]): void; reject(e: Error): void }>();
  const load = (lng: string) =>
    new Promise<Record<string, unknown>[]>((resolve, reject) => {
      pending.set(lng, { resolve, reject });
    });
  return { pending, load };
});

vi.mock('@tricigo/i18n/web', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tricigo/i18n/web')>();
  return {
    ...real,
    changeWebLanguage: (lng: string) => real.changeWebLanguage(lng, real.i18n, net.load as WebLanguageLoader),
  };
});

import { chooseWebLanguage, getSelectedWebLanguage, restoreSavedWebLanguage } from '@/lib/webLanguage';

const LOADING = { en: 'Loading...', pt: 'Carregando...' } as const;

async function settle() {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
}

async function finish(lng: 'en' | 'pt') {
  net.pending.get(lng)!.resolve(WEB_NAMESPACES.map((ns) => ({ default: ns === 'common' ? { loading: LOADING[lng] } : {} })));
  await settle();
}

async function fail(lng: 'en' | 'pt') {
  net.pending.get(lng)!.reject(new Error('offline'));
  await settle();
}

function saved() {
  return localStorage.getItem('tricigo_language');
}

/** The language in use, <html lang>, the saved language and the marked row. */
function state() {
  return { inUse: i18n.language, html: document.documentElement.lang, saved: saved(), selected: getSelectedWebLanguage() };
}

const all = (lng: string) => ({ inUse: lng, html: lng, saved: lng, selected: lng });

beforeEach(() => {
  net.pending.clear();
  // The test setup loads every language; drop English and Portuguese so using
  // them downloads them, as on tricigo.com.
  for (const lng of ['en', 'pt']) {
    for (const ns of WEB_NAMESPACES) i18n.removeResourceBundle(lng, ns);
  }
  localStorage.clear();
  document.documentElement.lang = 'es';
});

afterEach(async () => {
  // A test that stopped half-way can leave a download pending, and with it the
  // module's pending mark: end it so the next test starts with none.
  for (const download of net.pending.values()) download.reject(new Error('test ended'));
  await settle();
});

describe('the saved language, on load', () => {
  it('a download that works applies it', async () => {
    localStorage.setItem('tricigo_language', 'pt');
    const restore = restoreSavedWebLanguage();
    expect(getSelectedWebLanguage()).toBe('pt');
    await finish('pt');
    await restore;
    expect(state()).toEqual(all('pt'));
  });

  it('a download that fails leaves the page and the row in the language in use, and keeps the saved one', async () => {
    localStorage.setItem('tricigo_language', 'pt');
    const restore = restoreSavedWebLanguage();
    await fail('pt');
    await restore;
    expect(state()).toEqual({ inUse: 'es', html: 'es', saved: 'pt', selected: 'es' });
  });

  it('a download that fails after a choice changes nothing', async () => {
    localStorage.setItem('tricigo_language', 'en');
    const restore = restoreSavedWebLanguage();
    const choice = chooseWebLanguage('pt');
    expect(state()).toEqual({ inUse: 'es', html: 'es', saved: 'en', selected: 'pt' });

    await fail('en');
    await restore;
    expect(state()).toEqual({ inUse: 'es', html: 'es', saved: 'en', selected: 'pt' });

    await finish('pt');
    expect(await choice).toBe('pt');
    expect(state()).toEqual(all('pt'));
  });

  it('a value the web does not have becomes the language in use', async () => {
    localStorage.setItem('tricigo_language', 'fr');
    await restoreSavedWebLanguage();
    expect(state()).toEqual(all('es'));
    expect(net.pending.size).toBe(0);
  });

  it('Spanish or nothing saved: nothing to do', async () => {
    await restoreSavedWebLanguage();
    expect(saved()).toBeNull();
    localStorage.setItem('tricigo_language', 'es');
    await restoreSavedWebLanguage();
    expect(state()).toEqual(all('es'));
    expect(net.pending.size).toBe(0);
  });
});

describe('a choice in the settings', () => {
  it('is marked at once, and applied and saved when its download ends', async () => {
    const choice = chooseWebLanguage('en');
    expect(state()).toEqual({ inUse: 'es', html: 'es', saved: null, selected: 'en' });
    await finish('en');
    expect(await choice).toBe('en');
    expect(state()).toEqual(all('en'));
  });

  it('that fails goes back to the language in use, not to an earlier choice still pending', async () => {
    localStorage.setItem('tricigo_language', 'es');
    const english = chooseWebLanguage('en');
    const portuguese = chooseWebLanguage('pt');
    await fail('pt');
    expect(await portuguese).toBeNull();
    expect(state()).toEqual(all('es'));

    await finish('en');
    expect(await english).toBeNull();
    expect(state()).toEqual(all('es'));
  });

  it('that fails keeps the language saved before it, even one not in use', async () => {
    // Portuguese is saved, but its download failed on load: the page is Spanish.
    localStorage.setItem('tricigo_language', 'pt');
    const english = chooseWebLanguage('en');
    expect(state()).toEqual({ inUse: 'es', html: 'es', saved: 'pt', selected: 'en' });
    await fail('en');
    expect(await english).toBeNull();
    expect(state()).toEqual({ inUse: 'es', html: 'es', saved: 'pt', selected: 'es' });
  });

  it('that fails with nothing saved before saves nothing', async () => {
    const portuguese = chooseWebLanguage('pt');
    await fail('pt');
    expect(await portuguese).toBeNull();
    expect(state()).toEqual({ inUse: 'es', html: 'es', saved: null, selected: 'es' });
  });

  it('an earlier choice that fails after a later one changes nothing', async () => {
    const english = chooseWebLanguage('en');
    const portuguese = chooseWebLanguage('pt');
    await fail('en');
    expect(await english).toBeNull();
    expect(state()).toEqual({ inUse: 'es', html: 'es', saved: null, selected: 'pt' });

    await finish('pt');
    expect(await portuguese).toBe('pt');
    expect(state()).toEqual(all('pt'));
  });

  it('a failed choice while another language is in use goes back to that one', async () => {
    const english = chooseWebLanguage('en');
    await finish('en');
    expect(await english).toBe('en');

    const portuguese = chooseWebLanguage('pt');
    await fail('pt');
    expect(await portuguese).toBeNull();
    expect(state()).toEqual(all('en'));
  });

  it('that fails tells its caller, once', async () => {
    const onDownloadFailed = vi.fn();
    const choice = chooseWebLanguage('en', onDownloadFailed);
    expect(onDownloadFailed).not.toHaveBeenCalled();
    await fail('en');
    expect(await choice).toBeNull();
    expect(onDownloadFailed).toHaveBeenCalledTimes(1);
  });

  it('that a later one overtook never tells its caller, and neither does one that applies', async () => {
    const englishFailed = vi.fn();
    const portugueseFailed = vi.fn();
    const english = chooseWebLanguage('en', englishFailed);
    const portuguese = chooseWebLanguage('pt', portugueseFailed);
    await fail('en');
    await finish('pt');
    expect(await english).toBeNull();
    expect(await portuguese).toBe('pt');
    expect(englishFailed).not.toHaveBeenCalled();
    expect(portugueseFailed).not.toHaveBeenCalled();
  });

  it('works with the storage blocked', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    try {
      const choice = chooseWebLanguage('pt');
      await fail('pt');
      expect(await choice).toBeNull();
      expect(i18n.language).toBe('es');
      expect(getSelectedWebLanguage()).toBe('es');
    } finally {
      setItem.mockRestore();
    }
  });
});
