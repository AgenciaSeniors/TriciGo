import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// `text-base` has a line taller than its font, and an iPhone puts it at the bottom of a field of one line: the lower
// part of the letters was cut while the person wrote. Such a field takes its text from @tricigo/ui/oneLineText.
const REPO = join(__dirname, '..', '..', '..', '..');
const ROOTS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src'];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === '__tests__' || name === 'node_modules') return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith('.tsx') ? [path] : [];
  });
}

/** The lines of the fields of one line with a line height of their own. */
function tallLines(source: string): number[] {
  const sf = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(sf) === 'TextInput') {
      const attributes = node.attributes.properties.filter(ts.isJsxAttribute);
      const has = (name: string) => attributes.find((a) => a.name.getText(sf) === name);
      if (!has('multiline') && /\btext-(?:xs|sm|base|lg|xl)\b/.test(has('className')?.getText(sf) ?? '')) {
        lines.push(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

describe('fields of one line', () => {
  it('are told from the ones of several', () => {
    expect(tallLines('const a = <TextInput className="px-4 text-base" value={v} />;')).toEqual([1]);
    expect(tallLines('const a = <TextInput className={`text-base ${ink}`} multiline />;')).toEqual([]);
    expect(tallLines('const a = <TextInput className={`px-4 ${oneLine.className}`} style={oneLine.style} />;')).toEqual([]);
  });

  it('have no line height of their own on an iPhone', () => {
    const files = ROOTS.flatMap((root) => sources(join(REPO, root)));
    expect(files.length).toBeGreaterThan(200);
    // Input asks for the phone itself, because the same component is also of several lines.
    const found = files.filter((path) => !path.endsWith(join('ui', 'src', 'Input.tsx')))
      .flatMap((path) => tallLines(readFileSync(path, 'utf8')).map((line) => `${relative(REPO, path).replace(/\\/g, '/')}:${line}`));
    expect(found).toEqual([]);
  });
});
