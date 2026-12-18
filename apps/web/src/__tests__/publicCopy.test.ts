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
