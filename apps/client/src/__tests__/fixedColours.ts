// Counts the colours written by hand ("#FF4D00") in a source file. Comments do not count: the
// syntax tree has none. Used by fixedColours.test.ts.
import ts from 'typescript';

const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi;

export function fixedColours(path: string, code: string): number {
  const file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, false, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let count = 0;
  const visit = (node: ts.Node) => {
    // Strings, class names (`bg-[#0a0a0f]`) and every piece of a template. Not the text on screen.
    // «#302 apto 4» in a string does count: two example addresses are in the list.
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      count += node.text.match(HEX)?.length ?? 0;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return count;
}
