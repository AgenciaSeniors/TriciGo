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
// Not read: `rgb()`, an opacity, a colour that comes from a variable.

import ts from 'typescript';
import { colors, cubanLight, subtleText } from '@tricigo/theme';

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

/** A hex that is a grey below 4.5:1 there. A lighter one is lower still, up to white, which is not a grey. */
function isLowHex(text: string): boolean {
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(text)) return false;
  const hex = text.length === 4 ? text.replace(/[0-9a-f]/gi, '$&$&') : text;
  const rgb = channels(hex);
  if (Math.max(...rgb) - Math.min(...rgb) > GREY_SPREAD || Math.min(...rgb) === 255) return false;
  const ink = luminance(hex);
  return ink > DARKEST || (DARKEST + 0.05) / (ink + 0.05) < 4.5;
}

/** `colors.neutral.400`, `neutral.400` and `subtleText.dark`: a grey of the palette that fails the same way. */
function isLowToken(path: string): boolean {
  const m = /^(?:colors\.)?(neutral|gray)\.(\d+)$/.exec(path);
  // There is no `colors.gray`: read as the neutral of the same step.
  const value = m ? colors.neutral[Number(m[2]) as keyof typeof colors.neutral]
    : /^subtleText\.(?:light|dark)$/.test(path) ? subtleText[path.slice('subtleText.'.length) as keyof typeof subtleText] : undefined;
  return value !== undefined && isLowHex(value);
}
/** Keys whose value is a text colour. */
const TEXT_KEYS = /^(?:color|text(?:Subtle|Faint|Muted)|placeholderTextColor)$/;
/** A DOM field: its example text has no colour of ours unless the field asks for it. */
const DOM_FIELD = /^(?:input|textarea)$/;
/** What Tailwind takes between brackets, with one more pair inside (`[&:not([data-open])]`). */
const BRACKETS = String.raw`\[(?:[^\[\]\s]|\[[^\[\]\s]*\])*\]`;
/** A text or placeholder colour with its variants: a step of a family of greys that fails, or a hex. */
const CLASS = new RegExp(
  String.raw`(?<![^\s"'\`])((?:(?:[^\s"'\`:\[\]]|${BRACKETS})*:)*)!?(?:text|placeholder)-`
  + String.raw`(?:(?:neutral|gray|slate|zinc|stone)-(?:50|100|200|300|400|500)(?!\d)|\[(?:color:)?(#[0-9a-fA-F]+)\])`, 'g');
/** `dark` is a variant of its own, not a word inside the brackets of another. */
const isDarkClass = (variants: string) => variants.replace(new RegExp(BRACKETS, 'g'), '').split(':').includes('dark');
const isLowClass = (m: RegExpMatchArray) => !isDarkClass(m[1]!) && (m[2] === undefined || isLowHex(m[2]));

export interface Hit {
  index: number;
  text: string;
}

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
function isLowGrey(node: ts.Node): boolean {
  if (ts.isStringLiteralLike(node)) return isLowHex(node.text.trim());
  return (ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) && isLowToken(pathOf(node) ?? '');
}

/** The first low grey a text-colour value may paint in the light theme. */
function lowGreyIn(value: ts.Node): ts.Node | undefined {
  let hit: ts.Node | undefined;
  const walk = (n: ts.Node) => {
    if (hit) return;
    if (isLowGrey(n)) {
      if (!inDarkBranch(n, value.parent)) hit = n;
      return;
    }
    ts.forEachChild(n, walk);
  };
  walk(value);
  return hit;
}

export function findLowGreys(source: string): Hit[] {
  const sf = ts.createSourceFile('file.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Hit[] = [];
  const report = (at: ts.Node, value: ts.Node) => {
    if (inDarkBranch(at)) return;
    if (lowGreyIn(value)) found.push({ index: at.getStart(sf), text: at.getText(sf) });
  };
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node)) {
      const key = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) ? node.name.text : '';
      if (TEXT_KEYS.test(key)) report(node, node.initializer);
    } else if (ts.isJsxAttribute(node) && node.name.getText(sf) === 'placeholderTextColor' && node.initializer) {
      report(node, node.initializer);
    } else if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && DOM_FIELD.test(node.tagName.getText(sf))) {
      const has = (name: string) => node.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.getText(sf) === name);
      if (has('placeholder') && !has('data-example-ink')) found.push({ index: node.getStart(sf), text: `<${node.tagName.getText(sf)} placeholder>` });
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const text = (node as ts.LiteralLikeNode).text;
      for (const m of text.matchAll(CLASS)) {
        if (inDarkBranch(node)) break;
        if (!isLowClass(m)) continue;
        found.push({ index: node.getStart(sf) + 1 + (m.index ?? 0), text: m[0] });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found.sort((a, b) => a.index - b.index);
}
