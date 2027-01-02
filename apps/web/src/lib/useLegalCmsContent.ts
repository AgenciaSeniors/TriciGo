import { useEffect, useState } from 'react';
import { cmsService } from '@tricigo/api/services/cms';
import type { LegalCmsContent } from './cms-server';

/**
 * The text of a CMS legal page (/terms, /privacy) in the reader's language.
 *
 * `initial` is what the server read (lib/cms-server.ts), so the first render,
 * on the server and on hydration, already has the Spanish text. The language
 * is applied after mount, so the HTML the server sent and the first client
 * render match. Only when the server could not read the CMS does the page ask
 * for it from the browser, as it did before (TG-16).
 */
export function useLegalCmsContent(slug: string, initial: LegalCmsContent | null, language: string | undefined) {
  const [content, setContent] = useState<LegalCmsContent | null>(initial);
  const [loading, setLoading] = useState(initial === null);
  const [lang, setLang] = useState<'es' | 'en'>('es');

  useEffect(() => {
    setLang(language?.startsWith('en') ? 'en' : 'es');
  }, [language]);

  useEffect(() => {
    if (initial !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const fetched = await cmsService.getContent(slug);
        if (!cancelled && fetched) setContent(fetched);
      } catch {
        // The page falls back to its built-in text.
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug, initial]);

  // Match the mobile readers. Check for blank translations without trimming
  // meaningful whitespace from the original document.
  function localized(es?: string, en?: string) {
    const preferred = lang === 'en' ? en : es;
    const fallback = lang === 'en' ? es : en;
    if (preferred?.trim()) return preferred;
    return fallback?.trim() ? fallback : null;
  }

  return {
    loading,
    title: localized(content?.title_es, content?.title_en),
    body: localized(content?.body_es, content?.body_en),
  };
}
