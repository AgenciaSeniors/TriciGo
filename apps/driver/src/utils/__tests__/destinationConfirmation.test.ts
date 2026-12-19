import { describe, it, expect } from 'vitest';
import type { DestinationArrivalEligibility } from '@tricigo/api';
import { destinationConfirmationState, holdsDestinationArrival, secondsLeft, type ArrivalWait } from '../destinationConfirmation';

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

describe('holdsDestinationArrival (TG-160)', () => {
  // The dropoff; 0.00234° of latitude is about 260 m, 0.00809° about 900 m, 0.00054° about 60 m.
  const dropoff = { latitude: 23.1436, longitude: -82.3815 };
  const at = (dLat: number) => ({ latitude: dropoff.latitude + dLat, longitude: dropoff.longitude });
  const waiting = (extra: Record<string, unknown> = {}) => trip({ dropoff_location: dropoff, ...extra });

  it('holds a tap the server would gate again (100 to 500 m, no consent)', () => {
    expect(holdsDestinationArrival(waiting(), null, at(0.00234))).toBe(true);
  });
  it('lets a tap inside 100 m go out', () => {
    expect(holdsDestinationArrival(waiting(), null, at(0.00054))).toBe(false);
  });
  it('lets a tap beyond 500 m go out, so the server can answer too_far_for_bypass (B1)', () => {
    expect(holdsDestinationArrival(waiting(), null, at(0.00809))).toBe(false);
  });
  it('lets a tap go out when the rider consented to continue without GPS (B2)', () => {
    const consented = waiting({ driver_gps_status: 'rider_consented' });
    expect(holdsDestinationArrival(consented, null, { latitude: null, longitude: null })).toBe(false);
    expect(holdsDestinationArrival(consented, null, at(0.00234))).toBe(false);
  });
  it('lets a tap with an unknown position go out: the server checks the trail or asks for GPS (B2)', () => {
    expect(holdsDestinationArrival(waiting(), null, { latitude: null, longitude: null })).toBe(false);
    expect(holdsDestinationArrival(waiting(), wait, null)).toBe(false);
  });
  it('lets a tap go out while the wait has no request UUID (legacy gate), so the server can create one (review B1)', () => {
    const legacyWait: ArrivalWait = { rideId: 'ride-1', target: 'destination', requestId: null, answer: 'pending', rejectionId: null };
    const before00783 = trip({ dropoff_location: dropoff, gps_override_request_id: undefined, gps_override_target: undefined,
      gps_override_rejection_id: undefined });
    expect(holdsDestinationArrival(before00783, legacyWait, at(0.00234))).toBe(false);
    const after00783 = trip({ dropoff_location: dropoff, gps_override_request_id: null, gps_override_target: null,
      gps_override_rejection_id: null });
    expect(holdsDestinationArrival(after00783, legacyWait, at(0.00234))).toBe(false);
    expect(destinationConfirmationState(after00783, legacyWait, null, null)).toEqual({ kind: 'none' });
  });
  it('lets the tap go out once the passenger answered', () => {
    expect(holdsDestinationArrival(waiting({ gps_override_rejection_id: 'r-1' }), null, at(0.00234))).toBe(false);
    expect(holdsDestinationArrival(waiting({ gps_override_confirmed_at: '2026-12-18T05:43:30Z' }), null, at(0.00234))).toBe(false);
  });
});
