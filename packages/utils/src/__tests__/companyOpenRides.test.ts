import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { removedPersonRidesText } from '../companyOpenRides';

const LOCALES = join(dirname(fileURLToPath(import.meta.url)), '../../../i18n/src/locales');

/** The locale's own text for a `common:` key, picked by count like i18next. */
function translator(locale: string) {
  const common = JSON.parse(readFileSync(join(LOCALES, locale, 'common.json'), 'utf8')) as { company_rides: Record<string, string> };
  return (key: string, options?: { count?: number }) => {
    const name = key.replace('common:company_rides.', '');
    const form = options ? `${name}_${new Intl.PluralRules(locale).select(options.count!)}` : name;
    const text = common.company_rides[form];
    if (!text) throw new Error(`no ${locale} text for ${form}`);
    return text.replace('{{count}}', String(options?.count));
  };
}

describe('what the question says about the rides of a person who is removed (TG-492)', () => {
  const said = (locale: string, to_cancel: number, to_pay: number) => removedPersonRidesText(translator(locale), { to_cancel, to_pay });

  it('says how many are canceled and how many the company still pays', () => {
    expect(said('es', 1, 2)).toEqual([
      'Tiene 1 viaje sin conductor: se cancela, y le avisamos que puede pedirlo por su cuenta.',
      'Tiene 2 viajes con conductor: siguen, y los paga la empresa.',
    ]);
  });

  it('names only the kind there is, and says so when there is none', () => {
    expect(said('es', 3, 0)).toEqual(['Tiene 3 viajes sin conductor: se cancelan, y le avisamos que puede pedirlos por su cuenta.']);
    expect(said('es', 0, 1)).toEqual(['Tiene 1 viaje con conductor: sigue, y lo paga la empresa.']);
    expect(said('es', 0, 0)).toEqual(['No tiene viajes en curso ni programados con la empresa.']);
  });

  it.each(['es', 'en', 'pt'])('%s has a text for every count', (locale) => {
    for (const n of [1, 2, 1_000_000]) {
      const lines = said(locale, n, n);
      expect(lines).toHaveLength(2);
      for (const line of lines) expect(line).toContain(String(n));
    }
    expect(said(locale, 0, 0)).toHaveLength(1);
  });
});
