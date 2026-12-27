// TG-100 — the detector behind lowContrastGreysGuard.test.ts, kept apart so its
// own cases (lowContrastGreysDetector.test.ts) can prove what it catches and
// what it lets through.
//
// Four ways a grey below 4.5:1 on a light surface reaches a text colour:
//   1. a literal hex (`color: '#9ca3af'`, `textFaint: '#999'`);
//   2. a palette token in a style (`color: colors.neutral[400]`) or as a
//      placeholder colour (`placeholderTextColor={colors.neutral[400]}`);
//   3. a class (`text-neutral-400`, `text-gray-400`, `placeholder:text-…`);
//   4. nothing at all: a DOM `<input>` or `<textarea>` paints its example text
//      #9ca3af (Tailwind's base sheet) unless it carries `data-example-ink`,
//      which the web home's own rule paints with the readable ink.
// Not text, so not matched: `color=` JSX props (icons, 3:1), borders,
// backgrounds, and the branch a condition on the dark theme picks
// (`isDark ? colors.neutral[400] : …`, `dark:text-neutral-400`).
//
// Cross-review of #1578 round 1 (B5): the source is read with the TypeScript
// parser, so a value laid over several lines is still one value, and a theme
// condition is read with its polarity: `!isDark ? A : B` and
// `mode !== 'dark' ? A : B` put A in the LIGHT branch. A condition that is not
// about the theme leaves both branches as they were (light, so checked).
// Round 2: `isDark === false` has its polarity too, and only a known name or
// scheme says something about the theme: `highlighted`, `weight === 'light'`
// or `isDark === wanted` leave both branches checked.
// Cycle 2 (B4): what a condition says when it is false is kept apart from what
// it says when it is true. A preference (`mode`, `colorScheme`) may also be
// 'system' or null, so `mode !== 'light'` is not dark; only a scheme already
// resolved (`resolvedScheme`, `usePageScheme()`) or an `isDark` flag has two
// sides. `forceDark` and `isLight` are sure only when true, `prefersDark` never,
// and a name that only ends like a theme (`vehicleMode`) says nothing.
// R2: `neutral['400']`.
// Cycle 3 (B3): the palette read with brackets at any step, and any grey below 4.5:1 written as a hex,
// not only the ones listed.
// Cycle 4 (B2): a token counts by its contrast, not by its index: every step of the grey families below 4.5:1
// on white, and the subtle grey of the dark theme. Nobody uses them as a text on a surface that is always dark
// except the few the guard lists. The steps in between (parentheses, `as`, `!`) are read through, and a class
// counts whatever its family of greys, also with the hex written in it, unless one of its variants is `dark:`.
// Cycle 5 (B2): one measure for a token, a class and a hex: 4.5:1 on the darkest of our light surfaces, because the
// source does not say which one the text sits on. White is the ink of a coloured surface, never a grey. A class is
// read behind any variant (`min-[320px]:`, `data-[active=true]:`), and the index like the rest of the path.
// Round 1 of that cycle (B2): the palette is read whole, not three names of it. A path counts by the colour the
// theme exports under it (`cubanLight.accent.dusk`, `colors.status.offline`), and a class by the colour the
// Tailwind configuration of the apps gives it (`text-cuban-dusk`). The inks of the driver's map panels
// (`midnightEmber.map.text`) are made for surfaces that are always dark: they count where the background around
// them, in the same file, is a light one.
// Cycle 7 (B2): and in any file that is not one of those panels (`darkPanel`, the list of the guard). The background
// around is read from styles and from classes, through transparent boxes, and for a style of a sheet around each
// element that uses it. (B3) A class counts by what Tailwind paints with it: `text-[theme(colors.neutral.400)]`,
// `[color:#999]`, and a hex with four or eight digits that is opaque.
// Not read: `rgb()`, an opacity, a colour that comes from a variable.

import ts from 'typescript';
import resolveConfig from 'tailwindcss/resolveConfig';
import * as theme from '@tricigo/theme';
import tailwind from '../../tailwind.config';

const { colors, cubanLight } = theme;

/** A grey: its channels are this close. #6B7F8F (36) and #94a3b8 (36) are; a colour of the brand is not. */
const GREY_SPREAD = 40;
/** The darkest light surfaces a text sits on: a field and the outer frame. */
const SURFACES = [colors.neutral[100], cubanLight.bg.elev2];

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
/** The surface where a text reads worst is the darkest one. */
const DARKEST = Math.min(...SURFACES.map(luminance));

/** Six digits, for a hex of three to eight. One that lets something through is left as it is: it is not read. */
const inFull = (hex: string) => (hex.length < 6 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex).replace(/^(#[0-9a-f]{6})ff$/i, '$1');
const HEX = /^#[0-9a-f]{6}$/i;
function ratio(a: string, b: string): number {
  const [x, y] = [luminance(inFull(a)), luminance(inFull(b))];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** A hex that is a grey below 4.5:1 there. A lighter one is lower still, up to white, which is not a grey. */
function isLowHex(text: string): boolean {
  const hex = inFull(text);
  if (!HEX.test(hex)) return false;
  const rgb = channels(hex);
  if (Math.max(...rgb) - Math.min(...rgb) > GREY_SPREAD || Math.min(...rgb) === 255) return false;
  const ink = luminance(hex);
  return ink > DARKEST || (DARKEST + 0.05) / (ink + 0.05) < 4.5;
}

/** The value under `a.b.400` in an object, if there is one. */
const at = (from: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((o, step) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[step] : undefined), from);

/** The colour the theme exports under a path (`colors.neutral.400`, `cubanLight.accent.dusk`, `neutral.400`). */
function tokenColour(path: string): string | undefined {
  // There is no `colors.gray`: read as the neutral of the same step.
  const name = path.replace(/^theme\./, '').replace(/^(colors\.)?gray\./, '$1neutral.');
  const value = at(theme, name) ?? at(colors, name);
  return typeof value === 'string' ? value : undefined;
}
/** The inks of the driver's map panels, whose surfaces are always dark. */
const DARK_PANEL_INK = /^(?:theme\.)?midnightEmber(?:\.map|Map)\.text\./;

const tailwindTheme = resolveConfig(tailwind as never).theme;
/** The colour of each name a class can give (`neutral-400`, `cuban-dusk`), as the apps configure it. */
const CLASS_COLOURS = new Map<string, string>();
(function add(value: unknown, name: string): void {
  if (typeof value === 'string') CLASS_COLOURS.set(name, value);
  else for (const [k, v] of Object.entries(value ?? {})) add(v, k === 'DEFAULT' ? name : name ? `${name}-${k}` : k);
})(tailwindTheme.colors, '');
/** The colour of a class: its name, or what is written in brackets, a hex or `theme(colors.neutral.400)`. */
function classColour(name: string | undefined, value: string | undefined): string {
  if (name) return CLASS_COLOURS.get(name) ?? '';
  const path = /^theme\(['"]?([^'")]+)['"]?\)$/.exec(value ?? '')?.[1];
  const found = path ? at(tailwindTheme, path.trim().replace(/\[([^\]]+)\]/g, '.$1')) : value;
  return typeof found === 'string' ? found : '';
}
/** Keys whose value is a text colour. */
const TEXT_KEYS = /^(?:color|text(?:Subtle|Faint|Muted)|placeholderTextColor)$/;
/** A DOM field: its example text has no colour of ours unless the field asks for it. */
const DOM_FIELD = /^(?:input|textarea)$/;
/** What Tailwind takes between brackets, with one more pair inside (`[&:not([data-open])]`). */
const BRACKETS = String.raw`\[(?:[^\[\]\s]|\[[^\[\]\s]*\])*\]`;
const VARIANTS = String.raw`(?<![^\s"'\`])((?:(?:[^\s"'\`:\[\]]|${BRACKETS})*:)*)!?`;
const VALUE = String.raw`(#[0-9a-fA-F]+|theme\((?:[^()\s]|\s)*?\))`;
/** A text or placeholder class with its variants: a name, a value in brackets, or the property written whole. */
const CLASS = new RegExp(`${VARIANTS}(?:(?:text|placeholder)-(?:([a-z][\\w-]*)|\\[(?:color:)?${VALUE}\\])|\\[color:${VALUE}\\])`, 'g');
/** The same for a background. */
const BG_CLASS = new RegExp(`${VARIANTS}(?:bg-(?:([a-z][\\w-]*)|\\[(?:color:)?${VALUE}\\])|\\[background-color:${VALUE}\\])`, 'g');
/** `dark` is a variant of its own, not a word inside the brackets of another. */
const isDarkClass = (variants: string) => variants.replace(new RegExp(BRACKETS, 'g'), '').split(':').includes('dark');
const isLowClass = (m: RegExpMatchArray) => !isDarkClass(m[1]!) && isLowHex(classColour(m[2], m[3] ?? m[4]));

export interface Hit {
  index: number;
  text: string;
  /** What it is part of, in one line: the style object, or the whole string of classes. */
  within: string;
}
const oneLine = (node: ts.Node, sf: ts.SourceFile) =>
  node.getText(sf).replace(/\/\*[\s\S]*?\*\/|(?<![:'"])\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();

type Theme = 'dark' | 'light' | null;
/** The theme a condition is sure of when it is true and when it is false (null = not sure). */
interface Sides { yes: Theme; no: Theme }
const NOTHING: Sides = { yes: null, no: null };
const other = (t: Theme): Theme => (t === 'dark' ? 'light' : t === 'light' ? 'dark' : null);
const both = (t: Theme): Sides => ({ yes: t, no: other(t) });
const swap = (s: Sides): Sides => ({ yes: s.no, no: s.yes });

const unwrap = (e: ts.Expression): ts.Expression => {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
};

/** A flag that is true in the dark theme and false in the light one (`isDark`, `dark`, `useDarkMode`). */
const FLAG = /^(?:is|use)?(dark)(?:Mode|Theme|Scheme)?$/i;
/** A flag that is sure only when true: false leaves whatever there was (`forceDark`), and `isLight` is
 *  also false in a component whose theme is 'auto' (Card). */
const ONE_SIDED = /^(?:force(dark|light)|(?:is|use)?(light))(?:Mode|Theme|Scheme)?$/i;
const PALETTE = /^cuban(Dark|Light)$/;
/** What holds a scheme already resolved, dark or light and nothing else; hooks with their `use`. */
const RESOLVED = /^(?:use)?(?:resolved(?:Scheme|Theme|Variant)|pageScheme)$/i;
/** What holds the name of a theme and may also hold 'system', 'auto' or nothing. */
const PREFERENCE = /^(?:use)?(?:mode|theme|scheme|variant|colorScheme|themeMode)$/i;

const themeWord = (text: string, names: RegExp): Theme => (names.exec(text)?.[1]?.toLowerCase() as Theme) ?? null;
const nameOf = (e: ts.Expression): string =>
  ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '';

/** Whether an expression holds the name of the theme, read from a variable, a property, a hook or a store. */
function schemeIn(e: ts.Expression): 'resolved' | 'preference' | null {
  const name = nameOf(ts.isCallExpression(e) ? unwrap(e.expression) : e);
  if (RESOLVED.test(name)) return 'resolved';
  if (PREFERENCE.test(name)) return 'preference';
  const arg = ts.isCallExpression(e) ? e.arguments[0] : undefined;
  return arg && ts.isArrowFunction(arg) && !ts.isBlock(arg.body) ? schemeIn(unwrap(arg.body)) : null;
}

/** What a condition says about the theme when it is true and when it is false. */
function themeOf(cond: ts.Expression): Sides {
  const e = unwrap(cond);
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) return swap(themeOf(e.operand));
  if (!ts.isBinaryExpression(e)) {
    const one = ONE_SIDED.exec(nameOf(e));
    if (one) return { yes: (one[1] ?? one[2])!.toLowerCase() as Theme, no: null };
    return both(themeWord(nameOf(e), FLAG));
  }
  const op = e.operatorToken.kind;
  // Both sides hold when `&&` is true, and neither when `||` is false; the other way round nobody knows which.
  if (op === ts.SyntaxKind.AmpersandAmpersandToken) return { yes: themeOf(e.left).yes ?? themeOf(e.right).yes, no: null };
  if (op === ts.SyntaxKind.BarBarToken) return { yes: null, no: themeOf(e.left).no ?? themeOf(e.right).no };
  const eq = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken;
  const ne = op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken;
  if (!eq && !ne) return NOTHING;
  const equal = (a: ts.Expression, b: ts.Expression): Sides | null => {
    const bool = b.kind === ts.SyntaxKind.TrueKeyword ? true : b.kind === ts.SyntaxKind.FalseKeyword ? false : null;
    if (bool !== null) {
      const said = themeOf(a);
      if (bool) return said;
      // «Not false» of a one-sided flag may be a flag that was never given.
      return said.yes && said.no ? swap(said) : NOTHING;
    }
    if (ts.isStringLiteralLike(b)) {
      const word = themeWord(b.text, /^(dark|light)$/);
      const holds = word && schemeIn(a);
      return holds ? { yes: word, no: holds === 'resolved' ? other(word) : null } : null;
    }
    const palette = themeWord(nameOf(b), PALETTE);
    return palette && both(palette);
  };
  const [left, right] = [unwrap(e.left), unwrap(e.right)];
  const said = equal(left, right) ?? equal(right, left) ?? NOTHING;
  return eq ? said : swap(said);
}

/** Whether the branch a node sits in is only drawn in the dark theme (the nearest theme condition decides). */
function inDarkBranch(node: ts.Node, stop?: ts.Node): boolean {
  for (let child = node, p = node.parent; p && child !== stop; child = p, p = p.parent) {
    if (ts.isConditionalExpression(p) && (child === p.whenTrue || child === p.whenFalse)) {
      const said = themeOf(p.condition);
      const t = child === p.whenTrue ? said.yes : said.no;
      if (t) return t === 'dark';
    }
    if (ts.isBinaryExpression(p) && child === p.right && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const t = themeOf(p.left).yes;
      if (t) return t === 'dark';
    }
  }
  return false;
}

/** `a.b[400]` and `a['b']['400']` as `a.b.400`; undefined when a step is not a fixed name. */
function pathOf(node: ts.Expression): string | undefined {
  node = unwrap(node);
  if (ts.isIdentifier(node)) return node.text;
  const from = (e: ts.Expression, step: string) => { const base = pathOf(e); return base && `${base}.${step}`; };
  if (ts.isPropertyAccessExpression(node)) return from(node.expression, node.name.text);
  if (ts.isElementAccessExpression(node)) {
    const arg = unwrap(node.argumentExpression);
    return ts.isNumericLiteral(arg) || ts.isStringLiteralLike(arg) ? from(node.expression, arg.text) : undefined;
  }
  return undefined;
}

/** A leaf that is a low grey: a quoted hex or a token of the palette, with dots or brackets. */
function isLowGrey(node: ts.Node, darkPanel: boolean): boolean {
  if (ts.isStringLiteralLike(node)) return isLowHex(node.text.trim());
  if (!ts.isElementAccessExpression(node) && !ts.isPropertyAccessExpression(node)) return false;
  const path = pathOf(node) ?? '';
  const ink = tokenColour(path);
  return ink !== undefined && isLowHex(ink) && (!darkPanel || !DARK_PANEL_INK.test(path) || onLightSurface(node, ink));
}

/** The object of `name` in a `StyleSheet.create` of the file. */
function sheetEntry(sf: ts.SourceFile, name: string): ts.ObjectLiteralExpression | undefined {
  let found: ts.ObjectLiteralExpression | undefined;
  const walk = (n: ts.Node) => {
    if (ts.isCallExpression(n) && n.expression.getText(sf) === 'StyleSheet.create') {
      for (const p of n.arguments[0] && ts.isObjectLiteralExpression(n.arguments[0]) ? n.arguments[0].properties : []) {
        if (ts.isPropertyAssignment(p) && p.name.getText(sf) === name && ts.isObjectLiteralExpression(p.initializer)) found ??= p.initializer;
      }
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return found;
}

/** The elements of the file that take the style `name` of a sheet (`styles.card`), by their `style`. */
function usersOf(sf: ts.SourceFile, name: string): ts.Node[] {
  const out: ts.Node[] = [];
  const walk = (n: ts.Node) => {
    if (ts.isPropertyAccessExpression(n) && n.name.text === name) {
      for (let p: ts.Node = n.parent; p && !ts.isFunctionLike(p); p = p.parent) if (ts.isJsxAttribute(p)) { out.push(p.parent.parent); break; }
    }
    ts.forEachChild(n, walk);
  };
  walk(sf);
  return out;
}

/** The backgrounds the classes of an element paint in the light theme. */
function classBackgrounds(attr: ts.Node): string[] {
  const out: string[] = [];
  const walk = (n: ts.Node): void => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      if (inDarkBranch(n, attr)) return;
      for (const m of (n as ts.LiteralLikeNode).text.matchAll(BG_CLASS)) {
        const colour = isDarkClass(m[1]!) ? '' : classColour(m[2], m[3] ?? m[4]);
        if (colour) out.push(colour);
      }
    }
    ts.forEachChild(n, walk);
  };
  walk(attr);
  return out;
}

/** A background that lets the one behind it through. */
const SEE_THROUGH = /^(?:transparent|rgba\([^)]*,\s*0(?:\.0+)?\)|#[0-9a-f]{3}0|#[0-9a-f]{6}00|)$/i;

/** The backgrounds a style may paint in the light theme; undefined for one that cannot be read. */
function backgroundsIn(style: ts.Node, sf: ts.SourceFile): Array<string | undefined> {
  const out: Array<string | undefined> = [];
  const read = (v: ts.Node): void => {
    if (inDarkBranch(v, style.parent)) return;
    if (ts.isConditionalExpression(v)) { read(v.whenTrue); read(v.whenFalse); return; }
    if (!ts.isExpression(v)) return;
    const e = unwrap(v);
    if (e !== v) read(e);
    else out.push(ts.isStringLiteralLike(e) ? e.text.trim() : tokenColour(pathOf(e) ?? ''));
  };
  const walk = (n: ts.Node): void => {
    if (ts.isPropertyAssignment(n)) { if (n.name.getText(sf) === 'backgroundColor') read(n.initializer); return; }
    if (ts.isPropertyAccessExpression(n)) {
      const entry = sheetEntry(sf, n.name.text);
      if (entry) walk(entry);
      return;
    }
    ts.forEachChild(n, walk);
  };
  walk(style);
  return out;
}

/** Whether the nearest background around a colour, in its own file, leaves it below 4.5:1. */
function onLightSurface(ink: ts.Node, hex: string, seen = new Set<ts.Node>()): boolean {
  const sf = ink.getSourceFile();
  for (let n: ts.Node = ink; n; n = n.parent) {
    if (seen.has(n)) return false;
    seen.add(n);
    const found: Array<string | undefined> = [];
    // The object of a style sheet, or the `style` and the classes of an element around it.
    const entry = ts.isObjectLiteralExpression(n) && ts.isPropertyAssignment(n.parent) ? n.parent.name.getText(sf) : undefined;
    if (entry !== undefined) found.push(...backgroundsIn(n, sf));
    else if (ts.isJsxElement(n) || ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const { attributes } = ts.isJsxElement(n) ? n.openingElement : n;
      for (const a of attributes.properties) {
        if (!ts.isJsxAttribute(a)) continue;
        if (a.name.getText(sf) === 'style') found.push(...backgroundsIn(a, sf));
        if (a.name.getText(sf) === 'className') found.push(...classBackgrounds(a));
      }
    }
    const painted = found.filter((bg) => bg === undefined || !SEE_THROUGH.test(bg));
    if (painted.some((bg) => bg !== undefined && HEX.test(inFull(bg)) && ratio(hex, bg) < 4.5)) return true;
    // A branch that paints nothing leaves what is behind it; without one, this is the background.
    if (painted.length && painted.length === found.length) return false;
    // A style of a sheet sits where it is used.
    if (entry !== undefined && sheetEntry(sf, entry) === n) return usersOf(sf, entry).some((user) => onLightSurface(user, hex, seen));
  }
  return false;
}

/** The first low grey a text-colour value may paint in the light theme. */
function lowGreyIn(value: ts.Node, darkPanel: boolean): ts.Node | undefined {
  let hit: ts.Node | undefined;
  const walk = (n: ts.Node) => {
    if (hit) return;
    if (isLowGrey(n, darkPanel)) {
      if (!inDarkBranch(n, value.parent)) hit = n;
      return;
    }
    ts.forEachChild(n, walk);
  };
  walk(value);
  return hit;
}

/** `darkPanel`: a file of the driver whose surfaces are always dark, where the inks made for them may be. */
export function findLowGreys(source: string, { darkPanel = false } = {}): Hit[] {
  const sf = ts.createSourceFile('file.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Hit[] = [];
  const report = (at: ts.Node, value: ts.Node) => {
    if (inDarkBranch(at)) return;
    if (lowGreyIn(value, darkPanel)) found.push({ index: at.getStart(sf), text: at.getText(sf), within: oneLine(at.parent, sf) });
  };
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node)) {
      const key = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : '';
      if (TEXT_KEYS.test(key)) report(node, node.initializer);
    } else if (ts.isJsxAttribute(node) && node.name.getText(sf) === 'placeholderTextColor' && node.initializer) {
      report(node, node.initializer);
    } else if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && DOM_FIELD.test(node.tagName.getText(sf))) {
      const has = (name: string) => node.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === name);
      if (has('placeholder') && !has('data-example-ink')) found.push({ index: node.getStart(sf), text: `<${node.tagName.getText(sf)} placeholder>`, within: oneLine(node, sf) });
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const text = (node as ts.LiteralLikeNode).text;
      for (const m of text.matchAll(CLASS)) {
        if (inDarkBranch(node)) break;
        if (!isLowClass(m)) continue;
        found.push({ index: node.getStart(sf) + 1 + (m.index ?? 0), text: m[0], within: text.trim() });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found.sort((a, b) => a.index - b.index);
}
