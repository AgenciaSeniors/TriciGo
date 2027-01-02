import { describe, expect, it } from 'vitest';
import { fixedPlaceNamed, quoteMoment } from '../quoteRequest';

const NOW = Date.parse('2026-12-24T20:00:00Z'); // 16:00 in Cuba

describe('when a quote is for', () => {
  it.each([
    [null, null], ['', null], ['cuando sea', null], ['2026-02-30T10:00', null],
    ['2026-12-24T15:58', null], // two minutes ago
    ['2026-12-24T16:10', null], // in ten minutes: now
    ['2026-12-24T17:00', '2026-12-24T21:00:00.000Z'],
    ['2026-12-29T05:00', '2026-12-29T09:00:00.000Z'],
    // Too far to schedule it, and the price can still be shown.
    ['2027-01-20T05:00', '2027-01-20T09:00:00.000Z'],
  ])('%s', (when, expected) => { expect(quoteMoment(when, NOW)?.toISOString() ?? null).toBe(expected); });
});

describe('a place by its name', () => {
  it.each([
    ['mi casa', 'home'], ['Casa', 'home'], ['home', 'home'], ['my house', 'home'], ['a minha casa', 'home'], ['mi trabajo', 'work'], ['el trabajo', 'work'], ['work', 'work'], ['o trabalho', 'work'],
    ['casa de mi tía', null], ['Casa de las Américas', null], ['Parque Central', null], ['', null], [null, null],
  ])('%s', (text, expected) => { expect(fixedPlaceNamed(text)).toBe(expected); });
});
