import { describe, expect, it } from 'vitest';
import { latestRead } from '../latestRead';

describe('latestRead (TG-110 m3 B2)', () => {
  it('only the newest read is current', () => {
    const gate = latestRead();
    const first = gate.begin();
    const second = gate.begin();
    expect(gate.isCurrent(first)).toBe(false);
    expect(gate.isCurrent(second)).toBe(true);
  });

  it('after the effect ends, no earlier read is current', () => {
    const gate = latestRead();
    const read = gate.begin();
    gate.end();
    expect(gate.isCurrent(read)).toBe(false);
    expect(gate.isCurrent(gate.begin())).toBe(true);
  });
});
