// ============================================================
// TriciGo — i18n for the web (tricigo.com)
// initI18n() (config.ts) bundles every namespace of every language: about 1 MB
// of JSON, and the biggest file every web page downloaded (TG-62, 2026-12-05).
// The web uses three namespaces (common, rider, web). This entry starts with
// those three in Spanish, already in the bundle so the server HTML and the
// first render have them, and downloads English or Portuguese only when
// someone picks it. A web page that needs another namespace has to be added to
// WEB_NAMESPACES (apps/web/src/__tests__/webI18n.test.ts checks it).
// ============================================================

import i18n, { type i18n as I18n, type InitOptions, type Resource } from 'i18next';
import { initReactI18next } from 'react-i18next';
import esCommon from './locales/es/common.json';
import esRider from './locales/es/rider.json';
import esWeb from './locales/es/web.json';

export const WEB_NAMESPACES = ['common', 'rider', 'web'] as const;
export const WEB_LANGUAGES = ['es', 'en', 'pt'] as const;
export type WebLanguage = (typeof WEB_LANGUAGES)[number];

export function isWebLanguage(value: unknown): value is WebLanguage {
  return typeof value === 'string' && (WEB_LANGUAGES as readonly string[]).includes(value);
}

/** The i18next options of the web: Spanish only, the three namespaces it uses. */
export function buildWebI18nOptions(): InitOptions & { resources: Resource } {
  return {
    resources: { es: { common: esCommon, rider: esRider, web: esWeb } },
    lng: 'es',
    fallbackLng: 'es',
    defaultNS: 'common',
    ns: [...WEB_NAMESPACES],
    interpolation: {
      escapeValue: false,
    },
    react: {
      useSuspense: false,
    },
  };
}

/** Initializes the shared i18next instance for the web, once. */
export function initWebI18n() {
  if (i18n.isInitialized) return i18n;
  i18n.use(initReactI18next).init(buildWebI18nOptions());
  return i18n;
}

type JsonModule = { default?: Record<string, unknown> } & Record<string, unknown>;

/** Downloads the texts of `lng`: one JSON module per namespace, in WEB_NAMESPACES order. */
export type WebLanguageLoader = (lng: 'en' | 'pt') => Promise<JsonModule[]>;

// Literal paths, so the bundler makes one chunk per file and downloads it only
// when this runs.
function importLanguage(lng: 'en' | 'pt'): Promise<JsonModule[]> {
  if (lng === 'en') {
    return Promise.all([
      import('./locales/en/common.json'),
      import('./locales/en/rider.json'),
      import('./locales/en/web.json'),
    ]) as Promise<JsonModule[]>;
  }
  return Promise.all([
    import('./locales/pt/common.json'),
    import('./locales/pt/rider.json'),
    import('./locales/pt/web.json'),
  ]) as Promise<JsonModule[]>;
}

// The latest changeWebLanguage call on each i18next instance. A call that is
// no longer the latest when its download ends must not touch the language.
const latestCall = new WeakMap<I18n, number>();

/**
 * Switches the web to `lng`, downloading its texts the first time. A language
 * the web does not have is ignored, and the language in use is returned.
 *
 * Only the latest call on `instance` changes the language. A download can take
 * a while, and meanwhile the person can pick another language (or pick one
 * while the provider still applies the saved one on load). When a later call
 * started before this one ended, this one resolves with null and changes
 * nothing, whether its download worked or failed: its caller must leave the
 * page alone too (selection, saved language, <html lang>, preferred_language).
 *
 * Otherwise it resolves with the language in use afterwards, or throws when the
 * download fails, and the language stays as it was.
 *
 * `load` is the download; tests pass one they control.
 */
export async function changeWebLanguage(
  lng: string,
  instance: I18n = i18n,
  load: WebLanguageLoader = importLanguage,
): Promise<string | null> {
  if (!isWebLanguage(lng)) return instance.language;
  const call = (latestCall.get(instance) ?? 0) + 1;
  latestCall.set(instance, call);
  const superseded = () => latestCall.get(instance) !== call;

  if (lng !== 'es' && !WEB_NAMESPACES.every((ns) => instance.hasResourceBundle(lng, ns))) {
    let modules: JsonModule[];
    try {
      modules = await load(lng);
    } catch (error) {
      if (superseded()) return null;
      throw error;
    }
    // Kept even when a later call superseded this one: picking this language
    // again then needs no download.
    WEB_NAMESPACES.forEach((ns, i) => {
      const mod = modules[i]!;
      instance.addResourceBundle(lng, ns, mod.default ?? mod, true, true);
    });
    if (superseded()) return null;
  }
  await instance.changeLanguage(lng);
  return superseded() ? null : instance.language;
}

export { i18n };
