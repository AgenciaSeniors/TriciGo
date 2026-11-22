import { describe, expect, it, vi } from 'vitest';
import { capSearchResults } from '../addressSearch';
import { joinAddressParts } from '../addressParts';
import { balanceUsdValue } from '../currency';
import { formatArrivalTime } from '../date';
import { isRideChatOpen } from '../rideChat';

// QA round 6 (2026-11-22): R6-01, R6-02, R6-05, R6-06 and R2-09.

describe('joinAddressParts (R6-02)', () => {
  it('does not repeat a city the address already ends with', () => {
    expect(
      joinAddressParts(' Calle 129 #14402 /144 y 146, Reparto Reynold García, Matanzas', 'Matanzas', 'Matanzas'),
    ).toBe('Calle 129 #14402 /144 y 146, Reparto Reynold García, Matanzas');
  });

  it('collapses a municipality equal to its province', () => {
    expect(joinAddressParts('Peñas altas', 'Matanzas', 'Matanzas')).toBe('Peñas altas, Matanzas');
  });

  it('keeps different parts, even when one contains the other', () => {
    expect(joinAddressParts('402 Oficios', 'La Habana Vieja', 'La Habana')).toBe('402 Oficios, La Habana Vieja, La Habana');
  });

  it('compares without accents or case', () => {
    expect(joinAddressParts('Calle X, camaguey', 'Camagüey', 'Camagüey')).toBe('Calle X, camaguey');
  });

  it('also drops a repetition that comes inside the address (cross-review v2 R1-03)', () => {
    expect(joinAddressParts('Calle X, Matanzas, Matanzas', 'Matanzas', 'Matanzas')).toBe('Calle X, Matanzas');
    expect(joinAddressParts('Calle X, CAMAGÜEY,  camaguey ', 'Camagüey', null)).toBe('Calle X, CAMAGÜEY');
  });

  it('keeps a repetition that is not consecutive', () => {
    expect(joinAddressParts('Matanzas, Calle X', 'Matanzas', null)).toBe('Matanzas, Calle X, Matanzas');
  });

  it('skips empty parts', () => {
    expect(joinAddressParts(null, 'Habana del Este', 'La Habana')).toBe('Habana del Este, La Habana');
    expect(joinAddressParts('  ', null, undefined)).toBe('');
  });
});

describe('capSearchResults (R6-01)', () => {
  const row = (name: string) => ({ place_name: name, latitude: 23, longitude: -82 });
  const ranked = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(row);
  const ours = ranked[6]!;

  it('national search: our best local row takes the last slot when the cap left it out', () => {
    const out = capSearchResults(ranked, 6, [ours], true);
    expect(out).toHaveLength(6);
    expect(out.slice(0, 5)).toEqual(ranked.slice(0, 5));
    expect(out[5]).toBe(ours);
  });

  it('national search: nothing moves when our best row is already inside the cap', () => {
    expect(capSearchResults(ranked, 6, [ranked[2]!, ours], true)).toEqual(ranked.slice(0, 6));
  });

  it('with an origin in Cuba, the distance ranking decides alone', () => {
    expect(capSearchResults(ranked, 6, [ours], false)).toEqual(ranked.slice(0, 6));
  });

  it('without local rows it is a plain cap', () => {
    expect(capSearchResults(ranked, 6, undefined, true)).toEqual(ranked.slice(0, 6));
    expect(capSearchResults(ranked, 6, [], true)).toEqual(ranked.slice(0, 6));
  });

  it('does not add a row that is not in the ranked list (deduped away)', () => {
    expect(capSearchResults(ranked, 6, [row('x')], true)).toEqual(ranked.slice(0, 6));
  });

  it('first local row deduped away, second survives outside the cap: the second takes the slot', () => {
    // Cross-review R1-02: the web components passed only the first POI.
    const out = capSearchResults(ranked, 6, [row('x'), { ...ours }], true);
    expect(out).toHaveLength(6);
    expect(out[5]).toBe(ours); // matched by name and coordinates, returns the ranked row
  });
});

describe('formatArrivalTime (R6-05)', () => {
  it('uses Cuba time, not the phone time zone, and Spanish a. m./p. m.', () => {
    // 04:20 UTC is 00:20 in Havana (UTC−4 until 2027-11-07).
    const out = formatArrivalTime(4, new Date('2026-11-22T04:20:00Z'));
    expect(out).toMatch(/^12:24\s?a\.\s?m\.$/);
    expect(out).not.toMatch(/AM|PM/);
  });

  it('pins the 12-hour cycle instead of leaving it to the ICU', () => {
    // CI (Node 20) resolved hour12: true to h11 for 'es' and printed "0:24 a. m.".
    const seen: Intl.DateTimeFormatOptions[] = [];
    const Real = Intl.DateTimeFormat;
    const spy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale?: string | string[], opts?: Intl.DateTimeFormatOptions) {
      // A plain function: the code calls it with `new`.
      seen.push(opts ?? {});
      return new Real(locale, opts);
    } as typeof Intl.DateTimeFormat);
    try {
      formatArrivalTime(4, new Date('2026-11-22T04:20:00Z'));
    } finally {
      spy.mockRestore();
    }
    const opts = seen.find((o) => o.minute === '2-digit');
    expect(opts?.hourCycle).toBe('h12');
    expect(opts?.hour12).toBeUndefined();
  });

  it('afternoon arrival', () => {
    expect(formatArrivalTime(10, new Date('2026-11-22T17:05:00Z'))).toMatch(/^1:15\s?p\.\s?m\.$/);
  });
});

describe('isRideChatOpen (R6-06)', () => {
  it('open only while the ride is under way (00653)', () => {
    for (const s of ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination']) {
      expect(isRideChatOpen(s)).toBe(true);
    }
    for (const s of ['searching', 'completed', 'canceled', 'disputed', null, undefined]) {
      expect(isRideChatOpen(s)).toBe(false);
    }
  });
});

describe('balanceUsdValue (R2-09)', () => {
  it('uses the USD anchor when the wallet has one, like the wallet screen', () => {
    expect(balanceUsdValue(46253, 4871, 960)).toBeCloseTo(48.71, 2);
  });

  it('falls back to the balance over the rate without an anchor', () => {
    expect(balanceUsdValue(46253, null, 960)).toBeCloseTo(46253 / 960, 4);
  });
});
