// ============================================================
// The site's 404 page (app/not-found.tsx), TG-16.
//
// Next's default one is in English and titles the tab "404: This page could not
// be found.". Ours is in Spanish in the HTML the server sends, follows the
// language saved in the browser like the rest of the site, and its text can be
// read in the light and the dark theme.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { renderToString } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import NotFound, { metadata } from '../app/not-found';

const CSS = readFileSync(join(__dirname, '..', 'app', 'globals.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The HTML the server sends. */
function serverPage(): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = renderToString(<NotFound />);
  return root;
}

const unmounts: (() => void)[] = [];
afterEach(async () => {
  await act(async () => unmounts.splice(0).forEach((unmount) => unmount()));
  await i18n.changeLanguage('es');
});

/** The page in the browser, once mounted: the language saved there applies from then on. */
async function browserPage(): Promise<HTMLElement> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<NotFound />));
  unmounts.push(() => {
    root.unmount();
    container.remove();
  });
  return container;
}

function waysOut(html: HTMLElement): (string | null)[][] {
  return [...html.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent]);
}

describe('the 404 page', () => {
  it('leaves room for long words on narrow screens without hiding overflow', () => {
    const page = serverPage().querySelector('main')!;
    const title = page.querySelector('h1')!;
    // jsdom cannot measure font metrics. See docs/qa/tg17/not-found for the browser checks.
    expect(declared(page, 'padding')).toBe('4rem min(5vw, 1.5rem)');
    expect(declared(page, 'overflow-wrap')).toBe('anywhere');
    expect(declared(title, 'font-size')).toBe('clamp(1.25rem, 0.5rem + 7.5vw, 2rem)');
    expect(declared(title, 'white-space')).not.toBe('nowrap');
  });

  it('titles the tab in Spanish', () => {
    expect(metadata.title).toBe('Página no encontrada');
  });

  // The web's useTranslation renders the server pass in Spanish, so hydration matches (TG-63).
  it.each(['es', 'en', 'pt'])('is in Spanish in the HTML the server sends, with %s chosen in the browser', async (language) => {
    await i18n.changeLanguage(language);
    const html = serverPage();
    expect(html.querySelector('h1')?.textContent).toBe('No encontramos esta página');
    expect(waysOut(html)).toEqual([
      ['/', 'Ir al inicio'],
      ['/blog', 'Ver el blog'],
    ]);
  });

  it.each([
    ['es', 'No encontramos esta página', 'Ir al inicio', 'Ver el blog'],
    ['en', "We can't find this page", 'Go to the home page', 'View the blog'],
    ['pt', 'Não encontramos esta página', 'Ir para o início', 'Ver o blog'],
  ])('has its message and its two ways out in %s once in the browser', async (language, title, home, blog) => {
    await i18n.changeLanguage(language);
    const html = await browserPage();
    expect(html.querySelector('h1')?.textContent).toBe(title);
    expect(waysOut(html)).toEqual([
      ['/', home],
      ['/blog', blog],
    ]);
  });
});

// ── Contrast ──

/** The declarations of every rule with this selector, in file order. */
function declarations(selector: string): Record<string, string> {
  const out: Record<string, string> = {};
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const rule of CSS.matchAll(new RegExp(`(?:^|[{}])\\s*${escaped}\\s*\\{([^}]*)\\}`, 'g'))) {
    for (const line of rule[1]!.split(';')) {
      const at = line.indexOf(':');
      if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
  }
  return out;
}

const LIGHT = declarations(':root');
const THEMES = {
  light: LIGHT,
  dark: { ...LIGHT, ...declarations('[data-theme="dark"]') },
  'system dark': { ...LIGHT, ...declarations(':root:not([data-theme="light"]):not([data-theme="dark"])') },
};

function luminance(hex: string): number {
  const full = /^#[0-9a-f]{3}$/i.test(hex) ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex;
  if (!/^#[0-9a-f]{6}$/i.test(full)) throw new Error(`not a plain colour: ${hex}`);
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** What an element declares for a property: its own style, or else its classes in `state`. */
function declared(el: HTMLElement, property: string, state = ''): string | undefined {
  const own = el.getAttribute('style')?.match(new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+)`))?.[1];
  if (own) return own.trim();
  const classes = [...el.classList].map((c) => `.${c}`);
  const rules = [...classes, ...(state ? classes.map((c) => `${c}${state}`) : [])].map((s) => declarations(s)[property]);
  return rules.filter(Boolean).at(-1);
}

describe.each(Object.entries(THEMES))('its text in the %s theme', (name, tokens) => {
  /** The colour as it is painted: a translucent background over the one behind it. */
  const color = (value: string | undefined, behind: string): string => {
    if (!value || value === 'transparent') return behind;
    const token = value.match(/^var\((--[\w-]+)\)$/)?.[1];
    const own = token ? tokens[token]! : value;
    const rgba = own.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/)?.slice(1).map(Number);
    if (!rgba) return own;
    const mix = (i: number) => rgba[i]! * rgba[3]! + parseInt(behind.slice(1 + 2 * i, 3 + 2 * i), 16) * (1 - rgba[3]!);
    return `#${[0, 1, 2].map((i) => Math.round(mix(i)).toString(16).padStart(2, '0')).join('')}`;
  };

  it('has its own colours', () => {
    expect(tokens['--bg']).toBe(name === 'light' ? '#ffffff' : '#0d0d1a');
  });

  it.each(['', ':hover:not(:disabled)', ':focus-visible'])('reads at 4.5:1 or more %s', (state) => {
    const texts = [...serverPage().querySelectorAll<HTMLElement>('p, h1, a')];
    expect(texts).toHaveLength(5);
    const low = texts
      .map((el) => {
        const background = color(declared(el, 'background', state), tokens['--bg']!);
        const ratio = contrast(color(declared(el, 'color', state), tokens['--text']!), background);
        return { text: el.textContent, ratio: Math.round(ratio * 100) / 100 };
      })
      .filter((t) => t.ratio < 4.5);
    expect(low).toEqual([]);
  });
});
