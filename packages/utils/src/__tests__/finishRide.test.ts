import { describe, it, expect } from 'vitest';
import { haversineDistance } from '../geo';
import { shouldOfferFinishRide, isFinishAwaitingRider, FINISH_RIDE_RADIUS_M, finishCanCharge, finishCashFallbackApplies } from '../finishRide';

const dropoff = { latitude: 23.1418, longitude: -82.3816 };
const near = { latitude: 23.1418, longitude: -82.3813 }; // ~30 m
const far = { latitude: 23.1357, longitude: -82.3666 };  // ~1.6 km

describe('shouldOfferFinishRide', () => {
  it('offers it near the destination while an earlier step shows', () => {
    for (const status of ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress'] as const) {
      expect(shouldOfferFinishRide({ status, rideMode: 'passenger', driver: near, dropoff })).toBe(true);
    }
  });
  it('not far from the destination', () => {
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'passenger', driver: far, dropoff })).toBe(false);
  });
  it('not once the app already shows the destination step', () => {
    expect(shouldOfferFinishRide({ status: 'arrived_at_destination', rideMode: 'passenger', driver: near, dropoff })).toBe(false);
  });
  it('not for cargo', () => {
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'cargo', driver: near, dropoff })).toBe(false);
  });
  it('not without a position', () => {
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'passenger', driver: null, dropoff })).toBe(false);
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'passenger', driver: near, dropoff: null })).toBe(false);
  });
  it('not with a broken position', () => {
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'passenger', driver: { latitude: NaN, longitude: NaN }, dropoff })).toBe(false);
  });
  it('not for finished rides', () => {
    for (const status of ['completed', 'canceled']) {
      expect(shouldOfferFinishRide({ status, rideMode: 'passenger', driver: near, dropoff })).toBe(false);
    }
  });
  it('respects the radius boundary', () => {
    const at90 = { latitude: dropoff.latitude + 90 / 111000, longitude: dropoff.longitude };
    const at120 = { latitude: dropoff.latitude + 120 / 111000, longitude: dropoff.longitude };
    expect(haversineDistance(at90, dropoff)).toBeLessThan(100);
    expect(haversineDistance(at120, dropoff)).toBeGreaterThan(100);
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'passenger', driver: at90, dropoff })).toBe(true);
    expect(shouldOfferFinishRide({ status: 'accepted', rideMode: 'passenger', driver: at120, dropoff })).toBe(false);
  });
  it('uses the server radius', () => {
    // Tripwire: the server (driver_finish_ride, update_ride_status_v2) uses 100 m.
    expect(FINISH_RIDE_RADIUS_M).toBe(100);
  });
});

describe('isFinishAwaitingRider', () => {
  it('true while asked and unanswered', () => {
    expect(isFinishAwaitingRider({ finish_requested_at: '2026-11-20T10:00:00Z' })).toBe(true);
  });
  it('false once answered after the request', () => {
    expect(isFinishAwaitingRider({ finish_requested_at: '2026-11-20T10:00:00Z', finish_confirmed_at: '2026-11-20T10:00:20Z' })).toBe(false);
    expect(isFinishAwaitingRider({ finish_requested_at: '2026-11-20T10:00:00Z', finish_rejected_at: '2026-11-20T10:00:20Z' })).toBe(false);
  });
  it('false when the request time does not parse', () => {
    expect(isFinishAwaitingRider({ finish_requested_at: 'garbage' })).toBe(false);
  });
  it('an answer older than the request does not clear it', () => {
    expect(isFinishAwaitingRider({ finish_requested_at: '2026-11-20T10:05:00Z', finish_rejected_at: '2026-11-20T10:00:00Z' })).toBe(true);
  });
  it('false without a request', () => {
    expect(isFinishAwaitingRider({})).toBe(false);
  });
});

describe('finishCashFallbackApplies (00697: the cash fallback after 60 s without an answer)', () => {
  it('a TriciCoin or mixed ride: the driver may collect it in cash', () => {
    expect(finishCashFallbackApplies({ payment_method: 'tricicoin' }, null)).toBe(true);
    expect(finishCashFallbackApplies({ payment_method: 'mixed' }, null)).toBe(true);
  });
  it('a company ride, a cash ride or a delivery: no fallback', () => {
    expect(finishCashFallbackApplies({ payment_method: 'tricicoin', corporate_account_id: 'c1' }, null)).toBe(false);
    expect(finishCashFallbackApplies({ payment_method: 'corporate' }, null)).toBe(false);
    expect(finishCashFallbackApplies({ payment_method: 'cash' }, null)).toBe(false);
    expect(finishCashFallbackApplies({ payment_method: 'tricicoin', ride_mode: 'cargo' }, null)).toBe(false);
    expect(finishCashFallbackApplies({}, null)).toBe(false);
  });
});

// R1-03 (Codex, second round on #1474): driver_finish_ride answers split_not_supported once an invite is accepted.
describe('finishCanCharge: what the notice of "Ya terminé" may promise on a split ride', () => {
  const pending = { accepted_at: null, payment_status: 'pending' };
  const accepted = { accepted_at: '2026-12-26T12:00:00Z', payment_status: 'pending' };
  it.each([
    ['a ride nobody split, with no read of its invites', { is_split: false }, null, true],
    ['a split ride whose invites were not read', { is_split: true }, null, false],
    ['only pending invites', { is_split: true }, [pending], true],
    ['every invite was withdrawn', { is_split: true }, [], true],
    ['one of the invites accepted', { is_split: true }, [pending, accepted], false],
    ['an accepted invite the copy of the ride does not know yet', { is_split: false }, [accepted], false],
  ])('%s', (_name, ride, splits, can) => {
    expect(finishCanCharge(ride, splits)).toBe(can);
    expect(finishCashFallbackApplies({ ...ride, payment_method: 'tricicoin' }, splits)).toBe(can);
  });
});
