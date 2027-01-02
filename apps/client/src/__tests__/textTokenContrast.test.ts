// ============================================================
// TG-100 — every grey text token of the rider and driver apps is readable
// on the surfaces it is drawn on.
//
// WCAG 2.x AA asks 4.5:1 for normal text. The secondary and subtle inks of
// the light themes sat at 1.8–4.2:1 (`#6B7F8F`, `#A9B4BC`, `#94A3B8`,
// `neutral-400` in `<Text color="tertiary">` and the input placeholder).
//
// Every token must reach 4.5:1 on every surface it is drawn on. The legacy dark
// greys (`darkColors.text`, `<Text>` in dark) are drawn on the navy of TG-101,
// not on the old surfaces of their own palette, which no screen paints (TG-7).
// The two that stay below AA belong to palettes nobody uses: NOBODY_USES, which
// is checked against the source of the apps.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blend, contrast } from './contrast';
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

/** The placeholder colours configured by packages/ui/src/Input.tsx. */
function inputPlaceholderCase(scheme: 'light' | 'dark'): TextCase {
  const src = readFileSync(join(REPO, 'packages/ui/src/Input.tsx'), 'utf8');
  const placeholder = /const placeholderColor = isDark \? '([^']+)' : colors.text.tertiary;/.exec(src);
  // The dark field is either an arbitrary hex (bg-[#141418]) or a cuban-dark preset token (bg-cuban-dark-elev1).
  const background = /const bgColor = isDark \? 'bg-(?:\[(#[0-9a-fA-F]{6})\]|cuban-dark-([\w-]+))' : 'bg-white';/.exec(src);
  if (!placeholder || !background) throw new Error('Input palette not found');
  const darkBg = background[1] ?? presetColors['cuban-dark'][background[2]!];
  if (!darkBg) throw new Error(`Unknown Input background bg-cuban-dark-${background[2]}`);
  return {
    token: `<Input> ${scheme} placeholder`,
    fg: scheme === 'dark' ? placeholder[1]! : colors.text.tertiary,
    surfaces: { inputBg: scheme === 'dark' ? darkBg : colors.brand.white },
  };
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
const navy = { cubanPaper: cubanDark.bg.paper, cubanElev1: cubanDark.bg.elev1, cubanElev2: cubanDark.bg.elev2 };
/** The tinted boxes that hold `<Text color="tertiary">`, over the page and over a sheet. */
const onNavy = (name: string, tint: string, alpha: number) => ({
  [`${name} on paper`]: blend(tint, alpha, navy.cubanPaper),
  [`${name} on elev1`]: blend(tint, alpha, navy.cubanElev1),
});
const textComponentDarkSurfaces: Record<string, string> = {
  ...navy,
  ...onNavy('long search notice', colors.brand.orange, 0.08),
  ...onNavy('driver without GPS', colors.error.DEFAULT, 0.12),
  ...onNavy('proposal of support', colors.primary[900], 0.2),
  // dark:bg-orange-950/30, Tailwind's own orange.
  ...onNavy('unread notice', '#431407', 0.3),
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
  inputPlaceholderCase('light'),
];

const DARK: TextCase[] = [
  inputPlaceholderCase('dark'),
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
  ...cases('darkColors.text', darkColors.text, textComponentDarkSurfaces, ['inverse', 'accent']),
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
 * Below AA, with the worst ratio measured on 2026-12-09, and nobody reads them: no screen uses these palettes.
 * The test under «dark theme grey text» fails the day one does.
 */
const NOBODY_USES: Record<string, number> = {
  'driverDarkColors.text.tertiary': 2.9,
  'driverMapDarkColors.text.tertiary': 2.6,
};

/** What no screen may use: the two palettes above, and the old dark surfaces the legacy greys are too faint on. */
const RETIRED = /\b(?:driverDarkColors|driverMapDarkColors)\b|\bdarkColors\.(?:background|card|hover)\b|\bcolors\.surface\.(?:elevated|pressed)\b|#252540\b/gi;

function appSources(dir: string): string[] {
  return readdirSync(join(REPO, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : appSources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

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

describe('dark theme grey text reaches AA where it is drawn', () => {
  it.each(DARK.map((c) => [c.token, c] as const))('%s', (_name, c) => {
    const w = worst(c);
    const floor = NOBODY_USES[c.token] ?? AA;
    expect(w.ratio, `${c.token} ${c.fg} on ${w.surface} ${c.surfaces[w.surface]}`).toBeGreaterThanOrEqual(floor - 0.005);
  });

  it('lists only real tokens as known exceptions', () => {
    const tokens = new Set(DARK.map((c) => c.token));
    for (const name of Object.keys(NOBODY_USES)) expect(tokens, name).toContain(name);
  });

  it('no screen uses the palettes of those exceptions, nor the old dark surfaces', () => {
    const files = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'].flatMap(appSources);
    expect(files.length).toBeGreaterThan(500); // the scan found the files
    const uses = files.flatMap((path) => [...readFileSync(join(REPO, path), 'utf8').matchAll(RETIRED)].map((m) => `${path}: ${m[0]}`));
    expect(uses).toEqual([]);
  });
});

describe('TG-100 small link text', () => {
  const orangeLinks = [
    ['inline map picker on the search panel', colors.brand.white, 5.55],
    ['map picker row', colors.neutral[50], 5.28],
    ['prediction badge on Cuban paper in booking', blend(colors.brand.orange, 0.1, cubanLight.bg.paper), 4.78],
    ['prediction badge on the white recurring ride sheet', blend(colors.brand.orange, 0.1, colors.brand.white), 4.90],
    ['change photo on Cuban paper', cubanLight.bg.paper, 5.39],
  ] as const;

  it.each(orangeLinks)('%s', (_label, bg, ratio) => {
    expect(colors.link.onLight).toBe(colors.primary[700]);
    expect(contrast(colors.link.onLight, bg)).toBeCloseTo(ratio, 2);
    expect(contrast(colors.link.onLight, bg)).toBeGreaterThanOrEqual(AA);
    expect(contrast(colors.primary[600], bg)).toBeLessThan(AA);
  });
});

// The name of the chosen way to pay, and the price and the name of a chosen vehicle, in the booking sheet.
describe('TG-100 orange text in dark', () => {
  it.each(Object.entries(cubanDark.bg))('on %s, and on the glow of a chosen option over it', (_surface, bg) => {
    expect(cubanDark.accent.orangeGlow).toBe('rgba(255, 77, 0, 0.25)');
    const chosen = blend(cubanDark.accent.orange, 0.25, bg);
    for (const under of [bg, chosen]) expect(contrast(colors.link.onDark, under)).toBeGreaterThanOrEqual(AA);
    expect(contrast(colors.brand.orange, chosen)).toBeLessThan(AA);
  });
});

describe('TG-100 component surfaces', () => {
  it('keeps the payment hints of the booking sheet readable on every card, chosen or not', () => {
    // «Al conductor», «Saldo: …» and «TriciCoin + efectivo» under Efectivo, TriciCoin and Mixto.
    // The chosen card is #FFF5F0 in light and the orange glow over the dark sheet (elev1) in dark;
    // neutral-500 measured 4.42:1 on the light one and the old dark subtle (#6B7F8F) 3.19:1 on the dark one.
    const source = readFileSync(join(REPO, 'apps/client/app/(tabs)/index.tsx'), 'utf8');
    expect(source).toContain("style={{ fontSize: 10, marginTop: 2, color: mode === 'dark' ? tokens.ink.secondary : colors.neutral[600] }}>{hint}</Text>");
    expect(source).toContain("backgroundColor: chosen ? (mode === 'dark' ? tokens.accent.orangeGlow : '#FFF5F0') : (mode === 'dark' ? tokens.bg.elev2 : '#fff')");
    expect(cubanDark.accent.orangeGlow).toBe('rgba(255, 77, 0, 0.25)');
    const light = { chosen: '#FFF5F0', other: colors.brand.white };
    const dark = { chosen: blend(cubanDark.accent.orange, 0.25, cubanDark.bg.elev1), other: cubanDark.bg.elev2 };
    for (const bg of Object.values(light)) expect(contrast(colors.neutral[600], bg)).toBeGreaterThanOrEqual(AA);
    for (const bg of Object.values(dark)) expect(contrast(cubanDark.ink.secondary, bg)).toBeGreaterThanOrEqual(AA);
    expect(contrast(colors.neutral[500], light.chosen)).toBeLessThan(AA);
    expect(contrast('#6B7F8F', dark.chosen)).toBeLessThan(AA);
  });

  it('writes the chosen payment method in the orange for text on the chosen card of each theme', () => {
    // «Efectivo» was Go Orange: 3.10:1 on #FFF5F0 and 3.98:1 on the dark card.
    const source = readFileSync(join(REPO, 'apps/client/app/(tabs)/index.tsx'), 'utf8');
    expect(source).toContain("const chosenInk = mode === 'dark' ? colors.link.onDark : colors.link.onLight;");
    expect(source).toContain("color: chosen ? chosenInk : (mode === 'dark' ? tokens.ink.secondary : colors.neutral[600]) }}>{methodLabel}</Text>");
    expect(contrast(colors.link.onLight, '#FFF5F0')).toBeGreaterThanOrEqual(AA);
    expect(contrast(colors.link.onDark, blend(cubanDark.accent.orange, 0.25, cubanDark.bg.elev1))).toBeGreaterThanOrEqual(AA);
    expect(contrast(colors.brand.orange, '#FFF5F0')).toBeLessThan(AA);
  });

  it('keeps flat trends readable over light surfaces and the forced-dark stat card', () => {
    for (const bg of Object.values(textComponentLightSurfaces)) {
      expect(contrast(colors.text.tertiary, bg)).toBeGreaterThanOrEqual(AA);
    }
    expect(contrast(colors.neutral[400], colors.surface.card)).toBeGreaterThanOrEqual(AA);
  });

  it('keeps menu chevrons visible throughout the press on white and Cuban surfaces', () => {
    for (const bg of Object.values(cubanLight.bg)) {
      expect(contrast(blend(colors.neutral[600], 0.7, bg), bg)).toBeGreaterThanOrEqual(3);
    }
  });

  it('keeps fare detail icons visible on the elevated Card and its dark counterpart', () => {
    expect(contrast(colors.neutral[500], colors.brand.white)).toBeGreaterThanOrEqual(3);
    expect(contrast(colors.neutral[400], colors.neutral[800])).toBeGreaterThanOrEqual(3);
    expect(contrast(colors.neutral[400], colors.neutral[800]))
      .toBeGreaterThanOrEqual(contrast('#9CA3AF', colors.neutral[800]));
  });

  it('measures the NETOPIA footer on its fixed dark header color in either theme', () => {
    const source = readFileSync(join(REPO, 'apps/driver/src/components/NetopiaCheckout.tsx'), 'utf8');
    expect(source).toMatch(/const PALETTE = \{[^}]*\bheader: cubanDark\.bg\.elev1,/);
    const header = cubanDark.bg.elev1;
    expect(source).toContain('footerText: { color: colors.neutral[400]');
    expect(contrast(colors.neutral[400], header)).toBeGreaterThanOrEqual(AA);
    expect(contrast(colors.neutral[400], header)).toBeGreaterThan(contrast('#9A9A9A', header));
  });
});

// ---------- TG-100: the red of `<Text color="error">` ----------

/** Preset hex of `text-error`, `text-error-dark`, `text-error-light` or `text-error-on-dark`. */
function errorClassColor(cls: string): string {
  const m = /^text-error(?:-(dark|light|on-dark))?$/.exec(cls);
  if (!m) throw new Error(`Unknown error text class ${cls}`);
  const scale = (presetColors as unknown as { error: Record<string, string> }).error;
  return scale[m[1] ?? 'DEFAULT']!;
}

function textErrorColors(): { light: string; dark: string } {
  const src = readFileSync(join(REPO, 'packages/ui/src/Text.tsx'), 'utf8');
  const line = /\n\s*error: '([^']+)',/.exec(src);
  if (!line) throw new Error('error colour not found in Text.tsx');
  const classes = line[1]!.split(/\s+/);
  const light = classes.find((c) => c.startsWith('text-'));
  const dark = classes.find((c) => c.startsWith('dark:text-'))?.slice('dark:'.length);
  if (!light) throw new Error('No light error class in Text.tsx');
  return { light: errorClassColor(light), dark: errorClassColor(dark ?? light) };
}

describe('TG-100 error text reaches AA in both themes', () => {
  const ink = textErrorColors();
  // The surfaces that follow the theme, with the tinted error boxes
  // (`bg-error-light` in light, `dark:bg-error/20` in dark).
  const light: Record<string, string> = {
    ...textComponentLightSurfaces,
    errorLight: colors.error.light,
    driverScreenCanvas: midnightEmberScreen.bg.canvas,
    driverScreenSunken: midnightEmberScreen.bg.sunken,
  };
  const darkBase: Record<string, string> = {
    ...darkColors.background,
    ...textComponentDarkSurfaces,
    neutral900: presetColors.neutral['900']!,
    neutral950: presetColors.neutral['950']!,
    driverDark: driverDarkColors.background.primary,
    driverDarkSecondary: driverDarkColors.background.secondary,
  };
  const dark: Record<string, string> = { ...darkBase };
  for (const [name, bg] of Object.entries(darkBase)) dark[`${name}+error/20`] = blend(colors.error.DEFAULT, 0.2, bg);

  it.each(Object.entries(light))('light ink on %s', (_name, bg) => {
    expect(contrast(ink.light, bg)).toBeGreaterThanOrEqual(AA);
  });
  it.each(Object.entries(dark))('dark ink on %s', (_name, bg) => {
    expect(contrast(ink.dark, bg)).toBeGreaterThanOrEqual(AA);
  });
  // Eduardo, 23/12: in dark the error text is #FCA5A5, a red that does not
  // read as white (#FEE2E2 did). #FEE2E2 stays the light theme's error box.
  it('draws the dark red ink, not the near-white background red', () => {
    expect(colors.error.onDark).toBe('#FCA5A5');
    expect(ink).toEqual({ light: colors.error.dark, dark: '#FCA5A5' });
    expect(colors.error.light).toBe('#FEE2E2');
  });
  it('the fixed inks read on the fixed surfaces of either theme', () => {
    // Always-dark driver screens (Screen bg="dark") take the light ink.
    expect(contrast(colors.error.onDark, '#0d0d1a')).toBeGreaterThanOrEqual(AA);
    expect(contrast(colors.error.onDark, cubanDark.bg.elev1)).toBeGreaterThanOrEqual(AA);
    // Always-light boxes (bg-red-50, the driver's white ticket bar) take the dark ink.
    expect(contrast(colors.error.dark, '#FEF2F2')).toBeGreaterThanOrEqual(AA);
    expect(contrast(colors.error.dark, midnightEmberScreen.bg.surface)).toBeGreaterThanOrEqual(AA);
  });
});

describe('TG-100 the destructive menu row on a forced-dark list', () => {
  it('draws its label in the dark error ink, not the near-white background red', () => {
    const src = readFileSync(join(REPO, 'packages/ui/src/MenuRow.tsx'), 'utf8');
    expect(src).toContain('color: destructive ? colors.error.onDark');
    expect(src).not.toContain('colors.error.light');
  });
});
