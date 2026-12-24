import { describe, expect, it } from 'vitest';
import { MAP_CREDIT_SIDE, mapCredit, type MapCreditPlace } from '../mapCredit';

const bottomOf = (place?: MapCreditPlace) => mapCredit(place).logoPosition.bottom;

describe('mapCredit', () => {
  it('turns both on, side by side in the bottom left corner', () => {
    expect(mapCredit()).toEqual({
      logoEnabled: true,
      attributionEnabled: true,
      logoPosition: { bottom: 8, left: 8 },
      attributionPosition: { bottom: 8, left: 96 },
    });
  });

  it('puts the "i" in the other corner when a label sits between them', () => {
    expect(mapCredit({ covered: 374, apart: true }).attributionPosition).toEqual({ bottom: 382, right: 8 });
    expect(MAP_CREDIT_SIDE).toBe(104);
  });

  it.each<[string, MapCreditPlace, number]>([
    ['over a sheet', { covered: 374 }, 382],
    ['in whole points: Android drops the rest', { covered: 376.6 }, 385],
    ['from the safe area on iOS', { covered: 374, safeBottom: 34 }, 348],
    ['never under the edge', { covered: 0, safeBottom: 34 }, 0],
    ['on the map under a banner taller than it', { covered: 224, mapHeight: 192 }, 160],
    ['capped by the map before the safe area comes off', { covered: 224, mapHeight: 192, safeBottom: 34 }, 126],
    ['with nothing measured yet', { covered: null, mapHeight: null }, 8],
    ['with a height that is not a number', { covered: Number.NaN, mapHeight: Number.NaN }, 8],
  ])('%s', (_name, place, bottom) => {
    expect(bottomOf(place)).toBe(bottom);
  });
});
