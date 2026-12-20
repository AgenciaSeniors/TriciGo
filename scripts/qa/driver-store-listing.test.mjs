// TG-437. Check the text intended for each Google Play field, excluding Markdown headings.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const fields = [
  { es: 'Nombre de la app', en: 'App Name', limit: 30 },
  { es: 'Descripción corta', en: 'Short Description', limit: 80 },
  { es: 'Descripción larga', en: 'Full Description', limit: 4000 },
];

for (const locale of ['es', 'en']) {
  const file = new URL(`../../apps/driver/store-metadata/${locale}/listing.md`, import.meta.url);
  const sections = readFileSync(file, 'utf8').split(/^## /m).slice(1);
  for (const field of fields) {
    const name = field[locale];
    test(`driver store listing (${locale}) — ${name}`, () => {
      const matches = sections.filter(section => section.split(/\r?\n/, 1)[0].split(' (')[0] === name);
      assert.equal(matches.length, 1, 'Expected exactly one field');
      const text = matches[0].split(/\r?\n/).slice(1).join('\n').trim();
      const length = Array.from(text).length;
      assert.ok(length > 0 && length <= field.limit, `${length} characters, expected 1 to ${field.limit}`);
    });
  }
}
