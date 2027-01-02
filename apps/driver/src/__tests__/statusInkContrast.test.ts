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
// won: a box that stays light in the dark theme is measured as it is. A <Card> has
// the background of its variant, and theme="light" or "dark" fixes it.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';
import * as theme from '@tricigo/theme';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { compileNativewind, contrast, hex, over, parseColor, type NativewindResolver, type Rgba, type Scheme } from '../screens/__tests__/support/nativewindColors';

const ROOT = join(__dirname, '..', '..', '..', '..');
const DIRS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
const STATUS = /^(dark:)?text-(red|green|amber|orange|yellow|blue|sky)-\d+$/;
/** The two status colours of <Text>: their ink follows the phone's theme, so what is behind has to follow it too. */
const STATUS_COLORS = ['error', 'success'];

/** What is behind a text with no painted box around it: a white card in light, the navy card in dark. */
const PAGE: Record<Scheme, Rgba> = { light: parseColor('#FFFFFF')!, dark: parseColor(cubanDark.bg.elev1)! };
/** No screen draws these three. */
const UNUSED = ['MultiCurrencyPrice.tsx', 'QuotaCard.tsx', 'StatCard.tsx'].map((f) => `packages/ui/src/${f}`);

const CARD = readFileSync(join(ROOT, 'packages/ui/src/Card.tsx'), 'utf8');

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
    if (/^(isDark|mode === 'dark')$/.test(node.condition.getText())) return { light: no.light, dark: yes.dark };
    return { light: [...yes.light, ...no.light], dark: [...yes.dark, ...no.dark] };
  }
  // `${token}1F`: the token with that alpha.
  const tint = ts.isTemplateExpression(node) && !node.head.text && node.templateSpans.length === 1 ? node.templateSpans[0]! : undefined;
  if (tint && /^[0-9a-f]{2}$/i.test(tint.literal.text)) {
    const base = inlineColors(tint.expression);
    const faded = (paints: Rgba[]) => paints.map((c) => ({ ...c, a: parseInt(tint.literal.text, 16) / 255 }));
    return base && { light: faded(base.light), dark: faded(base.dark) };
  }
  const paint = (value: unknown) => (typeof value === 'string' ? parseColor(value) : null);
  let [light, dark] = ts.isStringLiteralLike(node) ? [paint(node.text), paint(node.text)] : [null, null];
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const path = node.getText().replace(/\[['"]?([\w-]+)['"]?\]/g, '.$1').split('.');
    const at = (root: unknown, keys: string[]) =>
      paint(keys.reduce<unknown>((o, key) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[key] : undefined), root));
    // What useTokens gives a screen, and the palette of the shared ones: one per theme.
    [light, dark] = /^(tokens|palette)$/.test(path[0]!) ? [at(cubanLight, path.slice(1)), at(cubanDark, path.slice(1))] : [at(theme, path), at(theme, path)];
  }
  return light && dark && { light: [light], dark: [dark] };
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

/** The background of a <Card>, which it takes from its props (packages/ui/src/Card.tsx). */
function cardBox(attr: (name: string) => ts.JsxAttributeValue | undefined, has: (name: string) => boolean): Pick<Box, 'classes' | 'inline'> {
  const text = (name: string) => { const v = attr(name); return v && ts.isStringLiteral(v) ? v.text : undefined; };
  if (text('theme') === 'light') return { classes: [['bg-white']], inline: null };
  if (!CARD.includes('elevated: { backgroundColor: cubanDark.bg.elev1,')) throw new Error('Card is painted another way: read it again here');
  const forced = parseColor(cubanDark.bg.elev1)!;
  if (text('theme') === 'dark' || has('forceDark')) return { classes: [[]], inline: { light: [forced], dark: [forced] } };
  const own = new RegExp(`^  ${text('variant') ?? 'elevated'}: '([^']+)'`, 'm').exec(CARD)![1]!;
  return { classes: [own.split(/\s+/)], inline: null };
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
    if (at.openingElement.tagName.getText() === 'Card') {
      const card = cardBox(attr, (name) => at.openingElement.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText() === name));
      out.push(inline ? { ...card, inline } : card); // Its own style wins over its variant.
      continue;
    }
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
            status: STATUS_COLORS.includes(color) || classes.some((c) => STATUS.test(c)),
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

/** Read the paint expression used by a screen, choosing only the state under test. */
function sourcePaint(expression: string, conditions: Record<string, boolean> = {}): Rgba {
  const source = ts.createSourceFile('paint.ts', `const paint = ${expression};`, ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.VariableStatement;
  const read = (node: ts.Expression): Rgba => {
    if (ts.isParenthesizedExpression(node)) return read(node.expression);
    if (ts.isConditionalExpression(node)) {
      const condition = node.condition.getText();
      if (!(condition in conditions)) throw new Error(`Unknown paint condition: ${condition}`);
      return read(conditions[condition] ? node.whenTrue : node.whenFalse);
    }
    if (ts.isStringLiteralLike(node)) return parseColor(node.text)!;
    if (ts.isTemplateExpression(node) && node.templateSpans.length === 1) {
      const span = node.templateSpans[0]!;
      return parseColor(`${hex(read(span.expression))}${span.literal.text}`)!;
    }
    const path = node.getText().replace(/\[(\d+)\]/g, '.$1').split('.');
    const value = path.reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], theme);
    if (typeof value !== 'string') throw new Error(`Unknown paint: ${expression}`);
    return parseColor(value)!;
  };
  return read(statement.declarationList.declarations[0]!.initializer!);
}

describe('status inks in className (TG-100)', () => {
  let nw: NativewindResolver;
  beforeAll(async () => {
    nw = await compileNativewind([
      ...Object.values(TEXT_COLORS).flat(),
      'bg-green-100', 'bg-amber-100', 'bg-red-100',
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

  it.each(['light', 'dark'] as const)('all support-ticket states, including the fallback, read in %s', (scheme) => {
    const source = readFileSync(join(ROOT, 'apps/driver/app/profile/help.tsx'), 'utf8');
    const table = /const STATUS_COLORS[^=]*= \{([\s\S]*?)\n\};/.exec(source)![1]!;
    const states = [...table.matchAll(/(\w+): \{ bg: ([^,]+), text: ([^,]+), key:/g)];
    expect(states).toHaveLength(5);
    expect(source).toContain('STATUS_COLORS[item.status] ?? STATUS_COLORS.open!');
    for (const [, status, bg, ink] of states) {
      const surface = over(sourcePaint(bg!), PAGE[scheme]);
      expect(contrast(sourcePaint(ink!), surface), status).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(['light', 'dark'] as const)('every earnings trend (none, up, down) and its arrow read on the pill in %s', (scheme) => {
    const source = readFileSync(join(ROOT, 'apps/driver/app/(tabs)/earnings.tsx'), 'utf8');
    const palette = scheme === 'dark' ? 'cubanDark' : 'cubanLight';
    const paint = (expression: string) => sourcePaint(expression.replace(/\bpalette\b/g, palette), { isDark: scheme === 'dark' });
    const trends = [...source.matchAll(/\{ symbol: '([→↑↓])', ink: (.+?), fill: (.+?) \}/g)];
    expect(trends.map(([, symbol]) => symbol)).toEqual(['→', '↑', '↓']);
    // The pill, the arrow and the words use those paints and no other.
    expect(source.match(/backgroundColor: trend\.fill,/g)).toHaveLength(1);
    expect(source.match(/<Text style=\{\{ color: trend\.ink, fontSize: 12/g)).toHaveLength(2);
    for (const [, symbol, ink, fill] of trends) {
      const surface = over(paint(fill!), paint('palette.bg.elev1'));
      // Over the pill: a see-through ink counts as it is seen.
      expect(contrast(over(paint(ink!), surface), surface), symbol).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(['light', 'dark'] as const)('own support messages read on orange, and their time on the page, in %s', (scheme) => {
    const source = readFileSync(join(ROOT, 'apps/driver/app/profile/ticket-detail.tsx'), 'utf8');
    const bubble = sourcePaint(/const bubbleBg = ([^;]+);/.exec(source)![1]!, { isOwn: true });
    const body = sourcePaint(/const bodyColor = ([^;]+);/.exec(source)![1]!, { isOwn: true });
    const label = sourcePaint(/className="font-semibold mb-0.5" style=\{\{ color: ([^}]+)\}\}/.exec(source)![1]!, { isOwn: true });
    expect(contrast(body, bubble)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(label, bubble)).toBeGreaterThanOrEqual(4.5);
    // The timestamp follows the closing bubble and keeps Text's theme-aware secondary ink.
    expect(source).toMatch(/<\/View>\s*<Text variant="caption" color="secondary" className="mt-0.5 mx-1">/);
    const timestamp = nw.resolve(TEXT_COLORS.secondary!, 'color', scheme)!.color;
    const page = parseColor((scheme === 'dark' ? cubanDark : cubanLight).bg.paper)!;
    expect(contrast(timestamp, page)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['light', 'dark'] as const)('selected cargo categories read on their fixed light card in %s', () => {
    const source = readFileSync(join(ROOT, 'apps/driver/app/profile/cargo-settings.tsx'), 'utf8');
    const ink = sourcePaint(/color: selected \? ([^:]+) : midnightEmber.screen.text.tertiary/.exec(source)![1]!);
    const tint = sourcePaint(/backgroundColor: selected \? ([^:]+) : 'transparent'/.exec(source)![1]!);
    expect(source).toContain('<Card theme="light" variant="filled"');
    expect(contrast(ink, over(tint, parseColor('#FFFFFF')!))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['light', 'dark'] as const)('vehicle photo titles and statuses read on their fixed surface in %s', (scheme) => {
    const labels = texts.filter((ink) => ink.file === 'apps/driver/src/components/vehicle/PhotoSlotRow.tsx');
    expect(labels).toHaveLength(3);
    for (const ink of labels) {
      const surfaces = behind(ink.around, scheme)!;
      expect(surfaces.map(hex)).toEqual(['#F1F5F9']);
      const paints = ink.inline?.[scheme] ?? [nw.resolve([...TEXT_COLORS[ink.color]!, ...ink.classes], 'color', scheme)!.color];
      for (const paint of paints) for (const surface of surfaces) {
        expect(contrast(over(paint, surface), surface), `line ${ink.line}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('finds them in the two apps and in the shared package', () => {
    for (const dir of ['apps/client/', 'apps/driver/', 'packages/ui/']) expect(inks.some((i) => i.file.startsWith(dir)), dir).toBe(true);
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
    // The driver's offline notice is navy with the theme's inks: driverOfflinePalette.screen.test.tsx measures it drawn.
  ])('the fixed inks of %s read on their box', (file, expected, boxes) => {
    const fixed = texts.filter((ink) => ink.file === file && ink.inline).flatMap((ink) =>
      behind(ink.around, 'dark')!.map((surface) => ({ surface, inks: ink.inline!.dark })));
    for (const box of boxes) {
      const found = fixed.filter(({ surface }) => hex(surface) === box);
      expect(found.flatMap(({ inks: paints }) => paints.map(hex)), box).toEqual(expect.arrayContaining(expected));
      for (const { surface, inks: paints } of found) for (const paint of paints) expect(contrast(paint, surface), `${hex(paint)} on ${box}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  // The state of a trip: the box and the ink come from one table.
  it('the state of a driver trip reads on its box in both themes', () => {
    const source = readFileSync(join(ROOT, 'apps/driver/app/trip/[id].tsx'), 'utf8');
    const pills = [...source.matchAll(/bg: '(bg-\w+-\d+)', ink: (colors\.\w+\.\w+)/g)];
    expect(pills).toHaveLength(3);
    expect(source).toContain('style={{ color: statusPill.ink }}');
    for (const [, bg, token] of pills) {
      const ink = parseColor(token!.split('.').reduce<unknown>((o, key) => (o as Record<string, unknown>)[key], theme) as string)!;
      for (const scheme of ['light', 'dark'] as const) {
        expect(contrast(ink, nw.resolve([bg!], 'backgroundColor', scheme)!.color), `${token} on ${bg} in ${scheme}`).toBeGreaterThanOrEqual(4.5);
      }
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
