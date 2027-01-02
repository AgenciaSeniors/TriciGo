import { expect, it } from 'vitest';
import es from '../../../../../packages/i18n/src/locales/es/admin.json';
import en from '../../../../../packages/i18n/src/locales/en/admin.json';
import pt from '../../../../../packages/i18n/src/locales/pt/admin.json';
it('ships the same record keys and placeholders in es, en and pt without punctuation dashes', () => {
  for (const copy of [es.records, en.records, pt.records]) {
    expect(Object.keys(copy).sort()).toEqual(Object.keys(es.records).sort());
    for (const [key, value] of Object.entries(copy)) {
      expect(value.trim()).not.toBe(''); expect(value).not.toMatch(/—|(?:^|\s)-(?:\s|$)/);
      expect(value.match(/\{\{\w+\}\}/g) ?? []).toEqual(es.records[key as keyof typeof es.records].match(/\{\{\w+\}\}/g) ?? []);
    }
  }
  expect(Object.values(es.records).join(' ')).not.toMatch(/podés|tocá|tenés|intentá/);
});
