// ============================================================
// TG-81: the currency has one name people see, "TriciCoin" (Eduardo,
// 2026-12-08). QA found four: "TriciCoin" on the tab, "Créditos de viaje" on
// the screen, "TC" on the balance and "TRC" on the price.
//
// This guard reads every text of the rider, driver, web and shared namespaces
// in es/en/pt and fails on "TC", "TRC" or "créditos de viaje" (and its
// translations). Identifiers in code and data (`tricicoin`, `trc`, `*_trc`)
// are not text and stay as they are.
//
// The legal texts keep their wording on purpose: they define TriciCoin as a
// prepaid trip credit, not money (terms, privacy, the "what is TriciCoin"
// answer). Since TG-120 the guard also reads the admin panel.
// ============================================================
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { TRICICOIN_NAME, formatTRC, formatTriciCoin, formatTriciCoinName } from '../currency';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../i18n/src/locales');
const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

/**
 * Code that draws text for riders and drivers. Cross-review (R1-02, R1-03) found
 * "+10,000 TC" and "12,345 TRC" written in code, where the locale guard below
 * does not look.
 */
const CODE_DIRS = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'apps/web/src', 'packages/ui/src'];

/**
 * TriciCoin said to be worth a dollar. 1 TriciCoin = 1 CUP (migration 00379); the web wallet's Wallet v2
 * notice said "1 TriciCoin ≡ 1 USD" over a card in TriciCoin at 1 CUP each (cross-review R1-01).
 */
const TRICICOIN_IS_USD = /TriciCoin\s*[≡=]\s*1?\s*(?:USD|US\$|\$)|1\s*(?:USD|US\$|\$)\s*[≡=]\s*1?\s*TriciCoin/i;

interface CodeText { text: string; line: number }

/** The one code each of these fields holds. `abbr: 'TC'` is the short name of the triciclo in the vehicle list of the web. */
const DATA_CODES: Record<string, string> = { currency: 'TRC', abbr: 'TC' };

/** `currency`, `'currency'` and `['currency']` are the same name. */
function nameOf(name: ts.PropertyName | ts.JsxAttributeName): string {
  const said = ts.isComputedPropertyName(name) ? name.expression : name;
  return ts.isStringLiteralLike(said) ? said.text : said.getText();
}

/**
 * A quoted value that is data and not a text: a comparison, a type, `currency: 'TRC'`, `<Row currency="TRC" />`,
 * the key of an object, written in any way. A longer text in one of those fields ("Saldo 500 TRC") is a text.
 */
function isData(literal: ts.StringLiteralLike): boolean {
  let node: ts.Node = literal;
  // 'TRC' as const, ('TRC'), usd ? 'USD' : 'TRC'
  while (ts.isAsExpression(node.parent) || ts.isSatisfiesExpression(node.parent) || ts.isParenthesizedExpression(node.parent)
    || (ts.isConditionalExpression(node.parent) && node.parent.condition !== node)) node = node.parent;
  const parent = node.parent;
  const isDataName = (name: ts.PropertyName | ts.JsxAttributeName) => DATA_CODES[nameOf(name)] === literal.text;
  // <Row currency={'TRC'} />
  if (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent)) return isDataName(parent.parent.name);
  // labels['TRC'], { ['TRC']: … }: the name of a field.
  if (ts.isComputedPropertyName(parent) || (ts.isElementAccessExpression(parent) && parent.argumentExpression === node)) return true;
  if (ts.isLiteralTypeNode(parent) || ts.isCaseClause(parent) || ts.isImportDeclaration(parent)) return true;
  if (ts.isBinaryExpression(parent)) {
    return [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(parent.operatorToken.kind);
  }
  if (ts.isPropertyAssignment(parent)) return parent.name === node || isDataName(parent.name);
  if (ts.isJsxAttribute(parent)) return isDataName(parent.name);
  return false;
}

/**
 * The texts of a file: each quoted one, each template and what a JSX element says, over as many lines as it
 * takes, with a 0 in the place of each expression. Names of variables and fields are not texts.
 */
function textsOf(code: string, path = 'x.tsx'): CodeText[] {
  // By its extension: in a .ts file, <T> is not an element.
  const file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
  const out: CodeText[] = [];
  const add = (node: ts.Node, text: string) =>
    out.push({ text: text.replace(/\s+/g, ' ').trim(), line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
  const visit = (node: ts.Node): void => {
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && !isData(node)) add(node, node.text);
    if (ts.isTemplateExpression(node)) add(node, node.head.text + node.templateSpans.map((span) => `0${span.literal.text}`).join(''));
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) {
      const said = node.children.map((child) => (ts.isJsxText(child) ? child.text : ts.isJsxExpression(child) ? '0' : ' ')).join('');
      if (/\p{L}/u.test(said)) add(node, said);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

/** What a rule finds in the texts of these folders, as "file:line: text". */
function offendersIn(dirs: string[], breaks: (text: string) => boolean, only: RegExp): string[] {
  const offenders: string[] = [];
  for (const dir of dirs) {
    const files: string[] = [];
    codeFiles(join(REPO, dir), files);
    for (const file of files) {
      if (LEGAL_CODE.test(file)) continue;
      const code = readFileSync(file, 'utf8');
      if (!only.test(code)) continue;
      for (const { text, line } of textsOf(code, file)) if (breaks(text)) offenders.push(`${relative(REPO, file)}:${line}: ${text}`);
    }
  }
  return offenders;
}

/** The code without its comments, which talk about the old units on purpose. */
function withoutComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\w])\/\/[^\n]*/gm, '$1');
}

function codeFiles(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === 'node_modules' || name === '__tests__') continue;
    if (statSync(path).isDirectory()) codeFiles(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.d.ts')) out.push(path);
  }
}
// TG-120: the admin panel says TriciCoin too (the apps' name; Eduardo has not
// decided otherwise).
const NAMESPACES = ['rider', 'common', 'web', 'driver', 'admin'];

/** The panel's code, where most texts are still `defaultValue`s with no JSON entry. */
const ADMIN_CODE_DIRS = ['apps/admin/src'];

/** The legal page against money laundering: it defines TriciCoin as a prepaid trip credit, like the terms. */
const LEGAL_CODE = /apps[\\/]web[\\/]src[\\/]app[\\/]aml[\\/]page\.tsx$/;

const LANGUAGES = ['es', 'en', 'pt'];

/** Texts that keep "créditos" on purpose: the legal definition of TriciCoin. */
const LEGAL_KEYS = [/^web:terms\./, /^web:privacy\./, /^web:help\.q4_answer$/, /^web:map\.credits$/];

/** Also stuck to its amount, on either side: "500TC", "TRC500". */
const OLD_UNITS = /(?<![\p{L}_])(?:TRC|TC)(?![\p{L}_])/u;
const OLD_WORDS = /cr[eé]ditos? de viaje|cr[eé]ditos? de viagem|\btrip credits?\b/i;

/** TG-120 (R1-03): the name has no plural, "TriciCoin" for one or many. The web said "gana TriciCoins". */
const PLURAL_NAME = /(?<![\p{L}_])TriciCoins(?![\p{L}_])/iu;

/**
 * TG-470: the wallet called "Créditos" («Finanzas / Créditos», «Recarga de créditos», "Credit recharge").
 * In es and pt the plural noun is enough: the accounting entry is "Crédito", and a verb is "acredita" or
 * "credita". English spells the noun like the verb ("what each top-up credits"), so there only a title
 * ("Credits", also "Finance / credits") and the two compounds count.
 */
const WALLET_AS_CREDITS: Record<string, RegExp> = {
  es: /\bcr[eé]ditos\b/i,
  en: /\bCredits\b|(?:^|\/)\s*credits\s*(?:$|\/)|\b[Cc]redit (?:[Rr]edemption|[Rr]echarge)s?\b/,
  pt: /\bcr[eé]ditos\b/i,
};

/** `wallet.creditos`, `admin:wallet.creditos`: the key of a text, which nobody reads. */
const I18N_KEY = /^[\w-]+(?:[.:][\w-]+)+$/;

/** The text as it is read: `{{creditos}}` and `{{tc}}` are variables, not names. */
const visibleText = (text: string) => text.replace(/\{\{[^}]*\}\}/g, '');

const creditsIn = (lang: string, text: string) => WALLET_AS_CREDITS[lang]!.test(visibleText(text));

/** The panel's texts are in Spanish, and some old ones in English. */
const callsWalletCredits = (text: string) => !I18N_KEY.test(text) && (creditsIn('es', text) || creditsIn('en', text));

function usesAnotherName(text: string): boolean {
  const visible = visibleText(text);
  return OLD_UNITS.test(visible) || OLD_WORDS.test(visible) || PLURAL_NAME.test(visible);
}

function flatten(value: unknown, prefix: string, out: Map<string, string>): void {
  if (typeof value === 'string') {
    out.set(prefix, value);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  }
}

describe('TG-81: one name for the currency', () => {
  it('the formatters spell it out', () => {
    expect(TRICICOIN_NAME).toBe('TriciCoin');
    expect(formatTRC(1250)).toMatch(/^1\D?250 TriciCoin$/);
    expect(formatTriciCoin(1250)).toMatch(/^1\D?250 TriciCoin$/);
    expect(formatTriciCoinName(1250)).toMatch(/^1\D?250 TriciCoin$/);
  });

  for (const lang of LANGUAGES) {
    it(`no other name in the ${lang} texts`, () => {
      const offenders: string[] = [];
      for (const ns of NAMESPACES) {
        const texts = new Map<string, string>();
        flatten(JSON.parse(readFileSync(join(LOCALES_DIR, lang, `${ns}.json`), 'utf8')), '', texts);
        for (const [key, text] of texts) {
          const id = `${ns}:${key}`;
          if (LEGAL_KEYS.some((re) => re.test(id))) continue;
          if (usesAnotherName(text) || creditsIn(lang, text)) offenders.push(`${id}: ${text}`);
        }
      }
      expect(offenders).toEqual([]);
    });
  }

  // The driver's balance has the same name (Eduardo, 2026-12-08), not "Crédito".
  for (const lang of LANGUAGES) {
    it(`the driver's tab and wallet header say TriciCoin in ${lang}`, () => {
      const driver = JSON.parse(readFileSync(join(LOCALES_DIR, lang, 'driver.json'), 'utf8'));
      expect(driver.common.wallet_tab).toBe('TriciCoin');
      expect(driver.wallet.balance_title).toBe('TriciCoin');
      expect(driver.wallet).not.toHaveProperty('title');
    });
  }

  // Amounts too: "+10,000 TC" and "12,345 TRC" were written in code, where the locale guard does not look.
  it('no text in the code of the apps, the web or the panel uses another name', () => {
    expect(offendersIn([...CODE_DIRS, ...ADMIN_CODE_DIRS], usesAnotherName, /TR?C(?![A-Za-z_])|TriciCoins|cr[eé]dito|credit/i)).toEqual([]);
  }, 60_000);

  it('the code guard reads texts, on one line or several, and not identifiers', () => {
    const breaks = (code: string) => textsOf(code).some(({ text }) => usesAnotherName(text));
    for (const code of [
      "const x = { defaultValue: 'Ajustar saldo TC' };", '<Stat unit={stats ? "TRC" : undefined} />', 'const x = `${n} TRC`;',
      "const x = { defaultValue: 'Créditos de viaje' };", '<p className="text-sm">1 TRC = 1 CUP</p>', '<p>{amount} TRC</p>', '<p>{amount}TC</p>', 'const x = `${n}TRC`;', '<p>500TC</p>',
      '<p>\n  {amount} TRC\n</p>', '<p>Saldo TC {amount}</p>', '<p>\n  Saldo (TC)\n</p>', '<p>{amount} TriciCoins</p>',
      '<p>\n  Gana TriciCoins\n</p>', "const x = { defaultValue: 'Necesitas {{req}} TRC.' };", "<p>+{n.toLocaleString('es-CU')} TC</p>", "t('help.q4_question', { defaultValue: '¿Qué son los TriciCoins?' })", '<>Gana {n} TriciCoins hoy</>',
      '<p>{amount}TriciCoins</p>', '<p>500TriciCoins</p>', 'const x = `${n}TriciCoins`;', '<p>TRC{amount}</p>', '<p>TC500</p>',
      "const x = { currency: 'Saldo 500 TRC' };", '<Row currency="500 TRC" />', "const x = { abbr: '500 TC' };", "const x = { currency: ('Saldo TC' as string) };",
    ]) expect(breaks(code), code).toBe(true);
    for (const code of [
      "const x = { 'currency': 'TRC' };", "const x = { currency: 'TRC' as const };", "const x = { ['currency']: 'TRC' };", "const labels = { ['TRC']: 'TriciCoin' };", "const name = labels['TRC'];", "const x = { currency: ('TRC') };", "const x = { currency: 'TRC' satisfies Unit };", "const x = { currency: isUsd ? 'USD' : 'TRC' };",
      "if (accountType === 'tricicoin') go();", 'const x = r.fare_trc;', "t('receipts.col_tc')", "const x = { abbr: 'TCX' };",
      '<p>{amount} TriciCoin</p>', '<p>{row.fare_trc} {row.tricicoins}</p>', "t('x.y', { tc: n })", 'const tricicoins = 3;',
      "const payload = { currency: 'TRC' };", "<Row currency={'TRC'} />", "const NAMES = { 'TRC': 'TriciCoin', 'CUP': 'Pesos' };", "const x = { slug: 'triciclo_basico', abbr: 'TC' };", "if (row.currency === 'TRC') go();", "type Unit = 'TRC' | 'CUP';", "// 100 TRC\nconst x = 'CUP';",
    ]) expect(breaks(code), code).toBe(false);
    // Cross-review c7, R1-04: read as .tsx, the type of this function opened an element, and its comment was a text.
    expect(textsOf('const f = <T>(x: T) => x; // 450 TC\nconst y = 1;', 'x.ts')).toEqual([]);
    expect(textsOf("const f = <T>(x: T) => x; const y = '450 TC';", 'x.ts').map(({ text }) => text)).toEqual(['450 TC']);
  });

  // TG-120: the browser tab of /wallet said "Mis créditos de viaje".
  it('no web page title uses another name', () => {
    const offenders: string[] = [];
    const files: string[] = [];
    codeFiles(join(REPO, 'apps/web/src/app'), files);
    for (const file of files) {
      withoutComments(readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
        const title = /(?:privatePageMetadata|pageMetadata)\(\s*(['"`])((?:(?!\1).)*)\1/.exec(line);
        if (title && usesAnotherName(title[2] ?? '')) offenders.push(`${relative(REPO, file)}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('the credits guard sees the wallet and not the accounting word (TG-470)', () => {
    for (const [lang, text] of [
      ['es', 'Finanzas / Créditos'], ['es', 'Canje de créditos'], ['en', 'Finance / Credits'],
      ['en', 'Credit recharge'], ['en', 'Credit Recharge'], ['en', 'Credit Redemption'], ['en', 'Finance / credits'], ['en', 'credits'], ['en', 'credits / finance'], ['pt', 'Resgate de créditos'], ['pt', 'a seção de Créditos / Finanças'],
    ] as const) {
      expect(creditsIn(lang, text), text).toBe(true);
    }
    for (const [lang, text] of [
      ['es', 'Crédito'], ['es', 'Crédito promocional'], ['es', 'Crédito en la app'], ['es', 'lo que acredita cada recarga'], ['es', 'Saldo: {{creditos}} TriciCoin'],
      ['en', 'Credit'], ['en', 'Promotional credit'], ['en', 'In-app credit'], ['en', 'what each top-up credits change'],
      ['en', 'Balance credited'], ['pt', 'Crédito'], ['pt', 'Crédito no app'], ['pt', 'NÃO credita saldo na carteira'],
    ] as const) {
      expect(creditsIn(lang, text), text).toBe(false);
    }
  });

  it('no text in the code of the panel calls the wallet "Créditos" (TG-470)', () => {
    expect(offendersIn(ADMIN_CODE_DIRS, callsWalletCredits, /cr[eé]dito|credit/i)).toEqual([]);
    const breaks = (code: string) => textsOf(code).some(({ text }) => callsWalletCredits(text));
    for (const code of ['<p>Finance / Credits</p>', '<p>\n  Finanzas / Créditos\n</p>', "const x = { defaultValue: 'Credit recharge' };"]) expect(breaks(code), code).toBe(true);
    for (const code of [
      'const creditos = 5;', "t('x.y', { creditos: n })", '<p>Crédito promocional</p>', "t('wallet.creditos')", "t('admin:wallet.creditos')",
      "t('x.y', { defaultValue: 'Saldo: {{creditos}} TriciCoin', creditos: n })",
    ]) expect(breaks(code), code).toBe(false);
  }, 60_000);

  it('no text or default text says a TriciCoin is a dollar', () => {
    const offenders: string[] = [];
    for (const lang of LANGUAGES) {
      for (const ns of NAMESPACES) {
        const texts = new Map<string, string>();
        flatten(JSON.parse(readFileSync(join(LOCALES_DIR, lang, `${ns}.json`), 'utf8')), '', texts);
        for (const [key, text] of texts) if (TRICICOIN_IS_USD.test(text)) offenders.push(`${lang}/${ns}:${key}: ${text}`);
      }
    }
    for (const dir of CODE_DIRS) {
      const files: string[] = [];
      codeFiles(join(REPO, dir), files);
      for (const file of files) {
        withoutComments(readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
          if (TRICICOIN_IS_USD.test(line)) offenders.push(`${relative(REPO, file)}:${i + 1}: ${line.trim()}`);
        });
      }
    }
    expect(offenders).toEqual([]);
  }, 60_000);

  it('the dollar guard sees the old notice and not the true equivalences', () => {
    for (const text of ['Tu saldo ahora se muestra en USD (1 TriciCoin ≡ 1 USD).', '1 TriciCoin = 1 USD', '1 USD = 1 TriciCoin', '1 TriciCoin = $1']) {
      expect(TRICICOIN_IS_USD.test(text)).toBe(true);
    }
    for (const text of ['1 TriciCoin = 1 CUP', '1 CUP = 1 TriciCoin', 'Tasa: 1 USD = {{rate}} CUP', '≈ $83.00 USD', 'cuánto vale en USD']) {
      expect(TRICICOIN_IS_USD.test(text)).toBe(false);
    }
  });

  it('the guard still sees the old names', () => {
    for (const text of ['500 TRC', 'Saldo: 4,150 TC', '(= {{tc}} TC)', 'Créditos de viaje', 'Trip credits', 'Créditos de viagem', 'Invita amigos y gana TriciCoins', 'What are TriciCoins?']) {
      expect(usesAnotherName(text)).toBe(true);
    }
    for (const text of ['500 TriciCoin', '(= {{tc}} TriciCoin)', 'Crédito de comisión', 'Crédito promocional', 'gana TriciCoin', '{{tricicoins}}']) {
      expect(usesAnotherName(text)).toBe(false);
    }
  });
});
