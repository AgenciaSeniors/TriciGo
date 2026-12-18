import ts from 'typescript';
import { join, relative, sep } from 'node:path';

/**
 * TG-155: finds date formatting written outside lib/formatDate.ts. It reads the code with the
 * TypeScript type checker and asks which method a call resolves to: a call that lands on the
 * `Date` interface's toLocaleString, toLocaleDateString or toLocaleTimeString is reported, whatever
 * the receiver is called (a Date, `Date | number`, a `T extends Date`, a class extending Date),
 * also over several lines or through `?.`. `amount.toLocaleString()` on a number or a bigint
 * resolves to Number or BigInt and stays allowed.
 */
const DATE_METHODS = new Set(['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']);
/** Only Date has these two, so they are reported by name too (also on an `any` receiver). */
const DATE_ONLY_METHODS = new Set(['toLocaleDateString', 'toLocaleTimeString']);

function declaredOnDate(decl: ts.Declaration | undefined): boolean {
  const owner = decl?.parent;
  return !!owner && (ts.isInterfaceDeclaration(owner) || ts.isClassDeclaration(owner)) && owner.name?.text === 'Date';
}

function callsDateMethod(checker: ts.TypeChecker, call: ts.CallExpression, access: ts.PropertyAccessExpression): boolean {
  if (declaredOnDate(checker.getResolvedSignature(call)?.getDeclaration())) return true;
  // A union receiver (`Date | number`) resolves to one merged signature; its property symbol
  // still lists every member's declaration.
  return checker.getSymbolAtLocation(access.name)?.declarations?.some(declaredOnDate) ?? false;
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
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const name = node.expression.name.text;
        if (DATE_METHODS.has(name) && (DATE_ONLY_METHODS.has(name) || callsDateMethod(checker, node, node.expression))) report(node);
      }
      if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && node.expression.getText(sf).replace(/\s/g, '') === 'Intl.DateTimeFormat') {
        report(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return out.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}
