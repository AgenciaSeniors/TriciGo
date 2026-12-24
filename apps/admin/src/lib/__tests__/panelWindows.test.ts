// Every window of the panel is AdminDialog (TG-15). One that a page drew by hand did not know it was
// saving: Escape closed it with the save on its way, and the late answer then emptied the form of the
// next place someone had opened (cross-review of #2061). So this reads the code of the panel and
// fails when a window appears that is not AdminDialog, or an AdminDialog that does not say when it is
// busy. The compiler asks for the property too; it cannot tell that the value is a plain `false`.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '../..');

/** The shared window itself, and the phone menu, which has no form and saves nothing. */
const DRAWS_WINDOWS = ['components/ui/AdminDialog.tsx', 'components/layout/Sidebar.tsx'];
/** What tells each shared window that something is on its way. */
const BUSY: Record<string, string> = { AdminDialog: 'busy', AdjustWalletModal: 'loading', SendGiftModal: 'loading' };
/** Windows that save nothing and may say `false`: file and why. */
const SAVES_NOTHING: Record<string, string> = {};

/** Every string written inside an attribute, in any branch of its expression. */
function strings(node: ts.Node, out: string[] = []): string[] {
  if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) out.push(node.text);
  node.forEachChild((child) => { strings(child, out); });
  return out;
}

function problems(file: string, code: string): string[] {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const at = `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
      const tag = node.tagName.getText();
      const attribute = (name: string) => node.attributes.properties.find(
        (p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === name,
      );
      const words = (name: string) => strings(attribute(name) ?? ts.factory.createNull()).join(' ').split(/\s+/);
      if (!DRAWS_WINDOWS.includes(file)) {
        const window = tag === 'dialog' || attribute('aria-modal') || words('role').some((w) => w === 'dialog' || w === 'alertdialog');
        // The full-screen layer behind a window, also when the window forgot to say it is one.
        const layer = words('className').includes('fixed') && words('className').includes('inset-0');
        if (window || layer) found.push(`${at} draws a window by hand: use AdminDialog or AdminConfirmModal`);
      }
      const busy = BUSY[tag];
      if (busy) {
        const value = attribute(busy)?.initializer;
        if (!value) found.push(`${at} <${tag}> does not say when it is ${busy}`);
        else if (/^\{\s*false\s*\}$/.test(value.getText()) && !SAVES_NOTHING[file]) {
          found.push(`${at} <${tag}> is never ${busy}: add it to SAVES_NOTHING with the reason, if it saves nothing`);
        }
      }
    }
    node.forEachChild(visit);
  };
  visit(source);
  return found;
}

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => file.endsWith('.tsx') && !file.includes('__tests__/') && !file.startsWith('browser/'));

describe('the windows of the panel', () => {
  it('are all the shared one, and all say when they are saving', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.flatMap((file) => problems(file, readFileSync(join(SRC, file), 'utf8')))).toEqual([]);
  });

  it('the exceptions still exist', () => {
    for (const file of [...DRAWS_WINDOWS, ...Object.keys(SAVES_NOTHING)]) expect(files, file).toContain(file);
  });
});

describe('the check itself', () => {
  it.each([
    ['a role', '<div role="dialog" aria-modal="true" />'],
    ['a role in an expression', "<div role={open ? 'dialog' : undefined} />"],
    ['an alert', '<section role="alertdialog" />'],
    ['aria-modal alone', '<div aria-modal />'],
    ['the element of the browser', '<dialog open />'],
    ['a layer without a role', '<div className="fixed inset-0 z-50 bg-black/50" />'],
    ['a layer in a template', '<div className={`${z} fixed inset-0`} />'],
    ['no busy', '<AdminDialog open title="x" onClose={close} />'],
    ['busy written off', '<AdminDialog open title="x" onClose={close} busy={false} />'],
    ['a wallet window without loading', '<AdjustWalletModal open onConfirm={save} />'],
  ])('sees %s', (_name, jsx) => {
    expect(problems('app/x/page.tsx', `const Page = () => ${jsx};`)).toHaveLength(1);
  });

  it.each([
    ['a shared window that says it', '<AdminDialog open title="x" onClose={close} busy={saving} />'],
    ['a question', '<AdminConfirmModal open title="x" onConfirm={save} onCancel={close} />'],
    ['a menu', '<div role="menu" className="absolute inset-x-0" />'],
  ])('lets %s pass', (_name, jsx) => {
    expect(problems('app/x/page.tsx', `const Page = () => ${jsx};`)).toEqual([]);
  });
});
