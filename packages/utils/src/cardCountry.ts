// "País de la tarjeta" (TG-491): the list a person chooses from before paying, in their language,
// for the web's <select> and for the search of the apps. The countries themselves, and the one a
// phone says, are in billingCountry.ts.
import { useState } from 'react';
import { BILLING_COUNTRIES, type CountryLanguage, billingCountry, countryOfPhone } from './billingCountry';

export interface CardCountryOption {
  /** What createRechargeIntent sends. */
  code: string;
  name: string;
}

/** Where TriciGo's riders and the relatives who top them up live: offered before anyone types. */
const COMMON = ['CU', 'US', 'ES', 'MX', 'BR', 'IT', 'CA', 'UY'];

/** What people call some countries instead of their name in the list. */
const ALSO: Record<string, string[]> = { US: ['usa', 'eeuu', 'ee uu', 'ee.uu', 'eua'], GB: ['inglaterra', 'england', 'uk'], NL: ['holanda', 'holland'] };

const language = (locale: string | undefined): CountryLanguage => {
  const base = (locale ?? '').slice(0, 2);
  return base === 'en' || base === 'pt' ? base : 'es';
};

/** Lower case and no accents, so "mexico" finds "México" and "Åland" sorts with the A. */
const key = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const lists = new Map<CountryLanguage, CardCountryOption[]>();

/** Every country by its name in that language, in alphabetical order. */
export function cardCountries(locale: string | undefined): CardCountryOption[] {
  const lng = language(locale);
  let list = lists.get(lng);
  if (!list) {
    list = BILLING_COUNTRIES
      .map(({ code, name }) => ({ code, name: name[lng], key: key(name[lng]) }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map(({ code, name }) => ({ code, name }));
    lists.set(lng, list);
  }
  return list;
}

export function commonCardCountries(locale: string | undefined): CardCountryOption[] {
  return COMMON.map((code) => ({ code, name: cardCountryName(code, locale) }));
}

/** The name of a country, or '' when the code is not one. */
export function cardCountryName(code: string | null | undefined, locale: string | undefined): string {
  return billingCountry(code)?.name[language(locale)] ?? '';
}

/** The countries with what was typed: the names that start with it, the ones that have it inside,
 *  and last the ones called so in another language or by another name ("usa"). */
export function searchCardCountries(text: string, locale: string | undefined): CardCountryOption[] {
  const typed = key(text);
  if (!typed) return commonCardCountries(locale);
  const starts: CardCountryOption[] = [];
  const has: CardCountryOption[] = [];
  const also: CardCountryOption[] = [];
  for (const option of cardCountries(locale)) {
    const name = key(option.name);
    if (name.startsWith(typed)) starts.push(option);
    else if (name.includes(typed)) has.push(option);
    else if ([...Object.values(billingCountry(option.code)?.name ?? {}), ...(ALSO[option.code] ?? [])].some((other) => key(other).startsWith(typed))) also.push(option);
  }
  return [...starts, ...has, ...also];
}

/**
 * The country of the card of the person paying: the one they chose or, until they choose, the one of
 * the phone of their account. null means it has to be asked. What one account chose is not offered to
 * the next one on the same phone.
 */
export function useCardCountry(accountId: string | null | undefined, phone: string | null | undefined): {
  country: string | null;
  choose: (code: string) => void;
} {
  const [chosen, setChosen] = useState<{ accountId: string | null | undefined; code: string } | null>(null);
  return {
    country: chosen && chosen.accountId === accountId ? chosen.code : countryOfPhone(phone),
    choose: (code) => setChosen({ accountId, code }),
  };
}
