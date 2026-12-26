import ts from 'typescript';
import { join, relative, sep } from 'node:path';

/**
 * TG-155: finds date formatting written outside lib/formatDate.ts. It reads the code with the
 * TypeScript type checker and asks which method a call resolves to: a call that lands on the
 * `Date` interface's toLocaleString, toLocaleDateString or toLocaleTimeString is reported, whatever
 * the receiver is called (a Date, `Date | number`, a `T extends Date`, a class extending Date),
 * also over several lines, through `?.`, by index (`d['toLocaleString']()`) or in parentheses
 * (`(d.toLocaleDateString)()`). `amount.toLocaleString()` on a number or a bigint resolves to Number
 * or BigInt and stays allowed. `Intl.DateTimeFormat` is found by the type of what is constructed or
 * called, so `globalThis.Intl.DateTimeFormat`, a destructured `{ DateTimeFormat }` and an alias are
 * reported too.
 */
const DATE_METHODS = new Set(['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']);
/** Only Date has these two, so they are reported by name too (also on an `any` receiver). */
const DATE_ONLY_METHODS = new Set(['toLocaleDateString', 'toLocaleTimeString']);

function declaredOnDate(decl: ts.Declaration | undefined): boolean {
  const owner = decl?.parent;
  return !!owner && (ts.isInterfaceDeclaration(owner) || ts.isClassDeclaration(owner)) && owner.name?.text === 'Date';
}

/** The callee without the parentheses around it: `(d.toLocaleDateString)()` calls d.toLocaleDateString. */
function unwrap(expr: ts.Expression): ts.Expression {
  let e = expr;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

/** The method a callee names, with the node that holds its name: `d.x` or `d['x']`. */
function methodOf(callee: ts.Expression): { name: string; nameNode: ts.Node } | null {
  if (ts.isPropertyAccessExpression(callee)) return { name: callee.name.text, nameNode: callee.name };
  if (ts.isElementAccessExpression(callee) && ts.isStringLiteralLike(callee.argumentExpression)) {
    return { name: callee.argumentExpression.text, nameNode: callee.argumentExpression };
  }
  return null;
}

function callsDateMethod(checker: ts.TypeChecker, call: ts.CallExpression, nameNode: ts.Node): boolean {
  if (declaredOnDate(checker.getResolvedSignature(call)?.getDeclaration())) return true;
  // A union receiver (`Date | number`) resolves to one merged signature; its property symbol
  // still lists every member's declaration.
  return checker.getSymbolAtLocation(nameNode)?.declarations?.some(declaredOnDate) ?? false;
}

/** True when `type` is the lib's Intl.DateTimeFormatConstructor, however the value was reached. */
function isIntlDateTimeFormat(type: ts.Type): boolean {
  const symbol = type.getSymbol();
  if (symbol?.getName() !== 'DateTimeFormatConstructor') return false;
  return (symbol.declarations ?? []).some((decl) => {
    for (let n: ts.Node | undefined = decl.parent; n; n = n.parent) {
      if (ts.isModuleDeclaration(n) && n.name.getText() === 'Intl') return true;
    }
    return false;
  });
}

let cached: { key: string; program: ts.Program } | null = null;

/** One program for all calls with the same roots, built once per test run. */
function programFor(projectDir: string, extraFiles: string[]): ts.Program {
  const key = `${projectDir}|${extraFiles.join('|')}`;
  if (cached?.key === key) return cached.program;
  const configPath = join(projectDir, 'tsconfig.json');
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, projectDir);
  const program = ts.createProgram({
    rootNames: [...parsed.fileNames.filter((f) => !/\.test\.tsx?$/.test(f)), ...extraFiles],
    options: { ...parsed.options, noEmit: true, incremental: false, skipLibCheck: true },
  });
  cached = { key, program };
  return program;
}

export function findRawDates(opts: {
  projectDir: string;
  /** Files to report, as absolute paths. */
  files: string[];
  /** Extra roots (fixtures) the project does not include. */
  extraFiles?: string[];
  /** Paths are reported relative to this folder. */
  relativeTo: string;
}): string[] {
  const program = programFor(opts.projectDir, opts.extraFiles ?? []);
  const checker = program.getTypeChecker();
  const wanted = new Set(opts.files.map((f) => ts.sys.resolvePath(f).toLowerCase().split(sep).join('/')));
  const out: string[] = [];
  for (const sf of program.getSourceFiles()) {
    if (!wanted.has(sf.fileName.toLowerCase().split(sep).join('/'))) continue;
    const report = (node: ts.Node) => {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      out.push(`${relative(opts.relativeTo, sf.fileName).split(sep).join('/')}:${line + 1}`);
    };
    const namesDateTimeFormat = sf.text.includes('DateTimeFormat');
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const method = methodOf(unwrap(node.expression));
        if (method && DATE_METHODS.has(method.name)
          && (DATE_ONLY_METHODS.has(method.name) || callsDateMethod(checker, node, method.nameNode))) report(node);
      }
      // Every `new` is checked (they are few). A plain call can only reach the constructor in a file
      // that names DateTimeFormat (an alias or a destructuring); elsewhere it is not asked for its
      // type, which keeps the guard fast. Calling, without `new`, an alias imported from another
      // file is the one form left out.
      if (ts.isNewExpression(node) || (ts.isCallExpression(node) && namesDateTimeFormat)) {
        // Only a bare name or a `.DateTimeFormat` access can be the constructor; anything else
        // (a method call such as `amount.toFixed()`) is skipped without asking for its type.
        const callee = unwrap(node.expression);
        const candidate = ts.isIdentifier(callee)
          || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'DateTimeFormat');
        if (candidate && isIntlDateTimeFormat(checker.getTypeAtLocation(callee))) report(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}
