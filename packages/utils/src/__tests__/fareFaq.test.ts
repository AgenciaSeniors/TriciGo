import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import en from '../../../i18n/src/locales/en/common.json';
import enRider from '../../../i18n/src/locales/en/rider.json';
import enWeb from '../../../i18n/src/locales/en/web.json';
import es from '../../../i18n/src/locales/es/common.json';
import esRider from '../../../i18n/src/locales/es/rider.json';
import esWeb from '../../../i18n/src/locales/es/web.json';
import pt from '../../../i18n/src/locales/pt/common.json';
import ptRider from '../../../i18n/src/locales/pt/rider.json';
import ptWeb from '../../../i18n/src/locales/pt/web.json';

/** What a driver reads about the fare: the first text of the question `pricing` (support_faqs, 00800). */
const published = readFileSync(new URL('../../../../supabase/migrations/00800_support_faqs.sql', import.meta.url), 'utf8')
  .match(/\('driver', 'pricing', \d+, true,\n((?: {3}'(?:[^']|'')*',\n){6})/)![1]!.trim().split('\n').map((line) => line.trim().slice(1, -2));

// The rider's app has the profile answer. Public web support has its own copy, with the web's own
// names for the two car services. The driver's Help reads its own question, which the team edits in
// the panel: its first text gives the same rules.
describe.each([
  { lang: 'es', driver: published[1]!, app: es, web: esWeb, search: 'precio', band: /hora del día/i, weather: /mal tiempo/i,
    floor: /tarifa mínima/i, stops: /puede subir por las paradas, según cuánto te desvíen/i, minute: /cada minuto completo, hasta un máximo/i, cars: esRider.service_type, pickup: /recogida/i, wait: /espera/i },
  { lang: 'en', driver: published[3]!, app: en, web: enWeb, search: 'price', band: /time of day/i, weather: /bad weather/i,
    floor: /minimum fare/i, stops: /stops can raise (?:it|the price), depending on how far/i, minute: /each full minute is charged, up to a limit/i, cars: enRider.service_type, pickup: /pickup/i, wait: /wait/i },
  { lang: 'pt', driver: published[5]!, app: pt, web: ptWeb, search: 'preço', band: /horário|hora do dia/i, weather: /mau tempo/i,
    floor: /tarifa mínima/i, stops: /pode subir com as paradas, conforme o desvio/i, minute: /cada minuto completo é cobrado, até um limite/i, cars: ptRider.service_type, pickup: /embarque/i, wait: /espera/i },
])('fare FAQ in $lang (TG-36)', ({ driver, app, web, search, band, weather, floor, stops, minute, cars, pickup, wait }) => {
  const answer = app.profile.faq_a2;

  it('remains searchable by the word for price in Help', () => {
    expect(`${app.profile.faq_q2} ${answer}`.toLowerCase()).toContain(search);
  });

  it('says the same on the web, except for its names of the car services', () => {
    const neutral = (text: string, car: string, confort: string) => text.replace(car, '<car>').replace(confort, '<confort>');
    expect(neutral(web.support.faq_a2, web.book.service_auto, web.book.service_confort))
      .toBe(neutral(answer, cars.auto_standard, cars.auto_confort));
    expect(answer).toContain('CUP');
    expect(answer).toMatch(band);
    expect(answer).toMatch(weather);
  });

  // A stop on the way costs nothing: what is charged is the detour (preview_stops_surcharge, 00633).
  // The wait is charged by the full minute after the free ones, up to max_billable_wait_minutes
  // (_wait_charge_for, 00660).
  it('says that a stop may raise the price, by its detour, and that the wait is charged by the full minute, up to a limit', () => {
    expect(answer).toMatch(stops);
    expect(answer).toMatch(minute);
  });

  it('names the airport minimum and pickup wait without hardcoding changing amounts', () => {
    expect(answer).toContain('José Martí');
    for (const [text, labels] of [
      [answer, [cars.auto_standard, cars.auto_confort]],
      [web.support.faq_a2, [web.book.service_auto, web.book.service_confort]],
    ] as const) {
      for (const label of labels) expect(text.split(/[^\p{L}]+/u)).toContain(label);
    }
    expect(answer).toMatch(floor);
    expect(answer).toMatch(pickup);
    expect(answer).toMatch(wait);
    expect(answer).not.toMatch(/\d[\d., ]*(?:CUP|USD)|(?:CUP|USD)\s*\d/i);
  });

  it('gives a driver the same rules, and no amount', () => {
    for (const rule of [band, weather, floor, stops, minute, pickup, wait, /José Martí/]) expect(driver).toMatch(rule);
    for (const label of [cars.auto_standard, cars.auto_confort]) expect(driver.split(/[^\p{L}]+/u)).toContain(label);
    expect(driver).not.toMatch(/\d/);
  });
});
