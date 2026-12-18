// The passenger app's crash alerts ("App Error", "FATAL ERROR") show the error
// and part of its stack trace, in English. They are for developers: people see
// the error boundary's own screen, in their language. The untranslated-text
// guard allows their text because they sit under __DEV__ (screen-texts branch);
// this test checks that they still do, so the allowance cannot outlive the gate.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const FILE = join(__dirname, '../../app/_layout.tsx');

/** Each Alert.alert call of the file, and whether an enclosing if requires __DEV__. */
function alerts(source: string) {
  const sf = ts.createSourceFile(FILE, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Array<{ line: number; devOnly: boolean }> = [];
  const devGated = (node: ts.Node): boolean => {
    for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
      if (ts.isIfStatement(parent) && parent.thenStatement === child) {
        // `__DEV__` alone or as one of the && terms of the condition.
        const terms: ts.Expression[] = [];
        const split = (e: ts.Expression) => {
          if (ts.isParenthesizedExpression(e)) return split(e.expression);
          if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
            split(e.left);
            split(e.right);
          } else terms.push(e);
        };
        split(parent.expression);
        if (terms.some((e) => ts.isIdentifier(e) && e.text === '__DEV__')) return true;
      }
    }
    return false;
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(sf) === 'Alert.alert') {
      found.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, devOnly: devGated(node) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe('the crash alerts of app/_layout.tsx', () => {
  it('are shown only in a development build', () => {
    const found = alerts(readFileSync(FILE, 'utf8'));
    expect(found.length).toBeGreaterThanOrEqual(2);
    expect(found.filter((a) => !a.devOnly)).toEqual([]);
  });

  it('notices an alert that is not under __DEV__', () => {
    const planted = `function f() { if (Platform.OS !== 'web') { Alert.alert('App Error', 'x'); } if (__DEV__ && x) { Alert.alert('ok'); } }`;
    expect(alerts(planted)).toEqual([
      { line: 1, devOnly: false },
      { line: 1, devOnly: true },
    ]);
  });
});
