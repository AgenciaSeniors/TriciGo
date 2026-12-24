// A title fixed in pixels stays small when somebody asks the browser for larger text (WCAG 1.4.4,
// TG-15). The sizes live in tailwind.config.ts; this reads every page and fails if one writes its own.
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import tailwindConfig from '../../tailwind.config';

const SRC = join(process.cwd(), 'src');
const PIXELS = /(?:^|[\s:!])(?:text-\[(?:length:)?[\d.]+px\]|\[font-size:[\d.]+px\])/;
const PIXEL_STYLE = /fontSize:\s*['"`]?[\d.]+(?:px)?['"`]?\s*(?:[,}]|$)/;
/** A letter inside a circle of fixed size: it grows only if its circle does. */
const FIXED_BOX = /(?:^|\s)(?:h|size)-\[[\d.]+px\]/;

/** The constants of a file with classes or styles: not a function nor a piece of page, which hold a lot more. */
function constantsOf(file: ts.SourceFile): Map<string, ts.Expression> {
  const constants = new Map<string, ts.Expression>();
  const plain = (node: ts.Node): boolean => !ts.isFunctionLike(node) && !ts.isJsxElement(node) && !ts.isJsxSelfClosingElement(node)
    && !ts.isJsxFragment(node) && !ts.forEachChild(node, (child) => !plain(child));
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && plain(node.initializer)) constants.set(node.name.text, node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return constants;
}

/** The text of an expression, with the constants it names written out. */
function spelledOut(node: ts.Node | undefined, constants: Map<string, ts.Expression>, seen = new Set<string>()): string {
  if (!node) return '';
  let text = node.getText();
  const visit = (at: ts.Node): void => {
    const property = (ts.isPropertyAccessExpression(at.parent) || ts.isPropertyAssignment(at.parent)) && at.parent.name === at;
    if (ts.isIdentifier(at) && !property && constants.has(at.text) && !seen.has(at.text)) {
      seen.add(at.text);
      text += ` ${spelledOut(constants.get(at.text), constants, seen)}`;
    }
    ts.forEachChild(at, visit);
  };
  visit(node);
  return text;
}

/** Where a title (h1 to h6, or anything in the display face) has its size in pixels. */
function pixelTitles(code: string, name = 'page.tsx'): string[] {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const constants = constantsOf(file);
  const found: string[] = [];
  const report = (node: ts.Node, what: string) => found.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`);
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const written = (prop: string) => node.attributes.properties.find((at): at is ts.JsxAttribute => ts.isJsxAttribute(at) && at.name.getText() === prop);
      const [className, style] = [written('className'), written('style')];
      const classes = spelledOut(className?.initializer, constants).replace(/['"`{}]/g, ' ');
      if (/^h[1-6]$/.test(node.tagName.getText()) || (classes.includes('font-display') && !FIXED_BOX.test(classes))) {
        const size = classes.match(PIXELS);
        if (className && size) report(className, size[0].trim());
        const look = spelledOut(style?.initializer, constants);
        if (style && PIXEL_STYLE.test(look)) report(style, look);
      }
    } else if (ts.isStringLiteralLike(node) && !ts.isJsxAttribute(node.parent) && node.text.includes('font-display') && PIXELS.test(node.text) && !FIXED_BOX.test(node.text)) {
      // A constant with the classes of a title. Inside a className it was already read above.
      let up: ts.Node = node.parent;
      while (up && !ts.isJsxAttribute(up)) up = up.parent;
      if (!up) report(node, node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const pages = readdirSync(SRC, { recursive: true, encoding: 'utf-8' })
  .filter((file) => file.endsWith('.tsx') && !file.split(sep).includes('__tests__') && !file.startsWith('browser'));

describe('the size of the titles', () => {
  it('no title of the panel is fixed in pixels', () => {
    expect(pages.length).toBeGreaterThan(100);
    expect(pages.flatMap((file) => pixelTitles(readFileSync(join(SRC, file), 'utf-8'), file))).toEqual([]);
  });

  it.each([
    ['a heading', '<h1 className="font-display text-[26px] font-semibold">Viajes</h1>'],
    ['only from a width', '<h2 className="text-title md:text-[30px]">Viajes</h2>'],
    ['a class that depends on something', "<h3 className={cn('text-ink', big ? 'text-[17px]' : 'text-sm')}>Viajes</h3>"],
    ['the display face without a heading', '<p className="font-display text-[15px]">Sin viajes</p>'],
    ['its style', '<h1 style={{ fontSize: 26 }}>Viajes</h1>'],
    ['a constant', "const TITLE = 'font-display text-[26px]';"],
    ['the style of the display face', '<p className="font-display" style={{ fontSize: 17 }}>Viajes</p>'],
    ['the property written as a class', '<h2 className="[font-size:17px]">Viajes</h2>'],
    ['a constant with only the size', "const SIZE = 'text-[26px]'; const h = <h1 className={SIZE} />;"],
    ['a constant inside another one', "const BIG = 'text-[26px]'; const LOOK = { page: `text-ink ${BIG}` }; const h = <h1 className={cn(LOOK.page, 'mt-2')} />;"],
    ['a constant with the style', "const LOOK = { fontSize: '26px' }; const h = <h1 style={LOOK} />;"],
  ])('finds %s', (_what, code) => {
    expect(pixelTitles(code)).toHaveLength(1);
  });

  it.each([
    ['a size of the scale', '<h1 className="font-display text-page md:text-page-lg">Viajes</h1>'],
    ['the letter of an avatar', '<span className="flex h-[36px] w-[36px] font-display text-[14px]">T</span>'],
    ['small text that is not a title', '<p className="text-[11px]">Hace 5 min</p>'],
    ['a constant that no title uses', "const SIZE = 'text-[11px]'; const h = <div><h1 className=\"text-page\" /><p className={SIZE} /></div>;"],
    ['a function that also draws small text', 'const row = () => <p className="text-[11px]" />; const h = <h1 className="text-page">{row()}</h1>;'],
  ])('leaves alone %s', (_what, code) => {
    expect(pixelTitles(code)).toEqual([]);
  });

  it('every size of the scale grows with the text of the browser', () => {
    const sizes = Object.entries(tailwindConfig.theme!.extend!.fontSize as Record<string, string | [string, unknown]>);
    expect(sizes.length).toBeGreaterThan(8);
    for (const [name, size] of sizes) expect(`${name} ${JSON.stringify(size)}`).toMatch(/^\S+ \[?"(?:min\()?[\d.]+rem/);
  });
});
