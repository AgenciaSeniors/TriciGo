// TG-100: a <Text> with a status colour in className (red, green, amber, orange)
// must read at 4.5:1 with the colour the phone really paints.
//
// <Text> keeps the class of its own `color` next to the caller's, and NativeWind
// applies the one that sorts last in the stylesheet, not the last one written
// (see screens/__tests__/support/nativewindColors.ts). So `color="accent"` with
// `text-green-600` paints orange. This compiles both, as the phone does, for the
// two apps and the shared package.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';
import { colors, cubanDark } from '@tricigo/theme';
import { compileNativewind, contrast, hex, parseColor, type NativewindResolver, type Scheme } from '../screens/__tests__/support/nativewindColors';

const ROOT = join(__dirname, '..', '..', '..', '..');
const DIRS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
const STATUS = /^(dark:)?text-(red|green|amber|orange|yellow)-\d+$/;

/** What is behind the text: a white card in light, the navy card in dark, unless the text says otherwise here. */
const PAGE: Record<Scheme, string> = { light: '#FFFFFF', dark: cubanDark.bg.elev1 };
const OWN_SURFACE: Record<string, Partial<Record<Scheme, string>>> = {
  // Tinted boxes that stay light in both themes.
  'packages/ui/src/FareBreakdownCard.tsx text-orange-700': { light: '#FFF7ED', dark: '#FFF7ED' },
};
/** No screen draws these three. */
const UNUSED = ['MultiCurrencyPrice.tsx', 'QuotaCard.tsx', 'StatCard.tsx'].map((f) => `packages/ui/src/${f}`);

interface Ink { file: string; line: number; color: string; classes: string[]; fixed: boolean }

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === '__tests__' ? [] : files(p);
    return p.endsWith('.tsx') ? [p] : [];
  });
}

/** Every string a className can take, each with what its template always adds. */
function classLists(node: ts.Node): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isConditionalExpression(node)) return [...classLists(node.whenTrue), ...classLists(node.whenFalse)];
  if (ts.isParenthesizedExpression(node) || ts.isJsxExpression(node)) return node.expression ? classLists(node.expression) : [];
  if (ts.isTemplateExpression(node)) {
    const fixed = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' ');
    const options = node.templateSpans.flatMap((s) => classLists(s.expression));
    return options.length ? options.map((o) => `${fixed} ${o}`) : [fixed];
  }
  return [];
}

function inksOf(path: string): Ink[] {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Ink[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() === 'Text') {
      const attr = (name: string) => node.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name);
      const className = attr('className')?.initializer;
      const colors = attr('color')?.initializer;
      for (const list of className ? classLists(className) : []) {
        const classes = list.split(/\s+/).filter(Boolean);
        if (!classes.some((c) => STATUS.test(c))) continue;
        for (const color of colors ? classLists(colors) : ['primary']) {
          found.push({
            file: relative(ROOT, path).replace(/\\/g, '/'),
            line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
            color,
            classes,
            fixed: classes.some((c) => c.startsWith('bg-')) || /^\{?\{[^?]*\bcolor:/.test(attr('style')?.initializer?.getText() ?? ''),
          });
        }
      }
    }
    // The same in a table of tones: { variant, color, className }.
    if (ts.isObjectLiteralExpression(node)) {
      const prop = (name: string) => node.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && p.name.getText() === name)?.initializer;
      const className = prop('className');
      const classes = className && ts.isStringLiteralLike(className) ? className.text.split(/\s+/) : [];
      const color = prop('color');
      if (prop('variant') && classes.some((c) => STATUS.test(c))) {
        found.push({
          file: relative(ROOT, path).replace(/\\/g, '/'),
          line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          color: color && ts.isStringLiteralLike(color) ? color.text : 'primary',
          classes,
          fixed: false,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The classes of each `color` of <Text>. */
const TEXT_COLORS = (() => {
  const src = readFileSync(join(ROOT, 'packages/ui/src/Text.tsx'), 'utf8');
  const block = /const colorClasses = \{([\s\S]*?)\} as const;/.exec(src)![1]!;
  return Object.fromEntries([...block.matchAll(/(\w+): '([^']+)'/g)].map((m) => [m[1]!, m[2]!.split(/\s+/)]));
})();

const inks = DIRS.flatMap((d) => files(join(ROOT, d))).flatMap(inksOf).filter((i) => !i.fixed && !UNUSED.includes(i.file));

describe('status inks in className (TG-100)', () => {
  let nw: NativewindResolver;
  beforeAll(async () => {
    nw = await compileNativewind([...Object.values(TEXT_COLORS).flat(), ...inks.flatMap((i) => i.classes)]);
  });

  it('finds them in the two apps and in the shared package', () => {
    for (const dir of ['apps/client/', 'packages/ui/']) expect(inks.some((i) => i.file.startsWith(dir)), dir).toBe(true);
  });

  it('the promo line of the rider home on the web reads in both themes', () => {
    const home = readFileSync(join(ROOT, 'apps/client/app/(tabs)/index.tsx'), 'utf8');
    expect(home).toContain("color: promoResult.valid ? colors.success[isDark ? 'light' : 'dark'] : colors.error[isDark ? 'onDark' : 'dark']");
    for (const tone of [colors.success, { dark: colors.error.dark, light: colors.error.onDark }]) {
      expect(contrast(parseColor(tone.dark)!, parseColor(PAGE.light)!)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(parseColor(tone.light)!, parseColor(PAGE.dark)!)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(['light', 'dark'] as const)('each one paints at 4.5:1 or more in %s', (scheme) => {
    const low = inks.flatMap((ink) => {
      const painted = nw.resolve([...TEXT_COLORS[ink.color]!, ...ink.classes], 'color', scheme)!;
      const name = painted.from.replace('dark:', '');
      const surface = OWN_SURFACE[`${ink.file} ${name}`]?.[scheme] ?? PAGE[scheme];
      const ratio = contrast(painted.color, parseColor(surface)!);
      return ratio >= 4.5 ? [] : [`${ink.file}:${ink.line} paints ${painted.from} ${hex(painted.color)} on ${surface}: ${ratio.toFixed(2)}`];
    });
    expect(low).toEqual([]);
  });
});
