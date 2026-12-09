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
// answer). The admin panel is for the team and is out of this guard.
// ============================================================
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRICICOIN_NAME, formatTRC, formatTriciCoin, formatTriciCoinName } from '../currency';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../i18n/src/locales');
const NAMESPACES = ['rider', 'common', 'web', 'driver'];
const LANGUAGES = ['es', 'en', 'pt'];

/** Texts that keep "créditos" on purpose: the legal definition of TriciCoin. */
const LEGAL_KEYS = [/^web:terms\./, /^web:privacy\./, /^web:help\.q4_answer$/];

const OLD_UNITS = /\bTRC\b|\bTC\b/;
const OLD_WORDS = /cr[eé]ditos? de viaje|cr[eé]ditos? de viagem|\btrip credits?\b/i;

/** The text without its {{placeholders}}: `{{tc}}` is a variable, not a name people read. */
function usesAnotherName(text: string): boolean {
  const visible = text.replace(/\{\{[^}]*\}\}/g, '');
  return OLD_UNITS.test(visible) || OLD_WORDS.test(visible);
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
          if (usesAnotherName(text)) offenders.push(`${id}: ${text}`);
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
    });
  }

  it('the guard still sees the old names', () => {
    for (const text of ['500 TRC', 'Saldo: 4,150 TC', '(= {{tc}} TC)', 'Créditos de viaje', 'Trip credits', 'Créditos de viagem']) {
      expect(usesAnotherName(text)).toBe(true);
    }
    for (const text of ['500 TriciCoin', '(= {{tc}} TriciCoin)', 'Crédito de comisión', 'Crédito promocional', 'TriciCoins']) {
      expect(usesAnotherName(text)).toBe(false);
    }
  });
});
