// TG-100: a <Text> with a status colour in className (red, green, amber, orange)
// must read at 4.5:1 with the colour the phone really paints.
//
// <Text> keeps the class of its own `color` next to the caller's, and NativeWind
// applies the one that sorts last in the stylesheet, not the last one written
// (see screens/__tests__/support/nativewindColors.ts). So `color="accent"` with
// `text-green-600` paints orange. This compiles both, as the phone does, for the
// two apps and the shared package.
//
// The surface behind each text comes from the elements around it in its own file
// (their bg-* classes and their inline backgroundColor), never from the ink that
// won: a box that stays light in the dark theme is measured as it is.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';
import * as theme from '@tricigo/theme';
import { colors, cubanDark } from '@tricigo/theme';
import { compileNativewind, contrast, hex, over, parseColor, type NativewindResolver, type Rgba, type Scheme } from '../screens/__tests__/support/nativewindColors';

const ROOT = join(__dirname, '..', '..', '..', '..');
const DIRS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
const STATUS = /^(dark:)?text-(red|green|amber|orange|yellow|blue|sky)-\d+$/;

/** What is behind a text with no painted box around it: a white card in light, the navy card in dark. */
const PAGE: Record<Scheme, Rgba> = { light: parseColor('#FFFFFF')!, dark: parseColor(cubanDark.bg.elev1)! };
/** No screen draws these three. */
const UNUSED = ['MultiCurrencyPrice.tsx', 'QuotaCard.tsx', 'StatCard.tsx'].map((f) => `packages/ui/src/${f}`);

/** An element around the text: its class lists, one per way it can be drawn, and its inline background. */
interface Box { classes: string[][]; inline: Record<Scheme, Rgba[]> | 'unknown' | null }
/** `inline`: the colour its own style gives it, when this can read it. */
interface Ink { file: string; line: number; color: string; classes: string[]; status: boolean; inline: Record<Scheme, Rgba[]> | null; fixed: boolean; around: Box[] }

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

/** The colours an inline value can take in each theme: a literal, a token of the theme, or a choice of two. */
function inlineColors(node: ts.Expression): Record<Scheme, Rgba[]> | null {
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return inlineColors(node.expression);
  if (ts.isConditionalExpression(node)) {
    const [yes, no] = [inlineColors(node.whenTrue), inlineColors(node.whenFalse)];
    if (!yes || !no) return null;
    if (node.condition.getText() === 'isDark') return { light: no.light, dark: yes.dark };
    return { light: [...yes.light, ...no.light], dark: [...yes.dark, ...no.dark] };
  }
  let value: unknown = ts.isStringLiteralLike(node) ? node.text : undefined;
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const path = node.getText().replace(/\[['"]?([\w-]+)['"]?\]/g, '.$1').split('.');
    value = path.reduce<unknown>((at, key) => (at && typeof at === 'object' ? (at as Record<string, unknown>)[key] : undefined), theme);
  }
  const color = typeof value === 'string' ? parseColor(value) : null;
  return color && { light: [color], dark: [color] };
}

/** The value of `color` in a style attribute. */
function styleColor(attr: ts.JsxAttribute): ts.Expression | undefined {
  let found: ts.Expression | undefined;
  const look = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'color') found ??= node.initializer;
    else ts.forEachChild(node, look);
  };
  look(attr);
  return found;
}

/** The elements around a node, the nearest first. */
function boxesAround(node: ts.Node): Box[] {
  const out: Box[] = [];
  for (let at = node.parent; at; at = at.parent) {
    if (!ts.isJsxElement(at) || at.openingElement === node) continue;
    const attr = (name: string) => at.openingElement.attributes.properties
      .find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name)?.initializer;
    const className = attr('className');
    let inline: Box['inline'] = null;
    const look = (child: ts.Node): void => {
      if (ts.isPropertyAssignment(child) && child.name.getText() === 'backgroundColor') inline = inlineColors(child.initializer) ?? 'unknown';
      else ts.forEachChild(child, look);
    };
    const style = attr('style');
    if (style) look(style);
    out.push({ classes: (className ? classLists(className) : ['']).map((list) => list.split(/\s+/).filter(Boolean)), inline });
  }
  return out;
}

function inksOf(path: string): Ink[] {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Ink[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText() === 'Text') {
      const attr = (name: string) => node.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText() === name);
      const className = attr('className')?.initializer;
      const colors = attr('color')?.initializer;
      const inkNode = /\bcolor:/.test(attr('style')?.initializer?.getText() ?? '') ? styleColor(attr('style')!) : undefined;
      for (const list of className ? classLists(className) : ['']) {
        const classes = list.split(/\s+/).filter(Boolean);
        for (const color of colors ? classLists(colors) : ['primary']) {
          found.push({
            file: relative(ROOT, path).replace(/\\/g, '/'),
            line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1,
            color,
            classes,
            status: classes.some((c) => STATUS.test(c)),
            inline: inkNode ? inlineColors(inkNode) : null,
            fixed: inkNode !== undefined,
            around: [{ classes: [classes], inline: null }, ...boxesAround(node.parent && ts.isJsxElement(node.parent) ? node.parent : node)],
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
          status: true,
          inline: null,
          fixed: false,
          around: [],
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

const texts = DIRS.flatMap((d) => files(join(ROOT, d))).flatMap(inksOf).filter((i) => !UNUSED.includes(i.file));
const inks = texts.filter((i) => i.status && !i.fixed);

describe('status inks in className (TG-100)', () => {
  let nw: NativewindResolver;
  beforeAll(async () => {
    nw = await compileNativewind([
      ...Object.values(TEXT_COLORS).flat(),
      ...texts.flatMap((i) => [...i.classes, ...i.around.flatMap((box) => box.classes.flat())]),
    ]);
  });

  /** Every colour that can be behind a text. Null when a box is painted with a value this cannot read. */
  function behind(around: Box[], scheme: Scheme): Rgba[] | null {
    const [box, ...rest] = around;
    if (!box) return [PAGE[scheme]];
    if (box.inline === 'unknown') return null;
    const own = box.inline ? box.inline[scheme] : box.classes.map((classes) => nw.resolve(classes, 'backgroundColor', scheme)?.color ?? null);
    const found: Rgba[] = [];
    for (const paint of own) {
      if (paint && paint.a === 1) { found.push(paint); continue; }
      const under = behind(rest, scheme);
      if (!under) return null;
      found.push(...under.map((base) => (paint ? over(paint, base) : base)));
    }
    return found;
  }

  it('finds them in the two apps and in the shared package', () => {
    for (const dir of ['apps/client/', 'packages/ui/']) expect(inks.some((i) => i.file.startsWith(dir)), dir).toBe(true);
  });

  it('the promo line of the rider home on the web reads in both themes', () => {
    const home = readFileSync(join(ROOT, 'apps/client/app/(tabs)/index.tsx'), 'utf8');
    expect(home).toContain("color: promoResult.valid ? colors.success[isDark ? 'light' : 'dark'] : colors.error[isDark ? 'onDark' : 'dark']");
    for (const tone of [colors.success, { dark: colors.error.dark, light: colors.error.onDark }]) {
      expect(contrast(parseColor(tone.dark)!, PAGE.light)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(parseColor(tone.light)!, PAGE.dark)).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Boxes that stay the same colour in both themes: a class would let the white ink of the dark theme win
  // («Tarifa dinámica» was 1.01:1), so their texts carry the ink inline, and this measures it there.
  it.each([
    ['packages/ui/src/FareBreakdownCard.tsx', ['#92400E', '#1E40AF'], ['#FFF7ED', '#EFF6FF']],
    ['apps/client/app/profile/saved-locations.tsx', ['#065F46'], ['#F0FDF4']],
    ['apps/driver/src/components/OfflineBanner.tsx', ['#1A1A1A'], ['#CA8A04']],
  ])('the fixed inks of %s read on their box', (file, expected, boxes) => {
    const fixed = texts.filter((ink) => ink.file === file && ink.inline).flatMap((ink) =>
      behind(ink.around, 'dark')!.map((surface) => ({ surface, inks: ink.inline!.dark })));
    for (const box of boxes) {
      const found = fixed.filter(({ surface }) => hex(surface) === box);
      expect(found.flatMap(({ inks: paints }) => paints.map(hex)), box).toEqual(expect.arrayContaining(expected));
      for (const { surface, inks: paints } of found) for (const paint of paints) expect(contrast(paint, surface), `${hex(paint)} on ${box}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // «Eliminar», «Cerrar sesión» and «Salir de la flota» while they are touched.
  it.each(['light', 'dark'] as const)('the red of a destructive action reads while it is touched in %s', (scheme) => {
    const red = nw.resolve(TEXT_COLORS.error!, 'color', scheme)!.color;
    expect(contrast(over({ ...red, a: theme.stateOpacity.pressedText }, PAGE[scheme]), PAGE[scheme])).toBeGreaterThanOrEqual(4.5);
    for (const file of ['MenuRow.tsx', 'fleet/FleetMembersList.tsx', 'fleet/FleetDashboard.tsx']) {
      expect(readFileSync(join(ROOT, 'packages/ui/src', file), 'utf8'), file).toMatch(/pressed \? stateOpacity\.pressedText/);
    }
  });

  it.each(['light', 'dark'] as const)('each one paints at 4.5:1 or more in %s', (scheme) => {
    const low = inks.flatMap((ink) => {
      const painted = nw.resolve([...TEXT_COLORS[ink.color]!, ...ink.classes], 'color', scheme)!;
      const surfaces = behind(ink.around, scheme);
      if (!surfaces) return [`${ink.file}:${ink.line}: the colour behind it cannot be read`];
      return [...new Set(surfaces.map(hex))].flatMap((surface) => {
        const ratio = contrast(over(painted.color, parseColor(surface)!), parseColor(surface)!);
        return ratio >= 4.5 ? [] : [`${ink.file}:${ink.line} paints ${painted.from} ${hex(painted.color)} on ${surface}: ${ratio.toFixed(2)}`];
      });
    });
    expect(low).toEqual([]);
  });
});
