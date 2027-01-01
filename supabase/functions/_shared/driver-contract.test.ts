import { describe, expect, it } from 'vitest';
import { TERMS_RO_BASED_ON, TERMS_RO_BODY } from './driver-contract';

describe('the Romanian terms of the driver contract (TG-32)', () => {
  it('has the 18 sections of the Spanish text, in order', () => {
    const numbers = [...TERMS_RO_BODY.matchAll(/^(\d+)\. \S/gm)].map((m) => Number(m[1]));
    expect(numbers).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
  });

  // What the Spanish terms of 1 January 2027 say and the ones of 30 May 2026 did not. When they change again,
  // this has to change with the translation.
  it.each([
    [2, 'where there is service depends on the drivers', 'depind de șoferii activi', /automobile în Cuba\. TriciGo nu este/],
    [3, 'any phone that gets texts, not only a Cuban one', 'un număr de telefon mobil pe care primești SMS-uri', /valid în Cuba/],
    [5, 'the price seen is the price paid', 'este cel pe care îl plătești', /tarif dinamic|convenit între pasager și șofer/],
    [5, 'a scheduled ride shows an estimate (TG-90)', 'La o cursă programată, prețul pe care îl vezi este o estimare', /tarif dinamic/],
    [5, 'the commission is paid by the driver', 'percepe șoferului un comision', /percepe un comision de serviciu/],
    [11, 'cancelling is possible until the ride ends', 'înainte ca aceasta să se încheie', /înainte ca aceasta să înceapă|înainte ca șoferul să ajungă/],
    [11, 'cancelling costs no money', 'nu te costă niciodată bani', /înainte ca șoferul să ajungă/],
    [11, 'a driver who cancels with no reason stops getting offers', 'să nu mai primești oferte', /restricții temporare/],
  ])('section %i: %s', (section, _what, now, before) => {
    const text = TERMS_RO_BODY.split(/^(?=\d+\. \S)/m).find((part) => part.startsWith(`${section}. `)) ?? '';
    expect(text).toContain(now);
    expect(text).not.toMatch(before);
  });

  it('prints the date of the Spanish version it translates', () => {
    expect(TERMS_RO_BASED_ON).toBe('2027-01-01');
    const date = new Date(`${TERMS_RO_BASED_ON}T12:00:00Z`).toLocaleDateString('ro-RO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    expect(TERMS_RO_BODY).toContain(`Ultima actualizare: ${date}\n`);
  });
});
