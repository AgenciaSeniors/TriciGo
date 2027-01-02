// ============================================================
// TG-102: one name per wallet in the two apps, "TriciCoin" (Eduardo,
// 2026-12-08: the driver sees "TriciCoin" too). The plural "TriciCoins" and
// the driver's old "Crédito de comisión" were still naming the balance.
//
// This guard reads the rider, driver and shared texts in es/en/pt. The web's
// texts (common:web.*) are TG-120's. "Crédito promocional" names a kind of
// transaction, not the wallet, and stays. It sits apart from
// currencyName.test.ts (TG-81) so the two tasks change different files.
// ============================================================
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../i18n/src/locales');
const LANGUAGES = ['es', 'en', 'pt'];

/** Names the apps used for the wallet before TG-102: the plural, and the driver's "commission credit". */
const OTHER_WALLET_NAMES = /\bTriciCoins\b|cr[eé]dito de comisi[oó]n|cr[eé]dito de comiss[aã]o|\bcommission credit\b/i;

function flatten(value: unknown, prefix: string, out: Map<string, string>): void {
  if (typeof value === 'string') {
    out.set(prefix, value);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  }
}

describe('TG-102: one wallet name in the apps', () => {
  for (const lang of LANGUAGES) {
    it(`no other wallet name in the apps' ${lang} texts`, () => {
      const offenders: string[] = [];
      for (const ns of ['rider', 'driver', 'common']) {
        const texts = new Map<string, string>();
        flatten(JSON.parse(readFileSync(join(LOCALES_DIR, lang, `${ns}.json`), 'utf8')), '', texts);
        for (const [key, text] of texts) {
          if (ns === 'common' && key.startsWith('web.')) continue;
          if (OTHER_WALLET_NAMES.test(text)) offenders.push(`${ns}:${key}: ${text}`);
        }
      }
      expect(offenders).toEqual([]);
    });
  }

  it('the wallet-name guard sees the old names and not a transaction label', () => {
    for (const text of ['Invita amigos y gana TriciCoins', 'Crédito de comisión', 'Commission credit', 'Crédito de comissão']) {
      expect(OTHER_WALLET_NAMES.test(text)).toBe(true);
    }
    for (const text of ['Crédito promocional', 'Promo credit', 'TriciCoin received', 'El bono se acreditará']) {
      expect(OTHER_WALLET_NAMES.test(text)).toBe(false);
    }
  });
});
