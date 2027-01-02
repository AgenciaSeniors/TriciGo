// ============================================================
// A picture of the app that says its width says its height too.
//
// React Native puts the pixels of the file under the style of an Image that is `require`d. With a width and an
// `aspectRatio`, the height of the file stays and the ratio does nothing: the photo of the login was drawn three
// times larger, and in Help only one of the four of La Piquera was in sight. The browser sizes it right, so no
// test of a screen sees it. What works is a box with the ratio and the picture inside it at 100% of both.
//
// A picture that comes by its address (`{ uri }`) has no size of its own, and there the ratio works. This reads
// what is written in the same file; a size that comes from somewhere else is not judged.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];
const SKIP_DIRS = new Set(['__tests__', 'node_modules']);
const PICTURE = /^(?:Animated\.)?Image(?:Background)?$/;

function screens(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : screens(join(dir, entry.name));
    return entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : [];
  });
}

/** The lines of `code` with a picture of the app that has a width and no height. */
function withoutHeight(code: string): number[] {
  if (!/<(?:Animated\.)?Image/.test(code)) return [];
  const source = ts.createSourceFile('screen.tsx', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const named = new Map<string, string>();
  const lines: number[] = [];
  const pictures: ts.JsxOpeningLikeElement[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.initializer)) named.set(node.name.getText(source), node.initializer.getText(source));
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && PICTURE.test(node.tagName.getText(source))) pictures.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  for (const picture of pictures) {
    const text = (name: string) => picture.attributes.properties
      .find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(source) === name)?.initializer?.getText(source) ?? '';
    if (/\buri\b/.test(text('source'))) continue;
    // `styles.photo` is what `photo: {…}` says in the same file.
    const style = text('style').replace(/\bstyles\.(\w+)/g, (_, name: string) => named.get(name) ?? '');
    if (/\bwidth\b/.test(style) && !/\bheight\b/.test(style)) lines.push(source.getLineAndCharacterOfPosition(picture.getStart(source)).line + 1);
  }
  return lines;
}

describe('the pictures of the two apps', () => {
  it('have a height when they have a width', () => {
    const files = ROOTS.flatMap((root) => screens(join(REPO, root)));
    expect(files.length).toBeGreaterThan(300);
    expect(files.flatMap((file) => withoutHeight(readFileSync(file, 'utf8')).map((line) => `${relative(REPO, file)}:${line}`))).toEqual([]);
  }, 60_000);

  it.each([
    ['a ratio in place of the height', `<Image source={STREET} style={{ width: '100%', aspectRatio: 3 }} />`, [1]],
    ['the same in a style of the file', `const styles = StyleSheet.create({ photo: { width: 300 } });\n<Image source={photo} style={[styles.photo, look]} />`, [2]],
    ['a box with the ratio, and the picture filling it', `<View style={{ aspectRatio: 3 }}><Image source={photo} style={{ width: '100%', height: '100%' }} /></View>`, []],
    ['one that comes by its address', `<Image source={{ uri: cover }} style={{ width: '100%', aspectRatio: 2 }} />`, []],
    ['a size that is decided elsewhere', `<Image source={photo} style={size} />`, []],
  ])('%s', (_what, code, lines) => {
    expect(withoutHeight(code)).toEqual(lines);
  });
});
