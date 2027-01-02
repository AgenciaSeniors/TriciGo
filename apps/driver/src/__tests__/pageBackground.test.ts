// The driver's pages are cream (cubanLight.bg.paper) inside, and `Screen` puts 14 points around
// them. With bg="white", the default, those points were a white frame round 22 pages. TG-104.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const APP = resolve(__dirname, '../../app');

/** The `bg` of every <Screen> of a file, as written; '(none)' where it takes the white by default. */
function screenBackgrounds(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === 'Screen') {
      const bg = node.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(source) === 'bg');
      found.push(bg?.initializer?.getText(source) ?? '(none)');
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

it('no page of the driver is framed in white', () => {
  const pages = readdirSync(APP, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tsx'));
  const screens = pages.flatMap((page) => screenBackgrounds(join(APP, page)).map((bg) => ({ page, bg })));
  expect(screens.length).toBeGreaterThan(50);
  expect(screens.filter(({ bg }) => bg === '(none)' || bg.includes('white'))).toEqual([]);
});
