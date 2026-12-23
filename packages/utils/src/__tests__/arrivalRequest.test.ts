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
