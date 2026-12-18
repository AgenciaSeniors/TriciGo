// ============================================================
// The web loads only the translations it uses (TG-62).
//
// initI18n() bundles every namespace of every language: the five namespaces in
// Spanish, English and Portuguese, about 1 MB of JSON, and the biggest file
// every page downloaded (888 KB). The web uses three namespaces (common, rider,
// web), almost always in Spanish. initWebI18n() starts with those three in
// Spanish, and changeWebLanguage() downloads English or Portuguese only when
// someone picks it.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import {
  buildWebI18nOptions,
  changeWebLanguage,
  WEB_NAMESPACES,
  type WebLanguageLoader,
} from '@tricigo/i18n/web';

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

async function freshInstance() {
  const instance = i18next.createInstance();
  await instance.init(buildWebI18nOptions());
  return instance;
}

const LOADING = { en: 'Loading...', pt: 'Carregando...' } as const;

/**
 * A download the test finishes or fails when it wants, standing in for the
 * network: each language waits until finish(lng) or fail(lng).
 */
function heldDownloads() {
  const pending = new Map<string, { resolve(modules: Record<string, unknown>[]): void; reject(e: Error): void }>();
  const load: WebLanguageLoader = (lng) =>
    new Promise((resolve, reject) => {
      pending.set(lng, { resolve, reject });
    });
  return {
    load,
    finish(lng: 'en' | 'pt') {
      pending.get(lng)!.resolve(WEB_NAMESPACES.map((ns) => ({ default: ns === 'common' ? { loading: LOADING[lng] } : {} })));
    },
    fail(lng: 'en' | 'pt') {
      pending.get(lng)!.reject(new Error('offline'));
    },
  };
}

describe('web translations', () => {
  it('start with Spanish common, rider and web only', () => {
    const { resources, lng, fallbackLng } = buildWebI18nOptions();
    expect(Object.keys(resources ?? {})).toEqual(['es']);
    expect(Object.keys(resources?.es ?? {}).sort()).toEqual(['common', 'rider', 'web']);
    expect(lng).toBe('es');
    expect(fallbackLng).toBe('es');
  });

  it('download English when someone picks it, and switch', async () => {
    const instance = await freshInstance();
    expect(instance.hasResourceBundle('en', 'common')).toBe(false);

    expect(await changeWebLanguage('en', instance)).toBe('en');
    expect(instance.t('loading')).toBe('Loading...');
    for (const ns of WEB_NAMESPACES) expect(instance.hasResourceBundle('en', ns)).toBe(true);
    expect(instance.hasResourceBundle('en', 'driver')).toBe(false);
  });

  it('download Portuguese the same way', async () => {
    const instance = await freshInstance();
    expect(await changeWebLanguage('pt', instance)).toBe('pt');
    expect(instance.t('loading')).not.toBe('Cargando...');
    for (const ns of WEB_NAMESPACES) expect(instance.hasResourceBundle('pt', ns)).toBe(true);
  });

  it('go back to Spanish without downloading anything', async () => {
    const instance = await freshInstance();
    await changeWebLanguage('en', instance);
    expect(await changeWebLanguage('es', instance)).toBe('es');
    expect(instance.t('loading')).toBe('Cargando...');
  });

  it('ignore a language the web does not have', async () => {
    const instance = await freshInstance();
    expect(await changeWebLanguage('fr', instance)).toBe('es');
    expect(instance.t('loading')).toBe('Cargando...');
  });
});

// Picking a language can take a while (its texts download), and the person can
// pick another one meanwhile. Only the latest call may change the language;
// an earlier one resolves with null, so its caller leaves the page alone.
describe('web translations, several choices in a row', () => {
  it('a later choice wins over a download still pending', async () => {
    const instance = await freshInstance();
    const net = heldDownloads();
    const english = changeWebLanguage('en', instance, net.load);
    const spanish = changeWebLanguage('es', instance, net.load);
    expect(await spanish).toBe('es');

    net.finish('en');
    expect(await english).toBeNull();
    expect(instance.language).toBe('es');
    expect(instance.t('loading')).toBe('Cargando...');
  });

  it('a download that fails after a later choice is not reported as a failure', async () => {
    const instance = await freshInstance();
    const net = heldDownloads();
    const english = changeWebLanguage('en', instance, net.load);
    expect(await changeWebLanguage('es', instance, net.load)).toBe('es');

    net.fail('en');
    await expect(english).resolves.toBeNull();
    expect(instance.language).toBe('es');
  });

  it('downloads that finish out of order: the latest choice stays', async () => {
    const instance = await freshInstance();
    const net = heldDownloads();
    const english = changeWebLanguage('en', instance, net.load);
    const portuguese = changeWebLanguage('pt', instance, net.load);

    net.finish('pt');
    expect(await portuguese).toBe('pt');
    net.finish('en');
    expect(await english).toBeNull();
    expect(instance.language).toBe('pt');
    expect(instance.t('loading')).toBe(LOADING.pt);
  });

  it('an earlier download that finishes first does not switch the language', async () => {
    const instance = await freshInstance();
    const net = heldDownloads();
    const english = changeWebLanguage('en', instance, net.load);
    const portuguese = changeWebLanguage('pt', instance, net.load);

    net.finish('en');
    expect(await english).toBeNull();
    expect(instance.language).toBe('es');

    net.finish('pt');
    expect(await portuguese).toBe('pt');
    expect(instance.language).toBe('pt');
  });

  it('when the latest choice fails, the language in use is the one before both', async () => {
    const instance = await freshInstance();
    const net = heldDownloads();
    const english = changeWebLanguage('en', instance, net.load);
    const portuguese = changeWebLanguage('pt', instance, net.load);

    net.finish('en');
    net.fail('pt');
    await expect(portuguese).rejects.toThrow('offline');
    expect(await english).toBeNull();
    expect(instance.language).toBe('es');
  });

  it('a call superseded while it switches resolves with null too', async () => {
    const instance = await freshInstance();
    const net = heldDownloads();
    const spanish = changeWebLanguage('es', instance, net.load);
    const portuguese = changeWebLanguage('pt', instance, net.load);
    expect(await spanish).toBeNull();

    net.finish('pt');
    expect(await portuguese).toBe('pt');
  });

  it('choices on one i18next instance do not supersede those on another', async () => {
    const a = await freshInstance();
    const b = await freshInstance();
    const net = heldDownloads();
    const english = changeWebLanguage('en', a, net.load);
    expect(await changeWebLanguage('es', b, net.load)).toBe('es');

    net.finish('en');
    expect(await english).toBe('en');
    expect(a.language).toBe('en');
  });
});

describe('web source', () => {
  const files = sourceFiles(SRC);

  it('every namespace a page asks for is one the web loads', () => {
    const asked = new Set<string>();
    for (const file of files) {
      const code = readFileSync(file, 'utf8');
      for (const m of code.matchAll(/useTranslation\(\s*['"]([a-z]+)['"]/g)) asked.add(m[1]!);
      for (const m of code.matchAll(/\bns:\s*['"]([a-z]+)['"]/g)) asked.add(m[1]!);
      for (const m of code.matchAll(/\bt\(\s*['"]([a-z]+):/g)) asked.add(m[1]!);
    }
    expect([...asked].filter((ns) => !(WEB_NAMESPACES as readonly string[]).includes(ns))).toEqual([]);
  });

  it('never loads the full bundle of every language and namespace', () => {
    const offenders = files.filter((file) => {
      const code = readFileSync(file, 'utf8');
      return /\binitI18n\b/.test(code) || /@tricigo\/i18n\/config/.test(code) || /\bi18n\.changeLanguage\(/.test(code);
    });
    expect(offenders.map((f) => f.slice(SRC.length + 1))).toEqual([]);
  });

  it('keeps language changes and writes in webLanguage and shares one storage key', () => {
    // That module keeps the row the settings mark, the saved language and
    // <html lang> on the language in use when a download fails or is overtaken.
    // A caller that went around it would have to do all of that again.
    const offenders = files.filter((file) => {
      if (file.endsWith(join('lib', 'webLanguage.ts'))) return false;
      const code = readFileSync(file, 'utf8');
      const reader = file.endsWith(join('lib', 'webLanguageStorage.ts'));
      return /\bchangeWebLanguage\b/.test(code)
        || (!reader && /['"]tricigo_language['"]/.test(code))
        || /(?:setItem|removeItem)\(\s*LANGUAGE_STORAGE_KEY/.test(code);
    });
    expect(offenders.map((f) => f.slice(SRC.length + 1))).toEqual([]);
  });
});
