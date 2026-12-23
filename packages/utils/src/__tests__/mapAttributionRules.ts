// ============================================================
// TG-8: the rules mapAttributionGuard.test.ts applies to every source file.
//
// They read the code with the TypeScript parser, not line by line: a comment,
// a line break or an expression spelled another way cannot get past them.
//   - A native `<….MapView>` takes its ornaments from a `{...mapboxOrnaments(…)}`
//     spread, and sets none of the four ornament props itself (an attribute after
//     the spread would override it).
//   - No object or JSX attribute turns `logoEnabled` / `attributionEnabled` off,
//     and no web map options turn `attributionControl` off.
//   - No `new ….Map(…)` (mapbox-gl) outside the helper: every web map is built by
//     createMapboxWebMap(), which adds the attribution in the same call.
//   - No CSS (a .css file, or a string or template literal of a .ts/.tsx file)
//     hides a Mapbox control: display none, visibility hidden or collapse, or an
//     opacity of zero in any spelling.
// ============================================================

import ts from 'typescript';

/** The helper that builds web maps and owns the native ornament props. */
export const HELPER_FILE = 'packages/utils/src/mapOrnaments.ts';
const ORNAMENT_PROPS = new Set(['logoEnabled', 'attributionEnabled', 'logoPosition', 'attributionPosition']);

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function unwrap(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isTypeAssertionExpression(x) || ts.isSatisfiesExpression(x)) {
    x = x.expression;
  }
  return x;
}

/** `false`, `0`, `null`, `''`, `!1`, `!true`: a value that turns a switch off. */
function isOff(e: ts.Expression | undefined): boolean {
  if (!e) return false;
  const x = unwrap(e);
  if (x.kind === ts.SyntaxKind.FalseKeyword || x.kind === ts.SyntaxKind.NullKeyword) return true;
  if (ts.isNumericLiteral(x)) return Number(x.text) === 0;
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) return x.text === '' || x.text === 'false';
  if (ts.isPrefixUnaryExpression(x) && x.operator === ts.SyntaxKind.ExclamationToken) {
    const y = unwrap(x.operand);
    return y.kind === ts.SyntaxKind.TrueKeyword || (ts.isNumericLiteral(y) && Number(y.text) !== 0);
  }
  if (ts.isIdentifier(x) && x.text === 'undefined') return false;
  return false;
}

function propName(name: ts.PropertyName | ts.JsxAttributeName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  if (ts.isJsxNamespacedName?.(name)) return null;
  return null;
}

function isOrnamentsCall(e: ts.Expression): boolean {
  const x = unwrap(e);
  if (!ts.isCallExpression(x)) return false;
  const callee = unwrap(x.expression);
  return (ts.isIdentifier(callee) && callee.text === 'mapboxOrnaments')
    || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'mapboxOrnaments');
}

function tagLast(tag: ts.JsxTagNameExpression): string {
  if (ts.isIdentifier(tag)) return tag.text;
  if (ts.isPropertyAccessExpression(tag)) return tag.name.text;
  return '';
}

/** Violations of the code rules in one .ts/.tsx/.js/.mjs file, as `file:line: why`. */
export function checkCode(file: string, text: string): string[] {
  const out: string[] = [];
  const kind = file.endsWith('.tsx') || file.endsWith('.jsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const isHelper = file === HELPER_FILE;
  const flag = (node: ts.Node, why: string) => out.push(`${file}:${lineOf(sf, node)}: ${why}`);

  const visit = (node: ts.Node): void => {
    // Native MapView.
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && tagLast(node.tagName) === 'MapView') {
      const props = node.attributes.properties;
      const spread = props.some((p) => ts.isJsxSpreadAttribute(p) && isOrnamentsCall(p.expression));
      if (!spread) flag(node, `<${node.tagName.getText(sf)}> without {...mapboxOrnaments(…)}`);
      for (const p of props) {
        if (ts.isJsxAttribute(p)) {
          const n = propName(p.name);
          if (n && ORNAMENT_PROPS.has(n)) flag(p, `<${node.tagName.getText(sf)}> sets ${n} itself`);
        }
      }
    }
    // A JSX attribute turning a switch off (on any element).
    if (ts.isJsxAttribute(node)) {
      const n = propName(node.name);
      if (n === 'logoEnabled' || n === 'attributionEnabled' || n === 'attributionControl') {
        const init = node.initializer;
        const value = init && ts.isJsxExpression(init) ? init.expression : init && ts.isStringLiteral(init) ? init : undefined;
        if (isOff(value as ts.Expression | undefined)) flag(node, `${n} turned off`);
      }
    }
    // An object property turning a switch off.
    if (!isHelper && (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node))) {
      const n = propName(node.name);
      if (n === 'logoEnabled' || n === 'attributionEnabled' || n === 'attributionControl') {
        const value = ts.isPropertyAssignment(node) ? node.initializer : node.name;
        if (ts.isShorthandPropertyAssignment(node) || isOff(value)) flag(node, `${n}: off (or not a literal true)`);
      }
    }
    // Assignment `x.attributionControl = false` and friends.
    if (!isHelper && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      && ts.isPropertyAccessExpression(node.left)
      && ['logoEnabled', 'attributionEnabled', 'attributionControl'].includes(node.left.name.text)
      && isOff(node.right)) {
      flag(node, `${node.left.name.text} turned off`);
    }
    // A mapbox-gl map built outside the helper.
    if (!isHelper && ts.isNewExpression(node)) {
      const callee = unwrap(node.expression);
      if ((ts.isPropertyAccessExpression(callee) && callee.name.text === 'Map')
        || (ts.isElementAccessExpression(callee) && ts.isStringLiteral(callee.argumentExpression) && callee.argumentExpression.text === 'Map')) {
        flag(node, 'a web map built without createMapboxWebMap()');
      }
    }
    // CSS inside strings.
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      const raw = ts.isTemplateExpression(node)
        ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' ')
        : node.text;
      if (raw.includes('mapboxgl-ctrl')) for (const v of checkCssText(raw)) flag(node, v);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** CSS rules hiding a Mapbox control, as `why` texts, from CSS text. */
export function checkCssText(cssIn: string): string[] {
  const css = cssIn.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const out: string[] = [];
  // Innermost blocks: `selector { declarations }` with no brace inside the declarations.
  const re = /([^{}]*)\{([^{}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    const selector = (m[1] ?? '').trim();
    if (!/mapboxgl-ctrl/.test(selector)) continue;
    for (const decl of (m[2] ?? '').split(';')) {
      const i = decl.indexOf(':');
      if (i < 0) continue;
      const prop = decl.slice(0, i).trim().toLowerCase();
      const value = decl.slice(i + 1).replace(/!\s*important/i, '').trim().toLowerCase();
      const hides =
        (prop === 'display' && value === 'none')
        || (prop === 'visibility' && (value === 'hidden' || value === 'collapse'))
        || (prop === 'opacity' && isZero(value));
      if (hides) out.push(`CSS hides a Mapbox control: ${selector.replace(/\s+/g, ' ').slice(0, 60)} { ${prop}: ${value} }`);
    }
  }
  return out;
}

function isZero(value: string): boolean {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*%?$/.exec(value);
  return m != null && Number(m[1]) === 0;
}

/** CSS violations of a .css file, as `file: why`. */
export function checkCss(file: string, text: string): string[] {
  return checkCssText(text).map((v) => `${file}: ${v}`);
}

/**
 * Text any rule could match. A file without it is skipped unparsed (the guard
 * reads every source file of the apps); the filter only has to be wide enough.
 */
const MAY_MATTER = /MapView|logoEnabled|attributionEnabled|attributionControl|\.\s*Map\b|\[\s*['"`]Map['"`]\s*\]|mapboxgl-ctrl/;

/** Every violation of one file. */
export function checkFile(file: string, text: string): string[] {
  if (!MAY_MATTER.test(text)) return [];
  if (file.endsWith('.css')) return checkCss(file, text);
  return checkCode(file, text);
}
