// ============================================================
// Text a person reads, written in the code outside t() (follow-up of TG-92).
//
// TG-92 put every key the apps call with t() in es, en and pt. Text written
// straight into a screen never reaches i18next, so in English and Portuguese
// it still showed in Spanish: the card payment screen, the passenger's search
// state, the web's ride detail. Each app has a short test that scans its
// sources with this module (apps/<app>/src/__tests__/untranslatedText.test.ts);
// the scanner's own tests are in src/__tests__/untranslatedText.test.ts.
//
// The scanner reads the sources with the TypeScript compiler and reports,
// outside a translate call:
//   - jsx: JSX text with a letter in it;
//   - prop: a string or template given to a prop a person reads (placeholder,
//     title, label, accessibilityLabel, aria-label, alt…), also through ?:, ??
//     and ||; or to an object property a screen or the system shows as it is
//     (title, headerTitle, dialogTitle of the share sheet, a notification's
//     body), unless it is a list of style classes;
//   - call: a string given to Alert.alert, Toast.show, alert, confirm or
//     prompt, including the text of Alert's buttons and Toast's text1/text2;
//   - string: any other string or template with a letter only Spanish uses
//     (¿ ¡ ñ or an accented vowel), or with two words or more where one is a
//     common Spanish word (de, la, tu, para, con…).
// Not reported: the key of a translate call (t, a t bound by useTranslation, a
// t received as a parameter, i18n.t, i18next.t), a defaultValue and the
// defaults kept next to a key (defaultQ), logs and analytics, errors thrown,
// comparisons, switch cases, object keys, imports and types, props that are
// not text (className, style, testID…) and Next.js page metadata (`metadata`,
// generateMetadata), which the server renders in Spanish for search engines. A
// Spanish value passed to t is reported: it is shown as it is in every language.
//
// Some Spanish has to stay Spanish (a sentinel the server reads, a note the
// Cuban driver reads, a search keyword, a language's own name). Each app lists
// those texts with their reason; checkUntranslated fails on a finding that is
// not listed, and on a listed text that no longer matches anything.
// ============================================================

import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { sourceFiles } from './i18nKeys';

export type FindingKind = 'jsx' | 'prop' | 'call' | 'string';

export interface Finding {
  /** Path from the scanned root, with forward slashes. */
  file: string;
  line: number;
  kind: FindingKind;
  /** The text, whitespace collapsed; a template's values are `${}`. */
  text: string;
}

export interface Allowed {
  /** The text as a finding shows it. */
  text: string;
  /** Why this text stays as it is. */
  reason: string;
  /** Only in this file (path from the scanned root); every file when absent. */
  file?: string;
}

/** Props whose value a person reads or hears. */
const VISIBLE_PROPS = new Set([
  'placeholder',
  'title',
  'subtitle',
  'label',
  'message',
  'description',
  'hint',
  'caption',
  'heading',
  'text',
  'alt',
  'accessibilityLabel',
  'accessibilityHint',
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'confirmText',
  'cancelText',
  'confirmLabel',
  'cancelLabel',
  'buttonText',
  'emptyText',
  'emptyTitle',
  'emptyMessage',
  'helperText',
  'errorText',
]);

/**
 * Object properties a screen or the system shows as they are: the title of a
 * screen (Stack.Screen options), of the share sheet (Share.share,
 * Sharing.shareAsync) and of a notification.
 */
const VISIBLE_OBJECT_PROPS = new Set(['title', 'headerTitle', 'headerBackTitle', 'tabBarLabel', 'dialogTitle', 'subject', 'body']);
/** A list of style classes (`text-base font-normal`), which a variant map keys by title or body. */
const CLASS_LIST = /^[a-z0-9]+(?:[-:/][\w.[\]/-]+)+(?:\s+[a-z0-9]+(?:[-:/][\w.[\]/-]+)+)*$/;

/** Props that never hold text a person reads. */
const NOT_TEXT_PROPS = new Set([
  'className',
  'contentContainerClassName',
  'style',
  'testID',
  'data-testid',
  'nativeID',
  'id',
  'key',
  'name',
  'type',
  'href',
  'src',
  'd',
  'fill',
  'stroke',
  'variant',
  'size',
  'icon',
  'role',
  'mode',
  'keyboardType',
  'autoComplete',
  'autoCapitalize',
  'textContentType',
  'inputMode',
  'enterKeyHint',
  'returnKeyType',
  'resizeMode',
  'accessibilityRole',
  'pointerEvents',
  'target',
  'rel',
  'lang',
  'dir',
  'htmlFor',
]);

/** Calls whose strings never reach a person. */
const SILENT_CALLEE = /^(console|logger|log|Sentry|sentry|posthog|analytics)\b|(^|\.)(trackEvent|captureException|captureMessage|addBreadcrumb|require|warn|error|info|debug|log)$/;
/** Methods whose string argument is compared or searched for, not shown. */
const MATCHING_METHOD = /\.(includes|startsWith|endsWith|indexOf|lastIndexOf|test|match|matchAll|replace|replaceAll|split|search|localeCompare|eq|neq|ilike|like|from|rpc|select|order|in|is|contains|filter|getItem|setItem|removeItem|get|has|delete)$/;
/** Calls that show their strings to a person. */
const SHOWING_CALLEE = /(^|\.)(Alert\.alert|Alert\.prompt|Toast\.show|alert|confirm|prompt)$/;
/** Object properties of those calls that hold text. */
const SHOWING_PROPERTY = new Set(['text', 'text1', 'text2', 'title', 'message']);

const SPANISH_LETTER = /[¿¡ñÑáéíóúÁÉÍÓÚ]/;
const SPANISH_WORD =
  /(^|[^\p{L}])(de|del|la|las|el|los|un|una|tu|tus|su|sus|para|por|con|sin|que|se|es|al|lo|le|mi|ya|muy|hay|está|estás|puedes|aquí|hoy|ahora|aún|todavía)(?=$|[^\p{L}])/iu;
const LETTER = /\p{L}/u;

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The text of a string-like node, with a template's values as `${}`. */
function textOf(node: ts.StringLiteralLike | ts.TemplateExpression): string {
  if (ts.isTemplateExpression(node)) {
    return node.head.text + node.templateSpans.map((span) => '${}' + span.literal.text).join('');
  }
  return node.text;
}

function looksSpanish(text: string): boolean {
  if (SPANISH_LETTER.test(text)) return true;
  const words = text.split(/\s+/).filter((word) => LETTER.test(word));
  return words.length >= 2 && SPANISH_WORD.test(text);
}

const isFunctionLike = (node: ts.Node): node is ts.SignatureDeclaration =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node) ||
  ts.isMethodDeclaration(node);

/** The names a file translates with: t, what useTranslation binds ({ t: tc }), and t-like parameters. */
function translatorNames(sf: ts.SourceFile): Set<string> {
  const names = new Set(['t']);
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      /(^|\.)useTranslation$/.test(node.initializer.expression.getText(sf)) &&
      ts.isObjectBindingPattern(node.name)
    ) {
      for (const element of node.name.elements) {
        const prop = element.propertyName && ts.isIdentifier(element.propertyName) ? element.propertyName.text : null;
        if ((prop ?? (ts.isIdentifier(element.name) ? element.name.text : '')) === 't' && ts.isIdentifier(element.name)) {
          names.add(element.name.text);
        }
      }
    }
    if (isFunctionLike(node)) {
      for (const param of node.parameters) {
        if (!ts.isIdentifier(param.name) || !/^t[a-zA-Z]{0,8}$/.test(param.name.text) || !param.type) continue;
        const type = param.type.getText(sf);
        if (ts.isFunctionTypeNode(param.type) || /^(TFunction|Translate\w*)\b/.test(type)) names.add(param.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return names;
}

const isStringLike = (node: ts.Node): node is ts.StringLiteralLike | ts.TemplateExpression =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node);

/**
 * The expression a value stands in for, through (), casts, ?:, ?? and ||, and the
 * string it is joined into with + ({'Origen' + name} shows 'Origen' where the
 * whole expression goes).
 */
function valueHolder(node: ts.Node): ts.Node {
  let current = node;
  for (;;) {
    const parent = current.parent;
    if (!parent) return current;
    if (
      ts.isParenthesizedExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isSatisfiesExpression(parent) ||
      ts.isNonNullExpression(parent) ||
      (ts.isConditionalExpression(parent) && parent.condition !== current) ||
      (ts.isBinaryExpression(parent) &&
        (parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
          parent.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
        parent.right === current) ||
      (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken)
    ) {
      current = parent;
      continue;
    }
    return current;
  }
}

export function scanUntranslated(source: string, file: string): Finding[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const translators = translatorNames(sf);
  const findings: Finding[] = [];
  const report = (node: ts.Node, kind: FindingKind, text: string) => {
    findings.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, kind, text: collapse(text) });
  };

  const isTranslateCall = (call: ts.CallExpression): boolean => {
    const callee = call.expression;
    if (ts.isIdentifier(callee)) return translators.has(callee.text);
    return ts.isPropertyAccessExpression(callee) && callee.name.text === 't';
  };

  /** Whether the node sits where its text never reaches a person, or already goes through t(). */
  const isSilenced = (node: ts.Node): boolean => {
    for (let child = node, parent = node.parent; parent; child = parent, parent = parent.parent) {
      if (ts.isCallExpression(parent) && child !== parent.expression) {
        if (isTranslateCall(parent)) {
          // The key. A value passed to t is shown as it is: 'ahora' in
          // "Visto hace {{time}}" read "Seen ahora ago" (TG-92).
          if (child === parent.arguments[0]) return true;
        } else {
          const callee = parent.expression.getText(sf);
          if (SILENT_CALLEE.test(callee) || MATCHING_METHOD.test(callee)) return true;
        }
      }
      if (ts.isPropertyAssignment(parent)) {
        if (parent.name === child) return true;
        const name = ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name) ? parent.name.text : '';
        // defaultValue, and the defaults kept next to a key (defaultQ beside qKey).
        if (/^default/.test(name)) return true;
      }
      if (ts.isNewExpression(parent) && /Error$/.test(parent.expression.getText(sf))) return true;
      if (ts.isThrowStatement(parent) || ts.isCaseClause(parent) || ts.isElementAccessExpression(parent)) return true;
      if (
        ts.isBinaryExpression(parent) &&
        [
          ts.SyntaxKind.EqualsEqualsEqualsToken,
          ts.SyntaxKind.ExclamationEqualsEqualsToken,
          ts.SyntaxKind.EqualsEqualsToken,
          ts.SyntaxKind.ExclamationEqualsToken,
        ].includes(parent.operatorToken.kind)
      ) {
        return true;
      }
      if (
        ts.isImportDeclaration(parent) ||
        ts.isExportDeclaration(parent) ||
        ts.isTypeNode(parent) ||
        ts.isLiteralTypeNode(parent) ||
        ts.isExternalModuleReference(parent)
      ) {
        return true;
      }
      if (ts.isJsxAttribute(parent) && NOT_TEXT_PROPS.has(parent.name.getText(sf))) return true;
      // Next.js page metadata: rendered on the server, in Spanish, for search engines.
      if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name) && parent.name.text === 'metadata') return true;
      if (ts.isFunctionDeclaration(parent) && parent.name?.text === 'generateMetadata') return true;
    }
    return false;
  };

  /** The JSX attribute a value is given to, if any. */
  const attributeOf = (node: ts.Node): string | null => {
    let holder = valueHolder(node);
    if (holder.parent && ts.isJsxExpression(holder.parent)) holder = holder.parent;
    return holder.parent && ts.isJsxAttribute(holder.parent) ? holder.parent.name.getText(sf) : null;
  };

  /** Whether the value is an argument of Alert.alert, Toast.show and the like, or a text property of one. */
  const isShown = (node: ts.Node): boolean => {
    let holder = valueHolder(node);
    if (holder.parent && ts.isPropertyAssignment(holder.parent) && holder.parent.initializer === holder) {
      const name = ts.isIdentifier(holder.parent.name) || ts.isStringLiteral(holder.parent.name) ? holder.parent.name.text : '';
      if (!SHOWING_PROPERTY.has(name)) return false;
      holder = holder.parent.parent; // the object literal
      for (let up = holder.parent; up && ts.isArrayLiteralExpression(up); up = up.parent) holder = up;
    }
    const call = holder.parent;
    return !!call && ts.isCallExpression(call) && call.expression !== holder && SHOWING_CALLEE.test(call.expression.getText(sf));
  };

  /** Whether the value is shown as a child of a JSX element ({x ? 'a' : 'b'}, {x && 'a'}). */
  const isJsxChild = (node: ts.Node): boolean => {
    let holder = valueHolder(node);
    while (
      holder.parent &&
      ts.isBinaryExpression(holder.parent) &&
      holder.parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      holder.parent.right === holder
    ) {
      holder = valueHolder(holder.parent);
    }
    const parent = holder.parent;
    if (!parent || !ts.isJsxExpression(parent) || !parent.parent) return false;
    if (ts.isJsxFragment(parent.parent)) return true;
    // The CSS of a <style> and the code of a <script> are not read by anyone.
    return ts.isJsxElement(parent.parent) && !/^(style|script)$/.test(parent.parent.openingElement.tagName.getText(sf));
  };

  /** The name of the object property a value is given to, if any. */
  const propertyOf = (node: ts.Node): string | null => {
    const holder = valueHolder(node);
    const parent = holder.parent;
    if (!parent || !ts.isPropertyAssignment(parent) || parent.initializer !== holder) return null;
    return ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name) ? parent.name.text : null;
  };

  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      const text = collapse(node.text);
      if (LETTER.test(text) && !isSilenced(node)) report(node, 'jsx', text);
    } else if (isStringLike(node) && !isSilenced(node)) {
      const text = textOf(node);
      const attribute = attributeOf(node);
      const property = propertyOf(node);
      if (attribute && VISIBLE_PROPS.has(attribute)) {
        if (LETTER.test(text)) report(node, 'prop', text);
      } else if (property && VISIBLE_OBJECT_PROPS.has(property)) {
        if (LETTER.test(text) && !CLASS_LIST.test(text)) report(node, 'prop', text);
      } else if (isShown(node)) {
        if (LETTER.test(text)) report(node, 'call', text);
      } else if (isJsxChild(node)) {
        if (LETTER.test(text)) report(node, 'jsx', text);
      } else if (looksSpanish(text)) {
        report(node, 'string', text);
      }
      if (ts.isTemplateExpression(node)) {
        // The values of a template are expressions of their own.
        for (const span of node.templateSpans) visit(span.expression);
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

/** Every finding under `dirs` of `root`, with paths from `root`. */
export function scanUntranslatedApp(root: string, dirs: string[]): Finding[] {
  return dirs.flatMap((dir) =>
    sourceFiles(join(root, dir)).flatMap((path) =>
      scanUntranslated(readFileSync(path, 'utf8'), relative(root, path).replace(/\\/g, '/')),
    ),
  );
}

export interface IgnoredFile {
  /** Path from the scanned root. */
  file: string;
  /** Why nothing in it is checked (a screen only developers open, a team-only page…). */
  reason: string;
}

/**
 * The findings that are not allowed, as `file:line kind "text"`, the allowed
 * texts that match nothing and the ignored files with nothing to ignore (a
 * stale entry hides the next text written the same way).
 */
export function checkUntranslated(findings: Finding[], allowed: Allowed[], ignoredFiles: IgnoredFile[] = []): string[] {
  const used = new Set<Allowed | IgnoredFile>();
  const problems: string[] = [];
  for (const finding of findings) {
    const ignored = ignoredFiles.find((entry) => entry.file === finding.file);
    if (ignored) {
      used.add(ignored);
      continue;
    }
    const entry = allowed.find((a) => a.text === finding.text && (!a.file || a.file === finding.file));
    if (entry) used.add(entry);
    else problems.push(`${finding.file}:${finding.line} ${finding.kind} "${finding.text}"`);
  }
  for (const entry of allowed) {
    if (!used.has(entry)) problems.push(`allowed but not found: "${entry.text}"${entry.file ? ` in ${entry.file}` : ''}`);
  }
  for (const entry of ignoredFiles) {
    if (!used.has(entry)) problems.push(`ignored but has nothing to ignore: ${entry.file}`);
  }
  return problems;
}
