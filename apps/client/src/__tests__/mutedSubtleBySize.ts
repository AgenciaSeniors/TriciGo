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

import ts from 'typescript';

export const SMALL_PX = 12;
const SUBTLE = new Set(['textSubtle', 'textFaint']);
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

/** A numeric `fontSize` of an object literal: a number, `undefined` if absent, NaN if not a literal. */
function fontSizeOf(obj: ts.ObjectLiteralExpression): number | undefined {
  for (const p of obj.properties) {
    if (ts.isPropertyAssignment(p) && nameOf(p.name) === 'fontSize') {
      return ts.isNumericLiteral(p.initializer) ? Number(p.initializer.text) : Number.NaN;
    }
  }
  return undefined;
}

/** The object literal of a JSX element's `style={{…}}`, if it has one. */
function styleObject(attrs: ts.JsxAttributes): ts.ObjectLiteralExpression | undefined {
  for (const a of attrs.properties) {
    if (!ts.isJsxAttribute(a) || nameOf(a.name) !== 'style' || !a.initializer) continue;
    if (!ts.isJsxExpression(a.initializer) || !a.initializer.expression) continue;
    let e: ts.Expression = a.initializer.expression;
    while (ts.isAsExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
    if (ts.isObjectLiteralExpression(e)) return e;
  }
  return undefined;
}

/** The font size a JSX element and its ancestors set, nearest first. */
function inheritedSize(from: ts.Node): number | undefined {
  for (let n: ts.Node | undefined = from; n; n = n.parent) {
    const attrs = ts.isJsxElement(n) ? n.openingElement.attributes : ts.isJsxSelfClosingElement(n) ? n.attributes : undefined;
    if (!attrs) continue;
    const obj = styleObject(attrs);
    const size = obj && fontSizeOf(obj);
    if (size !== undefined) return size;
  }
  return undefined;
}

/** The size of the text a `color:` in this object literal paints. */
function sizeForObject(obj: ts.ObjectLiteralExpression): { size: number; why: string } {
  // The object itself, then any object it is spread into or is a branch of.
  for (let n: ts.Node = obj; ; ) {
    if (ts.isObjectLiteralExpression(n)) {
      const own = fontSizeOf(n);
      if (own !== undefined) return { size: own, why: 'fontSize of the style' };
    }
    const p: ts.Node = n.parent;
    if (ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p) || ts.isSpreadAssignment(p)
      || ts.isAsExpression(p) || ts.isObjectLiteralExpression(p) || ts.isBinaryExpression(p)) {
      n = p;
      continue;
    }
    break;
  }
  const inherited = inheritedSize(obj);
  if (inherited !== undefined) return { size: inherited, why: 'fontSize inherited from an ancestor' };
  return { size: 16, why: 'no fontSize: the default size' };
}

/** Every use of a «subtle» grey in a file, with the font size of its text. */
export function subtleUses(source: string, file = 'file.tsx'): SubtleUse[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const uses: SubtleUse[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && SUBTLE.has(node.name.text)) uses.push(judge(sf, node));
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return uses;
}

function judge(sf: ts.SourceFile, use: ts.PropertyAccessExpression): SubtleUse {
  const line = lineOf(sf, use);
  for (let n: ts.Node = use.parent; n; n = n.parent) {
    if (ts.isPropertyAssignment(n)) {
      const key = nameOf(n.name);
      if (key === 'color') {
        const { size, why } = sizeForObject(n.parent as ts.ObjectLiteralExpression);
        return { line, size, why };
      }
      if (NOT_TEXT.has(key)) return { line, size: null, why: `${key}: not a text colour` };
      return { line, size: 16, why: `unknown key ${key}: counted as a text at the default size` };
    }
    if (ts.isJsxAttribute(n)) {
      const prop = nameOf(n.name);
      if (prop === 'placeholderTextColor') {
        const obj = styleObject(n.parent as ts.JsxAttributes);
        const size = obj && fontSizeOf(obj);
        return { line, size: size ?? 16, why: 'placeholder: fontSize of the field' };
      }
      // An icon's colour, a stroke: not a text.
      return { line, size: null, why: `${prop}= prop: not a text` };
    }
    if (ts.isTemplateExpression(n) || ts.isTemplateSpan(n)) continue;
    if (ts.isJsxExpression(n) && ts.isJsxAttribute(n.parent)) continue;
    if (ts.isVariableDeclaration(n) || ts.isCallExpression(n) || ts.isReturnStatement(n) || ts.isJsxExpression(n)) {
      return { line, size: 16, why: 'used outside a style: counted as a text at the default size' };
    }
  }
  return { line, size: 16, why: 'not inside a style' };
}

/** The uses that break the rule: a text larger than 12 px (or of unknown size) in «subtle». */
export function tooLargeForSubtle(source: string, file?: string): SubtleUse[] {
  return subtleUses(source, file).filter((u) => u.size !== null && !(u.size <= SMALL_PX));
}
