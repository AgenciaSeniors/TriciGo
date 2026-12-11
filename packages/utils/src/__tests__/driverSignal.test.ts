import { describe, expect, it } from 'vitest';
import { hasRecentSignal } from '../driverSignal';

const NOW = Date.parse('2026-12-10T12:00:00Z');

describe('hasRecentSignal', () => {
  it('holds up to 3 minutes after the last heartbeat', () => {
    expect(hasRecentSignal('2026-12-10T11:57:00Z', NOW)).toBe(true);
    expect(hasRecentSignal('2026-12-10T11:56:59Z', NOW)).toBe(false);
  });

  it('is false without a heartbeat that can be read', () => {
    for (const at of [null, undefined, '', 'nope']) expect(hasRecentSignal(at, NOW)).toBe(false);
  });
});
