// ============================================================
// A disabled form button stays readable (TG-135, V08).
//
// "Enviar solicitud" of /empresas/registro was faded with opacity 0.7 over
// --border-light, which left its white text at 1.10:1. ui/Button, which
// FormButton uses, draws a disabled button with --text-secondary on --border,
// no opacity. This reads both tokens from globals.css and checks 4.5:1 in the light theme, the dark
// theme and the system-dark fallback, like textContrast.test.ts.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(join(__dirname, '..', 'app', 'globals.css'), 'utf8');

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

/** The rule of a disabled button in ui.module.css. */
const DISABLED = readFileSync(join(__dirname, '../components/ui/ui.module.css'), 'utf8').match(/\.button:disabled \{([^}]*)\}/)?.[1] ?? '';
const tokenOf = (property: string) => DISABLED.match(new RegExp(`(?:^|\\s)${property}: var\\((--[a-z-]+)\\);`))?.[1];

describe('disabled form button (TG-135, V08)', () => {
  const text = tokenOf('color');
  const background = tokenOf('background');

  it('is drawn with theme variables and is never faded', () => {
    expect(text).toBeDefined();
    expect(background).toBeDefined();
    expect(DISABLED).not.toContain('opacity');
  });

  it.each([
    ['light', ':root'],
    ['dark', '[data-theme="dark"]'],
    ['system dark', ':root:not([data-theme="light"]):not([data-theme="dark"])'],
  ])('%s: its text reaches 4.5:1 on its background', (_name, selector) => {
    const theme = tokens(selector);
    expect(theme[text!], text).toBeDefined();
    expect(theme[background!], background).toBeDefined();
    const ratio = contrast(theme[text!]!, theme[background!]!);
    expect(ratio, `${text} ${theme[text!]} on ${background} ${theme[background!]}`).toBeGreaterThanOrEqual(4.5);
  });

  it('the faded button it replaces was far below that', () => {
    // White on --border-light at opacity 0.7 over the card: the V08 measure.
    expect(contrast('#ffffff', tokens(':root')['--border-light']!)).toBeLessThan(1.2);
  });
});
