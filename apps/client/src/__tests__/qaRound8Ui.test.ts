import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// QA round 8 (2026-11-22, docs/qa/bugs-rondas.md), checked on the source
// because the repo has no React Native renderer.

const REPO = join(__dirname, '..', '..', '..', '..');

function parse(rel: string): ts.SourceFile {
  const file = join(REPO, rel);
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
}

function walk(node: ts.Node, visit: (n: ts.Node) => void) {
  visit(node);
  node.forEachChild((c) => walk(c, visit));
}

type Tag = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

/** Opening tags named `name` inside `root`. */
function tags(root: ts.Node, name: string): Tag[] {
  const out: Tag[] = [];
  walk(root, (n) => {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText() === name) out.push(n);
  });
  return out;
}

function attr(tag: Tag, name: string): string | undefined {
  const a = tag.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
  return a?.getText();
}

/** The declaration of the function `name` (a `function` statement). */
function fn(sf: ts.SourceFile, name: string): ts.FunctionDeclaration {
  let found: ts.FunctionDeclaration | undefined;
  walk(sf, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.getText() === name) found = n;
  });
  if (!found) throw new Error(`${name} not found`);
  return found;
}

const wallet = parse('apps/client/app/(tabs)/wallet.tsx');
const nativeWallet = fn(wallet, 'NativeWalletScreen');

describe('R8-04: the recharge sheet refuses an amount above the cap before paying', () => {
  it('"Pagar con tarjeta" is disabled while the amount has an issue', () => {
    const pay = tags(nativeWallet, 'Button').filter((b) => attr(b, 'title')?.includes('wallet.pay_with_card'));
    expect(pay).toHaveLength(1);
    expect(attr(pay[0]!, 'disabled')).toContain('rechargeAmountIssue(');
  });

  it('the preview says the maximum', () => {
    expect(nativeWallet.getText()).toContain("t('wallet.recharge_max_warning'");
  });
});
