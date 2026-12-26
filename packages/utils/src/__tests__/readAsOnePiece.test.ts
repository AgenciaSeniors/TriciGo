// ============================================================
// Nothing that is read as one piece has something to touch inside.
//
// `accessible` makes a View one element for a screen reader. On an iPhone, VoiceOver then never reaches
// what is inside it: `Card` was so, and in Configuración "Eliminar cuenta" did not exist for whoever
// uses VoiceOver. This parses the two apps and packages/ui and fails on the next one. A container that
// draws `children` it does not know counts too, because anything can be in them.
//
// It does not see what another component draws inside (`<Card accessible><FaqRow /></Card>`), an
// `accessible` that comes in a spread, nor a button inside another one that does not say `accessible`
// (a Pressable is one piece without saying it).
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
const SKIP_DIRS = new Set(['__tests__', 'node_modules']);
/** What a person touches. */
const TOUCH = /^(?:Pressable|Touchable\w+|Button|TextInput|Input|Switch|MenuRow|SettingsRow)$/;

function screens(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : screens(join(dir, entry.name));
    return entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : [];
  });
}

/** The elements of `code` that are one piece and hold something to touch: "line: element > what". */
function hidden(code: string): string[] {
  // Most screens never say it, and parsing them all took 7 seconds on a busy runner.
  if (!/\baccessible\b/.test(code)) return [];
  const source = ts.createSourceFile('screen.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const attribute = (tag: ts.JsxOpeningLikeElement, name: string) =>
    tag.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(source) === name);
  const touchable = (tag: ts.JsxOpeningLikeElement) => TOUCH.test(tag.tagName.getText(source)) || !!attribute(tag, 'onPress');
  const inside = (node: ts.Node): string | undefined => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && touchable(node)) return node.tagName.getText(source);
    if (ts.isJsxExpression(node) && node.expression?.getText(source).match(/^(?:props\.)?children$/)) return 'children';
    return ts.forEachChild(node, inside);
  };
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node)) {
      const tag = node.openingElement;
      const accessible = attribute(tag, 'accessible');
      const off = accessible?.initializer?.getText(source).match(/^\{\s*(?:false|undefined)\s*\}$/);
      if (accessible && !off) {
        const what = node.children.map(inside).find(Boolean);
        if (what) found.push(`${source.getLineAndCharacterOfPosition(tag.getStart(source)).line + 1}: ${tag.tagName.getText(source)} > ${what}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('what is read as one piece', () => {
  it.each([
    ['<View accessible><Text>a</Text><Pressable onPress={go}><Text>b</Text></Pressable></View>', ['1: View > Pressable']],
    ['<View accessible={!ride}>{more && <Button title="b" />}</View>', ['1: View > Button']],
    ['<View accessible {...props}>{children}</View>', ['1: View > children']],
    ['<View accessible><Text onPress={call}>+53</Text></View>', ['1: View > Text']],
    ['<Row accessible onPress={go}><Text>a</Text><Pressable onPress={open} /></Row>', ['1: Row > Pressable']],
    ['<View accessible={false}><Button title="b" /></View>', []],
    ['<View><View accessible><Text>a</Text></View><Button title="b" /></View>', []],
    ['<Pressable accessible onPress={go}><Text>a</Text></Pressable>', []],
  ])('%s', (jsx, expected) => {
    expect(hidden(`const x = ${jsx};`)).toEqual(expected);
  });

  it('holds nothing to touch, in any screen', { timeout: 30_000 }, () => {
    const files = ROOTS.flatMap((root) => screens(join(REPO, root)));
    expect(files.length).toBeGreaterThan(300);
    expect(files.flatMap((file) => hidden(readFileSync(file, 'utf8')).map((where) => `${relative(REPO, file)}:${where}`))).toEqual([]);
  });
});
