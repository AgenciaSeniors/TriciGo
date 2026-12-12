// TG-96 point 13: the wait box says the free time left and counts on the clock it is given.
import { describe, expect, it } from 'vitest';
import { waitReading } from '../waitReading';

const AT = '2026-12-08T15:00:00.000Z';
const at = Date.parse(AT);

describe('waitReading', () => {
  it('waits for driver_arrived_at instead of counting from nothing', () => {
    expect(waitReading(null, 5, at)).toEqual({ kind: 'pending' });
    expect(waitReading('not a date', 5, at)).toEqual({ kind: 'pending' });
  });

  it('says the free time left', () => {
    expect(waitReading(AT, 5, at + 108_000)).toEqual({ kind: 'free', elapsed: '01:48', freeLeft: '03:12' });
  });

  it('counts the whole minutes past the free ones, the way the server does', () => {
    expect(waitReading(AT, 5, at + 5 * 60_000)).toEqual({ kind: 'charging', elapsed: '05:00', pastFreeMinutes: 0 });
    expect(waitReading(AT, 5, at + 7 * 60_000 + 30_000)).toEqual({ kind: 'charging', elapsed: '07:30', pastFreeMinutes: 2 });
  });

  it('starts at 0 on a clock behind the server', () => {
    expect(waitReading(AT, 5, at - 30_000)).toEqual({ kind: 'free', elapsed: '00:00', freeLeft: '05:00' });
  });
});
