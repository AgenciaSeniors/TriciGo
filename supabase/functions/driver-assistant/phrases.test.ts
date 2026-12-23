import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUIDES } from './guides.ts';
import { GREETINGS, LIGHT, numbered, OPENINGS, PHRASES, sentences } from './phrases.ts';
import { CHARACTERS, LOCALES } from './types.ts';

const ours = [
  ...Object.entries(OPENINGS).flatMap(([id, by]) => CHARACTERS.map((character) => [`${id} (${character})`, by[character]] as const)),
  ...Object.entries(PHRASES).map(([id, phrase]) => [id, phrase.text] as const),
];
/** The first twelve, as 00800 publishes them. */
const FAQS = [...readFileSync(new URL('../../migrations/00800_support_faqs.sql', import.meta.url), 'utf8').matchAll(/^ {3}'((?:[^']|'')+)',$/gm)].map((match) => match[1]!.replaceAll("''", "'"));

describe('the words of La Piquera', () => {
  it.each(ours)('%s: in the three languages, whole and short', (_id, text) => {
    for (const locale of LOCALES) {
      expect(text[locale]).toMatch(/^[\p{Lu}¡¿][^\n]*[.!?]$/u);
      expect(text[locale].length).toBeLessThanOrEqual(170);
    }
    expect(new Set(LOCALES.map((locale) => text[locale])).size).toBeGreaterThan(1);
  });
  it('has ids that do not repeat, and no figure but the number of the police', () => {
    expect(Object.keys(OPENINGS).filter((id) => id in PHRASES)).toEqual([]);
    expect([...GREETINGS, ...LIGHT].filter((id) => !(id in OPENINGS))).toEqual([]);
    for (const [, text] of ours) for (const locale of LOCALES) expect(text[locale].replace('106', '')).not.toMatch(/\d/);
    for (const locale of LOCALES) expect(PHRASES.sos!.text[locale]).toContain('106');
  });
});

describe('a published text, in sentences', () => {
  it('leaves out the numbers of the lists and the headings', () => {
    expect(sentences('Si no puedes conectarte:\n\n1. Revisa el saldo. ¿Sigue igual? Abre un ticket.\n- Entra en tricigo.com/recargar con tu número, p. ej. el de siempre\n\n2.  Fin!')).toEqual([
      'Revisa el saldo.', '¿Sigue igual?', 'Abre un ticket.', 'Entra en tricigo.com/recargar con tu número, p. ej. el de siempre', 'Fin!',
    ]);
    expect(numbered('topup', 'Una. Dos.')).toEqual([['topup.1', 'Una.'], ['topup.2', 'Dos.']]);
    expect(sentences('')).toEqual([]);
  });
  it.each(LOCALES)('every guide, whole and in sentences that can be read on their own (%s)', (locale) => {
    for (const guide of GUIDES) {
      const parts = sentences(guide.text[locale]);
      expect(parts.length).toBeGreaterThan(2);
      for (const part of parts) expect(part).toMatch(/^[\p{Lu}¡¿«"“\d][^\n]{4,189}[.!?]$/u);
      const words = (text: string) => text.replace(/^\s*(?:\d+\.|[-•])\s+/gm, '').replace(/^.*:$/gm, '').split(/\s+/).filter(Boolean);
      expect(words(parts.join(' '))).toEqual(words(guide.text[locale]));
    }
  });
  it('the published questions too: an answer is five sentences at most', () => {
    expect(FAQS.length).toBe(72);
    for (const text of FAQS) for (const part of sentences(text)) expect(part).toMatch(/^[\p{Lu}¡¿][^\n]+[.!?]$/u);
    expect(Math.max(...FAQS.map((text) => sentences(text).length))).toBeLessThanOrEqual(5);
  });
});
