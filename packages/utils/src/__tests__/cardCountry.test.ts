import { describe, expect, it } from 'vitest';
import { BILLING_COUNTRIES } from '../billingCountry';
import { cardCountries, cardCountryName, commonCardCountries, searchCardCountries } from '../cardCountry';

const names = (options: { name: string }[]) => options.map((option) => option.name);

describe('the country of the card', () => {
  it('lists every country once, by its name in the language of the app', () => {
    for (const locale of ['es', 'en', 'pt', 'es-CU', undefined, 'fr']) {
      expect(cardCountries(locale)).toHaveLength(BILLING_COUNTRIES.length);
      expect(new Set(cardCountries(locale).map((option) => option.code)).size).toBe(BILLING_COUNTRIES.length);
    }
    expect(names(cardCountries('es')).slice(0, 3)).toEqual(['Afganistán', 'Albania', 'Alemania']);
    expect(names(cardCountries('en')).slice(0, 3)).toEqual(['Afghanistan', 'Åland Islands', 'Albania']);
    expect(cardCountries('fr')).toBe(cardCountries('es'));
  });

  it('offers the common ones before anyone types', () => {
    expect(names(commonCardCountries('es'))).toEqual(['Cuba', 'Estados Unidos', 'España', 'México', 'Brasil', 'Italia', 'Canadá', 'Uruguay']);
    expect(searchCardCountries('  ', 'pt')).toEqual(commonCardCountries('pt'));
  });

  it('finds a country without its accents, and the ones that start with it first', () => {
    expect(names(searchCardCountries('mexico', 'es'))).toEqual(['México']);
    expect(names(searchCardCountries('ESTADOS U', 'es'))).toEqual(['Estados Unidos']);
    expect(names(searchCardCountries('united', 'en'))).toEqual(['United Arab Emirates', 'United Kingdom', 'United States']);
    expect(names(searchCardCountries('guinea', 'es'))).toEqual(['Guinea', 'Guinea Ecuatorial', 'Guinea-Bisáu', 'Papúa Nueva Guinea']);
    expect(searchCardCountries('cubba', 'es')).toEqual([]);
  });

  it('finds a country by its name in another language, and by what people call it', () => {
    expect(names(searchCardCountries('spain', 'es'))).toEqual(['España']);
    expect(names(searchCardCountries('EEUU', 'es'))).toEqual(['Estados Unidos']);
    expect(names(searchCardCountries('usa', 'en'))).toEqual(['United States']);
    expect(names(searchCardCountries('inglaterra', 'es'))).toEqual(['Reino Unido']);
    // Its own name goes first: "Dominica" is not hidden under the Dominican Republic.
    expect(names(searchCardCountries('dominica', 'es'))).toEqual(['Dominica', 'República Dominicana']);
  });

  it('says a country by its code, and nothing for another text', () => {
    expect(cardCountryName('CU', 'es')).toBe('Cuba');
    expect(cardCountryName('US', 'pt')).toBe('Estados Unidos');
    expect(cardCountryName('XX', 'es')).toBe('');
    expect(cardCountryName(null, 'es')).toBe('');
  });
});
