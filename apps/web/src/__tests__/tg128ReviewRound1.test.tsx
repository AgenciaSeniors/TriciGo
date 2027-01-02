// ============================================================
// TG-128, review round 1 (Codex): what the legal and blog pages show.
//
// B1: a numbered list from the CMS kept only its first number and let the
//     browser count the rest, so "1. … 3. …" showed as 1, 2 while the text
//     still said "Rige la cláusula 3".
// R1: a body with HTML the old sanitizer accepted (<u>, <sup>, <pre>,
//     entities) showed its tags as text.
// R2: the blog search did not search the text the reader sees.
// R4: a share that worked kept the error of the attempt before.
// ============================================================

import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { cleanupScreens, flush, getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { CmsLegalPage } from '../components/CmsLegalPage';
import { BlogShareButton } from '../components/BlogShareButton';
import { looksLikeHtml } from '../lib/textBlocks';
import { searchBlogPosts } from '../lib/blogPagination';

function renderLegal(body: string): string {
  return renderToString(<CmsLegalPage title="Términos" tocLabel="En esta página" body={body} />);
}

/** The number a browser shows next to each item of each <ol>, in order. */
function shownNumbers(html: string): number[][] {
  return [...html.matchAll(/<ol([^>]*)>([\s\S]*?)<\/ol>/g)].map(([, attrs, inner]) => {
    let n = Number(/start="(-?\d+)"/.exec(attrs)?.[1] ?? 1) - 1;
    return [...inner.matchAll(/<li([^>]*)>/g)].map(([, li]) => {
      const value = /value="(-?\d+)"/.exec(li)?.[1];
      n = value === undefined ? n + 1 : Number(value);
      return n;
    });
  });
}

describe('B1: numbered lists keep the numbers of the CMS', () => {
  it('shows 1 and 3 when the text says 1 and 3', () => {
    const html = renderLegal('CLÁUSULAS\n1. Devolución parcial.\n3. Devolución total.\n\nRige la cláusula 3.');
    expect(shownNumbers(html)).toEqual([[1, 3]]);
    expect(html).toContain('Rige la cláusula 3.');
  });

  it('shows 1, 3 and 5', () => {
    expect(shownNumbers(renderLegal('Intro.\n\n1. Uno.\n3. Tres.\n5. Cinco.'))).toEqual([[1, 3, 5]]);
  });

  it('shows a repeated number as written', () => {
    expect(shownNumbers(renderLegal('Intro.\n\n1. Uno.\n1. Otro uno.\n2. Dos.\n2. Otro dos.'))).toEqual([[1, 1, 2, 2]]);
  });

  it('shows a list that does not start at 1', () => {
    expect(shownNumbers(renderLegal('Intro.\n\n4. Cuatro.\n5. Cinco.\n7. Siete.'))).toEqual([[4, 5, 7]]);
  });

  it('keeps steps written one per paragraph as one list, and a gap between paragraphs too', () => {
    expect(shownNumbers(renderLegal('Pasos.\n\n1. Abre la app.\n\n2. Elige.\n\n3. Confirma.'))).toEqual([[1, 2, 3]]);
    expect(shownNumbers(renderLegal('Pasos.\n\n1. Abre la app.\n\n3. Confirma.')).flat()).toEqual([1, 3]);
  });
});

describe('R1: HTML the old sanitizer accepted is still HTML', () => {
  it('recognizes tags that appear alone and entities', () => {
    for (const body of [
      'Costo: <u>sin cargo</u>',
      'Tasa 10<sup>2</sup>',
      '<pre>texto fijo</pre>',
      'Usa <code>tricigo</code>',
      'Precio<small>*</small>',
      'Antes<hr />después',
      'C&oacute;mo pedir',
      'Uno &amp; dos',
      'Caf&#233; y caf&#xE9;',
    ]) {
      expect(looksLikeHtml(body), body).toBe(true);
    }
  });

  it('keeps genuine plain text plain', () => {
    for (const body of ['Edad < 18 y tarifa > 0', 'Uno.<br />Dos.', 'AT&T y R&D', 'Usa <x-tag> si 3 < 5.', '1. Uno.\n2. Dos.']) {
      expect(looksLikeHtml(body), body).toBe(false);
    }
  });

  it('renders <u>, <sup>, <pre> and entities as before, not as text', () => {
    const html = renderLegal('Costo: <u>sin cargo</u> por 10<sup>2</sup> días. C&oacute;mo.<pre>fijo</pre>');
    expect(html).toContain('<u>sin cargo</u>');
    expect(html).toContain('<sup>2</sup>');
    expect(html).toContain('<pre>fijo</pre>');
    expect(html).toContain('Cómo.');
    expect(html).not.toContain('&lt;u&gt;');
  });
});

describe('R2: the blog search reads the text the reader sees', () => {
  const posts = [
    { title_es: 'A', excerpt_es: null, body_es: '<p>C&oacute;mo pedir</p>' },
    { title_es: 'B', excerpt_es: null, body_es: '<p>Paga con Trici<strong>Coin</strong>.</p>' },
    { title_es: 'C', excerpt_es: null, body_es: 'Edad < 18 y tarifa > 0' },
    { title_es: 'D', excerpt_es: null, body_es: '<p>Hola</p><script>invisible</script><style>.invisible{}</style><!-- invisible -->' },
    { title_es: 'E', excerpt_es: null, body_es: '<p>Uno</p><p>dos</p>' },
  ];
  const found = (q: string) => searchBlogPosts(posts, q).map((p) => p.title_es);

  it('decodes entities', () => expect(found('como pedir')).toEqual(['A']));
  it('joins a word split by inline tags', () => expect(found('tricicoin')).toEqual(['B']));
  it('searches plain text with < and > as written', () => expect(found('tarifa')).toEqual(['C']));
  it('does not find what the page never shows', () => expect(found('invisible')).toEqual([]));
  it('does not join words of two blocks', () => {
    expect(found('unodos')).toEqual([]);
    expect(found('uno dos')).toEqual(['E']);
  });
});

describe('R4: the share button', () => {
  afterEach(async () => {
    await cleanupScreens();
    vi.unstubAllGlobals();
  });

  function stubNavigator(share: (() => Promise<void>) | undefined, write: () => Promise<void>) {
    const writeText = vi.fn(write);
    const nav = Object.create(window.navigator) as Navigator & Record<string, unknown>;
    Object.defineProperty(nav, 'share', { value: share ? vi.fn(share) : undefined, configurable: true });
    Object.defineProperty(nav, 'clipboard', { value: { writeText }, configurable: true });
    vi.stubGlobal('navigator', nav);
    return { writeText, share: nav.share as unknown as ReturnType<typeof vi.fn> | undefined };
  }

  const status = () => document.querySelector('[role="status"]')?.textContent ?? '';
  const URL_ = 'https://tricigo.com/blog/como-pedir';

  it('clears the copy error when the next attempt shares', async () => {
    let shareWorks = false;
    stubNavigator(
      () => (shareWorks ? Promise.resolve() : Promise.reject(new Error('no'))),
      () => Promise.reject(new Error('denied')),
    );
    await renderScreen(BlogShareButton, { url: URL_, title: 'Cómo pedir' });
    await press(getButton('Compartir'));
    await flush();
    expect(status()).toContain('No pudimos copiar el enlace');
    shareWorks = true;
    await press(getButton('Compartir'));
    await flush();
    expect(status()).toBe('');
  });

  it('shares without copying when the share sheet works', async () => {
    const { writeText } = stubNavigator(() => Promise.resolve(), () => Promise.resolve());
    await renderScreen(BlogShareButton, { url: URL_, title: 'Cómo pedir' });
    await press(getButton('Compartir'));
    await flush();
    expect(writeText).not.toHaveBeenCalled();
    expect(status()).toBe('');
  });

  it('does not copy when the person closes the share sheet', async () => {
    const { writeText } = stubNavigator(
      () => Promise.reject(new DOMException('closed', 'AbortError')),
      () => Promise.resolve(),
    );
    await renderScreen(BlogShareButton, { url: URL_, title: 'Cómo pedir' });
    await press(getButton('Compartir'));
    await flush();
    expect(writeText).not.toHaveBeenCalled();
    expect(status()).toBe('');
  });

  it('copies the link when there is no share sheet, and clears an old error on retry', async () => {
    let copyWorks = false;
    const { writeText } = stubNavigator(undefined, () => (copyWorks ? Promise.resolve() : Promise.reject(new Error('x'))));
    await renderScreen(BlogShareButton, { url: URL_, title: 'Cómo pedir' });
    await press(getButton('Compartir'));
    await flush();
    expect(status()).toContain('No pudimos copiar el enlace');
    copyWorks = true;
    await press(getButton('Compartir'));
    await flush();
    expect(writeText).toHaveBeenLastCalledWith(URL_);
    expect(status()).toBe('Enlace copiado.');
  });
});

describe('R1: one list of HTML tags', () => {
  it('reads as HTML every tag the sanitizer keeps, except the <br /> of plain text', async () => {
    const { ALLOWED_TAGS } = await import('../lib/sanitize');
    const { HTML_TAG_NAMES } = await import('../lib/textBlocks');
    expect([...HTML_TAG_NAMES].sort()).toEqual(ALLOWED_TAGS.filter((t) => t !== 'br').sort());
  });
});
