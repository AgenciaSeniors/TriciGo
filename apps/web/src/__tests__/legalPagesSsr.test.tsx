// ============================================================
// /terms and /privacy with their text in the server's HTML (TG-16).
//
// Before, both pages were 'use client' and loaded the CMS in a useEffect, so
// the HTML the server sent said "Cargando" and a crawler (or a phone without
// JavaScript) never saw the text. Now page.tsx reads the CMS on the server
// (lib/cms-server.ts) and hands it to the client component, which renders it
// on the first render. The browser asks the CMS only when the server could
// not read it.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { i18n } from '@tricigo/i18n';
import { flush, renderScreen, screenText } from '@tricigo/screen-test/dom';

const cms = vi.hoisted(() => ({
  getContent: vi.fn(),
}));
vi.mock('@tricigo/api/services/cms', () => ({ cmsService: { getContent: cms.getContent } }));

import TermsContent from '../app/terms/TermsContent';

/** Retries `check` (real timers) until it passes or 3 s go by. */
async function waitFor(check: () => void): Promise<void> {
  const deadline = Date.now() + 3000;
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await flush();
    }
  }
}
import PrivacyContent from '../app/privacy/PrivacyContent';

const TERMS = {
  title_es: 'Términos de Servicio de TriciGo',
  title_en: 'TriciGo Terms of Service',
  body_es: '1. Aceptación\nAl usar TriciGo aceptas estas condiciones.',
  body_en: '1. Acceptance\nBy using TriciGo you accept these terms.',
};
const PRIVACY = {
  title_es: 'Política de Privacidad',
  title_en: 'Privacy Policy',
  body_es: 'Guardamos tu teléfono para el inicio de sesión.',
  body_en: 'We keep your phone number for sign-in.',
};

beforeEach(async () => {
  cms.getContent.mockReset();
  await i18n.changeLanguage('es');
});

describe('legal pages render the CMS text on the server', () => {
  it.each([
    ['terms', TermsContent, TERMS],
    ['privacy', PrivacyContent, PRIVACY],
  ] as const)('%s: the server HTML has the title and the text', (_slug, Page, content) => {
    const html = renderToString(<Page initialContent={content} />);
    expect(html).toContain(content.title_es);
    expect(html).toContain(content.body_es.split('\n').at(-1)!);
    expect(html).not.toContain(i18n.t('web:blog.loading'));
  });

  it('with the text from the server, the browser does not ask the CMS again', async () => {
    await renderScreen(TermsContent, { initialContent: TERMS });
    expect(screenText()).toContain('Al usar TriciGo aceptas estas condiciones.');
    expect(cms.getContent).not.toHaveBeenCalled();
  });

  it('a reader in English gets the English text after the page loads', async () => {
    await i18n.changeLanguage('en');
    await renderScreen(PrivacyContent, { initialContent: PRIVACY });
    await waitFor(() => expect(screenText()).toContain('We keep your phone number for sign-in.'));
    expect(screenText()).not.toContain(PRIVACY.body_es);
  });

  it.each([
    ['terms', TermsContent, TERMS],
    ['privacy', PrivacyContent, PRIVACY],
  ] as const)('%s identifies the document and exposes a status only while waiting', async (slug, Page, content) => {
    const title = i18n.t(`web:${slug}.title`);
    const loading = i18n.t('web:blog.loading');
    const server = document.createElement('div');
    server.innerHTML = renderToString(<Page initialContent={null} />);
    expect(server.querySelector('main h1')?.textContent).toBe(title);
    expect(server.querySelector('[role="status"]')?.textContent).toBe(loading);

    let release!: () => void;
    cms.getContent.mockReturnValue(new Promise(resolve => {
      release = () => resolve(content);
    }));
    await renderScreen(Page, { initialContent: null });
    expect(document.querySelector('main h1')?.textContent).toBe(title);
    expect(document.querySelector('[role="status"]')?.textContent).toBe(loading);
    expect(cms.getContent).toHaveBeenCalledWith(slug);

    release();
    await waitFor(() => expect(document.querySelector('[role="status"]')).toBeNull());
    expect(document.querySelectorAll('main h1')).toHaveLength(1);
    expect(document.querySelector('main h1')?.textContent).toBe(content.title_es);
    expect(screenText()).toContain(content.body_es.split('\n').at(-1)!);
  });

  it('when the server could not read the CMS, the browser asks for it', async () => {
    cms.getContent.mockResolvedValue({ id: 'x', slug: 'terms', updated_at: '', updated_by: null, ...TERMS });
    const html = renderToString(<TermsContent initialContent={null} />);
    expect(html).toContain(i18n.t('web:blog.loading'));

    await renderScreen(TermsContent, { initialContent: null });
    await waitFor(() => expect(screenText()).toContain('Al usar TriciGo aceptas estas condiciones.'));
    expect(cms.getContent).toHaveBeenCalledWith('terms');
  });

  it('without CMS text anywhere, the page shows its built-in text', async () => {
    cms.getContent.mockResolvedValue(null);
    await renderScreen(TermsContent, { initialContent: null });
    await waitFor(() => expect(screenText()).toContain(i18n.t('web:terms.acceptance_title')));
  });
});

// TG-345: blank CMS fields are truthy but produce no readable blocks.
describe.each([
  ['terms', TermsContent, TERMS, 'terms.acceptance_title'],
  ['privacy', PrivacyContent, PRIVACY, 'privacy.intro_title'],
] as const)('%s with missing translations', (slug, Page, content, fallbackHeading) => {
  const blank = ' \t\n\u00a0 ';
  const spanishOnly = { ...content, title_en: blank, body_en: blank };

  it('renders the available translation on the server when Spanish is blank', () => {
    const initialContent = { ...content, title_es: blank, body_es: blank };
    const html = renderToString(<Page initialContent={initialContent} />);
    expect(html).toContain(content.title_en);
    expect(html).toContain(content.body_en.split('\n').at(-1)!);
  });

  it('keeps a readable Spanish document after the saved English language loads', async () => {
    await i18n.changeLanguage('en');
    await renderScreen(Page, { initialContent: spanishOnly });
    await flush();
    expect(document.querySelector('main h1')?.textContent).toBe(content.title_es);
    expect(screenText()).toContain(content.body_es.split('\n').at(-1)!);
    expect(cms.getContent).not.toHaveBeenCalled();
  });

  it('uses the built-in document when both bodies are blank', () => {
    const initialContent = { ...spanishOnly, body_es: blank };
    const html = renderToString(<Page initialContent={initialContent} />);
    expect(html).toContain(i18n.t(`web:${fallbackHeading}`));
  });

  it('keeps an English body and uses the built-in title when neither CMS title is readable', async () => {
    await i18n.changeLanguage('en');
    cms.getContent.mockResolvedValue({ ...content, title_es: '', title_en: blank });
    await renderScreen(Page, { initialContent: null });
    await waitFor(() => expect(screenText()).toContain(content.body_en.split('\n').at(-1)!));
    expect(document.querySelector('main h1')?.textContent).toBe(i18n.t(`web:${slug}.title`));
    expect(cms.getContent).toHaveBeenCalledTimes(1);
  });
});

// F84 and V11 (TG-128): the CMS text is plain text with titles in capitals.
// It used to come out as one block with <br />; now each title is an h2 with
// an anchor, listed in a table of contents, and "- " lines are a list.
describe('legal pages read the CMS text into sections', () => {
  const BODY = [
    'Última actualización: 11 de marzo de 2026',
    '',
    'ACEPTACIÓN DE LOS TÉRMINOS',
    'Al usar TriciGo aceptas estos términos.',
    '',
    'CÓDIGO DE CONDUCTA',
    'Todos los usuarios deben:',
    '- Tratar a todos con respeto',
    '- Cumplir las leyes',
    '',
    'CONTACTO',
    'Escríbenos a soporte@tricigo.com.',
  ].join('\n');

  it('renders real headings, a table of contents with anchors, lists and links', () => {
    const html = renderToString(<TermsContent initialContent={{ ...TERMS, body_es: BODY }} />);
    expect(html).toMatch(/<section[^>]*id="codigo-de-conducta"[^>]*>\s*<h2[^>]*>CÓDIGO DE CONDUCTA<\/h2>/);
    expect(html).toMatch(/<nav[^>]*aria-label="En esta página"/);
    for (const id of ['aceptacion-de-los-terminos', 'codigo-de-conducta', 'contacto']) {
      expect(html).toContain(`href="#${id}"`);
    }
    expect(html).toMatch(/<ul[^>]*><li[^>]*>.*Tratar a todos con respeto.*<\/li><li[^>]*>.*Cumplir las leyes/);
    expect(html).toContain('href="mailto:soporte@tricigo.com"');
    expect(html).not.toContain('&lt;br');
  });

  it('keeps a body written in HTML as sanitized HTML', () => {
    const html = renderToString(
      <TermsContent initialContent={{ ...TERMS, body_es: '<h2>Uno</h2><p>Texto</p><script>alert(1)</script>' }} />,
    );
    expect(html).toContain('<h2>Uno</h2><p>Texto</p>');
    expect(html).not.toContain('<script>');
  });
});

describe('lib/cms-server', () => {
  it('reads one page with the anon key, and gives null on an error or a missing env', async () => {
    vi.resetModules();
    vi.doMock('server-only', () => ({}));
    const rows = { data: TERMS as unknown, error: null as unknown };
    const select = vi.fn();
    vi.doMock('@supabase/supabase-js', () => ({
      createClient: () => ({
        from: (table: string) => {
          const q = {
            select: (cols: string) => {
              select(table, cols);
              return q;
            },
            eq: () => q,
            maybeSingle: async () => rows,
          };
          return q;
        },
      }),
    }));
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_test');
    try {
      const { getCmsContentServer } = await import('../lib/cms-server');
      expect(await getCmsContentServer('terms')).toEqual(TERMS);
      expect(select).toHaveBeenCalledWith('cms_content', 'title_es, title_en, body_es, body_en');

      rows.data = null;
      rows.error = { message: 'boom' };
      expect(await getCmsContentServer('terms')).toBeNull();

      vi.resetModules();
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
      const fresh = await import('../lib/cms-server');
      expect(await fresh.getCmsContentServer('terms')).toBeNull();
    } finally {
      vi.unstubAllEnvs();
      vi.doUnmock('server-only');
      vi.doUnmock('@supabase/supabase-js');
    }
  });
});
