// ============================================================
// The gray text and the orange text of the web read at WCAG AA (TG-57).
//
// Lighthouse found the tertiary text (subtitles, dates, breadcrumbs, the
// footer titles and the copyright) at 2.5-3.36:1, below the 4.5:1 that small
// text needs. This reads the theme tokens from globals.css and checks the
// secondary and tertiary text against every background of the same theme, in
// the light theme, the dark theme and the system-dark fallback.
// ============================================================

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tricigo/api', () => ({ useFeatureFlag: () => true }));

import { WebFooter } from '../app/web-footer';

const CSS = readFileSync(join(__dirname, '..', 'app', 'globals.css'), 'utf8');

/** The custom properties declared in the first block that starts with `selector {`. */
function tokens(selector: string): Record<string, string> {
  const start = CSS.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no block ${selector}`);
  const body = CSS.slice(start, CSS.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[a-z-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)) out[m[1]!] = m[2]!.toLowerCase();
  return out;
}

function luminance(hex: string): number {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const BACKGROUNDS = ['--bg', '--bg-light', '--bg-page', '--bg-card', '--bg-hover'];
const LIGHT = tokens(':root');
const DARK = tokens('[data-theme="dark"]');
const SYSTEM_DARK = tokens(':root:not([data-theme="light"]):not([data-theme="dark"])');

describe('gray text contrast (TG-57)', () => {
  it.each([
    ['light', LIGHT],
    ['dark', DARK],
    ['system dark', SYSTEM_DARK],
  ])('%s: secondary and tertiary text reach 4.5:1 on every background', (_name, theme) => {
    for (const text of ['--text-secondary', '--text-tertiary']) {
      for (const bg of BACKGROUNDS) {
        expect(theme[text], `${text}`).toBeDefined();
        expect(theme[bg], `${bg}`).toBeDefined();
        const ratio = contrast(theme[text]!, theme[bg]!);
        expect(ratio, `${text} ${theme[text]} on ${bg} ${theme[bg]}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('light: the tertiary text also reaches 4.5:1 on --border-light, used as a background', () => {
    expect(contrast(LIGHT['--text-tertiary']!, LIGHT['--border-light']!)).toBeGreaterThanOrEqual(4.5);
  });

  it('the system-dark fallback uses the same grays as the dark theme', () => {
    expect(SYSTEM_DARK['--text-tertiary']).toBe(DARK['--text-tertiary']);
    expect(SYSTEM_DARK['--text-secondary']).toBe(DARK['--text-secondary']);
  });

  it('dark: a switch that is off stands out from the card, and its white knob from it (TG-125)', () => {
    for (const theme of [DARK, SYSTEM_DARK]) {
      expect(contrast(theme['--switch-off']!, theme['--bg-card']!)).toBeGreaterThanOrEqual(3);
      expect(contrast(theme['--switch-off']!, '#ffffff')).toBeGreaterThanOrEqual(3);
    }
  });

  it('the footer legal line is not faded below the tertiary color', () => {
    const html = renderToString(React.createElement(WebFooter));
    const line = html.match(/<div class="footer-copy" style="([^"]*)">TriciGo es un servicio operado/);
    expect(line, 'footer legal line').not.toBeNull();
    expect(line![1]).not.toMatch(/opacity/);
  });
});

/** A tint of `hex` at `alpha` over `bg`, as the browser paints rgba(...) on a background. */
function over(hex: string, alpha: number, bg: string): string {
  const parse = (h: string) => [0, 2, 4].map((i) => parseInt(h.replace('#', '').slice(i, i + 2), 16));
  const [f, b] = [parse(hex), parse(bg)];
  return `#${f.map((c, i) => Math.round(alpha * c + (1 - alpha) * b[i]!).toString(16).padStart(2, '0')).join('')}`;
}

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

describe('orange text and orange buttons (TG-57)', () => {
  it.each([
    ['light', LIGHT],
    ['dark', DARK],
    ['system dark', SYSTEM_DARK],
  ])('%s: orange text reaches 4.5:1 on every background and on the orange tints', (_name, theme) => {
    const text = theme['--primary-text'];
    expect(text, '--primary-text').toBeDefined();
    const surfaces = BACKGROUNDS.map((bg) => theme[bg]!);
    const tints = ['--bg', '--bg-light', '--bg-card'].flatMap((bg) => [0.1, 0.2].map((a) => over(theme['--primary']!, a, theme[bg]!)));
    for (const bg of [...surfaces, ...tints]) {
      expect(contrast(text!, bg), `--primary-text ${text} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each([
    ['light', LIGHT],
    ['dark', DARK],
    ['system dark', SYSTEM_DARK],
  ])('%s: the text on an orange button reaches 4.5:1, also on hover', (_name, theme) => {
    for (const fill of ['--primary', '--primary-dark']) {
      expect(contrast(theme['--on-primary']!, theme[fill]!), `--on-primary on ${fill}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('orange text on a surface that stays white in every theme reaches 4.5:1, and no theme changes it', () => {
    expect(contrast(LIGHT['--primary-on-white']!, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(DARK['--primary-on-white']).toBeUndefined();
    expect(SYSTEM_DARK['--primary-on-white']).toBeUndefined();
  });

  it('the brand orange reaches the 3:1 of large text on every background, for --primary-display', () => {
    expect(CSS).toMatch(/--primary-display:\s*var\(--primary\);/);
    for (const theme of [LIGHT, DARK, SYSTEM_DARK]) {
      for (const bg of BACKGROUNDS) {
        expect(contrast(theme['--primary']!, theme[bg]!), `--primary on ${bg}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('the brand orange itself does not change', () => {
    expect(LIGHT['--primary']).toBe('#ff4d00');
    expect(DARK['--primary']).toBe('#ff6d38');
    expect(SYSTEM_DARK['--primary-text']).toBe(DARK['--primary-text']);
  });

  it('no text in the web uses the brand orange as its color', () => {
    const offenders: string[] = [];
    for (const path of sourceFiles(SRC)) {
      readFileSync(path, 'utf8').split('\n').forEach((line, i) => {
        // `color:` itself, not border-color or backgroundColor.
        for (const m of line.matchAll(/(?<![A-Za-z-])color\s*:\s*([^,;}]*)/g)) {
          if (/var\(--primary\)(?![-\w])/.test(m[1]!)) offenders.push(`${path.slice(SRC.length)}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it('no orange button has white text', () => {
    const FILL = /background(?:Color)?\s*:\s*([^,\n}]*)/;
    const WHITE = /['"](#fff|#ffffff|white)['"]/i;
    const ORANGE = /var\(--primary\)(?!-)|var\(--gradient-primary\)|var\(--primary-dark\)|#ff4d00/i;
    const offenders: string[] = [];
    for (const path of sourceFiles(SRC).filter((p) => /\.tsx?$/.test(p))) {
      const source = readFileSync(path, 'utf8');
      for (const m of source.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
        const bg = m[1]!.match(FILL)?.[1] ?? '';
        const color = m[1]!.match(/(?<![A-Za-z-])color\s*:\s*([^,\n}]*)/)?.[1] ?? '';
        // A fixed orange fill with a fixed white text. Fills and colors that depend on a
        // condition were set by hand: white only where the fill is not orange.
        if (ORANGE.test(bg) && !bg.includes('?') && WHITE.test(color) && !color.includes('?')) {
          offenders.push(`${path.slice(SRC.length)}:${source.slice(0, m.index).split('\n').length}`);
        }
      }
    }
    for (const rule of ['.btn-primary-solid', '.btn-primary', '.rides-filter-tab--active']) {
      const body = CSS.slice(CSS.indexOf(`${rule} {`), CSS.indexOf('}', CSS.indexOf(`${rule} {`)));
      if (!/color:\s*var\(--on-primary\)/.test(body)) offenders.push(`globals.css ${rule}`);
    }
    expect(offenders).toEqual([]);
  });
});
