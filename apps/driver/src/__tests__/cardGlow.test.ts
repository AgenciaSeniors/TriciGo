// The orange glow in the corner of a card is a gradient in a 180-point square. Where it reaches the left
// or the bottom edge of that square with color left, the edge is seen as a line across the card (TG-12).
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const APPS = resolve(__dirname, '../../..');
type Point = { x: number; y: number };

/** The `start` and `end` of every glow of a file that has a square of its own. One that fills the card has no edge inside it. */
function glows(file: string): { start: Point; end: Point }[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: { start: Point; end: Point }[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === 'LinearGradient') {
      const prop = (name: string) => node.attributes.properties
        .find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(source) === name)?.initializer?.getText(source) ?? '';
      const point = (name: string): Point => {
        const [, x, y] = prop(name).match(/x:\s*([\d.]+),\s*y:\s*([\d.]+)/) ?? [];
        return { x: Number(x), y: Number(y) };
      };
      if (/orangeGlow.*transparent/s.test(prop('colors')) && /width:/.test(prop('style'))) found.push({ start: point('start'), end: point('end') });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** How far along the gradient a point of its square is: from 1 on there is no color left. */
const along = ({ start, end }: { start: Point; end: Point }, p: Point) => {
  const d = { x: end.x - start.x, y: end.y - start.y };
  return ((p.x - start.x) * d.x + (p.y - start.y) * d.y) / (d.x ** 2 + d.y ** 2);
};

it('the glow of a card is gone before the edges of its square', () => {
  const files = ['driver/app', 'driver/src/components', 'client/app', 'client/src/components'].flatMap((dir) =>
    readdirSync(join(APPS, dir), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tsx')).map((name) => join(APPS, dir, name)));
  const all = files.flatMap((file) => glows(file).map((glow) => ({ file: file.slice(APPS.length + 1), glow })));
  // The rider's Profile. The cards of the driver have one flat background, with no glow (TG-103).
  expect(all.length).toBeGreaterThanOrEqual(1);
  // The corners of the left and the bottom edge: the gradient is straight, so what is between them is too.
  const cut = all.filter(({ glow }) => [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }].some((corner) => !(along(glow, corner) >= 0.999)));
  expect(cut).toEqual([]);
});
