import { describe, expect, it } from 'vitest';
import { isRecentReading, MEASURED_BEFORE_MS, newerReading, pickupNeedsConfirmation, PICKUP_NEAR_M, positionReading, POSITION_RECENT_MS, type PositionReading } from '../positionReading';

/** The uptime of the phone. */
const NOW = 5_000_000;
const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const north = (meters: number) => ({ ...CAPITOLIO, latitude: CAPITOLIO.latitude + meters / 111_195 });
const at = (askedAt: number, coords = CAPITOLIO): PositionReading => ({ ...coords, askedAt });
/** The longest after the question that an answer is surely not older than POSITION_RECENT_MS. */
const LAST_MS = 115_000;

describe('positionReading', () => {
  it('is as old as the question, whatever the date the phone wrote on it', () => {
    expect(positionReading({ coords: CAPITOLIO }, NOW - 4_000)).toEqual(at(NOW - 4_000));
  });

  it('one that can be off by more than what it is compared with says nothing', () => {
    const within = (accuracy: number | null) => positionReading({ coords: { ...CAPITOLIO, accuracy } }, NOW);
    expect(within(PICKUP_NEAR_M)).toEqual(at(NOW));
    expect(within(null)).toEqual(at(NOW));
    // The phone gives only its approximate location: the same point, also after walking away.
    expect(within(2_000)).toBeNull();
  });

  it('a point that is not a number is not a position', () => {
    expect(positionReading({ coords: { latitude: NaN, longitude: -82 } }, NOW)).toBeNull();
    expect(positionReading({ coords: { latitude: 23, longitude: NaN } }, NOW)).toBeNull();
  });
});

describe('newerReading', () => {
  it('goes by when each was asked, in whatever order they arrive', () => {
    const older = at(NOW - 60_000);
    const newer = at(NOW, north(500));
    expect(newerReading(older, newer)).toBe(newer);
    expect(newerReading(newer, older)).toBe(newer);
    expect(newerReading(null, older)).toBe(older);
    expect(newerReading(older, null)).toBe(older);
    expect(newerReading(null, null)).toBeNull();
  });
});

describe('isRecentReading', () => {
  it.each([
    [0, true], [LAST_MS, true], [LAST_MS + 1, false], [POSITION_RECENT_MS, false],
    // An age that cannot be is not a young one.
    [-1, false], [-POSITION_RECENT_MS, false], [NaN, false],
  ])('asked %d ms ago: %s', (age, recent) => {
    expect(isRecentReading(at(NOW - age), NOW)).toBe(recent);
  });

  // Codex, third review: measured 4 s before the question, and the tap 119 s after it.
  it('one that can be older than two minutes is not recent, whatever it was measured before the question', () => {
    expect(MEASURED_BEFORE_MS + LAST_MS).toBe(POSITION_RECENT_MS);
    expect(isRecentReading(at(NOW - 119_000), NOW)).toBe(false);
  });

  it('nothing known is not recent', () => expect(isRecentReading(null, NOW)).toBe(false));
});

describe('pickupNeedsConfirmation', () => {
  const bookingId = 1;
  const unchosen = { location: CAPITOLIO };
  const asks = (pickup: Parameters<typeof pickupNeedsConfirmation>[0], latest: PositionReading | null) =>
    pickupNeedsConfirmation(pickup, latest, NOW, bookingId);

  it('never asks about a pickup the rider chose', () => {
    expect(asks({ location: CAPITOLIO, chosenFor: bookingId }, null)).toBe(false);
    expect(asks({ location: CAPITOLIO, chosenFor: bookingId }, at(NOW, north(5_000)))).toBe(false);
    expect(asks(null, null)).toBe(false);
  });

  it('asks without proof of a choice in this booking, including a choice in an earlier one', () => {
    expect(asks(unchosen, null)).toBe(true);
    expect(asks({ ...unchosen, chosenFor: 2 }, null)).toBe(true);
  });

  it('asks when nothing recent says where the phone is', () => {
    expect(asks(unchosen, null)).toBe(true);
    expect(asks(unchosen, at(NOW - LAST_MS))).toBe(false);
    expect(asks(unchosen, at(NOW - LAST_MS - 1))).toBe(true);
  });

  it('asks when the phone is somewhere else', () => {
    expect(asks(unchosen, at(NOW, north(PICKUP_NEAR_M - 2)))).toBe(false);
    expect(asks(unchosen, at(NOW, north(PICKUP_NEAR_M + 2)))).toBe(true);
  });
});
