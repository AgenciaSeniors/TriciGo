// ============================================================
// TG-100, Eduardo's answer 3 on #1578 — «muted» and «subtle» in the Expo-web
// panels are told apart by size.
//
// Both reach 4.5:1 (tg100SubtleGreys.test.ts measures them on every surface).
// The rule: «subtle» (`textSubtle` / `textFaint`, #666666 light) only for small
// supporting text, 12 px or less; «muted» (`textMuted`, #525252 light) for
// everything else. No third grey and no bold to tell them apart.
//
// 1. The detector (mutedSubtleBySize.ts) on fixed cases: what it must catch
//    and what it must let through.
// 2. Every panel file: no «subtle» text above 12 px.
// 3. Every panel palette: «muted» and «subtle» are the two agreed greys.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tooLargeForSubtle, subtleUses } from './mutedSubtleBySize';

const REPO = join(__dirname, '..', '..', '..', '..');
const read = (path: string) => readFileSync(join(REPO, path), 'utf8');

/** In a file that also holds phone screens, direct `subtleText.*` uses count only in its web functions. */
const TOKEN_SCOPES: Record<string, string[]> = {
  'apps/client/app/(tabs)/index.tsx': ['WebSearchingState', 'WebHomeScreen'],
};

const PANEL_FILES = [
  'apps/client/app/(tabs)/index.tsx',
  'apps/client/app/(tabs)/rides.tsx',
  'apps/client/src/components/WebActiveRideView.tsx',
  'apps/client/src/components/WebAddressInput.tsx',
];

const wrap = (jsx: string) => `export function X({ c, on }: any) { return (${jsx}); }`;

describe('the «subtle» size detector', () => {
  const caught: Array<[string, string]> = [
    ['a 13 px caption', `<p style={{ fontSize: 13, color: c.textFaint }}>hola</p>`],
    ['a 15 px struck-through fare', `<span style={{ fontSize: 15, fontWeight: 600, color: c.textFaint }}>1</span>`],
    ['a style with no size anywhere', `<div style={{ color: c.textSubtle }}>hola</div>`],
    ['a branch of a conditional colour', `<span style={{ fontSize: 13, color: on ? c.text : c.textSubtle }}>x</span>`],
    ['a spread branch of a 13 px style', `<span style={{ fontSize: 13, ...(on ? { color: c.text } : { fontWeight: 500, color: c.textFaint }) }}>x</span>`],
    ['a 14 px placeholder', `<TextInput placeholderTextColor={c.textSubtle} style={{ fontSize: 14 }} />`],
    ['a placeholder with no size', `<TextInput placeholderTextColor={c.textSubtle} />`],
    ['a 16 px glyph', `<Text style={{ fontSize: 16, color: c.textSubtle }}>✕</Text>`],
    ['inheriting 14 px from an ancestor', `<div style={{ fontSize: 14 }}><span style={{ color: c.textFaint }}>x</span></div>`],
    ['a size that is not a number', `<span style={{ fontSize: big, color: c.textFaint }}>x</span>`],
    // B4 (cross-review of #1578 round 1): the token itself, not only the palette keys.
    ['a 13 px text in subtleText.light', `<span style={{ fontSize: 13, color: subtleText.light }}>Buscando</span>`],
    ['a 14 px text in subtleText.dark', `<span style={{ fontSize: 14, color: subtleText.dark }}>x</span>`],
    ['a 14 px placeholder in subtleText.light', `<TextInput placeholderTextColor={subtleText.light} style={{ fontSize: 14 }} />`],
    // R2: the size the merged style ends with, and a larger child that inherits the grey.
    ['a spread 11 px style overridden by 16 px', `<span style={{ ...{ fontSize: 11, color: c.textFaint }, fontSize: 16 }}>x</span>`],
    ['an 11 px parent whose 16 px child inherits the grey', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 16 }}>x</span></div>`],
    ['a 16 px grandchild that inherits the grey', `<div style={{ fontSize: 11, color: c.textFaint }}><p><b style={{ fontSize: 16 }}>x</b></p></div>`],
    ['a size that comes from a variable', `<div style={{ fontSize: 11 }}><span style={{ fontSize, color: c.textFaint }}>x</span></div>`],
    ['a spread that may set any size', `<span style={{ fontSize: 11, ...big, color: c.textFaint }}>x</span>`],
    ['a branch that may leave 16 px', `<span style={{ fontSize: 11, ...(on ? { fontSize: 16 } : {}), color: c.textFaint }}>x</span>`],
    // Cycle 2 (R1): a branch that sets no size leaves the one of the ancestor, or the default.
    ['a spread size that may be missing, in an 18 px parent', `<div style={{ fontSize: 18 }}><span style={{ ...(on && { fontSize: 11 }), color: c.textFaint }}>x</span></div>`],
    ['a ternary that may set no size, in an 18 px parent', `<div style={{ fontSize: 18 }}><span style={{ ...(on ? { fontSize: 11 } : {}), color: c.textFaint }}>x</span></div>`],
    ['a spread size that may be missing, with no ancestor', `<span style={{ ...(on && { fontSize: 11 }), color: c.textFaint }}>x</span>`],
    ['an ancestor whose own size may be missing', `<div style={{ fontSize: 18 }}><p style={{ ...(on && { fontSize: 11 }) }}><span style={{ color: c.textFaint }}>x</span></p></div>`],
    ['the left side of ||', `<span style={{ fontSize: 11, ...({ fontSize: 16 } || {}), color: c.textFaint }}>x</span>`],
    ['the left side of ??', `<span style={{ fontSize: 11, ...(big ?? {}), color: c.textFaint }}>x</span>`],
    // Cycle 3 (R2): a child whose colour may be missing inherits the grey, and the palette read with brackets.
    ['a larger child whose colour may be undefined', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 17, color: on ? c.text : undefined }}>x</span></div>`],
    ['a larger child whose colour may be false', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 17, color: on && c.text }}>x</span></div>`],
    ['the token read with brackets', `<p style={{ fontSize: 15, color: c["textFaint"] }}>x</p>`],
    // Cycle 4 (R2): a colour that says «inherit», and a style chosen by a condition.
    ["a larger child with color: 'inherit'", `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 16, color: 'inherit' }}>x</span></div>`],
    ["a larger child with color: 'currentColor'", `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 16, color: 'currentColor' }}>x</span></div>`],
    ["a larger child that may take 'inherit'", `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 16, color: on ? c.text : 'inherit' }}>x</span></div>`],
    ['a larger child in a branch of its style', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={on ? { fontSize: 16 } : { fontSize: 11 }}>x</span></div>`],
    ['a larger child whose style may be missing', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={on && { fontSize: 16 }}>x</span></div>`],
    ['a larger child whose colour is only in one branch', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={on ? { fontSize: 16, color: c.text } : { fontSize: 16 }}>x</span></div>`],
    ['a grandchild under a branch with no colour', `<div style={{ fontSize: 11, color: c.textFaint }}><p style={on ? { color: c.text } : undefined}><b style={{ fontSize: 16 }}>x</b></p></div>`],
    ['an ancestor whose size is in a branch', `<div style={on ? { fontSize: 18 } : { fontSize: 11 }}><span style={{ color: c.textFaint }}>x</span></div>`],
    ['a placeholder whose field is larger in a branch', `<TextInput placeholderTextColor={c.textSubtle} style={on ? { fontSize: 11 } : { fontSize: 14 }} />`],
    ['a placeholder whose size may be missing', `<TextInput placeholderTextColor={c.textSubtle} style={{ ...(on && { fontSize: 11 }) }} />`],
    // Cycle 5, round 1 (R3): the colour the style ends with, in the order of its properties.
    // Cycle 7 (R1)
    ['a list of styles that ends with 16 px', `<span style={[{ fontSize: 11, color: c.textFaint }, { fontSize: 16 }]}>x</span>`],
    ['a list with a condition that may end with 16 px', `<span style={[{ fontSize: 11, color: c.textFaint }, on && { fontSize: 16 }]}>x</span>`],
    ["a larger child that says 'inherit' before ??", `<div style={{ fontSize: 11, color: c.textSubtle }}><span style={{ fontSize: 16, color: (on ? 'inherit' : undefined) ?? c.text }}>x</span></div>`],
    ['a list whose last style gives the colour back to the parent', `<div style={{ fontSize: 11, color: c.textSubtle }}><span style={[{ fontSize: 16, color: c.text }, { color: 'inherit' }]}>x</span></div>`],
    ["the name of the grey as a constant", `<span style={{ fontSize: 16, color: c['textFaint' as const] }}>x</span>`],
    ['the token between parentheses', `<span style={{ fontSize: 14, color: (subtleText).light }}>x</span>`],
    ['the token as a constant', `<span style={{ fontSize: 14, color: (subtleText as const).light }}>x</span>`],
    ['the token that is not null', `<span style={{ fontSize: 14, color: subtleText!['light'] }}>x</span>`],
    ['a larger child whose colour a later spread turns into inherit', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 18, color: c.text, ...(on ? { color: 'inherit' } : {}) }}>x</span></div>`],
    ['a larger child whose colour a later spread takes away', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 18, color: c.text, ...(on && { color: undefined }) }}>x</span></div>`],
    ['a larger child with a colour that a spread sets and another takes away', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 18, ...{ color: c.text }, ...(on ? { color: 'unset' } : { color: c.textMuted }) }}>x</span></div>`],
    ['a larger child whose colour goes through something we cannot read', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 18, color: c.text, ...extra }}>x</span></div>`],
  ];
  it.each(caught)('catches %s', (_name, jsx) => {
    expect(tooLargeForSubtle(wrap(jsx))).toHaveLength(1);
  });

  const allowed: Array<[string, string]> = [
    ['an 11 px date', `<span style={{ fontSize: 11, color: c.textFaint }}>12 dic</span>`],
    ['a 12 px note', `<div style={{ fontSize: 12, color: c.textSubtle, marginTop: 2 }}>x</div>`],
    ['a 10 px bold uppercase label', `<div style={{ fontSize: 10, fontWeight: 600, color: c.textFaint, textTransform: 'uppercase' }}>Desde</div>`],
    ['inheriting 12 px from an ancestor', `<div style={{ fontSize: 12, color: c.textMuted }}><span style={{ color: c.textFaint }}>~$1 USD</span></div>`],
    ['a spread branch of an 11 px style', `<div style={{ fontSize: 11, ...(on ? { color: '#fff' } : { color: c.textFaint, border: \`2px solid \${c.border}\` }) }}>1</div>`],
    ['an icon colour', `<Ionicons name="x" size={18} color={c.textFaint} />`],
    ['a border', `<div style={{ fontSize: 16, border: \`1px solid \${c.textFaint}\` }} />`],
    ['a «muted» text at any size', `<p style={{ fontSize: 18, color: c.textMuted }}>x</p>`],
    ['an 11 px text in subtleText.light', `<span style={{ fontSize: 11, color: subtleText.light, marginTop: 2 }}>x</span>`],
    ['a 12 px text in (subtleText).light', `<span style={{ fontSize: 12, color: (subtleText).light }}>x</span>`],
    ['a palette entry', `<div style={{ fontSize: 16 }}>{[{ textFaint: subtleText.light, textMuted: colors.text.secondary }].length}</div>`],
    ['a spread 16 px overridden by 11 px', `<span style={{ ...{ fontSize: 16 }, fontSize: 11, color: c.textFaint }}>x</span>`],
    ['a larger child with its own colour', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 16, color: c.text }}>x</span></div>`],
    ['a larger child with its own colour in both branches', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 17, color: on ? c.text : c.textMuted }}>x</span></div>`],
    ['an 11 px token read with brackets', `<p style={{ fontSize: 11, color: c["textFaint"] }}>x</p>`],
    ['a spread size that may be missing, in an 11 px parent', `<div style={{ fontSize: 11 }}><span style={{ ...(on && { fontSize: 12 }), color: c.textFaint }}>x</span></div>`],
    ['a missing size overridden later', `<div style={{ fontSize: 18 }}><span style={{ ...(on && { fontSize: 16 }), fontSize: 11, color: c.textFaint }}>x</span></div>`],
    ['a larger child with its own colour in both branches of its style', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={on ? { fontSize: 16, color: c.text } : { fontSize: 17, color: c.textMuted }}>x</span></div>`],
    ['a child as small as the parent in both branches', `<div style={{ fontSize: 12, color: c.textFaint }}><span style={on ? { fontSize: 11 } : { fontSize: 12 }}>x</span></div>`],
    ['an ancestor of 11 px or 12 px', `<div style={on ? { fontSize: 11 } : { fontSize: 12 }}><span style={{ color: c.textFaint }}>x</span></div>`],
    ['a child as small as the parent', `<div style={{ fontSize: 12, color: c.textFaint }}><span style={{ fontSize: 11 }}>x</span></div>`],
    ['a list of styles that ends with 11 px', `<span style={[{ fontSize: 16, color: c.textFaint }, { fontSize: 11 }]}>x</span>`],
    ['a larger child whose missing colour falls to its own', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 16, color: (on ? c.accent : undefined) ?? c.text }}>x</span></div>`],
    ['a larger child in a list with its own colour', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={[{ fontSize: 16 }, { color: c.text }]}>x</span></div>`],
    ['a larger child that says inherit and then its own colour', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 18, ...(on ? { color: 'inherit' } : {}), color: c.text }}>x</span></div>`],
    ['a larger child whose later spread is another colour', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 18, color: c.text, ...(on ? { color: c.textMuted } : {}) }}>x</span></div>`],
    ['a larger child whose colour is set after what we cannot read', `<div style={{ fontSize: 11, color: c.textFaint }}><span style={{ fontSize: 18, ...extra, color: c.text }}>x</span></div>`],
  ];
  it.each(allowed)('lets %s through', (_name, jsx) => {
    expect(tooLargeForSubtle(wrap(jsx))).toEqual([]);
  });
});

describe('Expo-web panels', () => {
  it.each(PANEL_FILES)('%s draws «subtle» only on text of 12 px or less', (file) => {
    const source = read(file);
    expect(subtleUses(source, file, { tokenScopes: TOKEN_SCOPES[file] }).length, 'no «subtle» use found: is the file still a panel?').toBeGreaterThan(0);
    const bad = tooLargeForSubtle(source, file, { tokenScopes: TOKEN_SCOPES[file] }).map((u) => `${file}:${u.line} ${u.size} px (${u.why})`);
    expect(bad).toEqual([]);
  });

  // The two greys, and no third: light «muted» is colors.text.secondary
  // (#525252), light «subtle» is subtleText.light (#666666); dark «muted» is
  // #B7C4CF and dark «subtle» subtleText.dark (#8A9AAA).
  const ALLOWED: Record<string, Record<'dark' | 'light', string>> = {
    textMuted: { dark: "'#B7C4CF'", light: 'colors.text.secondary' },
    textSubtle: { dark: 'subtleText.dark', light: 'subtleText.light' },
    textFaint: { dark: 'subtleText.dark', light: 'subtleText.light' },
  };
  const keyValue = (body: string, key: string) => new RegExp(`\\b${key}:\\s*([^,\\n]+?)\\s*(?=,|\\n)`).exec(body)?.[1];

  it.each(PANEL_FILES)('%s keeps «muted» and «subtle» to the two agreed greys', (file) => {
    const source = read(file);
    const palettes = [...source.matchAll(/isDark\s*\?\s*\{([^{}]*)\}\s*:\s*\{([^{}]*)\}/g)]
      .filter((m) => /text(Subtle|Faint)/.test(m[0]));
    expect(palettes.length, 'no palette found').toBeGreaterThan(0);
    const wrong: string[] = [];
    for (const m of palettes) {
      for (const [theme, body] of [['dark', m[1]!], ['light', m[2]!]] as const) {
        for (const [key, allowed] of Object.entries(ALLOWED)) {
          const value = keyValue(body, key);
          if (value !== undefined && value !== allowed[theme]) wrong.push(`${theme} ${key}: ${value} (expected ${allowed[theme]})`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});
