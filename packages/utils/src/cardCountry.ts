// "País de la tarjeta" (TG-491): the list a person chooses from before paying, in their language,
// for the web's <select> and for the search of the apps. The countries themselves, and the one a
// phone says, are in billingCountry.ts.
import { useCallback, useEffect, useRef, useState } from 'react';
import { BILLING_COUNTRIES, type CountryLanguage, billingCountry, countryOfPhone } from './billingCountry';

export { typedPhone } from './billingCountry';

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

/** What a payment says of the country of the card: the one chosen or, if none was, the one the screen has. */
export type CardCountryPayment = { billingCountry: string } | { billingCountryShown: string };

/**
 * The country of the card of the person paying: the one they chose or, until they choose, the one of the
 * phone their account confirmed. null means it has to be asked. What one account chose is not offered to
 * the next one on the same phone.
 *
 * What the screen starts with is only what the session of this device says, and the phone can change
 * somewhere else. So it does not decide: `payment` says whether the person chose the country, and if they
 * did not, the server takes the one of the phone they have confirmed at that moment. When it is not the
 * one that was on the screen, nothing starts and `refused` puts here what the server answered.
 *
 * While the payment is being opened (`paying`) the screen keeps the country that was sent: a phone the session
 * says in that time is taken when it ends.
 *
 * `confirmedPhone` is `authService.getConfirmedPhone` and `onSessionChange`, the function of the same
 * name there: this package has no session to read.
 */
export function useCardCountry(
  accountId: string | null | undefined,
  confirmedPhone: (accountId: string) => Promise<string | null>,
  onSessionChange: (changed: () => void) => () => void,
  paying: boolean,
): {
  /** The one the screen shows. */
  country: string | null;
  choose: (code: string) => void;
  /** What goes with the payment, or null: there is none and the screen asks for it. */
  payment: CardCountryPayment | null;
  /** The server has another country, or none: `country` of isBillingCountryNeeded. */
  refused: (country: string | null) => void;
  /** The country on the screen came from `refused`: the person has to look at it. */
  changed: boolean;
} {
  const [chosen, setChosen] = useState<{ accountId: string | null | undefined; code: string } | null>(null);
  const [latest, setLatest] = useState<{ accountId: string; phone: string | null } | null>(null);
  const newest = useRef(latest);
  const [answered, setAnswered] = useState<{ accountId: string | null | undefined; phone: string | null; code: string | null; over?: boolean } | null>(null);
  const lastRead = useRef(0);
  // The reads asked before the server answered.
  const readsBefore = useRef(0);
  useEffect(() => {
    if (!accountId) return undefined;
    // A notice of the session that was on its way when another account came in must not read for this one:
    // it would be the newest read, and it finds no phone.
    let over = false;
    const read = async () => {
      if (over) return;
      const turn = ++lastRead.current;
      // No session to read: it is asked.
      const phone = await confirmedPhone(accountId).catch(() => null);
      // An answer that comes after a newer read says what the session was, not what it is.
      if (turn !== lastRead.current) return;
      newest.current = { accountId, phone };
      setLatest(newest.current);
      setAnswered((now) => {
        if (!now || now.accountId !== accountId) return now;
        // What this one says is older than what the server answered: that stays until the session says another phone.
        if (turn <= readsBefore.current) return { ...now, phone };
        // And then it is over for good: with the first phone back, what the server said of it then is old.
        return phone && phone !== now.phone ? { ...now, over: true } : now;
      });
    };
    void read();
    const stop = onSessionChange(() => { void read(); });
    return () => {
      over = true;
      lastRead.current += 1;
      stop();
    };
  }, [accountId, confirmedPhone, onSessionChange]);
  // The last one the screen had before paying.
  const [held, setHeld] = useState(latest);
  if (!paying && held !== latest) setHeld(latest);
  if (!paying && answered?.over) setAnswered(null);
  const confirmed = paying ? held : latest;
  const phone = confirmed && confirmed.accountId === accountId ? confirmed.phone : null;
  const byHand = chosen && chosen.accountId === accountId ? chosen.code : null;
  // Until the session of this device says another phone: then that is the newest.
  const fromServer = answered && answered.accountId === accountId && answered.phone === phone ? answered : null;
  const country = byHand ?? (fromServer ? fromServer.code : countryOfPhone(phone));
  let payment: CardCountryPayment | null = null;
  if (byHand) payment = { billingCountry: byHand };
  else if (country) payment = { billingCountryShown: country };
  return {
    country,
    choose: (code) => setChosen({ accountId, code }),
    payment,
    // A country chosen while the server answered stays: `country` looks at it first.
    // It is newer than what the session has said until now, also while it was paying.
    refused: useCallback((code: string | null) => {
      readsBefore.current = lastRead.current;
      setAnswered({ accountId, phone: newest.current?.accountId === accountId ? newest.current?.phone ?? null : null, code });
    }, [accountId]),
    changed: !byHand && !!fromServer?.code,
  };
}
