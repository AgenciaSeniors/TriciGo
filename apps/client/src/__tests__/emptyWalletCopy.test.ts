import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { bootI18n } from '../lib/i18nStartup';

// TG-111: the empty TriciCoin wallet said "Compra créditos de viaje o pide un
// viaje para ver movimientos aquí". A cash ride leaves no wallet movement, so a
// rider who paid in cash waited for a movement that never came. The text names
// what does show up (TriciCoin) and says that cash rides do not.

const KEY = 'wallet.no_transactions_first_desc';

const EXPECTED = {
  es: { cash: /efectivo/i, promise: /pide un viaje/i },
  en: { cash: /cash/i, promise: /request a ride/i },
  pt: { cash: /dinheiro/i, promise: /peça uma viagem/i },
} as const;

function tr(lng: string): string {
  return i18n.getFixedT(lng, 'common')(KEY) as string;
}

beforeAll(async () => {
  await bootI18n();
});

describe('empty wallet copy', () => {
  it.each(Object.entries(EXPECTED))('%s names TriciCoin and says cash rides do not show', (lng, words) => {
    const text = tr(lng);
    expect(text).not.toBe(KEY);
    expect(text).toContain('TriciCoin');
    expect(text).toMatch(words.cash);
    expect(text).not.toMatch(words.promise);
  });

  it('the screen fallbacks say the same as the Spanish locale', () => {
    const code = readFileSync(fileURLToPath(new URL('../../app/(tabs)/wallet.tsx', import.meta.url)), 'utf8');
    const fallbacks = [...code.matchAll(/t\('wallet\.no_transactions_first_desc', \{ defaultValue: '([^']+)' \}\)/g)].map(
      (m) => m[1],
    );
    expect(fallbacks.length).toBeGreaterThan(0);
    for (const fallback of fallbacks) expect(fallback).toBe(tr('es'));
  });
});
