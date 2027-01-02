// billing-country.ts is a copy of packages/utils/src/billingCountry.ts: Edge Functions run on Deno
// and do not import @tricigo/utils. The apps offer the list of one copy and the functions check the
// answer against the other, so a country in only one of them would be a payment nobody can start.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BILLING_COUNTRIES, billingCountry, countryOfPhone, typedPhone } from './billing-country';

const text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
/** Everything after the comment each copy starts with. */
const code = (source: string) => source.replace(/^(\/\/.*\n)+/, '');

describe('the countries of a card', () => {
  it('are the same in the apps and in the functions', () => {
    const canonical = code(text('../../../packages/utils/src/billingCountry.ts'));
    expect(canonical).toContain('CU|192|53|Cuba|Cuba|Cuba');
    expect(code(text('./billing-country.ts'))).toBe(canonical);
  });

  it('have a code, a number and three names each, all different', () => {
    expect(BILLING_COUNTRIES).toHaveLength(243);
    for (const { code: alpha, numeric, name } of BILLING_COUNTRIES) {
      expect(alpha).toMatch(/^[A-Z]{2}$/);
      expect(Number.isInteger(numeric) && numeric > 0 && numeric < 900, alpha).toBe(true);
      expect(Object.values(name).every((value) => value.trim().length > 1), alpha).toBe(true);
    }
    expect(new Set(BILLING_COUNTRIES.map((c) => c.code)).size).toBe(243);
    expect(new Set(BILLING_COUNTRIES.map((c) => c.numeric)).size).toBe(243);
    for (const language of ['en', 'es', 'pt'] as const) {
      expect(new Set(BILLING_COUNTRIES.map((c) => c.name[language])).size, language).toBe(243);
    }
  });

  // The browser's own data says which country each number is: "und-192" is "und-CU".
  it('have the ISO number of their code', () => {
    for (const { code: alpha, numeric } of BILLING_COUNTRIES) {
      expect(Intl.getCanonicalLocales(`und-${String(numeric).padStart(3, '0')}`)[0], alpha).toBe(`und-${alpha}`);
    }
  });

  // Some of them by hand: they are what NETOPIA reads.
  it.each([['CU', 192, 'Cuba'], ['US', 840, 'United States'], ['ES', 724, 'Spain'], ['MX', 484, 'Mexico'], ['BR', 76, 'Brazil'],
    ['CA', 124, 'Canada'], ['IT', 380, 'Italy'], ['DE', 276, 'Germany'], ['RO', 642, 'Romania'], ['PR', 630, 'Puerto Rico'], ['UY', 858, 'Uruguay'],
  ] as const)('%s is %s, %s', (alpha, numeric, name) => {
    expect(billingCountry(alpha)).toMatchObject({ code: alpha, numeric, name: { en: name } });
  });

  it.each([['cu'], ['CUB'], ['192'], [192], [''], [null], [undefined], [{}], ['XX'], ['toString'], [' CU']])('%j is not a country', (value) => {
    expect(billingCountry(value)).toBeNull();
  });
});

describe('the country of a phone', () => {
  it.each([
    ['+5355550101', 'CU'], ['5355550101', 'CU'], ['+53 5555 0101', 'CU'], ['55550101', 'CU'], ['78123456', 'CU'],
    ['+12025550140', 'US'], ['12025550140', 'US'], ['+13055550142', 'US'],
    // The same 1: Canada, the Dominican Republic, Puerto Rico, Jamaica.
    ['+14165550142', 'CA'], ['+18095550142', 'DO'], ['+18295550142', 'DO'], ['+17875550142', 'PR'], ['+18765550142', 'JM'],
    ['+34612345678', 'ES'], ['+5215512345678', 'MX'], ['+5511912345678', 'BR'], ['+59899123456', 'UY'], ['+595981123456', 'PY'],
    ['+40721234567', 'RO'], ['+447400123456', 'GB'], ['+393123456789', 'IT'], ['+4915123456789', 'DE'],
    ['+79161234567', 'RU'], ['+77012345678', 'KZ'], ['+351912345678', 'PT'], ['+244923123456', 'AO'],
    // The same 44: Jersey, Guernsey and the Isle of Man; and the rest of the United Kingdom.
    ['+447797000000', 'JE'], ['+447700300000', 'JE'], ['+447829123456', 'JE'], ['+447781123456', 'GG'], ['+447911123456', 'GG'], ['+447624123456', 'IM'],
    ['+447457612345', 'IM'], ['+447700900123', 'GB'], ['+447912345678', 'GB'], ['+447798123456', 'GB'],
    // The same 262 and 599: Mayotte and Réunion, Bonaire and Curaçao.
    ['+262639123456', 'YT'], ['+262692123456', 'RE'], ['+5997171234', 'BQ'], ['+59995181234', 'CW'],
    // Eight digits with a "+" are a number of another country, never a Cuban mobile without its code.
    ['+50051234', 'FK'],
  ])('%s is from %s', (phone, country) => {
    expect(countryOfPhone(phone)).toBe(country);
  });

  it.each([[''], [null], [undefined], ['abc'], ['+'], ['+53'], ['123'], ['+0123456789'], ['+99912345678'], ['+1202555014'],
    // Guadeloupe, St. Barthélemy and St. Martin have the same mobile numbers.
    ['+590690001234'], ['+590691301234'], ['+88312345678901234']])('%j says no country', (phone) => {
    expect(countryOfPhone(phone)).toBeNull();
  });

  it('gives a country of the list, whatever the code', () => {
    for (let prefix = 1; prefix < 1000; prefix++) {
      const country = countryOfPhone(`+${prefix}123456789`);
      if (country !== null) expect(billingCountry(country), String(prefix)).not.toBeNull();
    }
  });
});

// /recargar does not pay without it, so what it refuses leaves somebody without paying. Both sides read this copy's twin.
describe('the phone of who pays', () => {
  it.each([
    ['+53 7 555 0123', '+5375550123'], ['+53 (32) 29-1234', '+5332291234'], // landlines of Havana and Camagüey
    ['+53 5555 0100', '+5355550100'], ['+53 6344 5566', '+5363445566'],
    ['+1 (305) 555-0123', '+13055550123'], ['+507 6612 3456', '+50766123456'], ['+50051234', '+50051234'], ['+34 600.000.001', '+34600000001'],
  ])('%s is sent as %s', (raw, phone) => expect(typedPhone(raw)).toBe(phone));
  it.each([
    // No code: eight digits of Panama are not a Cuban mobile.
    '', '7 555 0123', '5555 0100', '6612 3456', '305 555 0123', '5355550100', '0053 7 555 0123',
    // Not whole, or not a number of Cuba.
    '+', '+53', '+53 7 555 012', '+53 5555 010', '+53 7 555 01234', '+53 1234 5678', '+1 305', '+0 305 555 0123',
    // Longer than NETOPIA's page takes, or not a phone.
    '+1 305 555 0123 4567', '+1 305 555 O123', null, undefined, 13055550123, ['+13055550123'],
  ])('%j is not one', (raw) => expect(typedPhone(raw)).toBeNull());
});
