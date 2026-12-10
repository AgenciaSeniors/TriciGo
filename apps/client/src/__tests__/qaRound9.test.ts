import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { bootI18n } from '../lib/i18nStartup';

// QA round 9 (2026-11-23, Pixel 6a): R9-07 and R9-08, checked on the source
// because the repo has no React Native renderer. R9-03 is in
// tabsRefreshOnFocus.test.ts and R9-06 in components/__tests__/qaRound2Copy.test.ts.

const APP = join(__dirname, '..', '..'); // apps/client

function read(rel: string): string {
  return readFileSync(join(APP, rel), 'utf8');
}

function parse(rel: string): ts.SourceFile {
  return ts.createSourceFile(rel, read(rel), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  node.forEachChild((c) => walk(c, visit));
}

/** Opening tags of `Pressable` whose `onPress` source contains `call`. */
function pressablesCalling(sf: ts.SourceFile, call: string): ts.JsxAttributes[] {
  const out: ts.JsxAttributes[] = [];
  walk(sf, (n) => {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === 'Pressable') {
      const onPress = n.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === 'onPress');
      if (onPress && onPress.getText().includes(call)) out.push(n.attributes);
    }
  });
  return out;
}

function attr(attrs: ts.JsxAttributes, name: string): string | undefined {
  return attrs.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name)?.getText();
}

describe('R9-07: the chosen delivery category is announced', () => {
  const sf = parse('app/(tabs)/index.tsx');

  it('each category chip is a button that tells whether it is selected', () => {
    const chips = pressablesCalling(sf, "setDeliveryField('packageCategory', cat)");
    expect(chips.length).toBe(1);
    for (const c of chips) {
      expect(attr(c, 'accessibilityRole')).toBe('accessibilityRole="button"');
      expect(attr(c, 'accessibilityState')).toMatch(/selected:\s*isCatSel/);
    }
  });

  it('like the vehicle chips next to it', () => {
    const chips = pressablesCalling(sf, "setDeliveryField('deliveryVehicleType', vt)");
    expect(chips.length).toBe(1);
    expect(attr(chips[0]!, 'accessibilityState')).toMatch(/selected:\s*isSel/);
  });
});

describe('R9-08: the "not available" screen of lost item and dispute', () => {
  beforeAll(() => {
    bootI18n();
  });

  const screens = ['app/ride/lost-item/[rideId].tsx', 'app/ride/dispute/[rideId].tsx'];

  it('has no fixed English text', () => {
    for (const rel of screens) expect(read(rel)).not.toContain('Feature not available');
  });

  it('shows it while the feature flag is off, before the form', () => {
    for (const [rel, flag, form] of [
      ['app/ride/lost-item/[rideId].tsx', 'lost_and_found_enabled', 'lostItemService.'],
      ['app/ride/dispute/[rideId].tsx', 'formal_disputes_enabled', 'disputeService.'],
    ] as const) {
      const code = read(rel);
      const gate = code.match(new RegExp(`const (\\w+) = useFeatureFlag\\('${flag}'\\);`));
      expect(gate, rel).not.toBeNull();
      const guard = code.indexOf(`if (!${gate![1]}) {`);
      const text = code.indexOf("t('common:errors.feature_unavailable'");
      expect(guard, rel).toBeGreaterThan(-1);
      // The unavailable text sits inside that early return, before any call
      // that sends the form.
      expect(text).toBeGreaterThan(guard);
      expect(code.indexOf('return', guard)).toBeLessThan(text);
      expect(code.indexOf(form)).toBeGreaterThan(text);
    }
  });

  it('reads the text from the locale files', () => {
    for (const rel of screens) expect(read(rel)).toContain("t('common:errors.feature_unavailable'");
    expect(i18n.getFixedT('es', 'common')('errors.feature_unavailable')).toBe('Esta función todavía no está disponible.');
    expect(i18n.getFixedT('en', 'common')('errors.feature_unavailable')).toBe("This feature isn't available yet.");
    expect(i18n.getFixedT('pt', 'common')('errors.feature_unavailable')).toBe('Esta função ainda não está disponível.');
  });
});
