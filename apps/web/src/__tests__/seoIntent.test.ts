import { expect, it } from 'vitest';
import { SERVICE_CONTENT } from '../lib/services-content';
import { UBER_CUBA } from '../lib/uber-cuba-content';
import { PROVINCE_CONTENT } from '../lib/coverage-content';
import { CITY_CONTENT } from '../lib/cities-content';

it.each([
  ['triciclo', 'pedir un triciclo en Cuba'],
  ['moto', 'Mototaxi en La Habana'],
  ['auto', 'pedir un auto en Cuba'],
  ['mensajeria', 'Mensajería en La Habana'],
])('keeps the distinct intent and estimate for %s', (slug, term) => {
  const page = SERVICE_CONTENT[slug];
  expect(page.metaTitle).toContain(term);
  expect(page.metaDescription).toContain('Cuba');
  expect(page.intro).toContain('precio estimado en CUP');
  expect(page.faqs.length).toBeGreaterThanOrEqual(5);
});

it('keeps distinct local search terms and conditional coverage', () => {
  expect(PROVINCE_CONTENT.la_habana.guide?.title).toMatch(/Taxi en La Habana/);
  expect(CITY_CONTENT.plaza_de_la_revolucion.guide?.title).toMatch(/Taxi en El Vedado/);
  expect(SERVICE_CONTENT.mensajeria.intro).toMatch(/zona/i);
});

it('grounds the availability answer in the provider directory without speculating about other apps', () => {
  expect(UBER_CUBA.intro).toContain('directorio');
  expect(UBER_CUBA.intro).toContain('2027');
  expect(JSON.stringify(UBER_CUBA)).not.toMatch(/embargo|cerraron|más usada|por sanciones/i);
});
