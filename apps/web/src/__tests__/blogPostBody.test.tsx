// ============================================================
// A blog post's body, call to action and share button (TG-128: F82, I15).
//
// The posts are plain text written in the admin. The page put that text in a
// div as HTML, so every line ran together in one paragraph: the "how to order"
// guide showed its four steps as one sentence. Now plain text is read into
// paragraphs and lists (lib/textBlocks.ts), HTML stays sanitized HTML, and
// each post ends with a way to book and to share it.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';

const blog = vi.hoisted(() => ({ view: vi.fn() }));
vi.mock('@/lib/blogView', () => ({ readBlogView: blog.view }));
// A change to the shared passenger listings must reach the article, too.
vi.mock('@/lib/storeLinks', () => ({
  PLAY_STORE_CLIENT: 'https://example.com/android',
  APP_STORE_CLIENT: 'https://example.com/ios',
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import BlogPostPage from '../app/blog/[slug]/page';

const GUIDE = `Pedir un viaje con TriciGo es fácil.

1. Abre la app y escribe a dónde vas.
2. Elige triciclo, moto o auto.
3. Revisa el precio y confirma.
4. Espera a tu conductor en el punto de recogida.

¿Dudas? Escríbenos a soporte@tricigo.com.`;

async function render(
  body: string,
  related: { id: string; slug: string; title_es: string }[] = [],
): Promise<string> {
  blog.view.mockResolvedValue({
    post: {
      id: 'p1',
      slug: 'como-pedir',
      title_es: 'Cómo pedir un viaje',
      excerpt_es: 'Guía.',
      body_es: body,
      cover_image_url: null,
      published_at: '2026-11-01T15:00:00Z',
      updated_at: null,
    },
    related,
  });
  return renderToString(await BlogPostPage());
}

beforeEach(() => blog.view.mockReset());

describe('blog post body', () => {
  // jsdom checks the layout rules. Chromium measurements are in docs/qa/tg17/article.
  it.each([
    ['plain text', GUIDE],
    ['HTML', '<p>Una dirección larga en el artículo.</p>'],
  ])('lets %s wrap and leaves room for booking and sharing', async (_, body) => {
    const root = document.createElement('div');
    root.innerHTML = await render(body);
    const main = root.querySelector('main')!;
    expect(main.style.overflowWrap).toBe('anywhere');
    expect(main.style.paddingInline).toBe('min(1.5rem, 5vw)');
    const panel = main.querySelector('section')!;
    expect(panel.getAttribute('style')).toContain('padding-inline:min(1.5rem, 5vw)');
    expect(panel.querySelector('a')!.getAttribute('href')).toBe('/book');
    expect(panel.querySelector('button')!.textContent).toBe('Compartir');
  });

  it('sizes related cards with the text while keeping every destination', async () => {
    const root = document.createElement('div');
    root.innerHTML = await render(GUIDE, [
      { id: 'a', slug: 'equipaje', title_es: 'Recomendaciones para tu viaje' },
      { id: 'b', slug: 'aeropuerto', title_es: 'Transporte al aeropuerto' },
    ]);
    const grid = root.querySelector('section h2 + div')!;
    expect(Array.from(grid.querySelectorAll('a'), link => link.getAttribute('href'))).toEqual([
      '/blog/equipaje',
      '/blog/aeropuerto',
    ]);
    expect(grid.getAttribute('style')).toContain('minmax(min(100%, 13.75rem), 1fr)');
  });

  it('shows the four steps of the guide as an ordered list', async () => {
    const html = await render(GUIDE);
    const root = document.createElement('div');
    root.innerHTML = html;
    // The first list of the page is the way back to the blog.
    const list = [...root.querySelectorAll('ol')].find((ol) => !ol.closest('nav'))!;
    expect(list.querySelectorAll('li')).toHaveLength(4);
    expect(list.textContent).toContain('Elige triciclo, moto o auto.');
    expect(html).toMatch(/<p[^>]*>[\s\S]*Pedir un viaje con TriciGo es fácil\.[\s\S]*<\/p>/);
    expect(html).toContain('href="mailto:soporte@tricigo.com"');
  });

  it('fits HTML images and long preformatted lines in the article column', async () => {
    const lines = 'Salida    Llegada\n' + 'A'.repeat(80);
    const root = document.createElement('div');
    root.innerHTML = await render(
      `<figure><img src="/map.png" alt="Mapa" width="1200" height="675"></figure><pre>${lines}</pre>`,
    );
    const article = root.querySelector('.blog-article-body');
    expect(article).not.toBeNull();
    const image = article!.querySelector('img')!;
    const pre = article!.querySelector('pre')!;
    expect(image.getAttribute('alt')).toBe('Mapa');
    expect(pre.textContent).toBe(lines);

    const style = document.createElement('style');
    style.textContent = readFileSync(join(__dirname, '../app/blog/[slug]/article.css'), 'utf8');
    document.head.append(style);
    document.body.append(root);
    try {
      expect(getComputedStyle(image).maxWidth).toBe('100%');
      expect(getComputedStyle(image).height).toBe('auto');
      expect(getComputedStyle(pre).whiteSpace).toBe('pre-wrap');
      expect(root.querySelector('main')!.style.overflowWrap).toBe('anywhere');
    } finally {
      style.remove();
      root.remove();
    }
    expect(await render(GUIDE)).not.toContain('blog-article-body');
  });

  it('keeps a body written in HTML, sanitized', async () => {
    const html = await render('<p>Hola</p><ul><li>uno</li></ul><script>alert(1)</script>');
    expect(html).toContain('<p>Hola</p><ul><li>uno</li></ul>');
    expect(html).not.toContain('<script>');
  });

  it.each([
    ['style', 'style="position:fixed;inset:0;z-index:9999"'],
    ['our own overlay class', 'class="modal-overlay"'],
  ])('does not let a post cover the page with a link (%s)', async (_, attribute) => {
    const root = document.createElement('div');
    root.innerHTML = await render(`<p>Hola</p><a href="https://example.com" title="Ver" ${attribute}>Ver</a>`);
    const link = root.querySelector('.blog-article-body a[href="https://example.com"]')!;
    expect(link.textContent).toBe('Ver');
    expect(link.getAttribute('title')).toBe('Ver');
    expect(link.hasAttribute('style')).toBe(false);
    expect(link.hasAttribute('class')).toBe(false);
  });

  it('never turns text into markup', async () => {
    const html = await render('Usa <x-tag onclick=alert(1)> si 3 < 5.\nOtra línea.');
    expect(html).not.toContain('<x-tag');
    expect(html).toContain('&lt;x-tag');
  });

  it('uses the shared passenger listings for the Android and iPhone downloads', async () => {
    const root = document.createElement('div');
    root.innerHTML = await render(GUIDE);
    const links = root.querySelectorAll('section[aria-label="Pide tu viaje"] a[target="_blank"]');
    expect(Array.from(links, link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Descargar la app para Android', 'https://example.com/android'],
      ['Descargar la app para iPhone', 'https://example.com/ios'],
    ]);
    for (const link of links) {
      expect(link.getAttribute('rel')?.split(/\s+/)).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));
    }
  });

  it('ends with a call to book and a way to share the post', async () => {
    const html = await render(GUIDE);
    expect(html).toMatch(/<a[^>]*href="\/book"[^>]*>Pedir un viaje<\/a>/);
    expect(html).toContain('Compartir');
  });
});
