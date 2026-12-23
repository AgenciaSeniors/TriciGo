import { describe, it, expect } from 'vitest';
import { riderArrivalPrompt, rideWithArrivalAnswer } from '../arrivalRequest';

const Q = '5a2f6c1e-9b0d-4f7e-8a1c-2d3e4f5a6b7c';
const R = 'c0ffee00-1234-4abc-9def-0123456789ab';
const base = {
  status: 'in_progress', driver_gps_status: null,
  gps_override_requested_at: '2026-12-18T05:43:00Z', gps_override_confirmed_at: null,
  gps_override_request_id: Q, gps_override_target: 'destination', gps_override_rejection_id: null, gps_override_rejected_at: null,
};

describe('riderArrivalPrompt (TG-160)', () => {
  it('asks the current request, with its UUID and leg', () => {
    expect(riderArrivalPrompt(base)).toEqual({ kind: 'pending', requestId: Q, target: 'destination' });
  });

  it('a pickup yes never hides a new destination request', () => {
    // The server clears the pickup answer when it opens the destination request; a stale
    // pickup snapshot (status driver_en_route) cannot answer a destination question.
    expect(riderArrivalPrompt({ ...base, status: 'driver_en_route' })).toEqual({ kind: 'none' });
    expect(riderArrivalPrompt({ ...base, gps_override_target: 'pickup', status: 'driver_en_route' }))
      .toEqual({ kind: 'pending', requestId: Q, target: 'pickup' });
  });

  it('shows a saved refusal with its UUID, and hides an answered yes', () => {
    expect(riderArrivalPrompt({ ...base, gps_override_rejection_id: R, gps_override_rejected_at: '2026-12-18T05:43:25Z' }))
      .toEqual({ kind: 'rejected', requestId: Q, target: 'destination', rejectionId: R });
    expect(riderArrivalPrompt({ ...base, gps_override_rejection_id: R, gps_override_confirmed_at: '2026-12-18T05:44:00Z' }))
      .toEqual({ kind: 'none' });
  });

  it('without 00783 keeps the legacy prompt; a pre-00783 row with the columns but no UUID asks nothing', () => {
    const legacy = { status: 'in_progress', gps_override_requested_at: '2026-12-18T05:43:00Z', gps_override_confirmed_at: null };
    expect(riderArrivalPrompt(legacy)).toEqual({ kind: 'legacy' });
    expect(riderArrivalPrompt({ ...base, gps_override_request_id: null, gps_override_target: null })).toEqual({ kind: 'none' });
    expect(riderArrivalPrompt({ ...base, driver_gps_status: 'unavailable' })).toEqual({ kind: 'none' });
  });

  // TG-403: before 00783 the pickup's yes stays on the row for the whole ride. The driver's request at the
  // destination came later and nobody has answered it: the passenger has to be asked, or the driver waits for good.
  it('without 00783 an earlier yes does not answer a later request; a yes after the request does', () => {
    const legacy = { status: 'in_progress', gps_override_requested_at: '2026-12-18T05:43:00.120+00:00' };
    expect(riderArrivalPrompt({ ...legacy, gps_override_confirmed_at: '2026-12-18T05:20:10.500+00:00' })).toEqual({ kind: 'legacy' });
    expect(riderArrivalPrompt({ ...legacy, gps_override_confirmed_at: '2026-12-18T05:43:21.300+00:00' })).toEqual({ kind: 'none' });
    expect(riderArrivalPrompt({ ...legacy, gps_override_confirmed_at: legacy.gps_override_requested_at })).toEqual({ kind: 'none' });
    // A yes nobody can read is still a yes, as before.
    expect(riderArrivalPrompt({ ...legacy, gps_override_confirmed_at: 'not a date' })).toEqual({ kind: 'none' });
  });
});

describe('the question on a server without 00783 stays in its leg (TG-403)', () => {
  // Asked twice at the pickup, the first yes ran out, and the driver then arrived by himself.
  const pickup = { gps_override_requested_at: '2026-12-18T10:07:00Z', gps_override_confirmed_at: '2026-12-18T10:01:00Z' };
  it.each([
    ['driver_en_route', null, 'legacy'],
    ['arrived_at_pickup', null, 'none'],
    ['in_progress', '2026-12-18T10:12:00Z', 'none'],
    ['arrived_at_destination', '2026-12-18T10:12:00Z', 'none'],
  ])('%s, started %s: %s', (status, pickup_at, kind) => {
    expect(riderArrivalPrompt({ ...pickup, status, pickup_at })).toEqual({ kind });
  });
  it('and a request made during the ride is asked', () => {
    expect(riderArrivalPrompt({ ...pickup, status: 'in_progress', pickup_at: '2026-12-18T10:05:00Z' })).toEqual({ kind: 'legacy' });
  });
});

describe('rideWithArrivalAnswer', () => {
  const answer = { requestId: Q, target: 'destination' as const, answer: 'rejected' as const, rejectionId: R,
    confirmedAt: null, rejectedAt: '2026-12-18T05:43:25Z', rideVersion: 12 };
  it('applies the saved answer to the same request only', () => {
    expect(rideWithArrivalAnswer({ ...base, version: 11 }, answer)).toMatchObject({ gps_override_rejection_id: R, version: 12 });
    expect(rideWithArrivalAnswer({ ...base, gps_override_request_id: 'other', version: 11 }, answer).gps_override_rejection_id).toBeNull();
  });
  it('a newer ride on screen wins over the answer', () => {
    expect(rideWithArrivalAnswer({ ...base, version: 13 }, answer).gps_override_rejection_id).toBeNull();
  });
});
