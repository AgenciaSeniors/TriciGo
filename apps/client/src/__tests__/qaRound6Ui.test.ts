import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readdirSync, readFileSync } from 'node:fs';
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

/** PressSink is a Pressable that sinks under the finger (TG-457). */
const PRESSABLES = ['Pressable', 'PressSink'];

/** Opening tags of a pressable whose `onPress` source contains `call`. */
function pressablesCalling(sf: ts.SourceFile, call: string): ts.JsxAttributes[] {
  const out: ts.JsxAttributes[] = [];
  walk(sf, (n) => {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && PRESSABLES.includes(n.tagName.getText())) {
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
  // after "Dejar de compartir" left activeRide.share_token null. The reviews
  // of #1261 found one more handler (WebActiveRideView) outside a fixed list,
  // so the guard reads every source file of the app.
  function sourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(join(APP, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
        out.push(...sourceFiles(rel));
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        out.push(rel);
      }
    }
    return out;
  }

  const sources = [...sourceFiles('app'), ...sourceFiles('src')].map((rel) => ({
    rel,
    raw: readFileSync(join(APP, rel), 'utf8'),
  }));
  const parsed = new Map<string, ts.SourceFile>();

  /** Handlers (functions assigned to a name) whose body matches `call`. */
  function handlersCalling(call: RegExp): Array<{ where: string; text: string }> {
    const found: Array<{ where: string; text: string }> = [];
    // Parse only the files that mention the call: parsing the whole app took
    // more than the default 5 s on a loaded machine.
    for (const { rel, raw } of sources.filter((s) => call.test(s.raw))) {
      const file = parsed.get(rel) ?? ts.createSourceFile(rel, raw, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      parsed.set(rel, file);
      walk(file, (n) => {
        if (!ts.isVariableDeclaration(n) || !n.initializer) return;
        const init = n.initializer;
        const isHandler =
          ts.isArrowFunction(init) ||
          ts.isFunctionExpression(init) ||
          (ts.isCallExpression(init) && init.expression.getText() === 'useCallback');
        if (!isHandler) return;
        const text = init.getText();
        if (call.test(text)) found.push({ where: `${rel}:${n.name.getText()}`, text });
      });
    }
    return found;
  }

  it('every handler that asks for or creates the token stores it', () => {
    const handlers = handlersCalling(/\b(generateShareToken|getShareTokenForRide)\(/);
    expect(handlers.length).toBeGreaterThanOrEqual(4);
    for (const h of handlers) expect(h.text, h.where).toContain('rememberRideShareToken(');
  }, 30_000);

  it('every handler that revokes the link clears it with the store as it is now', () => {
    const handlers = handlersCalling(/\brevokeShareToken\(/);
    expect(handlers.length).toBeGreaterThanOrEqual(1);
    for (const h of handlers) {
      expect(h.text, h.where).toContain('forgetRideShareToken(');
      expect(h.text, h.where).not.toMatch(/setActiveRide\(\{\s*\.\.\.activeRide/);
    }
  }, 30_000);
});
