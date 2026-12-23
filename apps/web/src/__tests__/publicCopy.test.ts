// ============================================================
// TG-129: no published text ends in a stray quote or bracket.
//
// The third Habana Vieja paragraph ended in `"]`, a leftover of the generator
// that wrote the copy, and the city page printed it. This reads every
// human-readable string of the four content registries, decoded and without
// markup, and fails with the slug and field path.
// ============================================================

import { describe, expect, it } from 'vitest';
import { PROVINCE_CONTENT } from '../lib/coverage-content';
import { CITY_CONTENT } from '../lib/cities-content';
import { AIRPORT_ROUTES } from '../lib/airport-routes';
import { SERVICE_CONTENT } from '../lib/services-content';

const ENTITIES: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: ' ', raquo: '»', laquo: '«', rdquo: '”', ldquo: '“' };

function decode(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

/** The text a reader sees: entities decoded, tags removed, edges trimmed. */
function visible(text: string): string {
  return decode(decode(text).replace(/<[^>]*>/g, '')).trim();
}

const BAD_ENDING = /["“”»\]]$/u;

/** Every string under `value`, with its path. */
function strings(value: unknown, path: string): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => strings(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => strings(v, `${path}.${k}`));
  }
  return [];
}

function badEndings(registry: Record<string, unknown>, name: string): string[] {
  return Object.entries(registry).flatMap(([slug, entry]) =>
    strings(entry, `${name}.${slug}`)
      .filter(([, text]) => BAD_ENDING.test(visible(text)))
      .map(([path]) => path),
  );
}

describe('the checker itself', () => {
  it.each([
    'Texto final."]',
    'Texto final." ] ',
    'Texto «final»',
    'Texto “final”',
    'Texto [final]',
    '<p>Texto final&quot;</p>',
    'Texto &#34;',
  ])('fails on %j', (text) => {
    expect(badEndings({ x: { a: text } }, 'test')).toEqual(['test.x.a']);
  });

  it('passes an internal quotation followed by a period', () => {
    expect(badEndings({ x: { a: 'Le dicen "el camello".' } }, 'test')).toEqual([]);
  });
});

describe('content registries', () => {
  it.each<[string, Record<string, unknown>]>([
    ['PROVINCE_CONTENT', PROVINCE_CONTENT],
    ['CITY_CONTENT', CITY_CONTENT],
    ['AIRPORT_ROUTES', Object.fromEntries(AIRPORT_ROUTES.map((r) => [r.slug, r]))],
    ['SERVICE_CONTENT', SERVICE_CONTENT],
  ])('%s: no text ends in a quote, guillemet or bracket', (name, registry) => {
    expect(Object.keys(registry).length).toBeGreaterThan(0);
    expect(badEndings(registry, name)).toEqual([]);
  });
});

// TG-129 part 2: each of the 42 place pages shows one paragraph of its own copy,
// the intro. Two intros that share most of their words read as the same page
// (the Las Tunas province and city did, at 0.66 of their words).
function words(text: string): Set<string> {
  return new Set(text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{4,}/g) ?? []);
}

function similarity(a: string, b: string): number {
  const x = words(a);
  const y = words(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / (x.size + y.size - shared);
}

/** Pairs of intros that share half of their words or more. */
function lookAlike(entries: [string, string][]): string[] {
  const out: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      if (similarity(entries[i][1], entries[j][1]) >= 0.5) out.push(`${entries[i][0]} ~ ${entries[j][0]}`);
    }
  }
  return out;
}

const PLACE_INTROS: [string, string][] = [
  ...Object.entries(PROVINCE_CONTENT).map(([k, v]): [string, string] => [`PROVINCE_CONTENT.${k}`, v.intro]),
  ...Object.entries(CITY_CONTENT).map(([k, v]): [string, string] => [`CITY_CONTENT.${k}`, v.intro]),
];

describe('place copy (TG-129 part 2)', () => {
  it('the similarity check catches two intros that say the same', () => {
    expect(lookAlike([
      ['a', 'TriciGo acerca el transporte bajo demanda a Artemisa: pide un triciclo, una moto o un auto y conoce el precio antes de confirmar.'],
      ['b', 'TriciGo acerca el transporte bajo demanda a Granma: pide un triciclo, una moto o un auto y conoce el precio antes de confirmar.'],
    ])).toEqual(['a ~ b']);
  });

  it('every province and city has its own intro, the two Las Tunas included', () => {
    expect(PLACE_INTROS).toHaveLength(42);
    expect(lookAlike(PLACE_INTROS)).toEqual([]);
    expect(PROVINCE_CONTENT.las_tunas.intro).not.toBe(CITY_CONTENT.las_tunas.intro);
  });

  it('no place page keeps filler paragraphs, an electric claim, a fixed price or a dash', () => {
    const fields = (name: string, registry: Record<string, object>) =>
      Object.entries(registry).flatMap(([slug, entry]) => strings(entry, `${name}.${slug}`));
    const all = [...fields('PROVINCE_CONTENT', PROVINCE_CONTENT), ...fields('CITY_CONTENT', CITY_CONTENT)];
    expect(all.filter(([path]) => path.includes('bodyParagraphs'))).toEqual([]);
    const bad = all
      .filter(([, text]) => /el[ée]ctric|lo que ves al confirmar es lo que pagas|—/i.test(visible(text)))
      .map(([path]) => path);
    expect(bad).toEqual([]);
  });

  it('a price depends on the hour, distance and vehicle, never on the zone', () => {
    const answers = [...Object.values(PROVINCE_CONTENT), ...Object.values(CITY_CONTENT)].flatMap((c) => c.faqs.map((f) => f.a));
    expect(answers.filter((a) => /precio depende de[^.]*\bla zona\b/i.test(a))).toEqual([]);
  });
});

// TG-307. These answers remain visible even when the fare schedule cannot load.
describe.each([
  ['province', PROVINCE_CONTENT],
  ['city', CITY_CONTENT],
] as const)('%s fare copy', (_, places) => {
  it('does not promise a final total before the ride', () => {
    const claims = /sorpresas?|pagas lo que viste|te dice cuánto vas a pagar|mira cuánto pagas|te clav(?:a|e|en)\b|costo exacto|sabes (?:exactamente )?cuánto (?:vas a pagar|pagarás|cuesta|costará)/i;
    const misleading = Object.entries(places).flatMap(([slug, place]) =>
      [place.metaDescription, place.intro, ...place.faqs.map(({ a }) => a)]
        .filter((line) => claims.test(visible(line)))
        .map((line) => [slug, line]),
    );
    expect(misleading).toEqual([]);
  });

  it('explains the estimate, time of day and possible wait when asked how much a ride costs', () => {
    const questions = Object.values(places).flatMap(({ faqs }) => faqs)
      .filter(({ q }) => /cuánto (?:cuesta|voy a pagar)|\bprecio\b/i.test(q));
    expect(questions.length).toBeGreaterThan(0);
    for (const { q, a } of questions) {
      expect.soft(a, q).toMatch(/estimad[oa] en CUP/i);
      expect.soft(a, q).toMatch(/\bhora(?:rio)?\b/i);
      expect.soft(a, q).toMatch(/\bespera\b/i);
    }
  });
});
