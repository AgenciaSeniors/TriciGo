import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { driverText } from '@tricigo/theme';

// TG-104 follow-up: the driver's text tokens (driverText in
// packages/theme/src/midnight-ember.ts) still drew the system font on Android:
//
// 1. expo-font registers each loaded font only as its NORMAL style
//    (expo-font/android/.../FontLoaderModule.kt: setTypeface(name, Typeface.NORMAL, …)).
//    React Native 0.83 maps a fontWeight of 700 or more to the BOLD style
//    (TypefaceStyle.nearestStyle in react-native/ReactAndroid/.../common/assets/ReactFontManager.kt),
//    finds no BOLD entry for the name, looks for fonts/<name>_bold.ttf and ends in
//    Typeface.create(name, BOLD): Roboto Bold. So 'BricolageGrotesque_700Bold' +
//    fontWeight '700' (the fare on the offer card) was Roboto Bold.
// 2. On Android 'Inter' alone is never registered: useFonts registers
//    'Inter_400Regular', 'Inter_600SemiBold', … So every Inter token drew the
//    system font. (iOS still found Inter: the files' family name is 'Inter'.)
//
// On iOS, expo-font aliases each name to a family that holds just that file
// (UIFont+FontFamilyAlias.swift), so RCTFont picks that face whatever the weight.
// The file name decides the weight on both platforms; fontWeight only breaks Android.

const REPO = join(__dirname, '..', '..', '..', '..', '..');

function read(rel: string): string {
  return readFileSync(join(REPO, rel), 'utf8');
}

function parse(rel: string): ts.SourceFile {
  return ts.createSourceFile(rel, read(rel), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  node.forEachChild((c) => walk(c, visit));
}

/** Names the driver registers with useFonts: the keys of APP_FONTS. */
function loadedFonts(): Set<string> {
  const sf = parse('apps/driver/src/lib/appFonts.ts');
  let keys: string[] | undefined;
  walk(sf, (n) => {
    if (
      ts.isVariableDeclaration(n) &&
      n.name.getText() === 'APP_FONTS' &&
      n.initializer &&
      ts.isObjectLiteralExpression(n.initializer)
    ) {
      keys = n.initializer.properties.map((p) => p.name!.getText());
    }
  });
  if (!keys) throw new Error('APP_FONTS not found');
  return new Set(keys);
}

const BOLD = 700;

function weightOf(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (value === 'bold') return BOLD;
  if (value === 'normal') return 400;
  return Number(value);
}

/**
 * The typeface Android draws for a style, as React Native 0.83 resolves it
 * (ReactFontManager.getTypeface) with fonts that expo-font registered.
 * Returns the font name when it draws that font, 'system' when it falls back.
 */
function androidTypeface(
  family: string,
  fontWeight: unknown,
  italic: boolean,
  loaded: Set<string>,
): string {
  if (!loaded.has(family)) return 'system';
  const weight = weightOf(fontWeight) ?? 400;
  const style = weight < BOLD ? (italic ? 'ITALIC' : 'NORMAL') : italic ? 'BOLD_ITALIC' : 'BOLD';
  // expo-font only fills the NORMAL slot; any other style goes to the system font.
  return style === 'NORMAL' ? family : 'system';
}

// <Family>_<weight><Style>, the names @expo-google-fonts exports.
const WEIGHTED = /^(?:Inter|BricolageGrotesque|InstrumentSerif|JetBrainsMono|Montserrat)_(\d{3})[A-Za-z]+(?:_Italic)?$/;

// The weight each token was designed with (#89, 2026-05-04). The fix names the
// file of that weight instead of setting fontWeight, so nothing gets heavier or
// lighter than designed.
const DESIGN_WEIGHT: Record<keyof typeof driverText, number> = {
  hero: 700,
  heroLg: 700,
  h1: 700,
  h2: 600,
  h3: 600,
  body: 400,
  bodyDense: 400,
  data: 500,
  dataLg: 500,
  dataSm: 500,
  meta: 500,
  label: 500,
  caption: 500,
  buttonLg: 600,
  buttonMd: 600,
};

type Token = { fontFamily: string; fontWeight?: string; fontStyle?: string };
const tokens = Object.entries(driverText) as [keyof typeof driverText, Token][];

describe('driverText draws its own fonts on Android and iOS', () => {
  const loaded = loadedFonts();

  it('covers every token', () => {
    expect(tokens.map(([name]) => name).sort()).toEqual(Object.keys(DESIGN_WEIGHT).sort());
  });

  it('every fontFamily is a name the driver loads', () => {
    const missing = tokens
      .filter(([, t]) => !loaded.has(t.fontFamily))
      .map(([name, t]) => `${name}: ${t.fontFamily}`);
    expect(missing).toEqual([]);
  });

  it('every fontFamily names the file of the weight the token was designed with', () => {
    const wrong = tokens
      .filter(([name, t]) => Number(WEIGHTED.exec(t.fontFamily)?.[1]) !== DESIGN_WEIGHT[name])
      .map(([name, t]) => `${name}: ${t.fontFamily} (designed ${DESIGN_WEIGHT[name]})`);
    expect(wrong).toEqual([]);
  });

  it('no token sets fontWeight on a font whose name already carries the weight', () => {
    const paired = tokens
      .filter(([, t]) => WEIGHTED.test(t.fontFamily) && t.fontWeight !== undefined)
      .map(([name, t]) => `${name}: ${t.fontFamily} + fontWeight ${t.fontWeight}`);
    expect(paired).toEqual([]);
  });

  it('on Android every token resolves to its own font, not the system one', () => {
    const fallback = tokens
      .filter(
        ([, t]) =>
          androidTypeface(t.fontFamily, t.fontWeight, t.fontStyle === 'italic', loaded) !==
          t.fontFamily,
      )
      .map(([name, t]) => `${name}: ${t.fontFamily}`);
    expect(fallback).toEqual([]);
  });

  it('the Android model matches React Native: 700 on a loaded name falls back, 600 does not', () => {
    // Guards the model itself, so the test above cannot pass by accident.
    expect(androidTypeface('BricolageGrotesque_700Bold', '700', false, loaded)).toBe('system');
    expect(androidTypeface('BricolageGrotesque_700Bold', 'bold', false, loaded)).toBe('system');
    expect(androidTypeface('Inter_600SemiBold', '600', false, loaded)).toBe('Inter_600SemiBold');
    expect(androidTypeface('Inter_600SemiBold', undefined, false, loaded)).toBe('Inter_600SemiBold');
    expect(androidTypeface('Inter', undefined, false, loaded)).toBe('system');
  });
});

function sourceFiles(dirRel: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(REPO, dirRel))) {
    const rel = `${dirRel}/${name}`;
    if (statSync(join(REPO, rel)).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') out.push(...sourceFiles(rel));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(rel);
    }
  }
  return out;
}

describe('driver styles do not put a bold weight on a font that carries its own weight', () => {
  const driverFiles = () => [...sourceFiles('apps/driver/src'), ...sourceFiles('apps/driver/app')];

  it('every weighted font name in the driver source is one the driver loads', () => {
    const loaded = loadedFonts();
    const missing: string[] = [];
    for (const file of driverFiles()) {
      if (file === 'apps/driver/src/lib/appFonts.ts') continue;
      walk(parse(file), (n) => {
        if (ts.isStringLiteralLike(n) && WEIGHTED.test(n.text) && !loaded.has(n.text)) {
          missing.push(`${file}: ${n.text}`);
        }
      });
    }
    expect(missing).toEqual([]);
  });

  it('every fontFamily in the driver source is a name the driver loads', () => {
    // Android registers fonts only under these names: a bare 'Inter' draws
    // the system font there.
    const loaded = loadedFonts();
    const missing: string[] = [];
    for (const file of driverFiles()) {
      const sf = parse(file);
      walk(sf, (n) => {
        if (!ts.isPropertyAssignment(n) || n.name.getText() !== 'fontFamily') return;
        walk(n.initializer, (v) => {
          if (ts.isStringLiteralLike(v) && !loaded.has(v.text)) {
            const { line } = sf.getLineAndCharacterOfPosition(v.getStart());
            missing.push(`${file}:${line + 1} ${v.text}`);
          }
        });
      });
    }
    expect(missing).toEqual([]);
  });

  it('a style that names a font file sets no fontWeight', () => {
    // The name carries the weight. Next to it, a fontWeight of 700 or more
    // draws Roboto Bold on Android, and a lighter one changes nothing.
    const bad: string[] = [];
    for (const file of driverFiles()) {
      const sf = parse(file);
      walk(sf, (n) => {
        if (!ts.isObjectLiteralExpression(n)) return;
        let font: string | undefined;
        let hasWeight = false;
        for (const p of n.properties) {
          if (!ts.isPropertyAssignment(p)) continue;
          const key = p.name.getText();
          if (key === 'fontFamily' && ts.isStringLiteralLike(p.initializer) && WEIGHTED.test(p.initializer.text)) {
            font = p.initializer.text;
          }
          if (key === 'fontWeight') hasWeight = true;
        }
        if (font && hasWeight) {
          const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
          bad.push(`${file}:${line + 1} ${font}`);
        }
      });
    }
    expect(bad).toEqual([]);
  });

  it('no style spreads a driverText token, or names a weighted font, and sets fontWeight 700 or more', () => {
    // The offer card's surge and raise pills spread text.dataSm and added
    // fontWeight '700': Roboto Bold on Android.
    const bad: string[] = [];
    const files = driverFiles();
    expect(files.length).toBeGreaterThan(50); // the scan found the sources
    for (const file of files) {
      const sf = parse(file);
      walk(sf, (n) => {
        if (!ts.isObjectLiteralExpression(n)) return;
        let weighted: string | undefined;
        let weight: number | undefined;
        for (const p of n.properties) {
          if (ts.isSpreadAssignment(p) && /\bmidnightEmber\.text\.\w+|\bdriverText\.\w+/.test(p.expression.getText())) {
            weighted = p.expression.getText();
          }
          if (ts.isPropertyAssignment(p) && p.name.getText() === 'fontFamily' && ts.isStringLiteral(p.initializer)) {
            if (WEIGHTED.test(p.initializer.text)) weighted = p.initializer.text;
          }
          if (ts.isPropertyAssignment(p) && p.name.getText() === 'fontWeight') {
            const raw = p.initializer.getText().replace(/\s+as\s+const$/, '').replace(/^['"]|['"]$/g, '');
            weight = weightOf(raw);
          }
        }
        if (weighted && weight !== undefined && weight >= BOLD) {
          const { line } = sf.getLineAndCharacterOfPosition(n.getStart());
          bad.push(`${relative(REPO, join(REPO, file))}:${line + 1} ${weighted} + fontWeight ${weight}`);
        }
      });
    }
    expect(bad).toEqual([]);
  });
});
