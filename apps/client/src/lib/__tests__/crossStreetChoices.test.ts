import { describe, expect, it } from 'vitest';
import { selectSearchRows, type SearchRow } from '../searchRowSelection';

function completion(address: string) {
  return { address, displayName: address, latitude: NaN, longitude: NaN, priority: 4, source: 'poi', needsResolution: true };
}

describe('Cross-street choice identity', () => {
  const first = completion('Infanta e/ Reina');
  const next = completion('Infanta e/ Zanja');
  const place: SearchRow = {
    address: first.address, latitude: 23.134, longitude: -82.38, priority: 4, source: 'poi',
  };

  it('keeps the first copy of a repeated choice, then fills the cap in order', () => {
    const rows = [first, { ...first }, next, completion('Infanta e/ Carlos III')];
    const shown = selectSearchRows(rows, 2);
    expect(shown).toEqual([first, next]);
    expect(shown[0]).toBe(first);
  });

  it('keeps a located result separate from an identically named text choice', () => {
    expect(selectSearchRows([place, first], 6)).toEqual([place, first]);
  });

  it('does not remove a saved point because a completion shares its name', () => {
    const saved = { ...place, priority: 2, source: 'saved' };
    expect(selectSearchRows([saved, first], 6)).toEqual([saved, first]);
  });
});
