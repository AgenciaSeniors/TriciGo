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

/** A number, `}` or `)` followed by the old unit: "100 TRC", "{amount} TC", "{{bal}} TRC". */
const OLD_UNIT_AFTER_AMOUNT = /[\d})] ?(?:TC|TRC)\b(?![\w-])/;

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

/**
 * A quoted text or a JSX text that names the old unit: "TRC", 'Ajustar saldo TC', `${n} TRC`,
 * <p>1 TRC</p>. A JSX text also starts or ends at an expression: <p>{amount} TRC</p>.
 */
const OLD_UNIT_IN_TEXT = /(['"`])(?:(?!\1).)*\b(?:TC|TRC)\b(?:(?!\1).)*\1|[>}][^<>{}]*\b(?:TC|TRC)\b[^<>{}]*[<{]/;
const LANGUAGES = ['es', 'en', 'pt'];

/** The panel's rule, on one line of code without comments. */
function namesOldUnitInPanel(line: string): boolean {
  return OLD_UNIT_IN_TEXT.test(line) || OLD_UNIT_AFTER_AMOUNT.test(line) || OLD_WORDS.test(line) || PLURAL_IN_TEXT.test(line)
    || WALLET_AS_CREDITS.es!.test(line);
}

/**
 * A quoted text or JSX text with the plural name: defaultValue: '¿Qué son los TriciCoins?',
 * <p>{amount} TriciCoins</p>, or an amount and the plural at the end of the line.
 */
const PLURAL_IN_TEXT = /(['"`])(?:(?!\1).)*\bTriciCoins\b(?:(?!\1).)*\1|[>}][^<>{}]*\bTriciCoins\b[^<>{}]*[<{]|[\d})] ?TriciCoins\b/;

/** Texts that keep "créditos" on purpose: the legal definition of TriciCoin. */
const LEGAL_KEYS = [/^web:terms\./, /^web:privacy\./, /^web:help\.q4_answer$/];

const OLD_UNITS = /\bTRC\b|\bTC\b/;
const OLD_WORDS = /cr[eé]ditos? de viaje|cr[eé]ditos? de viagem|\btrip credits?\b/i;

/** TG-120 (R1-03): the name has no plural, "TriciCoin" for one or many. The web said "gana TriciCoins". */
const PLURAL_NAME = /\bTriciCoins\b/i;

/**
 * TG-470: the wallet called "Créditos" («Finanzas / Créditos», «Recarga de créditos», "Credit recharge").
 * In es and pt the plural noun is enough: the accounting entry is "Crédito", and a verb is "acredita" or
 * "credita". English spells the noun like the verb ("what each top-up credits"), so there only a title
 * ("Credits") and the two compounds count.
 */
const WALLET_AS_CREDITS: Record<string, RegExp> = {
  es: /\bcr[eé]ditos\b/i,
  en: /\bCredits\b|\b[Cc]redit (?:redemption|recharge)s?\b/,
  pt: /\bcr[eé]ditos\b/i,
};

/** The text without its {{placeholders}}: `{{tc}}` is a variable, not a name people read. */
function usesAnotherName(text: string): boolean {
  const visible = text.replace(/\{\{[^}]*\}\}/g, '');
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
          if (usesAnotherName(text) || WALLET_AS_CREDITS[lang]!.test(text)) offenders.push(`${id}: ${text}`);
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

  it('no quoted text in the apps\' code says TriciCoins (TG-120, R1-03)', () => {
    const offenders: string[] = [];
    for (const dir of CODE_DIRS) {
      const files: string[] = [];
      codeFiles(join(REPO, dir), files);
      for (const file of files) {
        withoutComments(readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
          if (PLURAL_IN_TEXT.test(line)) offenders.push(`${relative(REPO, file)}:${i + 1}: ${line.trim()}`);
        });
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the plural guard sees a quoted plural and not an identifier', () => {
    for (const line of ["t('help.q4_question', { defaultValue: '¿Qué son los TriciCoins?' })", '<p>Gana TriciCoins</p>',
      '<p>{amount} TriciCoins</p>', '{amount} TriciCoins', '<p>Gana {n} TriciCoins hoy</p>', "defaultValue: 'Gana TriciCoins'"]) {
      expect(PLURAL_IN_TEXT.test(line)).toBe(true);
    }
    for (const line of ["defaultValue: 'Gana TriciCoin'", 'const tricicoins = 3;', "account_type: 'tricicoin'", '<p>{amount} TriciCoin</p>', "{t('x.y', { tricicoins: n })}"]) {
      expect(PLURAL_IN_TEXT.test(line)).toBe(false);
    }
  });

  it('no amount is written with the old unit in code', () => {
    const offenders: string[] = [];
    for (const dir of CODE_DIRS) {
      const files: string[] = [];
      codeFiles(join(REPO, dir), files);
      for (const file of files) {
        withoutComments(readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
          if (OLD_UNIT_AFTER_AMOUNT.test(line)) offenders.push(`${relative(REPO, file)}:${i + 1}: ${line.trim()}`);
        });
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the panel code names no amount or label with the old unit, "créditos de viaje" or "TriciCoins"', () => {
    const offenders: string[] = [];
    for (const dir of ADMIN_CODE_DIRS) {
      const files: string[] = [];
      codeFiles(join(REPO, dir), files);
      for (const file of files) {
        withoutComments(readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
          if (namesOldUnitInPanel(line)) offenders.push(`${relative(REPO, file)}:${i + 1}: ${line.trim()}`);
        });
      }
    }
    expect(offenders).toEqual([]);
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

  it('the panel code guard sees a quoted old unit and not an identifier', () => {
    for (const line of ["defaultValue: 'Ajustar saldo TC'", 'unit={stats ? "TRC" : undefined}', '`${n} TRC`', "defaultValue: 'Créditos de viaje'", '<p className="text-sm">1 TRC = 1 CUP</p>',
      '<p>{amount} TRC</p>', '{amount} TRC', '<p>Saldo TC {amount}</p>', '<p>{amount} TriciCoins</p>', "defaultValue: 'Gana TriciCoins'"]) {
      expect(namesOldUnitInPanel(line), line).toBe(true);
    }
    for (const line of ["accountType === 'tricicoin'", 'r.fare_trc', "t('receipts.col_tc')", "abbr: 'TCX'", '<p>{amount} TriciCoin</p>', '{row.fare_trc} {row.tricicoins}', "{t('x.y', { tc: n })}"]) {
      expect(namesOldUnitInPanel(line), line).toBe(false);
    }
  });

  it('the credits guard sees the wallet and not the accounting word (TG-470)', () => {
    for (const [lang, text] of [
      ['es', 'Finanzas / Créditos'], ['es', 'Canje de créditos'], ['en', 'Finance / Credits'],
      ['en', 'Credit recharge'], ['pt', 'Resgate de créditos'], ['pt', 'a seção de Créditos / Finanças'],
    ] as const) {
      expect(WALLET_AS_CREDITS[lang]!.test(text), text).toBe(true);
    }
    for (const [lang, text] of [
      ['es', 'Crédito'], ['es', 'Crédito promocional'], ['es', 'Crédito en la app'], ['es', 'lo que acredita cada recarga'],
      ['en', 'Credit'], ['en', 'Promotional credit'], ['en', 'In-app credit'], ['en', 'what each top-up credits change'],
      ['en', 'Balance credited'], ['pt', 'Crédito'], ['pt', 'Crédito no app'], ['pt', 'NÃO credita saldo na carteira'],
    ] as const) {
      expect(WALLET_AS_CREDITS[lang]!.test(text), text).toBe(false);
    }
  });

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
  });

  it('the dollar guard sees the old notice and not the true equivalences', () => {
    for (const text of ['Tu saldo ahora se muestra en USD (1 TriciCoin ≡ 1 USD).', '1 TriciCoin = 1 USD', '1 USD = 1 TriciCoin', '1 TriciCoin = $1']) {
      expect(TRICICOIN_IS_USD.test(text)).toBe(true);
    }
    for (const text of ['1 TriciCoin = 1 CUP', '1 CUP = 1 TriciCoin', 'Tasa: 1 USD = {{rate}} CUP', '≈ $83.00 USD', 'cuánto vale en USD']) {
      expect(TRICICOIN_IS_USD.test(text)).toBe(false);
    }
  });

  it('the code guard still sees an amount with the old unit, and not a comment or a data value', () => {
    for (const line of ["+{n.toLocaleString('es-CU')} TC", "{Math.round(b).toLocaleString('es-CU')} TRC", "defaultValue: 'Necesitas {{req}} TRC.'", '`${total} TRC`']) {
      expect(OLD_UNIT_AFTER_AMOUNT.test(withoutComments(line))).toBe(true);
    }
    for (const line of ["// showed \"0 TC\" before", "/* 70,000 TC gastado */", "currency: 'TRC',", "{ slug: 'triciclo_basico', abbr: 'TC' }", "+{formatTRC(n)}", "const url = 'https://x.test/a'; // 5 TC"]) {
      expect(OLD_UNIT_AFTER_AMOUNT.test(withoutComments(line))).toBe(false);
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
