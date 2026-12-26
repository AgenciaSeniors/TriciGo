import { describe, expect, it } from 'vitest';
import { TERMS_RO_BASED_ON, TERMS_RO_BODY } from './driver-contract';

describe('the Romanian terms of the driver contract (TG-32)', () => {
  it('has the 18 sections of the Spanish text, in order', () => {
    const numbers = [...TERMS_RO_BODY.matchAll(/^(\d+)\. \S/gm)].map((m) => Number(m[1]));
    expect(numbers).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
  });

  it('prints the date of the Spanish version it translates', () => {
    const date = new Date(`${TERMS_RO_BASED_ON}T12:00:00Z`).toLocaleDateString('ro-RO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    expect(TERMS_RO_BODY).toContain(`Ultima actualizare: ${date}\n`);
  });
});
