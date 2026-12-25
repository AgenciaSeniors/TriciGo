import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const APP = join(__dirname, '..', '..');            // apps/client
const ICON_BUTTON_FILES = ['app/(tabs)/index.tsx', 'src/components/AddressSearchInput.tsx'];

function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p));
    else if (p.endsWith('.tsx')) out.push(p);
  }
  return out;
}

function attrNames(attrs: ts.JsxAttributes): Map<string, ts.JsxAttribute> {
  const m = new Map<string, ts.JsxAttribute>();
  for (const a of attrs.properties) if (ts.isJsxAttribute(a)) m.set(a.name.getText(), a);
  return m;
}

function hidden(attrs: Map<string, ts.JsxAttribute>): boolean {
  const acc = attrs.get('accessible')?.initializer;
  if (acc && ts.isJsxExpression(acc) && acc.expression?.kind === ts.SyntaxKind.FalseKeyword) return true;
  const imp = attrs.get('importantForAccessibility')?.initializer;
  return !!imp && ts.isStringLiteral(imp) && imp.text === 'no-hide-descendants';
}

/** `<Switch>`s without a label, as "file:line". */
export function unlabelledSwitches(source: string, file: string): string[] {
  // A file without the text "Switch" cannot hold a `<Switch>` tag, so it is not parsed. The guard reads
  // every screen of the app; parsing all of them with the TypeScript compiler took 4 to 9 s on a loaded
  // machine and timed the test out (5 s). About 1 file in 10 mentions Switch.
  if (!source.includes('Switch')) return [];
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const bad: string[] = [];
  const visit = (n: ts.Node) => {
    const open = ts.isJsxSelfClosingElement(n) ? n : ts.isJsxElement(n) ? n.openingElement : null;
    if (open && open.tagName.getText() === 'Switch') {
      const attrs = attrNames(open.attributes);
      if (!attrs.has('accessibilityLabel') && !hidden(attrs)) {
        bad.push(`${file}:${sf.getLineAndCharacterOfPosition(open.getStart()).line + 1}`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return bad;
}

/** `Pressable`/`TouchableOpacity` whose only content is one `Ionicons`, without a label. */
export function unlabelledIconButtons(source: string, file: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const bad: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxElement(n) && ['Pressable', 'PressSink', 'TouchableOpacity'].includes(n.openingElement.tagName.getText())) {
      const kids = n.children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
      const onlyIcon = kids.length === 1 && ts.isJsxSelfClosingElement(kids[0]!)
        && kids[0]!.tagName.getText() === 'Ionicons';
      const attrs = attrNames(n.openingElement.attributes);
      if (onlyIcon && !attrs.has('accessibilityLabel') && !hidden(attrs)) {
        bad.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return bad;
}

describe('a11y labels (QA R5-03, R5-04)', () => {
  it('every Switch in the rider app has an accessibilityLabel', () => {
    const bad = [...tsxFiles(join(APP, 'app')), ...tsxFiles(join(APP, 'src'))]
      .flatMap((f) => unlabelledSwitches(readFileSync(f, 'utf8'), relative(APP, f).replaceAll('\\', '/')));
    expect(bad).toEqual([]);
  });
  it('every icon-only button of the search and service screens has an accessibilityLabel', () => {
    const bad = ICON_BUTTON_FILES.flatMap((f) => unlabelledIconButtons(readFileSync(join(APP, f), 'utf8'), f));
    expect(bad).toEqual([]);
  });
  it('the guards catch a planted offender', () => {
    expect(unlabelledSwitches('const a = <Switch value={x} />;', 'x.tsx')).toEqual(['x.tsx:1']);
    expect(unlabelledSwitches('const a = <Switch value={x} accessibilityLabel="A" />;', 'x.tsx')).toEqual([]);
    expect(unlabelledSwitches('const a = (\n  <Switch\n    value={x}\n  />\n);', 'x.tsx')).toEqual(['x.tsx:2']);
    expect(unlabelledSwitches('const a = <View accessibilityLabel="Switch" />;', 'x.tsx')).toEqual([]);
    expect(unlabelledIconButtons('const a = <Pressable onPress={f}><Ionicons name="close" /></Pressable>;', 'x.tsx')).toEqual(['x.tsx:1']);
    expect(unlabelledIconButtons('const a = <Pressable accessibilityLabel="Cerrar" onPress={f}><Ionicons name="close" /></Pressable>;', 'x.tsx')).toEqual([]);
    expect(unlabelledIconButtons('const a = <Pressable onPress={f}><Ionicons name="close" /><Text>Cerrar</Text></Pressable>;', 'x.tsx')).toEqual([]);
  });
});
