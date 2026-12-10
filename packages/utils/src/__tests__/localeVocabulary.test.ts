// ============================================================
// One word for each thing, in the language of the text (TG-92).
//
// Reading the texts of the three apps on 2026-12-10 found words that the rest
// of the app says another way: "recarga tu wallet" next to "billetera", "En
// camino al pickup", "Recharge" next to "Top up", "email" next to "e-mail".
// This guard reads every text of the rider, driver, web and shared namespaces
// and fails if one of them comes back. The admin panel is for the team and is
// out of it.
// ============================================================
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCALES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../i18n/src/locales');
const NAMESPACES = ['rider', 'driver', 'common', 'web'];

/** language, the word that must not appear, and what the apps say instead. */
const WORDS: Array<[lang: string, word: RegExp, instead: string]> = [
  ['es', /\bwallet\b/i, 'billetera'],
  ['es', /\bpickup\b/i, 'recogida, pasajero'],
  ['es', /\bfeedback\b/i, 'calificación, comentario'],
  ['es', /\bremover\b/i, 'quitar'],
  ['es', /\bbalance\b/i, 'saldo'],
  ['en', /\brecharg\w*/i, 'top up, top-up'],
  ['pt', /\bemail\b/i, 'e-mail'],
];

/** The text a person reads: without {{values}} and web addresses. */
const visible = (text: string) => text.replace(/\{\{[^}]*\}\}/g, '').replace(/\b[\w-]+\.com\S*/g, '');

function texts(node: unknown, path: string, out: Array<[key: string, text: string]>): void {
  if (typeof node === 'string') out.push([path, visible(node)]);
  else if (node && typeof node === 'object') {
    for (const [key, child] of Object.entries(node)) texts(child, path ? `${path}.${key}` : key, out);
  }
}

describe.each(WORDS)('%s texts', (lang, word, instead) => {
  it(`do not say ${word} (they say: ${instead})`, () => {
    const found: string[] = [];
    let read = 0;
    for (const ns of NAMESPACES) {
      const all: Array<[string, string]> = [];
      texts(JSON.parse(readFileSync(join(LOCALES_DIR, lang, `${ns}.json`), 'utf8')), '', all);
      read += all.length;
      for (const [key, text] of all) if (word.test(text)) found.push(`${ns}:${key} "${text}"`);
    }
    expect(read).toBeGreaterThan(3000);
    expect(found).toEqual([]);
  });
});
