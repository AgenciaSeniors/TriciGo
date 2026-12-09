// ============================================================
// TG-100 — every grey text token of the rider and driver apps is readable
// on the surfaces it is drawn on.
//
// WCAG 2.x AA asks 4.5:1 for normal text. The secondary and subtle inks of
// the light themes sat at 1.8–4.2:1 (`#6B7F8F`, `#A9B4BC`, `#94A3B8`,
// `neutral-400` in `<Text color="tertiary">` and the input placeholder).
//
// Light tokens must reach 4.5:1 on every light surface of their palette.
// Dark tokens are TG-101's: the ones that already pass must keep passing, and
// the ones that do not are listed in DARK_KNOWN_BELOW_AA with today's worst
// value as a floor, so nothing here makes them worse.
// ============================================================

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  colors,
  cubanDark,
  cubanLight,
  darkColors,
  driverDarkColors,
  driverLightColors,
  driverMapDarkColors,
  driverStandardLightColors,
  midnightEmberMap,
  midnightEmberScreen,
} from '@tricigo/theme';

const AA = 4.5;
const REPO = join(__dirname, '..', '..', '..', '..');

interface PresetColors {
  neutral: Record<string, string>;
  cuban: Record<string, string>;
  'cuban-dark': Record<string, string>;
}
const preset = createRequire(import.meta.url)('@tricigo/theme/tailwind-preset') as {
  theme: { extend: { colors: PresetColors } };
};
const presetColors = preset.theme.extend.colors;

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`Not an opaque hex colour: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => channel(parseInt(full.slice(i, i + 2), 16)));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** A text colour and the surfaces it is drawn on. */
interface TextCase {
  token: string;
  fg: string;
  surfaces: Record<string, string>;
}

function worst(c: TextCase): { surface: string; ratio: number } {
  return Object.entries(c.surfaces)
    .map(([surface, bg]) => ({ surface, ratio: contrast(c.fg, bg) }))
    .sort((a, b) => a.ratio - b.ratio)[0]!;
}

function cases(palette: string, text: Record<string, string>, surfaces: Record<string, string>, skip: string[] = []): TextCase[] {
  return Object.entries(text)
    .filter(([name]) => !skip.includes(name))
    .map(([name, fg]) => ({ token: `${palette}.${name}`, fg, surfaces }));
}

// ---------- the colours `<Text color=…>` and `<Input>` really paint ----------

/** `text-neutral-600` → the preset hex; `text-[#666666]` → `#666666`. */
function classColor(cls: string): string {
  const arbitrary = /^text-\[(#[0-9a-fA-F]{3,6})\]$/.exec(cls);
  if (arbitrary) return arbitrary[1]!;
  const scale = /^text-neutral-(\d+)$/.exec(cls);
  if (scale) return presetColors.neutral[scale[1]!]!;
  throw new Error(`Unknown text class ${cls}`);
}

// `muted` has no caller; `inverse`, `accent` and `error` are not greys.
const textComponentGreys = ['primary', 'secondary', 'tertiary'] as const;

/** Light and dark colour of the grey `color` props of packages/ui/src/Text.tsx. */
function textComponentColors(): Record<string, { light: string; dark: string }> {
  const src = readFileSync(join(REPO, 'packages/ui/src/Text.tsx'), 'utf8');
  const block = /const colorClasses = \{([\s\S]*?)\} as const;/.exec(src);
  if (!block) throw new Error('colorClasses not found in Text.tsx');
  const out: Record<string, { light: string; dark: string }> = {};
  for (const m of block[1]!.matchAll(/(\w+): '([^']+)'/g)) {
    if (!(textComponentGreys as readonly string[]).includes(m[1]!)) continue;
    const classes = m[2]!.split(/\s+/);
    const light = classes.find((c) => c.startsWith('text-') && !c.startsWith('dark:'));
    const dark = classes.find((c) => c.startsWith('dark:text-'))?.slice('dark:'.length);
    if (!light) throw new Error(`No light text class for ${m[1]} in Text.tsx`);
    out[m[1]!] = { light: classColor(light), dark: dark ? classColor(dark) : classColor(light) };
  }
  return out;
}

/** The light-theme placeholder colour of packages/ui/src/Input.tsx. */
function inputLightPlaceholder(): string {
  const src = readFileSync(join(REPO, 'packages/ui/src/Input.tsx'), 'utf8');
  const m = /const placeholderColor = isDark \? [^:]+ : ([^;]+);/.exec(src);
  if (!m) throw new Error('placeholderColor not found in Input.tsx');
  const expr = m[1]!.trim();
  if (expr === 'colors.text.tertiary') return colors.text.tertiary;
  const literal = /^'(#[0-9a-fA-F]{3,6})'$/.exec(expr);
  if (literal) return literal[1]!;
  throw new Error(`Unrecognised placeholder colour expression: ${expr}`);
}

const textComponent = textComponentColors();
// `<Text>` and `<Input>` are drawn on the rider's cream, white cards and the
// neutral greys of the legacy screens.
const textComponentLightSurfaces = {
  white: '#FFFFFF',
  cubanPaper: cubanLight.bg.paper,
  cubanElev2: cubanLight.bg.elev2,
  neutral50: presetColors.neutral['50']!,
  neutral100: presetColors.neutral['100']!,
};
const textComponentDarkSurfaces = {
  ...darkColors.background,
  cubanPaper: cubanDark.bg.paper,
  cubanElev1: cubanDark.bg.elev1,
  cubanElev2: cubanDark.bg.elev2,
};

// ---------- the cases ----------

const LIGHT: TextCase[] = [
  ...cases('cubanLight.ink', cubanLight.ink, cubanLight.bg),
  ...cases('preset.cuban', { 'ink-1': presetColors.cuban['ink-1']!, 'ink-2': presetColors.cuban['ink-2']!, 'ink-3': presetColors.cuban['ink-3']! }, {
    paper: presetColors.cuban.paper!,
    elev1: presetColors.cuban.elev1!,
    elev2: presetColors.cuban.elev2!,
  }),
  ...cases('colors.text', colors.text, colors.background, ['inverse', 'accent']).map((c) => ({
    ...c,
    surfaces: { primary: colors.background.primary, secondary: colors.background.secondary, tertiary: colors.background.tertiary },
  })),
  ...cases('driverLightColors.text', driverLightColors.text, {
    primary: driverLightColors.background.primary,
    secondary: driverLightColors.background.secondary,
    tertiary: driverLightColors.background.tertiary,
  }, ['inverse', 'accent']),
  ...cases('driverStandardLightColors.text', driverStandardLightColors.text, driverStandardLightColors.background, ['inverse', 'accent']),
  ...cases('midnightEmberScreen.text', midnightEmberScreen.text, midnightEmberScreen.bg, ['inverse', 'onAccent']),
  ...textComponentGreys.map((name) => ({
    token: `<Text color="${name}"> light`,
    fg: textComponent[name]!.light,
    surfaces: textComponentLightSurfaces,
  })),
  { token: '<Input> light placeholder', fg: inputLightPlaceholder(), surfaces: { inputBg: '#FFFFFF' } },
];

const DARK: TextCase[] = [
  ...cases('cubanDark.ink', cubanDark.ink, cubanDark.bg),
  ...cases('preset.cuban-dark', {
    'ink-1': presetColors['cuban-dark']['ink-1']!,
    'ink-2': presetColors['cuban-dark']['ink-2']!,
    'ink-3': presetColors['cuban-dark']['ink-3']!,
  }, {
    paper: presetColors['cuban-dark'].paper!,
    elev1: presetColors['cuban-dark'].elev1!,
    elev2: presetColors['cuban-dark'].elev2!,
  }),
  ...cases('darkColors.text', darkColors.text, darkColors.background, ['inverse', 'accent']),
  ...cases('driverDarkColors.text', driverDarkColors.text, driverDarkColors.background, ['inverse', 'accent']),
  ...cases('driverMapDarkColors.text', driverMapDarkColors.text, driverMapDarkColors.background, ['inverse', 'accent']),
  ...cases('midnightEmberMap.text', midnightEmberMap.text, midnightEmberMap.bg, ['inverse', 'onAccent']),
  ...textComponentGreys.map((name) => ({
    token: `<Text color="${name}"> dark`,
    fg: textComponent[name]!.dark,
    surfaces: textComponentDarkSurfaces,
  })),
];

/**
 * Dark tokens below AA today (TG-101 owns dark surfaces). The number is the
 * worst ratio measured on 2026-12-09: a change may raise it, never lower it.
 */
const DARK_KNOWN_BELOW_AA: Record<string, number> = {
  'cubanDark.ink.subtle': 3.87,
  'preset.cuban-dark.ink-3': 3.87,
  'darkColors.text.tertiary': 4.29,
  'driverDarkColors.text.tertiary': 2.9,
  'driverMapDarkColors.text.tertiary': 2.6,
  'midnightEmberMap.text.tertiary': 3.87,
  '<Text color="tertiary"> dark': 4.29,
};

describe('contrast()', () => {
  it('matches the WCAG reference values', () => {
    expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrast('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
    // The old light subtle ink on white, as reported in TG-100.
    expect(contrast('#A9B4BC', '#FFFFFF')).toBeCloseTo(2.11, 2);
  });
});

describe('light theme grey text reaches AA (TG-100)', () => {
  it.each(LIGHT.map((c) => [c.token, c] as const))('%s', (_name, c) => {
    const w = worst(c);
    expect(w.ratio, `${c.token} ${c.fg} on ${w.surface} ${c.surfaces[w.surface]}`).toBeGreaterThanOrEqual(AA);
  });

  it('keeps the hierarchy: secondary is darker than subtle, primary darker than both', () => {
    const onWhite = (fg: string) => contrast(fg, '#FFFFFF');
    expect(onWhite(cubanLight.ink.primary)).toBeGreaterThan(onWhite(cubanLight.ink.secondary));
    // A step the eye can see: at least 1.3× between the two lower levels.
    expect(onWhite(cubanLight.ink.secondary) / onWhite(cubanLight.ink.subtle)).toBeGreaterThanOrEqual(1.3);
    expect(onWhite(textComponent.secondary!.light) / onWhite(textComponent.tertiary!.light)).toBeGreaterThanOrEqual(1.3);
    expect(onWhite(midnightEmberScreen.text.secondary) / onWhite(midnightEmberScreen.text.tertiary)).toBeGreaterThanOrEqual(1.3);
  });

  it('keeps the preset and colors.ts in step', () => {
    expect(presetColors.cuban['ink-1']).toBe(cubanLight.ink.primary);
    expect(presetColors.cuban['ink-2']).toBe(cubanLight.ink.secondary);
    expect(presetColors.cuban['ink-3']).toBe(cubanLight.ink.subtle);
    expect(presetColors['cuban-dark']['ink-3']).toBe(cubanDark.ink.subtle);
  });

  it('leaves the cool dusk accent, used for dividers and markers, as it was', () => {
    expect(cubanLight.accent.dusk).toBe('#6B7F8F');
    expect(presetColors.cuban.dusk).toBe('#6B7F8F');
  });
});

describe('dark theme grey text does not get worse', () => {
  it.each(DARK.map((c) => [c.token, c] as const))('%s', (_name, c) => {
    const w = worst(c);
    const floor = DARK_KNOWN_BELOW_AA[c.token] ?? AA;
    expect(w.ratio, `${c.token} ${c.fg} on ${w.surface} ${c.surfaces[w.surface]}`).toBeGreaterThanOrEqual(floor - 0.005);
  });

  it('lists only real tokens as known exceptions', () => {
    const tokens = new Set(DARK.map((c) => c.token));
    for (const name of Object.keys(DARK_KNOWN_BELOW_AA)) expect(tokens, name).toContain(name);
  });
});
