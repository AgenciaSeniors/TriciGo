// ============================================================
// Guardrail: every translation key the passenger app uses is in es, en and pt (TG-92).
//
// On 2026-12-06 QA saw Spanish text in the English and Portuguese app. 236
// keys were written as t('key', { defaultValue: 'texto' }) with no entry in
// any locale file, so i18next showed the Spanish default. Nothing failed: a
// defaultValue always renders, so this needs a test, not a review.
//
// The test reads app/ and src/ with the TypeScript compiler and resolves the
// namespace of each call the way i18next does:
//   - the t in scope, from useTranslation('ns'), aliases included ({ t: tc });
//     one file can hold components that use different namespaces;
//   - an "ns:" prefix in the key, or an { ns } option, wins over the hook;
//   - i18next.t and i18n.t use the default namespace, common;
//   - a key called with count needs a form for each plural category of the
//     language (es and pt also have _many, for a million) or the bare key.
// A t received as a parameter takes the namespace of the file's hooks when
// they all agree; otherwise the call has to name it with { ns }. Keys that
// reach t from a constant are read from properties named *Key (qKey,
// labelKey…) and from dotted `key:` values.
//
// It fails when a key is missing in a language, when the languages disagree
// on the {{values}} of a key, when a call does not pass a value its text
// needs or passes one its text never shows (the amount would not appear),
// and when a defaultValue is a ${} template, which cannot be translated.
// Keys built at runtime (t(`service_type.${slug}`)) are not checked.
// ============================================================

import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { resources as localeResources } from '@tricigo/i18n/config';

type Dict = { [key: string]: unknown };
type Resources = Record<string, Record<string, Dict>>;

const APP = join(__dirname, '..', '..'); // apps/client
const LANGUAGES = ['es', 'en', 'pt'] as const;
const DEFAULT_NS = 'common';
/** Options i18next reads itself; any other property of the options object is a value for the text. */
const I18NEXT_OPTIONS = new Set([
  'defaultValue', 'ns', 'count', 'context', 'ordinal', 'lng', 'lngs', 'fallbackLng', 'returnObjects',
  'returnDetails', 'joinArrays', 'postProcess', 'interpolation', 'skipInterpolation', 'replace',
  'keySeparator', 'nsSeparator',
]);
const DOTTED_KEY = /^(?:[a-z]+:)?[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+$/;
/** A `t` that is a function parameter: its namespace comes from the caller. */
const PARAMETER = '(parameter)';

/**
 * Modules that hold keys for a screen in another file, with the namespace that
 * screen translates them in. A module with keys and no useTranslation of its
 * own has to be listed here.
 */
const KEY_MODULES: Record<string, string> = {
  'src/hooks/useEmailConfirmation.ts': 'common', // errorKey, shown by the profile screens
  'src/lib/helpTicketPreset.ts': 'common', // subjectKey, app/profile/help.tsx
  'src/utils/corporateStatus.ts': 'rider', // labelKey, app/profile/corporate.tsx
};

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
}

export interface Scan {
  uses: Use[];
  /** A t, or a key held in a constant, whose namespace cannot be told. */
  unresolved: string[];
  /** A defaultValue written as a ${} template. */
  templates: string[];
}

function sourceFiles(dir: string): string[] {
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

/** A string literal, or a list of them whose first one i18next uses. */
function literalNamespace(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isArrayLiteralExpression(node) && node.elements[0] && ts.isStringLiteral(node.elements[0])) {
    return node.elements[0].text;
  }
  return null;
}

/** Translate calls and constant keys in one source file. `keyModuleNs` names the namespace of a KEY_MODULES file. */
export function scanSource(source: string, file: string, keyModuleNs?: string): Scan {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const scan: Scan = { uses: [], unresolved: [], templates: [] };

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

  /** The namespace bound to `name` where `from` is, PARAMETER for a `t` parameter, null for anything else. */
  const resolve = (from: ts.Node, name: string): string | null => {
    for (let node: ts.Node | undefined = from.parent; node; node = node.parent) {
      if (isFunctionLike(node) && node.parameters.some((p) => boundNames(p.name).includes(name))) {
        return name === 't' ? PARAMETER : null;
      }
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
      }
    } else if (options && !ts.isStringLiteral(options) && !ts.isNoSubstitutionTemplateLiteral(options)) {
      values = null; // options held in a variable
    }

    if (!first || !(ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) return; // built at runtime
    const split = splitKey(first.text, optionNs ?? (bound === PARAMETER ? null : bound));
    const ns = split.ns ?? fileNamespace();
    if (!ns) {
      scan.unresolved.push(
        `${file}:${lineOf(call)}: cannot tell the namespace of t('${split.key}'): t is a parameter and the hooks of this file use ${hooksText()}. Pass { ns: '…' } in the call.`,
      );
      return;
    }
    scan.uses.push({ file, line: lineOf(call), ns, key: split.key, plural, values });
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
      if (name && (/Key$/.test(name) || name === 'key') && DOTTED_KEY.test(value)) visitKeyProperty(node, value);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return scan;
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
function textsOf(dict: Dict | undefined, key: string, plural: boolean, lng: string): { texts: string[]; missing: string[] } {
  const base = lookup(dict, key);
  const bare = typeof base === 'string' ? base : null;
  if (!plural) return bare === null ? { texts: [], missing: [key] } : { texts: [bare], missing: [] };
  const texts: string[] = [];
  const missing: string[] = [];
  for (const category of new Intl.PluralRules(lng).resolvedOptions().pluralCategories) {
    const form = lookup(dict, `${key}_${category}`);
    if (typeof form === 'string') texts.push(form);
    else if (bare !== null) texts.push(bare);
    else missing.push(`_${category}`);
  }
  const zero = lookup(dict, `${key}_zero`); // shown for a count of 0 when it exists
  if (typeof zero === 'string') texts.push(zero);
  return { texts, missing };
}

/** {{name}}, {{- name}} and {{name, format}}. */
function placeholders(texts: string[]): string[] {
  const names = new Set<string>();
  for (const text of texts) for (const m of text.matchAll(/\{\{-?\s*([^\s,}]+)[^}]*\}\}/g)) names.add(m[1]!);
  return [...names].sort();
}

/** Missing keys, placeholders that differ between languages, and values a call does not pass. */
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
    if (use.values) {
      const needed = names[0]!.filter((name) => !use.values!.includes(name));
      if (needed.length > 0) problems.push(`${where} needs {{${needed.join('}}, {{')}}}, which the call does not pass`);
      const unused = use.values.filter((name) => !I18NEXT_OPTIONS.has(name) && !names[0]!.includes(name));
      if (unused.length > 0) problems.push(`${where} passes {{${unused.join('}}, {{')}}}, which its text never shows`);
    }
  }
  return problems;
}

const RESOURCES = localeResources as unknown as Resources;
const scans = [...sourceFiles(join(APP, 'app')), ...sourceFiles(join(APP, 'src'))].map((path) => {
  const file = relative(APP, path).replaceAll('\\', '/');
  return scanSource(readFileSync(path, 'utf8'), file, KEY_MODULES[file]);
});
const uses = scans.flatMap((scan) => scan.uses);

describe('passenger app translation keys (TG-92)', () => {
  it('reads the translate calls of the app', () => {
    // A scanner that stopped finding calls would pass every check below.
    expect(uses.length).toBeGreaterThan(1000);
    expect(uses).toContainEqual(expect.objectContaining({ file: 'app/support.tsx', ns: 'common', key: 'support.title' }));
    expect(uses).toContainEqual(expect.objectContaining({ file: 'app/support.tsx', ns: 'common', key: 'support.faq_q1' }));
  });

  it('can tell the namespace of every t and every key held in a constant', () => {
    expect(scans.flatMap((scan) => scan.unresolved)).toEqual([]);
  });

  it('has every key in es, en and pt, with the same {{values}}, and every call passes them', () => {
    expect(checkUses(uses, RESOURCES)).toEqual([]);
  });

  it('writes no defaultValue as a ${} template', () => {
    expect(scans.flatMap((scan) => scan.templates)).toEqual([]);
  });

  it('every file in KEY_MODULES still holds keys', () => {
    for (const file of Object.keys(KEY_MODULES)) {
      expect(uses.some((use) => use.file === file), file).toBe(true);
    }
  });
});

describe('the scanner', () => {
  const res: Resources = {
    es: { common: { ok: 'Aceptar', hi: 'Hola, {{name}}' }, rider: { trip: { count_one: '{{count}} viaje', count_many: '{{count}} viajes', count_other: '{{count}} viajes' }, a: 'A' } },
    en: { common: { ok: 'OK', hi: 'Hi, {{name}}' }, rider: { trip: { count_one: '{{count}} trip', count_other: '{{count}} trips' }, a: 'A' } },
    pt: { common: { ok: 'OK', hi: 'Olá, {{nome}}' }, rider: { trip: { count_one: '{{count}} viagem', count_many: '{{count}} viagens', count_other: '{{count}} viagens' } } },
  };
  const keys = (source: string, file = 'x.tsx') => scanSource(source, file).uses.map((u) => `${u.ns}:${u.key}`);

  it('binds each t to the hook in its own component, aliases included', () => {
    const source = `
      function A() { const { t } = useTranslation('common'); return t('ok'); }
      function B() { const { t, i18n } = useTranslation('rider'); const { t: tc } = useTranslation('common'); return t('a') + tc('ok'); }`;
    expect(keys(source)).toEqual(['common:ok', 'rider:a', 'common:ok']);
  });

  it('lets a prefix or an ns option win, and reads i18next.t in common', () => {
    const source = `
      function A() { const { t } = useTranslation('rider'); return t('common:ok') + t('ok', { ns: 'common' }); }
      const x = i18next.t('hi') + i18next.t('rider:a');`;
    expect(keys(source)).toEqual(['common:ok', 'common:ok', 'common:hi', 'rider:a']);
  });

  it('ignores functions that are not a translate function', () => {
    expect(keys(`function A(set) { set('ok'); const t = (k) => k; return t('ok'); }`)).toEqual([]);
  });

  it('gives a t parameter the namespace of the file, and asks for { ns } when the hooks disagree', () => {
    const one = `function f(t) { return t('a'); }\nfunction C() { const { t } = useTranslation('rider'); return f(t); }`;
    expect(keys(one)).toEqual(['rider:a']);
    const two = `${one}\nfunction D() { const { t } = useTranslation('common'); return t('ok'); }`;
    expect(scanSource(two, 'x.tsx').unresolved).toEqual([expect.stringContaining("cannot tell the namespace of t('a')")]);
    expect(scanSource(`function f(t) { return t('a', { ns: 'rider' }); }`, 'x.ts').unresolved).toEqual([]);
  });

  it('reads keys held in *Key properties and dotted key values', () => {
    const source = `const ITEMS = [{ labelKey: 'trip.count', key: 'trip.count_one' }, { key: 'cash', storageKey: 'tricigo_lang' }];
      function C() { const { t } = useTranslation('rider'); return ITEMS.map((i) => t(i.labelKey)); }`;
    expect(keys(source)).toEqual(['rider:trip.count', 'rider:trip.count_one']);
    expect(scanSource(`const A = { labelKey: 'trip.count' };`, 'm.ts').unresolved).toHaveLength(1);
    expect(scanSource(`const A = { labelKey: 'trip.count' };`, 'm.ts', 'rider').uses).toHaveLength(1);
    // A dotted value that is not a translation key gets a hint, not a bare "missing".
    expect(checkUses(scanSource(`const A = [{ key: 'foto.png' }];`, 'm.ts', 'rider').uses, res)).toEqual([
      'm.ts:1: rider:foto.png is missing in es, en, pt (read from a *Key or dotted key: property; if it is not a translation key, rename the property)',
    ]);
  });

  it('flags a missing key, a plural without its forms, placeholders that differ and values not passed', () => {
    const uses = scanSource(
      `function C() {
        const { t } = useTranslation('rider');
        const { t: tc } = useTranslation('common');
        return [t('trip.count', { count: 2 }), t('trip.count'), t('a'), tc('hi', { name: 'Ana' }), tc('hi'), tc('ok', { ...rest })];
      }`,
      'x.tsx',
    ).uses;
    expect(checkUses(uses, res)).toEqual([
      'x.tsx:4: rider:trip.count is missing in es, en, pt',
      'x.tsx:4: rider:a is missing in pt',
      'x.tsx:4: common:hi takes {{name}} in es and {{nome}} in pt',
      'x.tsx:4: common:hi takes {{name}} in es and {{nome}} in pt',
      'x.tsx:4: common:hi needs {{name}}, which the call does not pass',
    ]);
  });

  it('wants each plural form of the language, or the bare key', () => {
    // i18next picks _many in es and pt for a million and does not fall back to _other.
    const forms = (lng: string, many: boolean) => ({
      rider: { n_one: `1 ${lng}`, ...(many ? { n_many: `{{count}} ${lng}` } : {}), n_other: `{{count}} ${lng}`, bare: '{{count}}', bare_one: '1' },
    });
    const uses = scanSource(
      `function C() { const { t } = useTranslation('rider'); return [t('n', { count }), t('bare', { count })]; }`,
      'x.tsx',
    ).uses;
    const without: Resources = { es: forms('es', false), en: forms('en', false), pt: forms('pt', false) };
    expect(checkUses(uses, without)).toEqual(['x.tsx:1: rider:n is missing in es (_many), pt (_many)']);
    const withMany: Resources = { es: forms('es', true), en: forms('en', false), pt: forms('pt', true) };
    expect(checkUses(uses, withMany)).toEqual([]);
  });

  it('flags a value the text never shows, but not the options i18next reads itself', () => {
    const same: Resources = Object.fromEntries(LANGUAGES.map((lng) => [lng, { common: { ok: 'OK', hi: 'Hola, {{name}}' } }]));
    const uses = scanSource(
      `function C() {
        const { t } = useTranslation('common');
        return [t('ok', { amount: 5, defaultValue: 'OK {{amount}}' }), t('hi', { name: 'Ana', count: 1, context: 'x', defaultValue: 'Hola' })];
      }`,
      'x.tsx',
    ).uses;
    expect(checkUses(uses, same)).toEqual(['x.tsx:3: common:ok passes {{amount}}, which its text never shows']);
  });

  it('flags a defaultValue written as a template', () => {
    const scan = scanSource("function C() { const { t } = useTranslation('rider'); return t('a', { defaultValue: `${n} viajes` }); }", 'x.tsx');
    expect(scan.templates).toEqual(['x.tsx:1: defaultValue is a ${} template']);
  });
});
