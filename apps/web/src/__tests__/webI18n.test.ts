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
import { buildWebI18nOptions, changeWebLanguage, WEB_NAMESPACES } from '@tricigo/i18n/web';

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
});
