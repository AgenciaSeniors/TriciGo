// ============================================================
// TG-105: no screen of the rider app or the web shows an address as it is kept.
//
// A kept address can be a raw coordinate (a place without an address is sent
// as its point, and the server finds the corner) or, from before TG-105, a Plus
// code. It reaches a screen from many sides: the server's answer, a recent, a
// saved place, the draft of the booking, a past ride. `shownAddress` (through
// `useShownAddress`) gives the text to read, and cross-review found one box
// that skipped it. This parses every screen and fails on the next one.
//
// It looks at what JSX renders (children, and the props that are read by a
// person) and at text built before it (a translation, a template), and wants
// every address in it inside a call named `shown…`.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/web/src'];
const SKIP_DIRS = new Set(['__tests__', 'node_modules', '.next']);

/** The names an address has in these apps. */
const ADDRESS = /^(?:address|full_address|(?:pickup|dropoff|center|selected|form)_?address)$/i;
/** The name of a picked place, which may be the same text as its address. */
const PLACE_NAME = /^(?:(?:item|result)\.displayName|(?:pickup|dropoff|wp)\??\.label)$/;
/** Props a person reads, besides the children. */
const READ_PROPS = new Set(['value', 'title', 'subtitle', 'aria-label', 'accessibilityLabel', 'placeholder', 'alt']);
/** Components of @tricigo/ui that print these props as they come. */
const PRINTS: Record<string, ReadonlySet<string>> = {
  RouteSummary: new Set(['pickupAddress', 'dropoffAddress', 'waypoints']),
  StopsList: new Set(['stops']),
};

/** The addresses an expression renders without a `shown…` call. Conditions, handlers and nested JSX do not render; what `.map()` returns does. */
function bareAddresses(node: ts.Node): string[] {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return [];
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const call = node.parent;
    const mapped = ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'map';
    return mapped && !ts.isBlock(node.body) ? bareAddresses(node.body) : [];
  }
  if (ts.isConditionalExpression(node)) return [...bareAddresses(node.whenTrue), ...bareAddresses(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const op = node.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return bareAddresses(node.right);
    if (op !== ts.SyntaxKind.BarBarToken && op !== ts.SyntaxKind.QuestionQuestionToken && op !== ts.SyntaxKind.PlusToken) return [];
  }
  if (ts.isCallExpression(node)) {
    const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : node.expression.getText();
    if (/^shown/.test(callee)) return [];
  }
  if (ts.isPropertyAccessExpression(node)) {
    return ADDRESS.test(node.name.text) || PLACE_NAME.test(node.getText()) ? [node.getText()] : bareAddresses(node.expression);
  }
  if (ts.isPropertyAssignment(node)) return bareAddresses(node.initializer);
  if (ts.isIdentifier(node)) return ADDRESS.test(node.text) ? [node.text] : [];
  const found: string[] = [];
  node.forEachChild((child) => { found.push(...bareAddresses(child)); });
  return found;
}

/** Whether a JSX child or prop already covers this node, so it is not reported twice. */
function insideJsxExpression(node: ts.Node): boolean {
  for (let p = node.parent; p && !ts.isArrowFunction(p) && !ts.isFunctionLike(p); p = p.parent) if (ts.isJsxExpression(p)) return true;
  return false;
}

function screensWithBareAddresses(file: string, source: string): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const report = (node: ts.Node, expression: ts.Node) => {
    for (const text of bareAddresses(expression)) out.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${text}`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxExpression(node) && node.expression) {
      const { parent } = node;
      if (ts.isJsxElement(parent) || ts.isJsxFragment(parent)) report(node, node.expression);
      if (ts.isJsxAttribute(parent)) {
        const prop = parent.name.getText();
        const tag = parent.parent.parent.tagName.getText();
        if (READ_PROPS.has(prop) || PRINTS[tag]?.has(prop)) report(node, node.expression);
      }
    }
    // Text built before the JSX: t('to', { address }), `${date} · ${address}`.
    if (!insideJsxExpression(node)) {
      if (ts.isTemplateExpression(node)) report(node, node);
      else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 't') report(node, node);
    }
    node.forEachChild(visit);
  };
  visit(sf);
  return out;
}

function screens(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : screens(join(dir, e.name));
    return e.name.endsWith('.tsx') ? [join(dir, e.name)] : [];
  });
}

describe('every address on a screen goes through shownAddress (TG-105)', () => {
  it('finds an address rendered as it is kept', () => {
    const jsx = (body: string) => screensWithBareAddresses('x.tsx', `const X = () => ${body};`).map((x) => x.split(' ')[1]);
    expect(jsx('<p>{ride.pickup_address}</p>')).toEqual(['ride.pickup_address']);
    expect(jsx('<p>→ {draft.pickup?.address || t("where")}</p>')).toEqual(['draft.pickup?.address']);
    expect(jsx('<Box value={pickupAddress || ""} />')).toEqual(['pickupAddress']);
    expect(jsx('<p>{pickup.label}</p>')).toEqual(['pickup.label']);
    expect(jsx('<p>{t("to", { address: ride.dropoff_address })}</p>')).toEqual(['ride.dropoff_address']);
    expect(jsx('<p>{selected ? `at ${selected.address}` : "none"}</p>')).toEqual(['selected.address']);
    expect(jsx('<RouteSummary pickupAddress={ride.pickup_address} />')).toEqual(['ride.pickup_address']);
    expect(jsx('<StopsList stops={stops.map((s) => ({ id: s.id, address: s.address }))} />')).toEqual(['s.address']);
    expect(jsx('{ const to = t("to", { address: ride.dropoff_address }); return <p>{to}</p>; }')).toEqual(['ride.dropoff_address']);
    expect(jsx('{ const to = `${day} · ${short(ride.dropoff_address)}`; return <p>{to}</p>; }')).toEqual(['ride.dropoff_address']);
  });

  it('lets through what the rider does not read as it is', () => {
    const jsx = (body: string) => screensWithBareAddresses('x.tsx', `const X = () => ${body};`);
    expect(jsx('<p>{shown(ride.pickup_address) || t("where")}</p>')).toEqual([]);
    expect(jsx('<p>{ride.pickup_address && <b>{shownAddress(ride.pickup_address)}</b>}</p>')).toEqual([]);
    expect(jsx('<Box onSelect={(r) => pick(r.address)} address={ride.address} />')).toEqual([]);
  });

  it('no screen of the rider app or the web does', () => {
    const files = ROOTS.flatMap((root) => screens(join(REPO, root)));
    expect(files.length).toBeGreaterThan(100);
    const bare = files.flatMap((f) => screensWithBareAddresses(relative(REPO, f).replace(/\\/g, '/'), readFileSync(f, 'utf8')));
    expect(bare).toEqual([]);
  }, 60_000);
});
