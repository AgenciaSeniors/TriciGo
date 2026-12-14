// ============================================================
// The support page's texts exist in the three admin locales (TG-94).
//
// A key missing from every locale passes check:i18n (the locales still match
// each other), and the page shows its Spanish defaultValue in English and
// Portuguese: the cross-review found "Ver el viaje" on the English panel.
//
// The page is read as source, like seoTitles.test.ts in the web: its keys are
// the literal first argument of each t() call.
// ============================================================

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const page = readFileSync(resolve(__dirname, '../../app/support/page.tsx'), 'utf8');
const keys = [...new Set([...page.matchAll(/\bt\(\s*['"]([a-z_]+\.[a-z0-9_.]+)['"]/g)].map((m) => m[1]!))];

function locale(code: string): Record<string, unknown> {
  const path = resolve(__dirname, `../../../../../packages/i18n/src/locales/${code}/admin.json`);
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function lookup(tree: Record<string, unknown>, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), tree);
}

describe('support page copy', () => {
  it('finds the keys it checks', () => {
    // A pattern that matches nothing would pass forever.
    expect(keys).toContain('support.ticket_ride');
    expect(keys).toContain('support.ticket_not_found');
    expect(keys.length).toBeGreaterThan(20);
  });

  for (const code of ['es', 'en', 'pt']) {
    it(`every key the page uses is in ${code}/admin.json`, () => {
      const tree = locale(code);
      expect(keys.filter((key) => typeof lookup(tree, key) !== 'string')).toEqual([]);
    });
  }

  it('the ride link and the missing-ticket notice are translated', () => {
    expect(lookup(locale('en'), 'support.ticket_ride')).toBe('See the ride');
    expect(lookup(locale('pt'), 'support.ticket_ride')).toBe('Ver a viagem');
    expect(lookup(locale('en'), 'support.ticket_not_found')).toBe('That ticket no longer exists.');
    expect(lookup(locale('pt'), 'support.ticket_not_found')).toBe('Esse ticket não existe mais.');
  });
});
