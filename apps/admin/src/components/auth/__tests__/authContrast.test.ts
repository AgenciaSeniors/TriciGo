// ============================================================
// The panel's way in (AuthShell and the five entry pages) reaches WCAG AA in the
// light and the dark theme. Colors are read from the real sources: the theme
// tokens of globals.css (:root and .dark), the TriciGo Tailwind preset and
// Tailwind's own palette. Translucent colors are blended over the surface they
// are drawn on, as the browser does.
// ============================================================

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import tailwindColors from 'tailwindcss/colors';
import preset from '@tricigo/theme/tailwind-preset';

type RGB = [number, number, number];

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const css = readFileSync(here('../../../app/globals.css'), 'utf8');

function tokens(selector: ':root' | '.dark'): Record<string, RGB> {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('}', start));
  const out: Record<string, RGB> = {};
  for (const m of block.matchAll(/--([a-z-]+):\s*(\d+)\s+(\d+)\s+(\d+);/g)) {
    out[m[1]!] = [Number(m[2]), Number(m[3]), Number(m[4])];
  }
  return out;
}

function hex(h: string): RGB {
  const n = h.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16)) as RGB;
}

const presetColors = (preset as { theme: { extend: { colors: Record<string, Record<string, string>> } } }).theme.extend
  .colors;
const primary = (shade: number) => hex(presetColors.primary![String(shade)]!);
const neutral = (shade: number) => hex(presetColors.neutral![String(shade)]!);
const tw = (name: 'red' | 'emerald', shade: number) =>
  hex((tailwindColors as unknown as Record<string, Record<string, string>>)[name]![String(shade)]!);

/** `fg` at `alpha` drawn over `bg`. */
function over(fg: RGB, alpha: number, bg: RGB): RGB {
  return fg.map((c, i) => c * alpha + bg[i]! * (1 - alpha)) as RGB;
}

function luminance([r, g, b]: RGB): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: RGB, b: RGB): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = 4.5;
/** Borders that identify a field, focus indicators and icons (WCAG 1.4.11). */
const UI = 3;

describe.each([
  ['light', tokens(':root')],
  ['dark', tokens('.dark')],
] as const)('%s theme', (theme, v) => {
  const dark = theme === 'dark';
  const card = v['surface-elevated']!;
  const page = v['surface-sunken']!;
  const field = v['surface']!;
  const link = dark ? primary(400) : primary(700);

  it('found the tokens', () => {
    for (const name of ['surface', 'surface-elevated', 'surface-sunken', 'surface-inverse', 'ink', 'ink-muted', 'ink-subtle', 'ink-inverse']) {
      expect(v[name], name).toBeDefined();
    }
  });

  it('text on the card, the page and the fields', () => {
    expect(contrast(v.ink!, card)).toBeGreaterThanOrEqual(TEXT);
    expect(contrast(v['ink-muted']!, card)).toBeGreaterThanOrEqual(TEXT);
    // The "Panel de administración" line and the help line sit on the page itself.
    expect(contrast(v['ink-muted']!, page)).toBeGreaterThanOrEqual(TEXT);
    expect(contrast(v.ink!, field)).toBeGreaterThanOrEqual(TEXT);
    expect(contrast(v['ink-subtle']!, field)).toBeGreaterThanOrEqual(TEXT); // placeholder
    // The password rules list sits on bg-surface.
    expect(contrast(v['ink-muted']!, field)).toBeGreaterThanOrEqual(TEXT);
  });

  it('orange links ("¿Olvidaste tu contraseña?", help) on the card and on the page', () => {
    expect(contrast(link, card)).toBeGreaterThanOrEqual(TEXT);
    expect(contrast(link, page)).toBeGreaterThanOrEqual(TEXT);
  });

  it('the Google button, also on hover', () => {
    const button = v['surface-inverse']!;
    expect(contrast(v['ink-inverse']!, button)).toBeGreaterThanOrEqual(TEXT);
    expect(contrast(v['ink-inverse']!, over(button, 0.9, card))).toBeGreaterThanOrEqual(TEXT);
    // It stands out from the card it sits on.
    expect(contrast(button, card)).toBeGreaterThanOrEqual(UI);
  });

  it('the orange button keeps the brand orange with near-black text, also on hover', () => {
    expect(contrast(neutral(950), primary(500))).toBeGreaterThanOrEqual(TEXT);
    expect(contrast(neutral(950), primary(600))).toBeGreaterThanOrEqual(TEXT);
  });

  it('the outlined button: its text and its border', () => {
    expect(contrast(v.ink!, card)).toBeGreaterThanOrEqual(TEXT);
    expect(contrast(over(v['ink-subtle']!, 0.8, card), card)).toBeGreaterThanOrEqual(UI);
  });

  it('field borders, the focus border and the invalid border', () => {
    expect(contrast(over(v['ink-subtle']!, 0.8, field), field)).toBeGreaterThanOrEqual(UI);
    expect(contrast(over(v['ink-subtle']!, 0.8, field), card)).toBeGreaterThanOrEqual(UI);
    expect(contrast(primary(500), field)).toBeGreaterThanOrEqual(UI);
    expect(contrast(dark ? tw('red', 400) : tw('red', 600), field)).toBeGreaterThanOrEqual(UI);
  });

  it('the error message on its red tint', () => {
    const tint = over(tw('red', 500), 0.1, card);
    expect(contrast(dark ? tw('red', 300) : tw('red', 700), tint)).toBeGreaterThanOrEqual(TEXT);
  });

  it('a met password rule', () => {
    expect(contrast(dark ? tw('emerald', 400) : tw('emerald', 700), field)).toBeGreaterThanOrEqual(TEXT);
  });

  it('the icon above the title', () => {
    expect(contrast(link, over(primary(500), 0.1, card))).toBeGreaterThanOrEqual(UI);
  });
});

describe('the entry pages follow the theme', () => {
  const pages = [
    '../../../app/login/page.tsx',
    '../../../app/forgot-password/page.tsx',
    '../../../app/reset-password/page.tsx',
    '../../../app/sin-acceso/page.tsx',
    '../../../app/invitacion/[token]/page.tsx',
    '../../../app/invitacion/[token]/InvitationCodeForm.tsx',
    '../AuthShell.tsx',
  ];

  it.each(pages)('%s has no fixed dark background or white text', (path) => {
    const source = readFileSync(here(path), 'utf8');
    expect(source).not.toMatch(/\bbg-neutral-(800|900|950)\b/);
    expect(source).not.toMatch(/\btext-white\b/);
    expect(source).not.toMatch(/\bmin-h-screen\b/);
  });
});
