// ============================================================
// The gray text of the web reads at WCAG AA (TG-57).
//
// Lighthouse found the tertiary text (subtitles, dates, breadcrumbs, the
// footer titles and the copyright) at 2.5-3.36:1, below the 4.5:1 that small
// text needs. This reads the theme tokens from globals.css and checks the
// secondary and tertiary text against every background of the same theme, in
// the light theme, the dark theme and the system-dark fallback.
// ============================================================

import { readFileSync } from 'node:fs';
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
