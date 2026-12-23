// ============================================================
// Every translation key a page can show when the ride is for someone else (TG-10).
//
// Three reviews in a row found a text that spoke to whoever booked the ride as if they traveled:
// each component picked its own wording and nothing noticed the one that forgot. A screen test only
// reads the states somebody thought of, so this reads the code instead.
//
// It starts at a page and follows what it uses, declaration by declaration, into the components, the
// hooks and the shared packages. On the way it works out every condition as if
// `requester_rides_along` were false and leaves out the branch that cannot run: the text for whoever
// travels in `guest ? a : b` is not listed, and the same text without the question is.
//
// What it cannot tell counts as shown. So a wording that is only for whoever travels has to sit in a
// branch that asks who travels, with one of the names below.
// ============================================================

import ts from 'typescript';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

export interface ShownKey {
  file: string;
  line: number;
  /** As written: 'track.arrived', 'rider:ride.x'. A template ends in the text before its first value. */
  text: string;
  template: boolean;
  /** `{ ns: 'x' }` of the call, or the prefix. */
  ns: string | null;
  /** The namespaces the file's useTranslation calls name. */
  fileNs: string[];
}

/** What these names are worth on a ride for someone else, wherever they come from. */
const NAMES: Record<string, unknown> = {
  requester_rides_along: false,
  guest: 'guest',
  isGuest: true,
  guestRide: true,
  forSomeoneElse: true,
  currentGuest: 'guest',
  // A ride for someone else is never a package (allowsGuestRide, and rides_guest_only in the server).
  isDelivery: false,
  delivery: false,
  isCargo: false,
  // Nor for later (allowsGuestRide).
  isScheduled: false,
};
/** `reader.kind` of the ride's status card: who booked it and does not travel. */
const READER_KIND = 'requester';

const UNKNOWN = Symbol('unknown');
type Value = unknown;
const truthy = (v: Value): boolean | undefined => (v === UNKNOWN ? undefined : Boolean(v));

const KEY = /^(?:[a-z]+:)?[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+$/i;

interface Module {
  path: string;
  sf: ts.SourceFile;
  /** Top-level declarations by name. `default` too. */
  declared: Map<string, ts.Node>;
  /** Local name -> where it comes from. `*` is the whole module. */
  imported: Map<string, { from: string; name: string }>;
  /** export { a } from './x' and export * from './x'. */
  reexported: { from: string; name: string | null; as: string | null }[];
  fileNs: string[];
}

export interface ReachOptions {
  root: string;
  /** '@tricigo/utils' -> its index file. Any other package is left out. */
  packages: Record<string, string>;
}

/** The keys, and every file it went through. */
export function guestRideKeys(entries: string[], { root, packages }: ReachOptions): { keys: ShownKey[]; files: string[] } {
  const modules = new Map<string, Module | null>();
  const done = new Set<string>();
  const shown = new Map<string, ShownKey>();
  const queue: { path: string; name: string }[] = entries.map((e) => ({ path: join(root, e), name: 'default' }));

  const asFile = (base: string): string | null => {
    for (const path of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
      if (/\.tsx?$/.test(path) && existsSync(path) && statSync(path).isFile()) return path;
    }
    return null;
  };
  const locate = (spec: string, from: string): string | null => {
    if (spec.startsWith('@/')) return asFile(join(root, 'src', spec.slice(2)));
    if (spec.startsWith('.')) return asFile(resolve(dirname(from), spec));
    if (packages[spec]) return packages[spec]!;
    const owner = Object.keys(packages).find((p) => spec.startsWith(`${p}/`));
    return owner ? asFile(join(dirname(packages[owner]!), spec.slice(owner.length + 1))) : null;
  };

  function load(path: string): Module | null {
    if (modules.has(path)) return modules.get(path)!;
    if (!existsSync(path)) { modules.set(path, null); return null; }
    const sf = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const mod: Module = { path, sf, declared: new Map(), imported: new Map(), reexported: [], fileNs: [] };
    modules.set(path, mod);
    for (const node of sf.statements) {
      const isDefault = ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const from = node.moduleSpecifier.text;
        const clause = node.importClause;
        if (!clause || clause.isTypeOnly) continue;
        if (clause.name) mod.imported.set(clause.name.text, { from, name: 'default' });
        if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) mod.imported.set(clause.namedBindings.name.text, { from, name: '*' });
        else if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) if (!el.isTypeOnly) mod.imported.set(el.name.text, { from, name: (el.propertyName ?? el.name).text });
        }
      } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        const from = node.moduleSpecifier.text;
        if (node.isTypeOnly) continue;
        if (node.exportClause && ts.isNamedExports(node.exportClause)) {
          for (const el of node.exportClause.elements) mod.reexported.push({ from, name: (el.propertyName ?? el.name).text, as: el.name.text });
        } else mod.reexported.push({ from, name: null, as: null });
      } else if (ts.isExportAssignment(node)) mod.declared.set('default', node);
      else if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
        if (node.name) mod.declared.set(node.name.text, node);
        if (isDefault) mod.declared.set('default', node);
      } else if (ts.isVariableStatement(node)) {
        for (const d of node.declarationList.declarations) for (const name of names(d.name)) mod.declared.set(name, d);
      }
    }
    const findNs = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'useTranslation') {
        const [arg] = node.arguments;
        mod.fileNs.push(arg && ts.isStringLiteral(arg) ? arg.text : 'common');
      }
      ts.forEachChild(node, findNs);
    };
    findNs(sf);
    mod.fileNs = [...new Set(mod.fileNs)];
    return mod;
  }

  function names(name: ts.BindingName): string[] {
    if (ts.isIdentifier(name)) return [name.text];
    return name.elements.flatMap((el) => (ts.isOmittedExpression(el) ? [] : names(el.name)));
  }

  /** The declaration behind an export, through re-exports. */
  function enqueueExport(path: string, name: string, seen = new Set<string>()): boolean {
    if (seen.has(path)) return false;
    seen.add(path);
    const mod = load(path);
    if (!mod) return false;
    if (name === '*') { for (const n of mod.declared.keys()) queue.push({ path, name: n }); return true; }
    if (mod.declared.has(name)) { queue.push({ path, name }); return true; }
    const own = mod.imported.get(name);
    if (own) { const to = locate(own.from, path); return !!to && enqueueExport(to, own.name, seen); }
    for (const r of mod.reexported) {
      if (r.as !== null && r.as !== name) continue;
      const to = locate(r.from, path);
      if (to && enqueueExport(to, r.name ?? name, seen)) return true;
    }
    return false;
  }

  function visitDeclaration(mod: Module, start: ts.Node): void {
    /** `const x = …` anywhere in the file, by name: only when there is one with that name. */
    const consts = new Map<string, ts.Expression | null>();
    const collect = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && (node.parent.flags & ts.NodeFlags.Const)) {
        consts.set(node.name.text, consts.has(node.name.text) ? null : node.initializer);
      }
      ts.forEachChild(node, collect);
    };
    collect(start);

    const working = new Set<string>();
    function value(node: ts.Expression): Value {
      if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return value(node.expression);
      if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
      if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
      if (node.kind === ts.SyntaxKind.NullKeyword) return null;
      if (ts.isStringLiteral(node)) return node.text;
      if (ts.isIdentifier(node)) {
        if (node.text === 'undefined') return undefined;
        if (node.text in NAMES) return NAMES[node.text];
        const init = consts.get(node.text);
        if (!init || working.has(node.text)) return UNKNOWN;
        working.add(node.text);
        const v = value(init);
        working.delete(node.text);
        // Only a yes or no is worth following: a value says nothing about how it is used.
        return typeof v === 'boolean' ? v : UNKNOWN;
      }
      if (ts.isPropertyAccessExpression(node)) {
        if (node.name.text === 'kind' && ts.isIdentifier(node.expression) && node.expression.text === 'reader') return READER_KIND;
        return node.name.text === 'requester_rides_along' || node.name.text === 'isGuest' || node.name.text === 'forSomeoneElse' ? NAMES[node.name.text] : UNKNOWN;
      }
      if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
        const v = truthy(value(node.operand));
        return v === undefined ? UNKNOWN : !v;
      }
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind;
        const left = value(node.left);
        if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
          const right = value(node.right);
          const stops = op === ts.SyntaxKind.AmpersandAmpersandToken ? false : true;
          if (truthy(left) === stops || truthy(right) === stops) return stops;
          return truthy(left) === undefined || truthy(right) === undefined ? UNKNOWN : !stops;
        }
        const right = value(node.right);
        if (left === UNKNOWN || right === UNKNOWN) return UNKNOWN;
        if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) return left === right;
        if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) return left !== right;
      }
      return UNKNOWN;
    }
    const isTrue = (node: ts.Expression) => truthy(value(node));

    const reference = (name: string) => {
      if (mod.declared.has(name)) { queue.push({ path: mod.path, name }); return; }
      const from = mod.imported.get(name);
      if (!from) return;
      const to = locate(from.from, mod.path);
      if (to && !enqueueExport(to, from.name)) throw new Error(`guestRideKeys: ${from.name} of ${from.from} was not found, asked from ${mod.path}`);
    };
    const add = (node: ts.Node, text: string, template: boolean, ns: string | null) => {
      const line = mod.sf.getLineAndCharacterOfPosition(node.getStart(mod.sf)).line + 1;
      const file = relative(root, mod.path).replaceAll('\\', '/');
      const cut = /^([a-z]+):(.*)$/.exec(text);
      shown.set(`${file}:${line}:${text}`, { file, line, text: cut ? cut[2]! : text, template, ns: cut ? cut[1]! : ns, fileNs: mod.fileNs });
    };
    /** The { ns } of the t(…) a key is inside of. */
    const callNs = (node: ts.Node): string | null => {
      let up: ts.Node = node.parent;
      while (ts.isConditionalExpression(up) || ts.isParenthesizedExpression(up) || ts.isBinaryExpression(up)) up = up.parent;
      if (!ts.isCallExpression(up)) return null;
      for (const arg of up.arguments) {
        if (!ts.isObjectLiteralExpression(arg)) continue;
        for (const p of arg.properties) if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'ns' && ts.isStringLiteral(p.initializer)) return p.initializer.text;
      }
      return null;
    };
    const leaves = (node: ts.Statement): boolean =>
      ts.isReturnStatement(node) || ts.isThrowStatement(node) || (ts.isBlock(node) && node.statements.some(leaves));

    function visit(node: ts.Node): void {
      if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
      if (ts.isConditionalExpression(node)) {
        const c = isTrue(node.condition);
        visit(node.condition);
        if (c !== false) visit(node.whenTrue);
        if (c !== true) visit(node.whenFalse);
        return;
      }
      if (ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
        visit(node.left);
        if (isTrue(node.left) !== (node.operatorToken.kind === ts.SyntaxKind.BarBarToken)) visit(node.right);
        return;
      }
      if (ts.isIfStatement(node)) {
        const c = isTrue(node.expression);
        visit(node.expression);
        if (c !== false) visit(node.thenStatement);
        if (c !== true && node.elseStatement) visit(node.elseStatement);
        return;
      }
      if (ts.isBlock(node)) {
        for (const s of node.statements) {
          visit(s);
          // if (guest) return …; what follows never runs.
          if (ts.isIfStatement(s) && isTrue(s.expression) === true && leaves(s.thenStatement)) return;
        }
        return;
      }
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        const called = ts.isCallExpression(node.parent) && node.parent.arguments[0] === node && /^t[a-z]{0,2}$/i.test(node.parent.expression.getText(mod.sf));
        if (called || KEY.test(node.text)) add(node, node.text, false, callNs(node));
        return;
      }
      // dynamic(() => import('./TheMap')): whatever it takes from the module, all of it.
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const [from] = node.arguments;
        const to = from && ts.isStringLiteral(from) ? locate(from.text, mod.path) : null;
        if (to) enqueueExport(to, '*');
      }
      if (ts.isTemplateExpression(node) && /^(?:[a-z]+:)?[a-z][a-z0-9_]*\./i.test(node.head.text)) add(node, node.head.text, true, callNs(node));
      if (ts.isIdentifier(node)) {
        const p = node.parent;
        // x.name and { name: … } are not the variable.
        if ((ts.isPropertyAccessExpression(p) && p.name === node) || (ts.isPropertyAssignment(p) && p.name === node) || (ts.isJsxAttribute(p) && p.name === node)) return;
        reference(node.text);
        return;
      }
      ts.forEachChild(node, visit);
    }
    visit(start);
  }

  while (queue.length > 0) {
    const { path, name } = queue.pop()!;
    const id = `${path}#${name}`;
    if (done.has(id)) continue;
    done.add(id);
    const mod = load(path);
    const node = mod?.declared.get(name);
    if (!mod || !node) throw new Error(`guestRideKeys: ${name} is not declared in ${path}`);
    visitDeclaration(mod, node);
  }
  const files = [...new Set([...done].map((id) => relative(root, id.slice(0, id.lastIndexOf('#'))).replaceAll('\\', '/')))].sort();
  return { keys: [...shown.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line), files };
}
