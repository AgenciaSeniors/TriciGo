import { describe, expect, it } from 'vitest';
import { stopsForSummary } from '../rideStops';

// QA R6-08: the finished ride did not show its stop.
describe('stopsForSummary', () => {
  const label = (n: number) => `Parada ${n}`;

  it('orders the stops and labels them', () => {
    expect(
      stopsForSummary(
        [
          { sort_order: 2, address: 'Malecón' },
          { sort_order: 1, address: 'Coppelia, Calle 23 e/ Calle K y Calle L' },
        ],
        label,
      ),
    ).toEqual([
      { address: 'Coppelia, Calle 23 e/ Calle K y Calle L', label: 'Parada 1' },
      { address: 'Malecón', label: 'Parada 2' },
    ]);
  });

  it('skips stops without an address', () => {
    expect(stopsForSummary([{ sort_order: 1, address: '  ' }], label)).toEqual([]);
  });

  it('no stops, no rows', () => {
    expect(stopsForSummary([], label)).toEqual([]);
  });
});
