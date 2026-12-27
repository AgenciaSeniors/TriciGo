import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GUIDES } from './guides.ts';
import { EMERGENCY_OUTSIDE, GREETINGS, GUIDES_OUTSIDE, isCondition, LIGHT, needsApproval, numbered, OPENINGS, PHRASES, reachable, sentences } from './phrases.ts';
import { CHARACTERS, LOCALES } from './types.ts';

const ours = [
  ...Object.entries(OPENINGS).flatMap(([id, by]) => CHARACTERS.map((character) => [`${id} (${character})`, by[character]] as const)),
  ...Object.entries(PHRASES).map(([id, phrase]) => [id, phrase.text] as const),
  ['the steps in danger (registering)', { es: EMERGENCY_OUTSIDE.es.split('\n')[0]!, en: EMERGENCY_OUTSIDE.en.split('\n')[0]!, pt: EMERGENCY_OUTSIDE.pt.split('\n')[0]! }] as const,
  ...Object.entries(PHRASES).flatMap(([id, phrase]) => (phrase.outside ? [[`${id} (registering)`, phrase.outside] as const] : [])),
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
    for (const locale of LOCALES) for (const said of [PHRASES.sos!.text, PHRASES.sos!.outside!]) expect(said[locale]).toContain('106');
  });
});

describe('a published text, in sentences', () => {
  it('leaves out the numbers of the lists and the headings', () => {
    expect(sentences('Si no puedes conectarte:\n\n1. Revisa el saldo. ¿Sigue igual? Abre un ticket.\n- Entra en tricigo.com/recargar con tu número, p. ej. el de siempre\n\n2.  Fin!')).toEqual([
      'Revisa el saldo.', '¿Sigue igual?', 'Abre un ticket.', 'Entra en tricigo.com/recargar con tu número, p. ej. el de siempre', 'Fin!',
    ]);
    expect(numbered('topup', 'Una. Dos.')).toEqual([['topup.1', 'Una.', null], ['topup.2', 'Dos.', null]]);
  });
  it('keeps with each sentence the heading that it is under', () => {
    expect(numbered('g', 'Entra en Perfil.\n\nSi todavía no te aprobaron:\n\nLa app no abre esa pantalla. Espera.\n\nQuitar un vehículo:\n\n1. Tócalo.')).toEqual([
      ['g.1', 'Entra en Perfil.', null], ['g.2', 'La app no abre esa pantalla.', 'Si todavía no te aprobaron:'], ['g.3', 'Espera.', 'Si todavía no te aprobaron:'], ['g.4', 'Tócalo.', 'Quitar un vehículo:'],
    ]);
    expect(['Si no ves la recarga:', 'Cuando recibas uno:', 'If you were invited:', 'When you receive one:', 'Se você foi convidado:', 'Quando você receber uma:'].every(isCondition)).toBe(true);
    expect(['Quitar un vehículo:', 'Quién recibe el SOS:', 'Sign in with your email:', 'Selfie:'].some(isCondition)).toBe(false);
  });
  it('after a step that somebody without an account cannot take, nothing else under that heading is said', () => {
    const lines = numbered('g', 'Paga la comisión. Abre TriciCoin en tu perfil. Elige el monto.\n\nSi todavía no te aprobaron:\n\nToca Contactar soporte.\n\nSi estás en línea:\n\nEspera.');
    expect(reachable(lines, 'es').map(([id]) => id)).toEqual(['g.1', 'g.4']);
    expect(reachable(numbered('g', 'Uno. Dos.'), 'pt')).toHaveLength(2);
    // The guide of the registration is theirs, whole: "carteira de motorista" is a licence, not the wallet.
    for (const locale of LOCALES) {
      const steps = numbered('G', GUIDES.find((guide) => guide.id === 'cuenta/registro')!.text[locale]);
      expect(reachable(steps, locale)).toEqual(steps);
      for (const id of GUIDES_OUTSIDE) expect(reachable(numbered('G', GUIDES.find((guide) => guide.id === id)!.text[locale]), locale).length, id).toBeGreaterThan(2);
    }
    // What the assistant itself says to them does not send them anywhere either.
    for (const locale of LOCALES) {
      for (const said of [EMERGENCY_OUTSIDE, PHRASES.sos!.outside!, PHRASES.cerrado!.text]) expect(needsApproval(said[locale], locale), said[locale]).toBe(false);
    }
  });
  it('does not cut a text of the screen that is quoted', () => {
    expect(sentences('Si ves «No se pudo confirmar el vehículo. Revisa Mis vehículos.», corrige el documento. Listo.')).toEqual([
      'Si ves «No se pudo confirmar el vehículo. Revisa Mis vehículos.», corrige el documento.', 'Listo.']);
    expect(sentences('If you see “Try again. Check it.”, wait. Then tap “Send.” Done.')).toEqual(['If you see “Try again. Check it.”, wait.', 'Then tap “Send.”', 'Done.']);
    expect(sentences('')).toEqual([]);
  });
  it.each(LOCALES)('every guide, whole and in sentences that can be read on their own (%s)', (locale) => {
    for (const guide of GUIDES) {
      const parts = sentences(guide.text[locale]);
      expect(parts.length).toBeGreaterThan(2);
      for (const part of parts) expect(part).toMatch(/^[\p{Lu}¡¿«"“\d][^\n]{4,199}[.!?][»”]?$/u);
      expect(parts.join(' ')).not.toMatch(/[.!?],/u);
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
