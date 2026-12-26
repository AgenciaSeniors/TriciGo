import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FARE_WORDS, type FareLanguage } from '../farePresentation';

/**
 * TG-36: the screens say a price with `common:fare_detail`, and the PDF and the e-mail, which
 * cannot load i18n, with FARE_WORDS. One word for each thing, in the three languages.
 */
function detail(language: FareLanguage): Record<string, string> {
  const file = new URL(`../../../i18n/src/locales/${language}/common.json`, import.meta.url);
  return JSON.parse(readFileSync(file, 'utf8')).fare_detail;
}

const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();

describe('the words of a price (TG-36)', () => {
  it.each(['es', 'en', 'pt'] as const)('%s: a screen and a receipt say the same', (language) => {
    expect(detail(language)).toMatchObject(FARE_WORDS[language]);
  });

  it('every language has every word, with the same values', () => {
    const shape = (language: FareLanguage) =>
      Object.fromEntries(Object.entries(detail(language)).map(([word, text]) => [word, placeholders(text)]));
    expect(shape('en')).toEqual(shape('es'));
    expect(shape('pt')).toEqual(shape('es'));
  });
});
