// TG-100 — the detector behind lowContrastGreysGuard.test.ts, kept apart so its
// own cases (lowContrastGreysDetector.test.ts) can prove what it catches and
// what it lets through.
//
// Three ways a grey below 4.5:1 on a light surface reaches a text colour:
//   1. a literal hex (`color: '#9ca3af'`, `textFaint: '#999'`);
//   2. a palette token in a style (`color: colors.neutral[400]`) or as a
//      placeholder colour (`placeholderTextColor={colors.neutral[400]}`);
//   3. a class (`text-neutral-400`, `text-gray-400`, `placeholder:text-…`).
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

import ts from 'typescript';

/** A quoted hex below 4.5:1 on white. */
const LOW_HEX = /^#(?:a3a3a3|9ca3af|999999|999|888888|888|94a3b8|6b7f8f|737373)$/i;
/** Keys whose value is a text colour. */
const TEXT_KEYS = /^(?:color|text(?:Subtle|Faint|Muted)|placeholderTextColor)$/;
/** A low grey class that is not the dark-theme variant. */
const CLASS = /(?<!dark:)(?<![\w-])(?:placeholder:)?text-(?:neutral|gray)-(?:300|400)\b/g;

export interface Hit {
  index: number;
  text: string;
}

type Theme = 'dark' | 'light' | null;
const invert = (t: Theme): Theme => (t === 'dark' ? 'light' : t === 'light' ? 'dark' : null);

const unwrap = (e: ts.Expression): ts.Expression => {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
  return e;
};

/** A flag that is true in one theme (`isDark`, `forceLight`, `dark`), and the palette of one theme. */
const FLAG = /^(?:is|force|use|prefers)?(dark|light)(?:Mode|Theme|Scheme)?$/i;
const PALETTE = /^cuban(Dark|Light)$/;
/** What holds the name of the theme: `mode`, `theme`, `resolvedScheme`, `usePageScheme()`, `variant`. */
const SCHEME = /(?:mode|scheme|theme|variant)$/i;

const themeWord = (text: string, names: RegExp): Theme => (names.exec(text)?.[1]?.toLowerCase() as Theme) ?? null;
const nameOf = (e: ts.Expression): string =>
  ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '';

/** Whether an expression holds the name of the theme, read from a variable, a property, a hook or a store. */
function holdsScheme(e: ts.Expression): boolean {
  if (!ts.isCallExpression(e)) return SCHEME.test(nameOf(e));
  const arg = e.arguments[0];
  return SCHEME.test(nameOf(e.expression))
    || (!!arg && ts.isArrowFunction(arg) && !ts.isBlock(arg.body) && holdsScheme(unwrap(arg.body)));
}

/** What a condition being true means for the theme: dark, light, or nothing sure about it. */
function themeOf(cond: ts.Expression): Theme {
  const e = unwrap(cond);
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) return invert(themeOf(e.operand));
  if (!ts.isBinaryExpression(e)) return themeWord(nameOf(e), FLAG);
  const op = e.operatorToken.kind;
  const eq = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken;
  const ne = op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken;
  if (!eq && !ne) return null;
  const equal = (a: ts.Expression, b: ts.Expression): Theme => {
    if (b.kind === ts.SyntaxKind.TrueKeyword) return themeOf(a);
    if (b.kind === ts.SyntaxKind.FalseKeyword) return invert(themeOf(a));
    if (ts.isStringLiteralLike(b)) return holdsScheme(a) ? themeWord(b.text, /^(dark|light)$/) : null;
    return themeWord(nameOf(b), PALETTE);
  };
  const [left, right] = [unwrap(e.left), unwrap(e.right)];
  const t = equal(left, right) ?? equal(right, left);
  return eq ? t : invert(t);
}

/** Whether the branch a node sits in is only drawn in the dark theme (the nearest theme condition decides). */
function inDarkBranch(node: ts.Node, stop?: ts.Node): boolean {
  for (let child = node, p = node.parent; p && child !== stop; child = p, p = p.parent) {
    if (ts.isConditionalExpression(p) && (child === p.whenTrue || child === p.whenFalse)) {
      const t = themeOf(p.condition);
      if (t) return child === p.whenTrue ? t === 'dark' : t === 'light';
    }
    if (ts.isBinaryExpression(p) && child === p.right && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const t = themeOf(p.left);
      if (t) return t === 'dark';
    }
  }
  return false;
}

/** A leaf that is a low grey: a quoted hex or `colors.neutral|gray[300|400]`. */
function isLowGrey(node: ts.Node): boolean {
  if (ts.isStringLiteralLike(node)) return LOW_HEX.test(node.text.trim());
  if (ts.isElementAccessExpression(node)) {
    const obj = node.expression;
    const arg = node.argumentExpression;
    return ts.isPropertyAccessExpression(obj) && ts.isIdentifier(obj.expression) && obj.expression.text === 'colors'
      && (obj.name.text === 'neutral' || obj.name.text === 'gray')
      && ts.isNumericLiteral(arg) && (arg.text === '300' || arg.text === '400');
  }
  return false;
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
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const text = (node as ts.LiteralLikeNode).text;
      for (const m of text.matchAll(CLASS)) {
        if (inDarkBranch(node)) break;
        found.push({ index: node.getStart(sf) + 1 + (m.index ?? 0), text: m[0] });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found.sort((a, b) => a.index - b.index);
}
