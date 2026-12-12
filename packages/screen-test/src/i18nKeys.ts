// ============================================================
// Every translation key an app uses is in es, en and pt (TG-92).
//
// On 2026-12-06 QA saw Spanish text in the English and Portuguese passenger
// app: keys written as t('key', { defaultValue: 'texto' }) with no entry in any
// locale file, so i18next showed the Spanish default. Nothing failed: a
// defaultValue always renders, so this needs a test, not a review. Each app
// has a short test that scans its sources with this module
// (apps/<app>/src/__tests__/i18nKeys.test.ts); the scanner's own tests are in
// src/__tests__/i18nKeys.test.ts.
//
// The scanner reads the sources with the TypeScript compiler and resolves the
// namespace of each call the way i18next does:
//   - the t in scope, from useTranslation('ns'), aliases included ({ t: tc });
//     one file can hold components that use different namespaces;
//   - an "ns:" prefix in the key, or an { ns } option, wins over the hook;
//   - i18next.t and i18n.t use the default namespace, common;
//   - a key called with count needs a form for each plural category of the
//     language (es and pt also have _many, for a million) or the bare key.
// A t received as a parameter (named t, or typed as one: tc: Translate) takes
// the namespace of the file's hooks when they all agree; otherwise the call
// has to name it with { ns }. The key of a call is a literal, or a ?:, ?? or
// || of literals (each one is checked). Keys that reach t from a constant are
// read from properties named *Key (qKey, labelKey…) and from dotted `key:`
// values.
//
// checkUses fails when a key is missing in a language, when the languages
// disagree on the {{values}} of a key, and when a call does not pass a value
// its text needs or passes one its text never shows (the amount would not
// appear). The scan also lists the defaultValues written as a ${} template,
// which cannot be translated, and the calls to a helper that hands its
// parameter to t as the key (tr('auth.title')): the scan cannot follow a key
// through it, so t is called with the key itself.
//
// Every other dotted string of a file (a map of keys, a function that returns
// one, a constant) goes to checkStrings, which looks it up in the file's
// namespaces: a key there has to be in es, en and pt, and a string that starts
// with a section of one of them but is in no locale file is a missing key.
// Keys built at runtime (t(`service_type.${slug}`)) are not checked.
// ============================================================

import ts from 'typescript';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export type Dict = { [key: string]: unknown };
export type Resources = Record<string, Record<string, Dict>>;

export const LANGUAGES = ['es', 'en', 'pt'] as const;
const DEFAULT_NS = 'common';
/** Options i18next reads itself; any other property of the options object is a value for the text. */
const I18NEXT_OPTIONS = new Set([
  'defaultValue', 'ns', 'count', 'context', 'ordinal', 'lng', 'lngs', 'fallbackLng', 'returnObjects',
  'returnDetails', 'joinArrays', 'postProcess', 'interpolation', 'skipInterpolation', 'replace',
  'keySeparator', 'nsSeparator',
]);
/** defaultValue_one, defaultValue_other…: the default of each plural form. */
const isOption = (name: string) => I18NEXT_OPTIONS.has(name) || name.startsWith('defaultValue_');
const DOTTED_KEY = /^(?:[a-z]+:)?[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+$/;
/** A `t` that is a function parameter: its namespace comes from the caller. */
const PARAMETER = '(parameter)';

export interface Use {
  file: string;
  line: number;
  ns: string;
  key: string;
  /** Called with count: i18next looks for the plural forms first. */
  plural: boolean;
  /** Option names the call passes; null when they cannot be read (a spread, a variable). */
  values: string[] | null;
  /** Read from a *Key or dotted `key:` property, not from a call. */
  fromConstant?: boolean;
  /** The defaultValue written as a plain string, when the call has one key. */
  defaultValue?: string;
}

/** A dotted string that is not the key of a translate call or of a *Key property. */
export interface KeyString {
  file: string;
  line: number;
  /** The string as written, with its ns: prefix if it has one. */
  text: string;
  key: string;
  /** Its ns: prefix, or the namespaces of the file: its hooks, its KEY_MODULES entry and common. */
  ns: string[];
}

export interface Scan {
  uses: Use[];
  /** A t, or a key held in a constant, whose namespace cannot be told; a key handed to t through a helper. */
  unresolved: string[];
  /** A defaultValue written as a ${} template. */
  templates: string[];
  /** For checkStrings. */
  strings: KeyString[];
}

export function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '__tests__' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

const isFunctionLike = (node: ts.Node): node is ts.SignatureDeclaration =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isConstructorDeclaration(node) ||
  ts.isGetAccessorDeclaration(node) ||
  ts.isSetAccessorDeclaration(node);

function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) => (ts.isOmittedExpression(element) ? [] : boundNames(element.name)));
}

const propertyName = (name: ts.PropertyName | undefined): string | null =>
  name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : null;

/** The namespace a useTranslation(…) call binds, or null when it is not a literal. */
function hookNamespace(call: ts.CallExpression): string | null {
  const [arg] = call.arguments;
  if (!arg) return DEFAULT_NS;
  if (ts.isStringLiteral(arg)) return arg.text;
  if (ts.isArrayLiteralExpression(arg) && arg.elements[0] && ts.isStringLiteral(arg.elements[0])) {
    return arg.elements[0].text;
  }
  return null;
}

/** The expression under parentheses, casts and non-null assertions. */
function unwrap(node: ts.Expression): ts.Expression {
  let expr = node;
  while (
    ts.isParenthesizedExpression(expr) ||
    ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr) ||
    ts.isNonNullExpression(expr) ||
    ts.isTypeAssertionExpression(expr)
  ) {
    expr = expr.expression;
  }
  return expr;
}

const isEitherOr = (expr: ts.Expression): expr is ts.BinaryExpression =>
  ts.isBinaryExpression(expr) &&
  (expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || expr.operatorToken.kind === ts.SyntaxKind.BarBarToken);

/** The literal keys of an expression: itself, both branches of a ?:, both sides of ?? and ||. Null when it has none. */
function keyLiterals(node: ts.Expression): ts.StringLiteralLike[] | null {
  const expr = unwrap(node);
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) return [expr];
  const parts = ts.isConditionalExpression(expr)
    ? [expr.whenTrue, expr.whenFalse]
    : isEitherOr(expr)
      ? [expr.left, expr.right]
      : [];
  const found = parts.flatMap((part) => keyLiterals(part) ?? []);
  return found.length > 0 ? found : null;
}

/** The names a key expression is built from: `key`, `${key}`, 'a.' + key, a ? key : other. */
function keyIdentifiers(node: ts.Expression): string[] {
  const expr = unwrap(node);
  if (ts.isIdentifier(expr)) return [expr.text];
  if (ts.isTemplateExpression(expr)) return expr.templateSpans.flatMap((span) => keyIdentifiers(span.expression));
  if (ts.isBinaryExpression(expr) && (expr.operatorToken.kind === ts.SyntaxKind.PlusToken || isEitherOr(expr))) {
    return [...keyIdentifiers(expr.left), ...keyIdentifiers(expr.right)];
  }
  if (ts.isConditionalExpression(expr)) return [...keyIdentifiers(expr.whenTrue), ...keyIdentifiers(expr.whenFalse)];
  return [];
}

/** The name a function is called by in its file: `function tr`, `const tr = (…) =>`. */
function functionName(fn: ts.SignatureDeclaration): string | null {
  if ((ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn)) && fn.name) return fn.name.text;
  const parent = fn.parent;
  return parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name) ? parent.name.text : null;
}

/** A parameter that holds a translate function: one named t, or a t-like name typed as a function (tc: Translate). */
function isTranslateParameter(param: ts.ParameterDeclaration, name: string): boolean {
  if (name === 't') return true;
  if (!/^t[a-z]{1,2}$/.test(name) || !ts.isIdentifier(param.name) || !param.type) return false;
  if (ts.isFunctionTypeNode(param.type)) return true;
  return ts.isTypeReferenceNode(param.type) && /^(TFunction|Translate\w*)$/.test(param.type.typeName.getText());
}

/** A string literal, or a list of them whose first one i18next uses. */
function literalNamespace(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isArrayLiteralExpression(node) && node.elements[0] && ts.isStringLiteral(node.elements[0])) {
    return node.elements[0].text;
  }
  return null;
}

/** Translate calls and constant keys in one source file. `keyModuleNs` names the namespace of a key module. */
export function scanSource(source: string, file: string, keyModuleNs?: string): Scan {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const scan: Scan = { uses: [], unresolved: [], templates: [], strings: [] };
  /** Literals already read as the key of a call or of a *Key property. */
  const consumed = new Set<ts.Node>();
  /** Helpers that hand their parameter to t as the key: their name and the parameter's position. */
  const forwarders: { name: string; index: number }[] = [];

  // Pass 1: what useTranslation binds, per block. `x.t` stands for `const x = useTranslation(…)`.
  const scopes = new Map<ts.Node, Map<string, string>>();
  const hookNamespaces = new Set<string>();
  const bind = (scope: ts.Node, name: string, ns: string) => {
    if (!scopes.has(scope)) scopes.set(scope, new Map());
    scopes.get(scope)!.set(name, ns);
  };
  const collect = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer)) {
      const callee = node.initializer.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : '';
      if (name === 'useTranslation') {
        const ns = hookNamespace(node.initializer);
        if (ns === null) {
          scan.unresolved.push(`${file}:${lineOf(node)}: useTranslation with a namespace that is not a string literal`);
        } else {
          hookNamespaces.add(ns);
          let scope: ts.Node = node.parent;
          while (!ts.isBlock(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
          if (ts.isObjectBindingPattern(node.name)) {
            for (const element of node.name.elements) {
              const prop = propertyName(element.propertyName) ?? (ts.isIdentifier(element.name) ? element.name.text : null);
              if (prop === 't' && ts.isIdentifier(element.name)) bind(scope, element.name.text, ns);
            }
          } else if (ts.isIdentifier(node.name)) {
            bind(scope, `${node.name.text}.t`, ns);
          }
        }
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(sf);

  /** The namespace bound to `name` where `from` is, PARAMETER for a translate parameter, null for anything else. */
  const resolve = (from: ts.Node, name: string): string | null => {
    for (let node: ts.Node | undefined = from.parent; node; node = node.parent) {
      const param = isFunctionLike(node) ? node.parameters.find((p) => boundNames(p.name).includes(name)) : undefined;
      if (param) return isTranslateParameter(param, name) ? PARAMETER : null;
      const ns = scopes.get(node)?.get(name);
      if (ns) return ns;
    }
    return null;
  };

  const translatorNamespace = (call: ts.CallExpression): string | null => {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) return resolve(call, callee.text);
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === 't' && ts.isIdentifier(callee.expression)) {
      const object = callee.expression.text;
      if (object === 'i18next' || object === 'i18n') return DEFAULT_NS;
      return resolve(call, `${object}.t`);
    }
    return null;
  };

  /** A t parameter, or a constant key, takes the namespace of the file's hooks when they agree. */
  const fileNamespace = (): string | null => {
    if (hookNamespaces.size === 1) return [...hookNamespaces][0]!;
    if (hookNamespaces.size === 0 && keyModuleNs) return keyModuleNs;
    return null;
  };
  const hooksText = () => (hookNamespaces.size ? [...hookNamespaces].join(', ') : 'none');

  const splitKey = (raw: string, ns: string | null): { ns: string | null; key: string } => {
    const sep = raw.indexOf(':');
    return sep > 0 ? { ns: raw.slice(0, sep), key: raw.slice(sep + 1) } : { ns, key: raw };
  };

  const visitCall = (call: ts.CallExpression, bound: string) => {
    const [first, options] = call.arguments;
    let values: string[] | null = [];
    let optionNs: string | null = null;
    let plural = false;
    let defaultValue: string | undefined;
    if (options && ts.isObjectLiteralExpression(options)) {
      for (const prop of options.properties) {
        const name = ts.isSpreadAssignment(prop) ? null : propertyName(prop.name);
        if (name === null) {
          values = null;
          continue;
        }
        values?.push(name);
        if (name === 'count') plural = true;
        if (name === 'ns' && ts.isPropertyAssignment(prop)) optionNs = literalNamespace(prop.initializer);
        if (name === 'defaultValue' && ts.isPropertyAssignment(prop) && ts.isTemplateExpression(prop.initializer)) {
          scan.templates.push(`${file}:${lineOf(prop)}: defaultValue is a \${} template`);
        }
        if (
          name === 'defaultValue' &&
          ts.isPropertyAssignment(prop) &&
          (ts.isStringLiteral(prop.initializer) || ts.isNoSubstitutionTemplateLiteral(prop.initializer))
        ) {
          defaultValue = prop.initializer.text;
        }
      }
    } else if (options && !ts.isStringLiteral(options) && !ts.isNoSubstitutionTemplateLiteral(options)) {
      values = null; // options held in a variable
    }

    if (!first) return;
    noteForwarding(call, first);
    const literals = keyLiterals(first) ?? [];
    for (const literal of literals) {
      // Anything else is built at runtime.
      consumed.add(literal);
      const split = splitKey(literal.text, optionNs ?? (bound === PARAMETER ? null : bound));
      const ns = split.ns ?? fileNamespace();
      if (!ns) {
        scan.unresolved.push(
          `${file}:${lineOf(call)}: cannot tell the namespace of t('${split.key}'): t is a parameter and the hooks of this file use ${hooksText()}. Pass { ns: '…' } in the call.`,
        );
        continue;
      }
      const use: Use = { file, line: lineOf(call), ns, key: split.key, plural, values };
      // One default for one key; a ?: of keys shares it, and which key it belongs to is unclear.
      if (defaultValue !== undefined && literals.length === 1) use.defaultValue = defaultValue;
      scan.uses.push(use);
    }
  };

  /** A translate call inside a named function whose key is built from that function's parameter. */
  const noteForwarding = (call: ts.CallExpression, key: ts.Expression) => {
    let fn: ts.Node | undefined = call.parent;
    while (fn && !isFunctionLike(fn)) fn = fn.parent;
    if (!fn) return;
    const name = functionName(fn as ts.SignatureDeclaration);
    const names = keyIdentifiers(key);
    const index = (fn as ts.SignatureDeclaration).parameters.findIndex((p) => boundNames(p.name).some((n) => names.includes(n)));
    if (name && index >= 0) forwarders.push({ name, index });
  };

  const visitKeyProperty = (prop: ts.PropertyAssignment, value: string) => {
    const split = splitKey(value, null);
    const ns = split.ns ?? fileNamespace();
    if (!ns) {
      scan.unresolved.push(
        `${file}:${lineOf(prop)}: cannot tell the namespace of the key '${value}': the hooks of this file use ${hooksText()}. Prefix it ('rider:…') or list the file in KEY_MODULES.`,
      );
      return;
    }
    // The call that translates it is elsewhere: its values cannot be read here.
    scan.uses.push({ file, line: lineOf(prop), ns, key: split.key, plural: false, values: null, fromConstant: true });
  };

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const bound = translatorNamespace(node);
      if (bound !== null) visitCall(node, bound);
    }
    if (ts.isPropertyAssignment(node) && (ts.isStringLiteral(node.initializer) || ts.isNoSubstitutionTemplateLiteral(node.initializer))) {
      const name = propertyName(node.name);
      const value = node.initializer.text;
      if (name && (/Key$/.test(name) || name === 'key') && DOTTED_KEY.test(value)) {
        consumed.add(node.initializer);
        visitKeyProperty(node, value);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  // tr('auth.title'), where tr hands its parameter to t: the key never reaches a call the scan reads.
  const visitHelperCall = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const callee = node.expression.text;
      const helper = forwarders.find((f) => f.name === callee);
      const arg = helper ? node.arguments[helper.index] : undefined;
      if (arg && keyLiterals(arg)) {
        scan.unresolved.push(
          `${file}:${lineOf(node)}: ${callee}(…) hands its key to t, and the scan cannot follow a key through a helper. Call t (or i18next.t) with the key itself.`,
        );
      }
    }
    ts.forEachChild(node, visitHelperCall);
  };
  if (forwarders.length > 0) visitHelperCall(sf);

  // Every other dotted string: checkStrings looks it up in the file's namespaces.
  const namespaces = [...new Set([...hookNamespaces, ...(keyModuleNs ? [keyModuleNs] : []), DEFAULT_NS])];
  const visitString = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && !consumed.has(node)) {
      const text = node.text;
      // A prefix like 'chat.quick_' is completed at runtime.
      if (DOTTED_KEY.test(text) && !text.endsWith('_')) {
        const split = splitKey(text, null);
        scan.strings.push({ file, line: lineOf(node), text, key: split.key, ns: split.ns ? [split.ns] : namespaces });
      }
    }
    ts.forEachChild(node, visitString);
  };
  visitString(sf);
  return scan;
}

/**
 * Scans the given folders of an app (or package). `keyModules` maps a file,
 * relative to `root`, that holds keys for a screen in another file and has no
 * useTranslation of its own to the namespace that screen translates them in.
 */
export function scanApp(root: string, dirs: string[], keyModules: Record<string, string> = {}): Scan[] {
  return dirs
    .flatMap((dir) => sourceFiles(join(root, dir)))
    .map((path) => {
      const file = relative(root, path).replaceAll('\\', '/');
      return scanSource(readFileSync(path, 'utf8'), file, keyModules[file]);
    });
}

function lookup(dict: Dict | undefined, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Dict)[part] : undefined), dict);
}

/**
 * The texts i18next can show for a key in a language, and the forms it lacks.
 * With count, i18next looks up key_<category> for the plural category
 * Intl.PluralRules gives the count, then the bare key, and never another form:
 * es and pt use "many" for a million, so a key with only _one and _other
 * shows its name there.
 */
function textsOf(
  dict: Dict | undefined,
  key: string,
  plural: boolean,
  lng: string,
): { texts: string[]; forms: { form: string; text: string }[]; missing: string[] } {
  const base = lookup(dict, key);
  const bare = typeof base === 'string' ? base : null;
  const forms: { form: string; text: string }[] = [];
  const missing: string[] = [];
  if (!plural) {
    if (bare === null) missing.push(key);
    else forms.push({ form: '', text: bare });
  } else {
    for (const category of new Intl.PluralRules(lng).resolvedOptions().pluralCategories) {
      const form = lookup(dict, `${key}_${category}`);
      if (typeof form === 'string') forms.push({ form: `_${category}`, text: form });
      else if (bare !== null) forms.push({ form: '', text: bare });
      else missing.push(`_${category}`);
    }
    const zero = lookup(dict, `${key}_zero`); // shown for a count of 0 when it exists
    if (typeof zero === 'string') forms.push({ form: '_zero', text: zero });
  }
  return { texts: forms.map((f) => f.text), forms, missing };
}

/** {{name}}, {{- name}} and {{name, format}}. */
function placeholders(texts: string[]): string[] {
  const names = new Set<string>();
  for (const text of texts) for (const m of text.matchAll(/\{\{-?\s*([^\s,}]+)[^}]*\}\}/g)) names.add(m[1]!);
  return [...names].sort();
}

/** Missing keys, placeholders that differ between languages, and values a call does not pass or never shows. */
export function checkUses(uses: Use[], res: Resources): string[] {
  const problems: string[] = [];
  for (const use of uses) {
    const where = `${use.file}:${use.line}: ${use.ns}:${use.key}`;
    const found = LANGUAGES.map((lng) => textsOf(res[lng]?.[use.ns], use.key, use.plural, lng));
    const missing = LANGUAGES.flatMap((lng, i) => {
      const { texts, missing: forms } = found[i]!;
      if (forms.length === 0) return [];
      return [texts.length === 0 ? lng : `${lng} (${forms.join(', ')})`];
    });
    if (missing.length > 0) {
      const hint = use.fromConstant ? ' (read from a *Key or dotted key: property; if it is not a translation key, rename the property)' : '';
      problems.push(`${where} is missing in ${missing.join(', ')}${hint}`);
      continue;
    }
    const names = found.map((f) => placeholders(f.texts));
    LANGUAGES.forEach((lng, i) => {
      if (i > 0 && names[i]!.join() !== names[0]!.join()) {
        problems.push(`${where} takes {{${names[0]!.join('}}, {{')}}} in es and {{${names[i]!.join('}}, {{')}}} in ${lng}`);
      }
    });
    // Each plural form shows every value but count: a form that drops {{amount}} hides it for those numbers.
    const shown = names[0]!.filter((name) => name !== 'count');
    LANGUAGES.forEach((lng, i) => {
      const forms = found[i]!.forms;
      if (forms.length < 2) return; // one text: the comparison above covers it
      for (const { form, text } of forms) {
        const lacking = shown.filter((name) => !placeholders([text]).includes(name));
        if (lacking.length > 0) problems.push(`${where} ${lng}${form || ' (bare key)'} lacks {{${lacking.join('}}, {{')}}}`);
      }
    });
    if (use.values) {
      const needed = names[0]!.filter((name) => !use.values!.includes(name));
      if (needed.length > 0) problems.push(`${where} needs {{${needed.join('}}, {{')}}}, which the call does not pass`);
      const unused = use.values.filter((name) => !isOption(name) && !names[0]!.includes(name));
      if (unused.length > 0) problems.push(`${where} passes {{${unused.join('}}, {{')}}}, which its text never shows`);
    }
  }
  return problems;
}

/**
 * Every plain-string defaultValue against the Spanish of its key. With the key
 * in es the default never shows, but it is what a reader of the code takes for
 * the text, and the two drift apart: #1410 changed 11 texts only in their
 * defaults (CLAUDE.md, TG-92). A plural call's default stands for the _other
 * form. Missing keys are left to checkUses.
 */
export function checkDefaults(uses: Use[], res: Resources): string[] {
  const problems = new Set<string>();
  for (const use of uses) {
    if (use.defaultValue === undefined) continue;
    const dict = res.es?.[use.ns];
    const form = use.plural ? lookup(dict, `${use.key}_other`) : undefined;
    const es = typeof form === 'string' ? form : lookup(dict, use.key);
    if (typeof es !== 'string' || es === use.defaultValue) continue;
    problems.add(`${use.file}:${use.line}: ${use.ns}:${use.key} defaults to "${use.defaultValue}" but es says "${es}"`);
  }
  return [...problems];
}

/** A key with or without a plural suffix: the call that shows it is elsewhere, so its count is not known. */
function hasAnyForm(dict: Dict | undefined, key: string): boolean {
  return ['', '_zero', '_one', '_two', '_few', '_many', '_other'].some((suffix) => typeof lookup(dict, key + suffix) === 'string');
}

export interface CheckStringsOptions {
  /** The app's own namespaces, looked up for every string without an ns: prefix (a lib file has no hook). */
  namespaces?: string[];
  /** Dotted strings that are not translation keys, each with its reason at the call site. */
  notKeys?: string[];
}

/**
 * The dotted strings of the scan that are not a call's key: a map of keys, a
 * function that returns one, a constant. A string that is a key of one of its
 * namespaces in es has to be in en and pt too; one that starts with a section
 * of those namespaces but is in no locale file is a missing key. Any other
 * string is not a key and is skipped.
 */
export function checkStrings(strings: KeyString[], res: Resources, options: CheckStringsOptions = {}): string[] {
  const notKeys = new Set(options.notKeys ?? []);
  const problems: string[] = [];
  for (const s of strings) {
    if (notKeys.has(s.text)) continue;
    const candidates = s.text.includes(':') ? s.ns : [...new Set([...s.ns, ...(options.namespaces ?? [])])];
    const where = `${s.file}:${s.line}: '${s.text}'`;
    const homes = candidates.filter((ns) => hasAnyForm(res.es?.[ns], s.key));
    if (homes.length > 0) {
      const lacking = LANGUAGES.filter((lng) => !homes.some((ns) => hasAnyForm(res[lng]?.[ns], s.key)));
      if (lacking.length > 0) problems.push(`${where} is a key of ${homes.join('/')} and is missing in ${lacking.join(', ')}`);
      continue;
    }
    const section = s.key.split('.')[0]!;
    const owners = candidates.filter((ns) => {
      const node = lookup(res.es?.[ns], section);
      return node !== null && typeof node === 'object';
    });
    if (owners.length > 0) {
      problems.push(
        `${where} starts with the ${section} section of ${owners.join('/')} but is in no locale file: add it in es, en and pt, or, if it is not a translation key, list it in notKeys`,
      );
    }
  }
  return problems;
}
