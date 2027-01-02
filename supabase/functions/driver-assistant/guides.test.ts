import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGuides, OUTPUT } from '../../../scripts/assistant/guides.mjs';
import { GUIDES } from './guides.ts';
import { LOCALES } from './types.ts';

describe('what the assistant knows about the app', () => {
  it('is today\'s driver guides: run `node scripts/assistant/guides.mjs` after changing one', () => {
    expect(readFileSync(OUTPUT, 'utf8').replace(/\r\n/g, '\n')).toBe(buildGuides());
  });
  it('is in the three languages, with ids that do not repeat', () => {
    expect(GUIDES.length).toBeGreaterThan(30);
    expect(new Set(GUIDES.map((guide) => guide.id)).size).toBe(GUIDES.length);
    for (const guide of GUIDES) for (const locale of LOCALES) {
      expect(guide.title[locale]).toBeTruthy();
      expect(guide.text[locale].length).toBeGreaterThan(80);
    }
  });
  // The function is published before the app that has their voices, and answers the one of today too.
  it('speaks of the voices only to who sees their button', () => {
    const { text } = GUIDES.find(({ id }) => id === 'ayuda/asistente')!;
    const about = { es: /altavoz|saluda|grabación/, en: /speaker|greets|recording/, pt: /alto-falante|cumprimenta|gravação/ };
    for (const locale of LOCALES) {
      const sentences = text[locale].split(/(?<=\.)\s/).filter((sentence) => about[locale].test(sentence));
      expect(sentences).toEqual([expect.stringMatching(/^(Si ves un botón|If you see a speaker button|Se você vê um botão)/)]);
    }
  });
});
