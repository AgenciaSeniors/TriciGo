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
//     hides a Mapbox control: display none, visibility hidden or collapse, an
//     opacity of zero in any spelling, a width or height of zero, or a scale to
//     nothing; a `var(--x, 0)` counts as its fallback (TG8-C3-09).
//   - A computed key that is a literal (`['attributionControl']`) counts as the key,
//     and mapbox-gl's Map imported or destructured under another name counts as Map.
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
  // TG8-C3-09: `['attributionControl']: false`, a computed key that is a literal.
  if (ts.isComputedPropertyName(name)) {
    const e = unwrap(name.expression);
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
  }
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
  // TG8-C3-09: mapbox-gl's Map under another name (`import { Map as GlMap }`, `const { Map: GlMap } = …`).
  const mapAliases = new Set<string>();
  const collect = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === 'mapbox-gl') {
      const named = node.importClause?.namedBindings;
      if (named && ts.isNamedImports(named)) {
        for (const el of named.elements) if ((el.propertyName ?? el.name).text === 'Map') mapAliases.add(el.name.text);
      }
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && ts.isIdentifier(node.name)) {
      const key = node.propertyName && (ts.isIdentifier(node.propertyName) || ts.isStringLiteral(node.propertyName)) ? node.propertyName.text : null;
      if (key === 'Map') mapAliases.add(node.name.text);
    }
    ts.forEachChild(node, collect);
  };
  collect(sf);

  const visit = (node: ts.Node): void => {
    // Native MapView.
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && tagLast(node.tagName) === 'MapView') {
      const props = node.attributes.properties;
      const at = props.findIndex((p) => ts.isJsxSpreadAttribute(p) && isOrnamentsCall(p.expression));
      if (at < 0) flag(node, `<${node.tagName.getText(sf)}> without {...mapboxOrnaments(…)}`);
      // Any spread after it can put the four props back (`{...{ logoPosition }}`, `{...rest}`).
      for (const p of props.slice(at + 1)) {
        if (at >= 0 && ts.isJsxSpreadAttribute(p)) flag(p, `<${node.tagName.getText(sf)}> has a spread after {...mapboxOrnaments(…)}`);
      }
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
    // Assignment `x.attributionControl = false`, `x['logoEnabled'] = 0` and friends.
    if (!isHelper && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = unwrap(node.left);
      const key = ts.isPropertyAccessExpression(left) ? left.name.text
        : ts.isElementAccessExpression(left) && (ts.isStringLiteral(left.argumentExpression) || ts.isNoSubstitutionTemplateLiteral(left.argumentExpression))
          ? left.argumentExpression.text : null;
      if (key && ['logoEnabled', 'attributionEnabled', 'attributionControl'].includes(key) && isOff(node.right)) {
        flag(node, `${key} turned off`);
      }
    }
    // A mapbox-gl map built outside the helper.
    if (!isHelper && ts.isNewExpression(node)) {
      const callee = unwrap(node.expression);
      if ((ts.isPropertyAccessExpression(callee) && callee.name.text === 'Map')
        || (ts.isElementAccessExpression(callee) && ts.isStringLiteral(callee.argumentExpression) && callee.argumentExpression.text === 'Map')
        || (ts.isIdentifier(callee) && mapAliases.has(callee.text))) {
        flag(node, 'a web map built without createMapboxWebMap()');
      }
    }
    // CSS inside strings.
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      // An interpolation is a marker: inside a rule on a Mapbox control it is a violation by itself.
      const raw = ts.isTemplateExpression(node)
        ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(INTERP)
        : node.text;
      if (raw.includes('mapboxgl-ctrl')) for (const v of checkCssText(raw)) flag(node, v);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Stands for a `${…}` of a template literal while its CSS is read. */
const INTERP = '\u0000interp\u0000';

/**
 * CSS rules hiding a Mapbox control, as `why` texts, from CSS text. Reads the blocks
 * as a tree: a declaration belongs to every selector above it, so one written before
 * or after a nested block (`.x { opacity: 0; &:hover { … } }`) still counts.
 */
export function checkCssText(cssIn: string): string[] {
  const css = cssIn.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const out: string[] = [];
  const stack: string[] = [];
  let buf = '';
  const declaration = (text: string) => {
    const path = stack.filter((sel) => /mapboxgl-ctrl/.test(sel));
    if (path.length === 0 || text.trim() === '') return;
    const selector = (path.at(-1) ?? '').replace(/\s+/g, ' ').slice(0, 60);
    if (text.includes(INTERP)) {
      out.push(`CSS on a Mapbox control takes an interpolated value: ${selector} { ${text.replaceAll(INTERP, '${…}').trim()} }`);
      return;
    }
    const i = text.indexOf(':');
    if (i < 0) return;
    const prop = text.slice(0, i).trim().toLowerCase();
    // A custom property's fallback is the value a page without it gets: `var(--x, 0)` is 0.
    const value = withFallbacks(text.slice(i + 1).replace(/!\s*important/i, '').trim().toLowerCase());
    const hides =
      (prop === 'display' && value === 'none')
      || (prop === 'visibility' && (value === 'hidden' || value === 'collapse'))
      || (prop === 'opacity' && isZero(value))
      // TG8-C3-09: a box of no size, or scaled to nothing.
      || (['width', 'height', 'max-width', 'max-height'].includes(prop) && isZero(value))
      || (prop === 'transform' && scalesToNothing(value));
    if (hides) out.push(`CSS hides a Mapbox control: ${selector} { ${prop}: ${value} }`);
  };
  for (const ch of css) {
    if (ch === '{') {
      // What came before is the selector, after the last declaration of this level.
      const parts = buf.split(';');
      for (const d of parts.slice(0, -1)) declaration(d);
      stack.push((parts.at(-1) ?? '').trim());
      buf = '';
    } else if (ch === '}') {
      declaration(buf);
      stack.pop();
      buf = '';
    } else if (ch === ';') {
      declaration(buf);
      buf = '';
    } else {
      buf += ch;
    }
  }
  return out;
}

function isZero(value: string): boolean {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*(%|px|em|rem|vw|vh|pt)?$/.exec(value.trim());
  return m != null && Number(m[1]) === 0;
}

/** `var(--x, fallback)` read as its fallback (innermost first); without one it stays as written. */
function withFallbacks(value: string): string {
  let v = value;
  for (let i = 0; i < 5; i++) {
    const next = v.replace(/var\(\s*--[\w-]+\s*,\s*([^()]*)\)/g, '$1');
    if (next === v) break;
    v = next;
  }
  return v.trim();
}

/** A transform with a scale that flattens the box on x or y. */
function scalesToNothing(value: string): boolean {
  for (const m of value.matchAll(/scale(3d|x|y|z)?\(([^)]*)\)/g)) {
    const axis = m[1] ?? '';
    const args = (m[2] ?? '').split(/[\s,]+/).filter(Boolean);
    if (axis === 'z') continue;
    const xy = axis === '3d' ? args.slice(0, 2) : args.length > 0 ? args : [];
    if (xy.some((a) => isZero(a))) return true;
  }
  return false;
}

/** CSS violations of a .css file, as `file: why`. */
export function checkCss(file: string, text: string): string[] {
  return checkCssText(text).map((v) => `${file}: ${v}`);
}

/**
 * Text any rule could match. A file without it is skipped unparsed (the guard
 * reads every source file of the apps); the filter only has to be wide enough.
 */
const MAY_MATTER = /MapView|logoEnabled|attributionEnabled|attributionControl|\.\s*Map\b|\[\s*['"`]Map['"`]\s*\]|mapboxgl-ctrl|mapbox-gl|\bMap\s*(?:as\b|:)/;

/** Every violation of one file. */
export function checkFile(file: string, text: string): string[] {
  if (!MAY_MATTER.test(text)) return [];
  if (file.endsWith('.css')) return checkCss(file, text);
  return checkCode(file, text);
}
