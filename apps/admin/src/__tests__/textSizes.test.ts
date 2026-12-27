// Text fixed in pixels stays small when somebody asks the browser for larger text (WCAG 1.4.4, TG-15).
// The sizes live in tailwind.config.ts; this reads the whole panel and fails if a file writes its own.
import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import tailwindConfig from '../../tailwind.config';

const SRC = join(process.cwd(), 'src');
/** A size that ends in pixels or points. `min(0.625rem,12px)` is not one: it grows until it fills its badge. */
const FIXED_CLASS = /(?:^|[\s"'`:!}])((?:text-\[(?:length:)?|\[font-size:)[^\]\s]*(?:px|pt)\])/;
const FIXED_CSS = /font-size:\s*[\d.]+(?:px|pt)/;
/** The files with an avatar, one in each: its letter could only grow if its circle did. */
const AVATARS = ['app/drivers/page.tsx', 'components/data/PersonCell.tsx', 'components/layout/Header.tsx', 'components/layout/Sidebar.tsx'];
/** That letter: in one of those files, in the middle of a square that is not a title nor a control. */
const isAvatar = (node: ts.Node, name: string) => {
  let up: ts.Node | undefined = node;
  while (up && !ts.isJsxOpeningLikeElement(up)) up = up.parent;
  return AVATARS.includes(name.split(sep).join('/')) && !!up && /^(?:span|div)$/.test(up.tagName.getText())
    && /\bh-\[([\d.]+px)\] w-\[\1\] shrink-0 items-center justify-center rounded-/.test(node.getText());
};
const isText = (node: ts.Node) => ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isJsxText(node);

/** Where a file has a text size that does not grow, and what it says. */
function fixedSizes(code: string, name = 'page.tsx'): string[] {
  if (name.endsWith('.css')) {
    return code.split('\n').flatMap((line, i) => (FIXED_CLASS.test(line) || FIXED_CSS.test(line) ? [`${name}:${i + 1} ${line.trim()}`] : []));
  }
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const constants = new Map<string, ts.Expression>();
  const found: string[] = [];
  const report = (node: ts.Node, what: string) => found.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`);

  /** A `fontSize` that is a number, or pixels, on any side of a condition or through a constant of the file. */
  const fixed = (value: ts.Node | undefined, inside: string[] = []): boolean => {
    if (!value) return false;
    if (ts.isNumericLiteral(value)) return true;
    if (isText(value)) return /^["'`]?\s*(?:[\d.]+|\$\{[^}]*\})(?:px|pt)?\s*["'`]?$/.test(value.getText());
    if (ts.isJsxExpression(value) || ts.isParenthesizedExpression(value) || ts.isAsExpression(value)) return fixed(value.expression, inside);
    if (ts.isConditionalExpression(value)) return fixed(value.whenTrue, inside) || fixed(value.whenFalse, inside);
    if (ts.isBinaryExpression(value)) return fixed(value.left, inside) || fixed(value.right, inside);
    return ts.isIdentifier(value) && !inside.includes(value.text) && fixed(constants.get(value.text), [...inside, value.text]);
  };
  const named = (node: ts.Node | undefined) => !!node && /^["']?font-?size["']?$/i.test(node.getText());

  const constantsOf = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) constants.set(node.name.text, node.initializer);
    ts.forEachChild(node, constantsOf);
  };
  const visit = (node: ts.Node): void => {
    // Any text of the file, wherever it is used: on the element, in a constant or spread into it.
    if (isText(node)) {
      const size = node.getText().match(FIXED_CLASS)?.[1] ?? node.getText().match(FIXED_CSS)?.[0];
      if (size && !isAvatar(node, name)) report(node, size);
    } else if ((ts.isPropertyAssignment(node) || ts.isJsxAttribute(node)) && named(node.name) && fixed(node.initializer)) report(node, node.getText());
    else if (ts.isShorthandPropertyAssignment(node) && named(node.name) && fixed(node.name)) report(node, node.getText());
    else if (ts.isBinaryExpression(node) && ts.isPropertyAccessExpression(node.left) && named(node.left.name) && fixed(node.right)) report(node, node.getText());
    ts.forEachChild(node, visit);
  };
  constantsOf(file);
  visit(file);
  return found;
}

const files = readdirSync(SRC, { recursive: true, encoding: 'utf-8' })
  .filter((file) => /\.(?:tsx?|css)$/.test(file) && !file.split(sep).includes('__tests__') && !file.startsWith('browser'));

describe('the size of the text', () => {
  it('no text of the panel is fixed in pixels', () => {
    expect(files.length).toBeGreaterThan(200);
    expect(files.flatMap((file) => fixedSizes(readFileSync(join(SRC, file), 'utf-8'), file))).toEqual([]);
  });

  it('leaves alone the letter of an avatar, once in each file that has one', () => {
    for (const file of AVATARS) {
      const code = readFileSync(join(SRC, file), 'utf-8');
      expect(fixedSizes(code, file), file).toEqual([]);
      expect(fixedSizes(code, 'page.tsx'), file).toHaveLength(1);
    }
  });

  it.each([
    ['a title in a box of a fixed size', '<h1 className="h-[40px] w-[160px] text-[12px]">Resumen</h1>'],
    ['a title in a square', '<h1 className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full text-[14px]">T</h1>'],
    ['a button in a square', '<button className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-full text-[14px]">Ver</button>'],
    ['a box that is not a square', '<span className="flex h-[40px] w-[160px] shrink-0 items-center justify-center rounded-full text-[14px]">Ver</span>'],
  ])('finds %s, also in a file with an avatar', (_what, code) => {
    expect(fixedSizes(code, AVATARS[0])).toHaveLength(1);
  });

  it.each([
    ['a heading', '<h1 className="font-display text-[26px] font-semibold">Viajes</h1>'],
    ['small text', '<p className="text-[11px] text-ink-muted">Hace 5 min</p>'],
    ['only from a width', '<h2 className="text-title md:text-[30px]">Viajes</h2>'],
    ['a class that depends on something', "<h3 className={cn('text-ink', big ? 'text-[17px]' : 'text-sm')}>Viajes</h3>"],
    ['classes with something in the middle', '<p className={`text-[12.5px] ${tone}`}>Viajes</p>'],
    ['the size at the end of those', '<p className={`${tone} text-[12.5px]`}>Viajes</p>'],
    ['the property written as a class', '<h2 className="[font-size:17px]">Viajes</h2>'],
    ['points', '<p className="text-[9pt]">Viajes</p>'],
    ['a constant with the class', "const SIZE = 'text-[26px]'; const h = <h1 className={SIZE} />;"],
    ['a number inside the class', 'const h = <h1 className={`text-[${SIZE}px]`} />;'],
    ['classes that are spread', '<h2 {...{ className: "text-[17px]" }}>Viajes</h2>'],
    ['its style', '<h1 style={{ fontSize: 26 }}>Viajes</h1>'],
    ['its style in text', "<h1 style={{ fontSize: '26px' }}>Viajes</h1>"],
    ['a constant with the style', "const LOOK = { fontSize: '26px' }; const h = <h1 style={LOOK} />;"],
    ['a constant with the number of its style', 'const SIZE = 26; const h = <h1 style={{ fontSize: SIZE }} />;'],
    ['a constant with the name of the property', 'const fontSize = 26; const h = <h1 style={{ fontSize }} />;'],
    ['a style that depends on something', '<h1 style={{ fontSize: big ? 26 : undefined }}>Viajes</h1>'],
    ['the text of a drawing', '<text fontSize={10}>Lun</text>'],
    ['a style set by hand', "label.style.fontSize = '11px';"],
    ['HTML written as text', "const popup = '<b style=\"font-size:12px\">Moto</b>';"],
  ])('finds %s', (_what, code) => {
    expect(fixedSizes(code)).toHaveLength(1);
  });

  it('finds it in a style sheet', () => {
    expect(fixedSizes('.chip {\n  @apply px-2 text-[10px];\n}\n.note { font-size: 11px; }', 'globals.css')).toHaveLength(2);
  });

  it.each([
    ['a size of the scale', '<h1 className="font-display text-page md:text-page-lg">Viajes</h1>'],
    ['a small size of the scale', '<p className="text-12.5 text-ink">Viajes</p>'],
    ['a number that stops where its badge ends', '<span className="text-[length:min(0.625rem,12px)]">3</span>'],
    ['a size in rem', "<h1 style={{ fontSize: '1.5rem' }}>Viajes</h1>"],
    ['a size that is worked out', '<p style={{ fontSize: figureSize(value, hero ? 4.75 : 2.75) }}>3</p>'],
    ['a number that is not a size of text', "const SIZE = 26; const h = <h1 style={{ width: SIZE, fontSize: '1.5rem' }} />;"],
    ['a comment', '// it was text-[26px]\nconst h = <h1 className="text-page" />;'],
  ])('leaves alone %s', (_what, code) => {
    expect(fixedSizes(code)).toEqual([]);
  });

  it('every size of the scale grows with the text of the browser, and a number is what it measures at first', () => {
    const sizes = Object.entries(tailwindConfig.theme!.extend!.fontSize as Record<string, string | [string, unknown]>);
    expect(sizes.length).toBeGreaterThan(20);
    for (const [name, size] of sizes) expect(`${name} ${JSON.stringify(size)}`).toMatch(/^\S+ \[?"(?:min\()?[\d.]+rem/);
    for (const [name, size] of sizes.filter(([key]) => /^[\d.]+$/.test(key))) expect(Number.parseFloat(size as string) * 16).toBe(Number(name));
  });
});
