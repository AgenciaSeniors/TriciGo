import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// QA round 6 (2026-11-22): R6-03 and R6-07, checked on the source because the
// repo has no React Native renderer.

const APP = join(__dirname, '..', '..'); // apps/client

function parse(rel: string): ts.SourceFile {
  const file = join(APP, rel);
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  node.forEachChild((c) => walk(c, visit));
}

/** Opening tags of `tag` whose `onPress` source contains `call`. */
function pressablesCalling(sf: ts.SourceFile, call: string): ts.JsxAttributes[] {
  const out: ts.JsxAttributes[] = [];
  walk(sf, (n) => {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === 'Pressable') {
      const onPress = n.attributes.properties.find(
        (a) => ts.isJsxAttribute(a) && a.name.getText() === 'onPress',
      );
      if (onPress && onPress.getText().includes(call)) out.push(n.attributes);
    }
  });
  return out;
}

function attr(attrs: ts.JsxAttributes, name: string): string | undefined {
  const a = attrs.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
  return a?.getText();
}

describe('R6-03: the chosen service and payment are announced', () => {
  const sf = parse('app/(tabs)/index.tsx');

  it('each service row tells the screen reader whether it is selected', () => {
    const rows = pressablesCalling(sf, 'setServiceType(slug)');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(attr(r, 'accessibilityState')).toMatch(/selected:/);
  });

  it('each payment button tells the screen reader whether it is selected', () => {
    const buttons = pressablesCalling(sf, 'handlePaymentMethodChange(method)');
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) {
      expect(attr(b, 'accessibilityState')).toMatch(/selected:/);
      expect(attr(b, 'accessibilityRole')).toBeDefined();
    }
  });
});

describe('R6-07: confirming a stop closes the add-stop sheet', () => {
  it('confirmAddStop hides the sheet after a successful add', () => {
    const sf = parse('src/components/RideActiveView.tsx');
    let tryText: string | undefined;
    walk(sf, (n) => {
      if (ts.isVariableDeclaration(n) && n.name.getText() === 'confirmAddStop' && n.initializer) {
        walk(n.initializer, (m) => {
          if (ts.isTryStatement(m) && tryText === undefined) tryText = m.tryBlock.getText();
        });
      }
    });
    expect(tryText).toBeDefined();
    expect(tryText).toContain('setPendingStop(null)');
    expect(tryText).toContain('setAddStopVisible(false)');
  });
});

describe('R2-06: every button that sends the tracking link marks the ride as shared', () => {
  // Cross-review fix-qa-round6-v2 R1-01: the delivery "link + code" button
  // shared the link without the mark and hid "Dejar de compartir".
  const sf = parse('src/components/RideActiveView.tsx');

  function body(name: string): string | undefined {
    let text: string | undefined;
    walk(sf, (n) => {
      if (ts.isVariableDeclaration(n) && n.name.getText() === name && n.initializer) text = n.initializer.getText();
    });
    return text;
  }

  it('both share handlers go through shareRideLink', () => {
    for (const name of ['handleShareTrip', 'handleShareDeliveryOtp']) {
      expect(body(name), name).toContain('shareRideLink(');
    }
  });

  it('no screen that shares a ride link calls Share.share directly', () => {
    // The same class of defect: the safety sheet, Profile → Safety and the ride
    // detail also shared the link without the mark.
    for (const rel of [
      'src/components/RideActiveView.tsx',
      'src/components/SafetySheet.tsx',
      'app/profile/safety.tsx',
      'app/ride/[id].tsx',
    ]) {
      const file = parse(rel);
      const direct: number[] = [];
      walk(file, (n) => {
        if (ts.isCallExpression(n) && n.expression.getText() === 'Share.share') {
          direct.push(file.getLineAndCharacterOfPosition(n.getStart()).line + 1);
        }
      });
      expect(direct, rel).toEqual([]);
      expect(file.getText(), rel).toContain('shareRideLink(');
    }
  });

  it('the safety sheet updates the ride screen when it shares', () => {
    let passed: string | undefined;
    walk(sf, (n) => {
      if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === 'SafetySheet') {
        passed = attr(n.attributes, 'onTripShared');
      }
    });
    expect(passed).toBeDefined();
  });
});

describe('R2-06: a share that gets a token puts it in the ride on screen', () => {
  // Cross-review fix-qa-round6-v3 R1-01: re-sharing from the safety sheet
  // after "Dejar de compartir" left activeRide.share_token null.
  const files = ['src/components/RideActiveView.tsx', 'src/components/SafetySheet.tsx', 'app/profile/safety.tsx'];

  it('every handler that asks for or creates the token stores it', () => {
    const handlers: string[] = [];
    for (const rel of files) {
      const file = parse(rel);
      walk(file, (n) => {
        if (!ts.isVariableDeclaration(n) || !n.initializer) return;
        const init = n.initializer;
        const isHandler =
          ts.isArrowFunction(init) ||
          ts.isFunctionExpression(init) ||
          (ts.isCallExpression(init) && init.expression.getText() === 'useCallback');
        if (!isHandler) return;
        const text = init.getText();
        if (!/\b(generateShareToken|getShareTokenForRide)\(/.test(text)) return;
        handlers.push(`${rel}:${n.name.getText()}`);
        expect(text, `${rel}:${n.name.getText()}`).toContain('rememberRideShareToken(');
      });
    }
    expect(handlers.length).toBeGreaterThanOrEqual(3);
  });
});
