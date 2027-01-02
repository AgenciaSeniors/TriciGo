// ============================================================
// TG-158, decisions 3 and 5 (Eduardo, 2026-12-18).
//
// 3. The Cuban tax ID is the NIT. Every label that asks for it or shows it
//    says "NIT" (in English and Portuguese with the meaning in parentheses),
//    never RUC, CUIT, "Tax ID" or "ID fiscal" alone.
// 4. One name per service: the tricycle is "Triciclo" (not "Triciclo Básico")
//    and the courier service is "Mensajería" (not "Envío"), with each
//    language's own name taken from the rider's service list.
// ============================================================
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../i18n/src/locales');
const LANGS = ['es', 'en', 'pt'] as const;

function load(lang: string, ns: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(LOCALES_DIR, lang, `${ns}.json`), 'utf8'));
}

function get(obj: Record<string, unknown>, path: string): string {
  const value = path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);
  if (typeof value !== 'string') throw new Error(`missing key ${path}`);
  return value;
}

const TAX_LABELS: Array<[ns: string, key: string]> = [
  ['rider', 'corporate.form_tax_id_label'],
  ['driver', 'fleet.request_tax_id'],
  ['web', 'corporate_form.tax_id_label'],
  ['web', 'company_signup.tax_id_label'],
  ['admin', 'businesses.tax_id'],
];

describe('TG-158 (3): the tax ID is the NIT', () => {
  for (const lang of LANGS) {
    for (const [ns, key] of TAX_LABELS) {
      it(`${lang}/${ns} ${key} starts with "NIT"`, () => {
        const text = get(load(lang, ns), key);
        expect(text.startsWith('NIT')).toBe(true);
        expect(text).not.toMatch(/\bRUC\b|CUIT|Tax ID/);
      });
    }
  }
});

describe('TG-158 (5): one name per service', () => {
  for (const lang of LANGS) {
    const rider = load(lang, 'rider');
    const web = load(lang, 'web');
    const tricycle = get(rider, 'service_type.triciclo_basico');
    const courier = get(rider, 'service_type.mensajeria');

    it(`${lang}: every tricycle label says "${tricycle}"`, () => {
      expect(get(rider, 'corporate.service_triciclo_basico')).toBe(tricycle);
      expect(get(web, 'corporate.service_triciclo_basico')).toBe(tricycle);
      expect(get(web, 'rides.service_triciclo_basico')).toBe(tricycle);
      expect(get(web, 'book.service_triciclo')).toBe(tricycle);
    });

    it(`${lang}: every courier label says "${courier}"`, () => {
      expect(get(web, 'corporate.service_mensajeria')).toBe(courier);
      expect(get(web, 'rides.service_mensajeria')).toBe(courier);
      expect(get(web, 'book.service_mensajeria')).toBe(courier);
    });
  }
});
