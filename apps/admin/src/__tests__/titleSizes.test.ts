// A title fixed in pixels stays small when somebody asks the browser for larger text (WCAG 1.4.4,
// TG-15). The sizes live in tailwind.config.ts; this reads every page and fails if one writes its own.
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import tailwindConfig from '../../tailwind.config';

const SRC = join(process.cwd(), 'src');
const PIXELS = /(?:^|[\s:!])(?:text-\[(?:length:)?[\d.]+px\]|\[font-size:[\d.]+px\])/;
/** A font size of a style that is a bare number or pixels, also as one of the two of a condition. */
const pixelStyle = (look: string) => [...look.matchAll(/fontSize['"]?\s*:([^,}]*)/g)]
  .some(([, value]) => value!.split(/[?:]/).some((part) => /^[\s'"`(]*[\d.]+(?:px)?[\s'"`)]*$/.test(part)));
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

/** The text of an expression, with the value of each constant in the place of its name. */
function spelledOut(node: ts.Node | undefined, constants: Map<string, ts.Expression>, inside: string[] = []): string {
  if (!node) return '';
  const start = node.getStart();
  let text = node.getText();
  const names: ts.Identifier[] = [];
  const visit = (at: ts.Node): void => {
    const property = at.parent && (ts.isPropertyAccessExpression(at.parent) || ts.isPropertyAssignment(at.parent)) && at.parent.name === at;
    if (ts.isIdentifier(at) && !property && constants.has(at.text) && !inside.includes(at.text)) names.push(at);
    ts.forEachChild(at, visit);
  };
  visit(node);
  for (const name of names.reverse()) {
    const value = spelledOut(constants.get(name.text), constants, [...inside, name.text]);
    const written = ts.isShorthandPropertyAssignment(name.parent) ? `${name.text}: ${value}` : value;
    text = text.slice(0, name.getStart() - start) + written + text.slice(name.getEnd() - start);
  }
  return text;
}

/** The objects written in the file that an expression can be: itself, a constant, part of one, or either side of a condition. */
function objectsOf(node: ts.Expression, constants: Map<string, ts.Expression>, inside: string[] = []): ts.ObjectLiteralExpression[] {
  if (ts.isObjectLiteralExpression(node)) return [node];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return objectsOf(node.expression, constants, inside);
  if (ts.isConditionalExpression(node)) return [node.whenTrue, node.whenFalse].flatMap((side) => objectsOf(side, constants, inside));
  if (ts.isBinaryExpression(node)) return [node.left, node.right].flatMap((side) => objectsOf(side, constants, inside));
  if (ts.isPropertyAccessExpression(node)) {
    return objectsOf(node.expression, constants, inside)
      .flatMap((from) => propertyOf(from, node.name.text, constants, inside)).flatMap((value) => objectsOf(value, constants, inside));
  }
  if (!ts.isIdentifier(node) || inside.includes(node.text)) return [];
  const value = constants.get(node.text);
  return value ? objectsOf(value, constants, [...inside, node.text]) : [];
}

/** What an object gives to a property, in it or in the objects spread into it. */
function propertyOf(from: ts.ObjectLiteralExpression, name: string, constants: Map<string, ts.Expression>, inside: string[] = []): ts.Expression[] {
  return from.properties.flatMap((at) => {
    if (ts.isSpreadAssignment(at)) return objectsOf(at.expression, constants, inside).flatMap((other) => propertyOf(other, name, constants, inside));
    if (ts.isShorthandPropertyAssignment(at)) return at.name.text === name ? [at.name] : [];
    return ts.isPropertyAssignment(at) && at.name.getText().replace(/['"]/g, '') === name ? [at.initializer] : [];
  });
}

/** Where a title (h1 to h6, or anything in the display face) has its size in pixels. */
function pixelTitles(code: string, name = 'page.tsx'): string[] {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const constants = constantsOf(file);
  const found: string[] = [];
  const report = (node: ts.Node, what: string) => found.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`);
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      // Every value the element gives to an attribute: written on it, or inside something spread.
      const written = (prop: string) => node.attributes.properties.flatMap((at): ts.Node[] => {
        if (ts.isJsxSpreadAttribute(at)) return objectsOf(at.expression, constants).flatMap((from) => propertyOf(from, prop, constants));
        return at.name.getText() === prop && at.initializer ? [at.initializer] : [];
      });
      const classNames = written('className').map((at) => ({ at, text: spelledOut(at, constants).replace(/\$\{\s*([\d.]+)\s*\}/g, '$1').replace(/['"`{}]/g, ' ') }));
      const classes = classNames.map(({ text }) => text).join(' ');
      if (/^h[1-6]$/.test(node.tagName.getText()) || (classes.includes('font-display') && !FIXED_BOX.test(classes))) {
        for (const { at, text } of classNames) {
          const size = text.match(PIXELS);
          if (size) report(at, size[0].trim());
        }
        for (const at of written('style')) {
          const look = spelledOut(at, constants);
          if (pixelStyle(look)) report(at, look);
        }
      }
    } else if (ts.isStringLiteralLike(node) && !ts.isJsxAttribute(node.parent) && node.text.includes('font-display') && PIXELS.test(node.text) && !FIXED_BOX.test(node.text)) {
      // A constant with the classes of a title. Inside a className it was already read above.
      let up: ts.Node = node.parent;
      while (up && !ts.isJsxAttribute(up) && !ts.isJsxSpreadAttribute(up)) up = up.parent;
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
    ['a constant with the number of its style', 'const SIZE = 26; const h = <h1 style={{ fontSize: SIZE }} />;'],
    ['a constant with the name of the property', 'const fontSize = 26; const h = <h1 style={{ fontSize }} />;'],
    ['a constant inside the class', 'const SIZE = 26; const h = <h1 className={`text-[${SIZE}px]`} />;'],
    ['a style that depends on something', '<h1 style={{ fontSize: big ? 26 : undefined }}>Viajes</h1>'],
    ['classes that are spread', '<h2 {...{ className: "text-[17px]" }}>Viajes</h2>'],
    ['a constant that is spread', "const LOOK = { title: { style: { fontSize: '17px' } } }; const h = <h2 {...LOOK.title} />;"],
  ])('finds %s', (_what, code) => {
    expect(pixelTitles(code)).toHaveLength(1);
  });

  it.each([
    ['a size of the scale', '<h1 className="font-display text-page md:text-page-lg">Viajes</h1>'],
    ['the letter of an avatar', '<span className="flex h-[36px] w-[36px] font-display text-[14px]">T</span>'],
    ['small text that is not a title', '<p className="text-[11px]">Hace 5 min</p>'],
    ['a constant that no title uses', "const SIZE = 'text-[11px]'; const h = <div><h1 className=\"text-page\" /><p className={SIZE} /></div>;"],
    ['a function that also draws small text', 'const row = () => <p className="text-[11px]" />; const h = <h1 className="text-page">{row()}</h1>;'],
    ['a number that is not a size of text', 'const SIZE = 26; const h = <h1 className="text-page" style={{ width: SIZE, fontSize: \'1.5rem\' }} />;'],
    ['a spread with a size of the scale', '<h2 {...{ className: "text-title", style: { fontSize: "1.5rem" } }}>Viajes</h2>'],
    ['a spread that comes from outside', '<h1 {...props} className="text-page">Viajes</h1>'],
  ])('leaves alone %s', (_what, code) => {
    expect(pixelTitles(code)).toEqual([]);
  });

  it('every size of the scale grows with the text of the browser', () => {
    const sizes = Object.entries(tailwindConfig.theme!.extend!.fontSize as Record<string, string | [string, unknown]>);
    expect(sizes.length).toBeGreaterThan(8);
    for (const [name, size] of sizes) expect(`${name} ${JSON.stringify(size)}`).toMatch(/^\S+ \[?"(?:min\()?[\d.]+rem/);
  });
});
