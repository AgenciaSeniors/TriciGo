// ============================================================
// TG-7: whatever says it is busy has its own name for the screen reader.
//
// On Android, React Native (BaseViewManager.updateViewContentDescription) writes
// "busy", in English, into the description of the control, and writes the
// description again only when there is something to put in it. Without an
// accessibilityLabel the word stayed after the work ended, instead of the text
// of the button: the Google and Apple buttons of the rider's login (Android,
// 2026-12-25). An accessibilityState that goes back to undefined keeps it too:
// the native side ignores it.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];

const nameOf = (attr: ts.JsxAttributeLike) => (ts.isJsxAttribute(attr) ? attr.name.getText() : '');

function hasBusy(node: ts.Node): boolean {
  if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && node.name.getText() === 'busy') return true;
  return ts.forEachChild(node, (child) => hasBusy(child) || undefined) ?? false;
}

/** What is wrong with each control of the file that says it is busy, and how many there are. */
function check(file: string, source: string) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const problems: string[] = [];
  let found = 0;
  const visit = (node: ts.Node) => {
    if (ts.isJsxAttributes(node)) {
      const attrs = node.properties;
      const state = attrs.find((a) => nameOf(a) === 'accessibilityState');
      const inState = !!state && hasBusy(state);
      if (inState || attrs.some((a) => nameOf(a) === 'aria-busy')) {
        found += 1;
        const where = `${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
        if (!attrs.some((a) => ['accessibilityLabel', 'aria-label'].includes(nameOf(a)))) problems.push(`${where} has no accessibilityLabel`);
        const value = inState && ts.isJsxAttribute(state) && state.initializer && ts.isJsxExpression(state.initializer) ? state.initializer.expression : null;
        if (inState && !(value && ts.isObjectLiteralExpression(value))) problems.push(`${where} drops its state instead of saying busy: false`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { problems, found };
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : tsxFiles(join(dir, e.name));
    return e.name.endsWith('.tsx') ? [join(dir, e.name)] : [];
  });
}

describe('a control that says it is busy', () => {
  it('has its own name, in the two apps and in what they share', () => {
    const results = ROOTS.flatMap((root) => tsxFiles(join(REPO, root)))
      .map((path) => ({ file: relative(REPO, path), source: readFileSync(path, 'utf8') }))
      // Only the files with the word are parsed: all of them took over 5 s on a loaded CI machine.
      .filter(({ source }) => source.includes('busy'))
      .map(({ file, source }) => check(file, source));
    expect(results.flatMap((r) => r.problems)).toEqual([]);
    // It is looking at them: the two login buttons of each app, the shared Button, the offer...
    expect(results.reduce((n, r) => n + r.found, 0)).toBeGreaterThanOrEqual(12);
  });

  it.each([
    ['no name', '<Pressable accessibilityState={{ disabled: a, busy: b }} />', 1],
    ['no name, with aria-busy', '<Pressable aria-busy={b} accessibilityRole="button" />', 1],
    ['a state that goes away', '<View accessibilityLabel={t} accessibilityState={busy ? { busy: true } : undefined} />', 1],
    ['a name', '<Pressable accessibilityLabel={t} accessibilityState={{ busy }} />', 0],
    ['not a busy control', '<Pressable accessibilityState={{ disabled: a }} />', 0],
  ])('the check itself: %s', (_case, jsx, problems) => {
    expect(check('case.tsx', `const x = ${jsx};`).problems).toHaveLength(problems);
  });
});
