// TG-100, Eduardo's answer 3 on #1578: in the Expo-web panels, «muted»
// (#525252 light) and «subtle» (#666666 light) both reach 4.5:1 and are told
// apart by size, not by a third grey and not by weight. «subtle» (`textSubtle`,
// `textFaint`) only for small supporting text, 12 px or less (dates, IDs,
// notes); «muted» (`textMuted`) for everything else.
//
// The detector reads the source with the TypeScript parser. Every use of
// `.textSubtle` / `.textFaint` must be one of:
//   - the `color` of a style object whose font size is 12 or less: the
//     object's own `fontSize`, the one of an object it is spread into, or the
//     one an ancestor JSX element sets (text inherits it);
//   - a `placeholderTextColor` whose element's `style` sets 12 or less;
//   - not a text colour at all: an icon's `color=` prop, a border, a background.
// A text colour with no font size anywhere above it takes the default size
// (16 px on the web), so it is not small.
//
// Cross-review of #1578 round 1:
//   - B4: direct uses of the token itself, `subtleText.light` / `subtleText.dark`,
//     count too (a palette entry such as `textFaint: subtleText.light` does not).
//     In a file that also holds phone screens, only inside the named web
//     functions (`tokenScopes`).
//   - R2: the font size is the one the merged style ends with, in property
//     order (a spread overridden by a later `fontSize` takes the later one; any
//     size a branch may leave counts, the largest wins), and a descendant that
//     sets a larger size without its own colour inherits the grey and breaks
//     the rule. A size that is not a literal number is unknown and reported.
// Cycle 2 (R1): a branch that sets no size leaves the one of the ancestor, or
// the default, so that size counts too; and both sides of `||` and `??` count.
// Cycle 4 (R2): `color: 'inherit'` is no colour of its own, and a `style` chosen by a
// condition is read branch by branch.
// Cycle 5, round 1 (R3): the colour, like the size, is the one the merged style ends with: a later
// spread may take away the one set before it.
// Cycle 7 (R1): a list of styles ends with the last size and the last colour, like a merged object; `??` and `||`
// give the right side only when the left one is nothing; and `c['textFaint' as const]` is a name.

import ts from 'typescript';

export const SMALL_PX = 12;
/** The size of a text with no `fontSize` anywhere above it. */
const DEFAULT_PX = 16;
const SUBTLE = new Set(['textSubtle', 'textFaint']);
/** Palette keys: `textFaint: subtleText.light` defines a grey, it does not paint a text. */
const PALETTE_KEYS = new Set(['textSubtle', 'textFaint', 'textMuted', 'text']);
const TOKEN = 'subtleText';

export interface SubtleOptions {
  /** Only count direct `subtleText.*` uses inside these named functions (all when absent). */
  tokenScopes?: string[];
}
/** Keys and props whose value is not the colour of a text. */
const NOT_TEXT = new Set([
  'background', 'backgroundColor', 'border', 'borderColor', 'borderTopColor', 'borderBottomColor',
  'borderLeftColor', 'borderRightColor', 'outlineColor', 'stroke', 'fill', 'shadowColor',
]);

export interface SubtleUse {
  line: number;
  /** The font size the text gets, or null when it is not a text colour. */
  size: number | null;
  /** Why the use was judged the way it was. */
  why: string;
}

const lineOf = (sf: ts.SourceFile, node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

function nameOf(name: ts.PropertyName | ts.JsxAttributeName): string {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : name.getText();
}

/** One style: an object, or a list whose later styles win. */
type StyleNode = ts.ObjectLiteralExpression | ts.ArrayLiteralExpression;
const isStyle = (e: ts.Node): e is StyleNode => ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e);

/** The styles a JSX element's `style={…}` may be: its object or its list, or one per branch, null where there is none.
 *  Empty when it has no `style`, or one that cannot be read (a variable, a call). */
function styleBranches(attrs: ts.JsxAttributes): Array<StyleNode | null> {
  const read = (from: ts.Expression): Array<StyleNode | null> => {
    const e = unwrap(from);
    if (isStyle(e)) return [e];
    if (ts.isConditionalExpression(e)) return [...read(e.whenTrue), ...read(e.whenFalse)];
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) return [null, ...read(e.right)];
      if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) return [...read(e.left), ...read(e.right)];
    }
    return isNothing(e) ? [null] : [];
  };
  for (const a of attrs.properties) {
    if (!ts.isJsxAttribute(a) || nameOf(a.name) !== 'style' || !a.initializer) continue;
    if (ts.isJsxExpression(a.initializer) && a.initializer.expression) return read(a.initializer.expression);
  }
  return [];
}

/** The font sizes the `style` of a JSX element may leave set; undefined when it says nothing. */
function styleSizes(attrs: ts.JsxAttributes): Set<Size> | undefined {
  const branches = styleBranches(attrs);
  return branches.length ? new Set(branches.flatMap((b): Size[] => (b ? [...finalSizes(b)] : ['none']))) : undefined;
}

/** The font size a JSX element and its ancestors set, nearest first. */
function inheritedSize(from: ts.Node): number | undefined {
  for (let n: ts.Node | undefined = from; n; n = n.parent) {
    const attrs = ts.isJsxElement(n) ? n.openingElement.attributes : ts.isJsxSelfClosingElement(n) ? n.attributes : undefined;
    if (!attrs) continue;
    const sizes = styleSizes(attrs);
    const size = sizes && largest(sizes);
    if (size === undefined) continue;
    return sizes!.has('none') ? Math.max(size, inheritedSize(n.parent) ?? DEFAULT_PX) : size;
  }
  return undefined;
}

type Size = number | 'none';

const unwrap = (e: ts.Expression): ts.Expression => {
  while (ts.isAsExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression;
  return e;
};

/** `undefined`, `null` and `false`: nothing, in a style. */
const isNothing = (e: ts.Expression): boolean =>
  (ts.isIdentifier(e) && e.text === 'undefined') || e.kind === ts.SyntaxKind.NullKeyword || e.kind === ts.SyntaxKind.FalseKeyword;
/** Values of `color` that leave the one of the parent. */
const INHERITS = /^(?:inherit|unset|currentcolor|)$/i;

/** The font sizes a spread expression may leave set ('none' = it sets none). */
function spreadSizes(e: ts.Expression): Set<Size> {
  e = unwrap(e);
  if (isNothing(e)) return new Set<Size>(['none']);
  if (isStyle(e)) return finalSizes(e);
  if (ts.isConditionalExpression(e)) return new Set([...spreadSizes(e.whenTrue), ...spreadSizes(e.whenFalse)]);
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return new Set<Size>(['none', ...spreadSizes(e.right)]);
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      return new Set<Size>([...spreadSizes(e.left), ...spreadSizes(e.right)]);
    }
  }
  // Something we cannot read (a variable, a call): it may set any size.
  return new Set<Size>([Number.NaN]);
}

/** What is left after each of `parts` in turn: one that says 'none' leaves what there was. */
function inOrder<T extends string | number>(start: Set<T | 'none'>, parts: Array<Set<T | 'none'>>): Set<T | 'none'> {
  return parts.reduce((cur, part) => new Set([...part].flatMap((v) => (v === 'none' ? [...cur] : [v]))), start);
}
const partsOf = (list: ts.ArrayLiteralExpression) => list.elements.map((e) => (ts.isSpreadElement(e) ? e.expression : e));

/** The font sizes a style may end with, reading its properties, or its list, in order. */
function finalSizes(obj: StyleNode): Set<Size> {
  let cur = new Set<Size>(['none']);
  if (ts.isArrayLiteralExpression(obj)) return inOrder<number>(cur, partsOf(obj).map(spreadSizes));
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p) && nameOf(p.name) === 'fontSize') {
      const v = unwrap(p.initializer);
      cur = new Set<Size>([ts.isNumericLiteral(v) ? Number(v.text) : Number.NaN]);
    } else if (ts.isShorthandPropertyAssignment(p) && p.name.text === 'fontSize') {
      cur = new Set<Size>([Number.NaN]);
    } else if (ts.isSpreadAssignment(p)) {
      cur = inOrder<number>(cur, [spreadSizes(p.expression)]);
    }
  }
  return cur;
}

/** The largest of a set of sizes; NaN if any is unknown; undefined if none is set. */
function largest(sizes: Set<Size>): number | undefined {
  let out: number | undefined;
  for (const sz of sizes) {
    if (sz === 'none') continue;
    if (Number.isNaN(sz)) return Number.NaN;
    out = out === undefined ? sz : Math.max(out, sz);
  }
  return out;
}

/** The JSX element whose `style` this object (or an object it sits in) is. */
function ownerElement(obj: ts.Node): ts.JsxOpeningElement | ts.JsxSelfClosingElement | undefined {
  for (let n: ts.Node | undefined = obj; n; n = n.parent) {
    if (ts.isJsxAttribute(n)) {
      const owner = n.parent.parent;
      return ts.isJsxOpeningElement(owner) || ts.isJsxSelfClosingElement(owner) ? owner : undefined;
    }
    if (ts.isFunctionLike(n) || ts.isBlock(n)) return undefined;
  }
  return undefined;
}

/** What a `color:` value may be: a colour, the one of the parent, or nothing. */
function colourValues(from: ts.Expression): Set<'own' | 'inherit' | 'nothing'> {
  const e = unwrap(from);
  if (ts.isConditionalExpression(e)) return new Set([...colourValues(e.whenTrue), ...colourValues(e.whenFalse)]);
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return new Set(['nothing', ...colourValues(e.right)]);
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      // The right side counts only where the left one is nothing.
      return new Set([...colourValues(e.left)].flatMap((v) => (v === 'nothing' ? [...colourValues(e.right)] : [v])));
    }
  }
  if (isNothing(e)) return new Set(['nothing']);
  return new Set([ts.isStringLiteralLike(e) && INHERITS.test(e.text.trim()) ? 'inherit' : 'own']);
}
/** Whether a `color:` value is a colour on every path: `on ? c.text : undefined` and `on && c.text` are not. */
const alwaysAColour = (e: ts.Expression): boolean => [...colourValues(e)].every((v) => v === 'own');

/** What a style may do to the colour: set its own, or leave the one of the parent; 'none' = it does not say. */
type Colour = 'own' | 'parent' | 'none';

/** The colours a spread expression may leave set. */
function spreadColours(e: ts.Expression): Set<Colour> {
  e = unwrap(e);
  if (isNothing(e)) return new Set<Colour>(['none']);
  if (isStyle(e)) return finalColours(e);
  if (ts.isConditionalExpression(e)) return new Set([...spreadColours(e.whenTrue), ...spreadColours(e.whenFalse)]);
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return new Set<Colour>(['none', ...spreadColours(e.right)]);
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      return new Set([...spreadColours(e.left), ...spreadColours(e.right)]);
    }
  }
  // Something we cannot read: it may take the colour away.
  return new Set<Colour>(['parent']);
}

/** The colours a style may end with, reading its properties, or its list, in order. */
function finalColours(obj: StyleNode): Set<Colour> {
  let cur = new Set<Colour>(['none']);
  if (ts.isArrayLiteralExpression(obj)) return inOrder<'own' | 'parent'>(cur, partsOf(obj).map(spreadColours));
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p) && nameOf(p.name) === 'color') cur = new Set([alwaysAColour(p.initializer) ? 'own' : 'parent']);
    else if (ts.isShorthandPropertyAssignment(p) && p.name.text === 'color') cur = new Set(['own']);
    else if (ts.isSpreadAssignment(p)) {
      cur = inOrder<'own' | 'parent'>(cur, [spreadColours(p.expression)]);
    }
  }
  return cur;
}

/** A style object that ends with its own `color` on every path. */
const setsColour = (obj: StyleNode): boolean => [...finalColours(obj)].every((c) => c === 'own');

/** The largest size a descendant that inherits the colour sets (NaN if unknown). */
function inheritingDescendantSize(owner: ts.JsxOpeningElement | ts.JsxSelfClosingElement): number | undefined {
  if (!ts.isJsxOpeningElement(owner)) return undefined;
  let out: number | undefined;
  const walk = (node: ts.Node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const attrs = ts.isJsxElement(node) ? node.openingElement.attributes : node.attributes;
      // The branches that leave the grey. With none, it paints its own colour: the grey stops here.
      const branches = styleBranches(attrs);
      const grey = branches.filter((b) => !b || !setsColour(b));
      if (branches.length && !grey.length) return;
      const size = largest(new Set(grey.flatMap((b): Size[] => (b ? [...finalSizes(b)] : []))));
      if (size !== undefined) out = out === undefined || Number.isNaN(size) ? size : Number.isNaN(out) ? out : Math.max(out, size);
    }
    ts.forEachChild(node, walk);
  };
  owner.parent.children.forEach(walk);
  return out;
}

/** The size of the text a `color:` in this object literal paints. */
function sizeForObject(obj: ts.ObjectLiteralExpression): { size: number; why: string } {
  // The outermost style object the colour ends up in: through spreads and branches.
  let outer: StyleNode = obj;
  for (let n: ts.Node = obj; ; ) {
    if (isStyle(n)) outer = n;
    const p: ts.Node = n.parent;
    if (ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p) || ts.isSpreadAssignment(p)
      || ts.isAsExpression(p) || isStyle(p) || ts.isSpreadElement(p) || ts.isBinaryExpression(p)) {
      n = p;
      continue;
    }
    break;
  }
  let result: { size: number; why: string };
  const sizes = finalSizes(outer);
  const own = largest(sizes);
  const inherited = sizes.has('none') ? inheritedSize(obj) : undefined;
  if (own !== undefined && !(sizes.has('none') && (inherited ?? DEFAULT_PX) > own)) {
    result = { size: own, why: 'fontSize of the merged style' };
  } else {
    result = inherited !== undefined
      ? { size: inherited, why: 'fontSize inherited from an ancestor' }
      : { size: DEFAULT_PX, why: 'no fontSize: the default size' };
  }
  const owner = ownerElement(outer);
  const child = owner && inheritingDescendantSize(owner);
  if (child !== undefined && (Number.isNaN(child) || child > result.size)) {
    return { size: child, why: 'a descendant with a larger fontSize inherits the colour' };
  }
  return result;
}

/** Every use of a «subtle» grey in a file, with the font size of its text. */
export function subtleUses(source: string, file = 'file.tsx', opts: SubtleOptions = {}): SubtleUse[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const uses: SubtleUse[] = [];
  const visit = (node: ts.Node, scope: string | undefined) => {
    if (ts.isFunctionDeclaration(node) && node.name) scope = node.name.text;
    // `c.textFaint`, `c['textFaint']` and `c['textFaint' as const]`.
    const step = ts.isElementAccessExpression(node) ? unwrap(node.argumentExpression) : undefined;
    const name = ts.isPropertyAccessExpression(node) ? node.name.text : step && ts.isStringLiteralLike(step) ? step.text : undefined;
    if (name !== undefined && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))) {
      const base = unwrap(node.expression);
      const isToken = ts.isIdentifier(base) && base.text === TOKEN && (name === 'light' || name === 'dark');
      const inScope = !opts.tokenScopes || (scope !== undefined && opts.tokenScopes.includes(scope));
      if (SUBTLE.has(name) || (isToken && inScope)) {
        const use = judge(sf, node);
        if (use) uses.push(use);
      }
    }
    ts.forEachChild(node, (child) => visit(child, scope));
  };
  visit(sf, undefined);
  return uses;
}

function judge(sf: ts.SourceFile, use: ts.PropertyAccessExpression | ts.ElementAccessExpression): SubtleUse | null {
  const line = lineOf(sf, use);
  for (let n: ts.Node = use.parent; n; n = n.parent) {
    if (ts.isPropertyAssignment(n)) {
      const key = nameOf(n.name);
      // `textFaint: subtleText.light` in a palette: a definition, not a text.
      if (PALETTE_KEYS.has(key)) return null;
      if (key === 'color') {
        const { size, why } = sizeForObject(n.parent as ts.ObjectLiteralExpression);
        return { line, size, why };
      }
      if (NOT_TEXT.has(key)) return { line, size: null, why: `${key}: not a text colour` };
      return { line, size: DEFAULT_PX, why: `unknown key ${key}: counted as a text at the default size` };
    }
    if (ts.isJsxAttribute(n)) {
      const prop = nameOf(n.name);
      if (prop === 'placeholderTextColor') {
        const sizes = styleSizes(n.parent as ts.JsxAttributes) ?? new Set<Size>(['none']);
        const size = Math.max(largest(sizes) ?? 0, sizes.has('none') ? DEFAULT_PX : 0);
        return { line, size, why: 'placeholder: fontSize of the field' };
      }
      // An icon's colour, a stroke: not a text.
      return { line, size: null, why: `${prop}= prop: not a text` };
    }
    if (ts.isTemplateExpression(n) || ts.isTemplateSpan(n)) continue;
    if (ts.isJsxExpression(n) && ts.isJsxAttribute(n.parent)) continue;
    if (ts.isVariableDeclaration(n) || ts.isCallExpression(n) || ts.isReturnStatement(n) || ts.isJsxExpression(n)) {
      return { line, size: DEFAULT_PX, why: 'used outside a style: counted as a text at the default size' };
    }
  }
  return { line, size: DEFAULT_PX, why: 'not inside a style' };
}

/** The uses that break the rule: a text larger than 12 px (or of unknown size) in «subtle». */
export function tooLargeForSubtle(source: string, file?: string, opts?: SubtleOptions): SubtleUse[] {
  return subtleUses(source, file, opts).filter((u) => u.size !== null && !(u.size <= SMALL_PX));
}
