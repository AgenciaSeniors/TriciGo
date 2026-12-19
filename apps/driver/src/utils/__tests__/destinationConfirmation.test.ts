import { describe, it, expect } from 'vitest';
import type { DestinationArrivalEligibility } from '@tricigo/api';
import { destinationConfirmationState, secondsLeft, type ArrivalWait } from '../destinationConfirmation';

const Q = '5a2f6c1e-9b0d-4f7e-8a1c-2d3e4f5a6b7c';
const trip = (extra: Record<string, unknown> = {}) => ({
  id: 'ride-1', status: 'in_progress', gps_override_requested_at: '2026-12-18T05:43:00Z', gps_override_confirmed_at: null,
  gps_override_request_id: Q, gps_override_target: 'destination', gps_override_rejection_id: null, ...extra,
}) as never;
const elig = (extra: Partial<DestinationArrivalEligibility> = {}): DestinationArrivalEligibility => ({
  manualEnabled: true, eligible: false, reason: 'too_soon', requestId: Q, target: 'destination', answer: 'pending',
  rejectionId: null, remainingS: 35, rideVersion: 10, rideStatus: 'in_progress', ...extra,
});
const wait: ArrivalWait = { rideId: 'ride-1', target: 'destination', requestId: Q, answer: 'pending', rejectionId: null };

describe('destinationConfirmationState (TG-160)', () => {
  it('shows the wait with no eligibility, and no manual action', () => {
    expect(destinationConfirmationState(trip(), null, null, null))
      .toEqual({ kind: 'waiting', target: 'destination', requestId: Q, guidanceSeconds: null, manualAvailable: false });
  });

  it('only the server eligibility for this request shows the manual action', () => {
    const shown = destinationConfirmationState(trip(), null, elig({ eligible: true, reason: 'eligible', remainingS: 0 }), 0);
    expect(shown.kind === 'waiting' && shown.manualAvailable).toBe(true);
    // Another request, the switch off, or a wrong leg: hidden.
    expect(destinationConfirmationState(trip(), null, elig({ eligible: true, reason: 'eligible', requestId: 'other' }), 0)).toMatchObject({ manualAvailable: false });
    expect(destinationConfirmationState(trip(), null, elig({ eligible: true, manualEnabled: false, reason: 'manual_arrival_disabled' }), 0))
      .toMatchObject({ manualAvailable: false, guidanceSeconds: null });
  });

  it('at 59 s left the server still says too soon: guidance, no action; the phone clock alone unlocks nothing', () => {
    const state = destinationConfirmationState(trip(), null, elig({ remainingS: 1 }), 0);
    expect(state).toMatchObject({ kind: 'waiting', manualAvailable: false, guidanceSeconds: null });
    expect(destinationConfirmationState(trip(), null, elig({ remainingS: 1 }), 1)).toMatchObject({ guidanceSeconds: 1, manualAvailable: false });
  });

  it('a saved refusal blocks the manual action and says so', () => {
    expect(destinationConfirmationState(trip({ gps_override_rejection_id: 'r' }), null, elig({ eligible: true, reason: 'eligible' }), 0))
      .toMatchObject({ kind: 'rejected', manualAvailable: false });
  });

  it('a refusal in the eligibility answer blocks the action before the row has it', () => {
    expect(destinationConfirmationState(trip(), null, elig({ answer: 'rejected', reason: 'rider_rejected', rejectionId: 'r' }), null))
      .toMatchObject({ kind: 'rejected', manualAvailable: false });
    // A refusal of another request says nothing about this one.
    expect(destinationConfirmationState(trip(), null, elig({ answer: 'rejected', rejectionId: 'r', requestId: 'other' }), null))
      .toMatchObject({ kind: 'waiting' });
  });

  it('pickup never has a manual action; a confirmed request or another status shows nothing', () => {
    expect(destinationConfirmationState(trip({ status: 'driver_en_route', gps_override_target: 'pickup' }), null, elig({ eligible: true }), 0))
      .toMatchObject({ kind: 'waiting', target: 'pickup', manualAvailable: false });
    expect(destinationConfirmationState(trip({ gps_override_confirmed_at: '2026-12-18T05:43:25Z' }), null, null, null)).toEqual({ kind: 'none' });
    expect(destinationConfirmationState(trip({ status: 'arrived_at_destination' }), null, null, null)).toEqual({ kind: 'none' });
  });

  it('the gated answer shows the wait before the row catches up, and only for its ride', () => {
    const before = trip({ gps_override_request_id: null, gps_override_target: null, gps_override_requested_at: null });
    expect(destinationConfirmationState(before, wait, null, null)).toMatchObject({ kind: 'waiting', requestId: Q });
    expect(destinationConfirmationState(before, { ...wait, rideId: 'other' }, null, null)).toEqual({ kind: 'none' });
  });
});

describe('secondsLeft', () => {
  it('counts down the server seconds and stops at zero', () => {
    expect(secondsLeft(35, 1_000, 1_000)).toBe(35);
    expect(secondsLeft(35, 1_000, 11_000)).toBe(25);
    expect(secondsLeft(35, 1_000, 60_000)).toBe(0);
    // A clock moved backwards never adds time.
    expect(secondsLeft(35, 10_000, 1_000)).toBe(35);
    expect(secondsLeft(null, 0, 0)).toBeNull();
  });
});
