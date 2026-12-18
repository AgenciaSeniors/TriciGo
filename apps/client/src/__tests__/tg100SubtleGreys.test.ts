// ============================================================
// TG-100 (what was left) — the loose greys and the amber dollar.
//
// The audit of 8-12 measured, in the light theme, `#9ca3af` / `#999` /
// `neutral-400` at 2.2–2.8:1 in placeholders, dates, IDs and captions of the
// Expo-web panels and a few forms, `#6B7F8F` at 3.6–4.6:1 in the dark
// branches of those same panels, and the USD line of the wallet hero in
// `accent.warm` (#FFB547) at 1.4–1.8:1 on the white/cream card.
//
// The tests read the colours the code really paints (the palette objects and
// the style props of each file) and measure them on the surfaces each palette
// draws, with the brand glow on top where the card has one.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { colors, cubanDark, cubanLight, subtleText } from '@tricigo/theme';
import { blend, contrast, toHex } from './contrast';

const AA = 4.5;
const REPO = join(__dirname, '..', '..', '..', '..');
const read = (path: string) => readFileSync(join(REPO, path), 'utf8');

/** The worst-case orange glow: the glow colour at full strength over the card. */
function withGlow(bg: string, glow: string): string {
  const alpha = Number(/,\s*([\d.]+)\)$/.exec(glow)![1]);
  return blend(toHex(glow), alpha, bg);
}

describe('subtleText token', () => {
  const light = ['#FFFFFF', '#FAFAFA', '#F5F5F5', '#F9FAFB', '#F3F4F6', '#F0F0F0', cubanLight.bg.paper, cubanLight.bg.elev2];
  const dark = [cubanDark.bg.paper, cubanDark.bg.elev1, cubanDark.bg.elev2, '#1E2740', '#0E1322'];

  it.each(light)('light reaches 4.5:1 on %s', (bg) => {
    expect(contrast(subtleText.light, bg)).toBeGreaterThanOrEqual(AA);
  });

  it.each(dark)('dark reaches 4.5:1 on %s, and beats the old #6B7F8F', (bg) => {
    expect(contrast(subtleText.dark, bg)).toBeGreaterThanOrEqual(AA);
    expect(contrast(subtleText.dark, bg)).toBeGreaterThan(contrast('#6B7F8F', bg));
  });
});

// ---------- the Expo-web panels: `const c = isDark ? {…} : {…}` ----------

/** Text keys and surface keys of the inline palettes. */
const TEXT_KEYS = ['text', 'textMuted', 'textSubtle', 'textFaint'];
const SURFACE_KEYS = ['bg', 'panel', 'surface', 'surfaceAlt', 'elevated', 'pressed', 'sectionBg', 'inputBg', 'mapBg'];

/** Resolve a palette value: a hex literal or a `subtleText.light|dark` / `colors.text.*` reference. */
function resolve(expr: string): string {
  const literal = /^'(#[0-9a-fA-F]{3,6})'$/.exec(expr);
  if (literal) return literal[1]!;
  const refs: Record<string, string> = {
    'subtleText.light': subtleText.light,
    'subtleText.dark': subtleText.dark,
    'colors.text.secondary': colors.text.secondary,
    'colors.text.tertiary': colors.text.tertiary,
  };
  if (refs[expr]) return refs[expr];
  throw new Error(`Unknown palette value ${expr}`);
}

function parseObject(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(\w+):\s*([^,\n]+?)\s*(?=,|\n)/g)) out[m[1]!] = m[2]!.trim();
  return out;
}

/** Every `isDark ? {…} : {…}` palette with a `textSubtle` or `textFaint` in a file. */
function palettes(source: string): Array<{ dark: Record<string, string>; light: Record<string, string> }> {
  const found = [];
  for (const m of source.matchAll(/isDark\s*\?\s*\{([^{}]*)\}\s*:\s*\{([^{}]*)\}/g)) {
    if (!/text(Subtle|Faint)/.test(m[0])) continue;
    found.push({ dark: parseObject(m[1]!), light: parseObject(m[2]!) });
  }
  return found;
}

const PANEL_FILES = [
  'apps/client/app/(tabs)/index.tsx',
  'apps/client/app/(tabs)/rides.tsx',
  'apps/client/src/components/WebActiveRideView.tsx',
  'apps/client/src/components/WebAddressInput.tsx',
];

describe('Expo-web panel palettes', () => {
  it.each(PANEL_FILES)('every text colour of %s reaches 4.5:1 on its surfaces, in both themes', (file) => {
    const found = palettes(read(file));
    expect(found.length, 'no palette found').toBeGreaterThan(0);
    const failures: string[] = [];
    for (const p of found) {
      for (const [theme, palette] of Object.entries(p)) {
        const surfaces = SURFACE_KEYS.filter((k) => palette[k]).map((k) => [k, resolve(palette[k]!)] as const);
        for (const key of TEXT_KEYS.filter((k) => palette[k])) {
          const fg = resolve(palette[key]!);
          for (const [surface, bg] of surfaces) {
            const ratio = contrast(fg, bg);
            if (ratio < AA) failures.push(`${theme} ${key} ${fg} on ${surface} ${bg}: ${ratio.toFixed(2)}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('keeps the address chip on the always-white web map card readable', () => {
    const index = read('apps/client/app/(tabs)/index.tsx');
    const chip = /centerAddressLoading \? \([\s\S]*?Punto de destino/.exec(index)![0];
    const greys = [...chip.matchAll(/\bcolor: ([^,}]+)/g)].map((m) => resolve(m[1]!.trim()));
    expect(greys.length).toBeGreaterThan(0);
    for (const fg of greys) expect(contrast(fg, '#FFFFFF'), fg).toBeGreaterThanOrEqual(AA);
  });
});

// ---------- the amber dollar on the wallet hero ----------

const tokenSets = { light: cubanLight, dark: cubanDark } as const;
/** The hero gradient of the two wallets, from top-left to bottom-right, per theme. */
const HERO = { light: ['#FFFFFF', '#FFFBF5'], dark: ['#11172A', '#18203A'] } as const;

function tokenPath(expr: string, theme: 'light' | 'dark'): string {
  const path = /^(?:tokens|palette)\.(.+)$/.exec(expr);
  if (!path) throw new Error(`Not a palette token: ${expr}`);
  let value: unknown = tokenSets[theme];
  for (const part of path[1]!.split('.')) value = (value as Record<string, unknown>)[part];
  if (typeof value !== 'string') throw new Error(`${expr} is not a colour in ${theme}`);
  return value;
}

describe.each([
  ['rider', 'apps/client/app/(tabs)/wallet.tsx', /\{heroSubtitle\}/],
  ['driver', 'apps/driver/app/(tabs)/wallet.tsx', /\{balanceUsdLine\}/],
])('%s wallet hero: the dollar line', (_who, file, content) => {
  const source = read(file);
  const textOpen = source.slice(0, content.exec(source)!.index);
  const lastText = textOpen.slice(textOpen.lastIndexOf('<Text'));
  const expr = /\bcolor: ([\w.]+)/.exec(lastText)![1]!;

  it.each(['light', 'dark'] as const)('reaches 4.5:1 on the %s card, glow included', (theme) => {
    const fg = tokenPath(expr, theme);
    for (const bg of HERO[theme]) {
      expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(AA);
      const glowed = withGlow(bg, tokenSets[theme].accent.orangeGlow);
      expect(contrast(fg, glowed), `${fg} on ${glowed}`).toBeGreaterThanOrEqual(AA);
    }
  });
});
