// ============================================================
// Guardrail: no locale string carries a '?' where an accented letter was.
//
// #1502 (TG-10) shipped ten guest-ride strings written through a tool that
// could not encode the accents, so each accented letter became '?':
// "Llamar a quien pidi? el viaje" on the driver's trip screen,
// "Digite um n?mero com o c?digo do pa?s" in the Portuguese booking form.
// copyAccents.test.ts did not see them: it looks for words written without
// their accent, and "pidi?" is not one of them.
//
// A lost accent leaves a '?' glued to letters on both sides ("n?mero"), or a
// '?' that ends a word and is followed by a lowercase word ("pidi? el",
// "j? chegou"). A real question mark is followed by a space and a capital,
// a quote, or the end of the string. U+FFFD, the replacement character, is
// never correct either.
// ============================================================

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '../../../..');
const LOCALES = join(REPO, 'packages/i18n/src/locales');

const LOST_ACCENT = /\p{L}\?\p{L}|\p{L}\? \p{Ll}|�/u;

function hasLostAccent(text: string): boolean {
  // A URL's query delimiter is valid even when letters touch both sides.
  return LOST_ACCENT.test(text.replace(/https?:\/\/[^\s<>"']+/giu, ''));
}

function brokenStrings(value: unknown, key: string, out: string[]): void {
  if (typeof value === 'string') {
    if (hasLostAccent(value)) out.push(`${key} = ${value}`);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) brokenStrings(v, key ? `${key}.${k}` : k, out);
  }
}

describe('locale strings keep their accented letters', () => {
  it('has no "?" standing for a lost accent and no replacement character', () => {
    const found: string[] = [];
    for (const locale of readdirSync(LOCALES)) {
      for (const file of readdirSync(join(LOCALES, locale))) {
        if (!file.endsWith('.json')) continue;
        const json: unknown = JSON.parse(readFileSync(join(LOCALES, locale, file), 'utf8'));
        brokenStrings(json, `${locale}/${file}`, found);
      }
    }
    expect(found).toEqual([]);
  });

  it.each([
    ['Llamar a quien pidi? el viaje', true],
    ['Digite um n?mero com o c?digo do pa?s.', true],
    ['Voc? j? tem uma viagem ativa.', true],
    ['texto con �', true],
    ['¿Confirmas el viaje? Te avisamos al llegar.', false],
    ['Did the driver arrive?', false],
    ['Learn more: https://tricigo.com/help?lang=en.', false],
    ['Saiba mais: https://tricigo.com/ajuda?idioma=pt.', false],
    ['¿Seguro?', false],
    ['Confirma? "Sim"', false],
  ])('flags %j: %s', (text, broken) => {
    expect(hasLostAccent(text)).toBe(broken);
  });
});
