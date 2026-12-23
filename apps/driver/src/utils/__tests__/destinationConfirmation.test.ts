import { describe, it, expect } from 'vitest';
import type { DestinationArrivalEligibility } from '@tricigo/api';
import { arrivalYes, destinationConfirmationState, holdsDestinationArrival, secondsLeft, type ArrivalWait } from '../destinationConfirmation';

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
  // Review B1 (a0eabd9d0): the gated answer of version 12 created Q. A later row (version 99) that
  // changed the destination cleared the request (00783): the local wait must not hold the next tap.
  it('a later row that cleared the request retires the local wait, by version or by a new destination (review B1)', () => {
    const qWait: ArrivalWait = { ...wait, rideVersion: 12, dropoff };
    const cleared = { gps_override_request_id: null, gps_override_target: null, gps_override_requested_at: null,
      gps_override_rejection_id: null, gps_override_confirmed_at: null };
    const moved = { latitude: 23.1430, longitude: -82.3800 };
    // The row before the answer (version 11, no request yet): the wait still holds, as today.
    expect(holdsDestinationArrival(waiting({ ...cleared, version: 11 }), qWait, at(0.00234))).toBe(true);
    // Version 99, request cleared: the wait is gone and the tap goes out.
    expect(destinationConfirmationState(waiting({ ...cleared, version: 99 }), qWait, null, null)).toEqual({ kind: 'none' });
    expect(holdsDestinationArrival(waiting({ ...cleared, version: 99, dropoff_location: moved }), qWait, at(0.00234))).toBe(false);
    // The same version as the answer, read in full, with no request: also gone.
    expect(holdsDestinationArrival(waiting({ ...cleared, version: 12 }), qWait, at(0.00234))).toBe(false);
    // No version to compare (server without 00731): a new destination alone retires it.
    const noVersion: ArrivalWait = { ...wait, rideVersion: null, dropoff };
    expect(holdsDestinationArrival(waiting({ ...cleared, dropoff_location: moved }), noVersion, at(0.00234))).toBe(false);
    expect(holdsDestinationArrival(waiting({ ...cleared }), noVersion, at(0.00234))).toBe(true);
  });

  // Review R1: the phone measures on a sphere, the server on WGS84 (ST_Distance on geography). Near
  // 100 m and 500 m they can disagree, so the phone never holds a tap there: the server decides.
  it('never holds a tap within a few metres of 100 m or 500 m (review R1)', () => {
    // Sphere 100.075 m, WGS84 99.671 m: the server takes it as a normal arrival.
    expect(holdsDestinationArrival(waiting(), null, { latitude: 23.1445, longitude: -82.3815 })).toBe(false);
    // Just inside 100 m and well past it.
    expect(holdsDestinationArrival(waiting(), null, at(0.00088))).toBe(false); // ~97.9 m
    expect(holdsDestinationArrival(waiting(), null, at(0.00099))).toBe(true); // ~110 m
    // Around 500 m: ~498 m and ~502 m go out; ~490 m is held.
    expect(holdsDestinationArrival(waiting(), null, at(0.004478))).toBe(false);
    expect(holdsDestinationArrival(waiting(), null, at(0.004514))).toBe(false);
    expect(holdsDestinationArrival(waiting(), null, at(0.004406))).toBe(true);
  });

  it('lets the tap go out once the passenger answered', () => {
    expect(holdsDestinationArrival(waiting({ gps_override_rejection_id: 'r-1' }), null, at(0.00234))).toBe(false);
    expect(holdsDestinationArrival(waiting({ gps_override_confirmed_at: '2026-12-18T05:43:30Z' }), null, at(0.00234))).toBe(false);
  });
});

// TG-403: the passenger's yes belongs to one request of one ride. On the server of today (without 00783) the row has two
// times and no leg, and nothing clears the pickup's yes; with 00783 it names the request and its leg.
describe('the passenger\'s yes, tied to its request (TG-403)', () => {
  const NOW = Date.parse('2026-12-23T12:00:00Z');
  const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();
  /** 00783: request Q of the destination, asked 30 s ago. */
  const named = (extra: Record<string, unknown> = {}) => trip({ gps_override_requested_at: at(-30), pickup_at: at(-900), accepted_at: at(-1800), version: 20, ...extra });
  /** The server of today: no request columns at all. */
  const legacy = (extra: Record<string, unknown> = {}) => trip({ gps_override_request_id: undefined, gps_override_target: undefined,
    gps_override_rejection_id: undefined, gps_override_requested_at: at(-30), pickup_at: at(-900), accepted_at: at(-1800), version: 20, ...extra });
  const state = (row: never, held: ArrivalWait | null = null, extra: { eligibility?: DestinationArrivalEligibility; refused?: boolean; now?: number } = {}) =>
    destinationConfirmationState(row, held, extra.eligibility ?? null, null, extra.refused ?? false, extra.now ?? NOW);

  it('is keyed by the request: its UUID with 00783, its leg and time without it', () => {
    expect(arrivalYes(named({ gps_override_confirmed_at: at(-5) }), NOW)).toEqual({ key: `ride-1:${Q}`, target: 'destination' });
    expect(arrivalYes(legacy({ gps_override_confirmed_at: at(-5) }), NOW)).toEqual({ key: `ride-1:destination:${at(-30)}`, target: 'destination' });
    expect(arrivalYes(legacy({ status: 'driver_en_route', pickup_at: null, gps_override_confirmed_at: at(-5) }), NOW))
      .toEqual({ key: `ride-1:pickup:${at(-30)}`, target: 'pickup' });
    expect(arrivalYes(named(), NOW)).toBeNull();
    expect(arrivalYes(null, NOW)).toBeNull();
  });

  it('a yes at the pickup says nothing at the destination', () => {
    // Today's server keeps it on the row for the whole ride.
    expect(arrivalYes(legacy({ gps_override_requested_at: at(-1000), gps_override_confirmed_at: at(-990) }), NOW)).toBeNull();
    // Even one given a moment ago: the leg started after it was asked.
    expect(arrivalYes(legacy({ gps_override_requested_at: at(-60), gps_override_confirmed_at: at(-50), pickup_at: at(-20) }), NOW)).toBeNull();
    expect(arrivalYes(named({ gps_override_target: 'pickup', gps_override_confirmed_at: at(-5) }), NOW)).toBeNull();
    // The previous driver's, on a ride that was released and accepted again.
    expect(arrivalYes(legacy({ status: 'driver_en_route', gps_override_requested_at: at(-60), gps_override_confirmed_at: at(-50), accepted_at: at(-20) }), NOW)).toBeNull();
  });

  it('a yes older than the request on the row is not its answer', () => {
    expect(arrivalYes(legacy({ gps_override_requested_at: at(-10), gps_override_confirmed_at: at(-400) }), NOW)).toBeNull();
  });

  it('says nothing when the row does not tell: no start of the leg, no request, no times', () => {
    expect(arrivalYes(legacy({ pickup_at: null, gps_override_confirmed_at: at(-5) }), NOW)).toBeNull();
    expect(arrivalYes(legacy({ gps_override_requested_at: null, gps_override_confirmed_at: at(-5) }), NOW)).toBeNull();
    // A row from before 00783, read after it: it has the columns and no request.
    expect(arrivalYes(named({ gps_override_request_id: null, gps_override_target: null, gps_override_confirmed_at: at(-5) }), NOW)).toBeNull();
    expect(arrivalYes(named({ gps_override_confirmed_at: 'soon' }), NOW)).toBeNull();
  });

  it.each([['with 00783', named], ['without 00783', legacy]] as const)('%s, lasts the 5 minutes the server takes it for', (_server, row) => {
    const confirmed = row({ gps_override_requested_at: at(-400), gps_override_confirmed_at: at(-299) });
    expect(arrivalYes(confirmed, NOW)).not.toBeNull();
    expect(state(confirmed)).toMatchObject({ kind: 'confirmed', target: 'destination', validUntilMs: NOW + 1000 });
    expect(arrivalYes(confirmed, NOW + 1000)).toBeNull();
    // The next «Llegué» asks again: nothing is confirmed and nobody is being waited for.
    expect(state(confirmed, null, { now: NOW + 1000 })).toEqual({ kind: 'none' });
  });

  it.each([['with 00783', named], ['without 00783', legacy]] as const)('%s, the sheet shows it, with no manual action, and the tap goes out', (_server, row) => {
    const confirmed = row({ gps_override_confirmed_at: at(-5) });
    expect(state(confirmed, wait, { eligibility: elig({ eligible: true, reason: 'eligible' }) })).toEqual({
      kind: 'confirmed', target: 'destination', requestId: row === named ? Q : null, validUntilMs: Date.parse(at(295)) });
    const dropoff = { latitude: 23.1436, longitude: -82.3815 };
    expect(holdsDestinationArrival(row({ gps_override_confirmed_at: at(-5), dropoff_location: dropoff }), wait,
      { latitude: dropoff.latitude + 0.00234, longitude: dropoff.longitude })).toBe(false);
  });

  it('a yes after a no wins: the refusal it reverses stays on the row', () => {
    const reversed = named({ gps_override_rejection_id: 'r-1', gps_override_confirmed_at: at(-5) });
    expect(state(reversed)).toMatchObject({ kind: 'confirmed' });
    // Also over the refusal an earlier eligibility answer brought, which the hook keeps.
    expect(state(reversed, null, { refused: true, eligibility: elig({ answer: 'rejected', rejectionId: 'r-1' }) })).toMatchObject({ kind: 'confirmed' });
  });

  it('without 00783, the destination waits even after a yes at the pickup', () => {
    const askedAgain = legacy({ gps_override_requested_at: at(-3), gps_override_confirmed_at: at(-990) });
    const gated: ArrivalWait = { rideId: 'ride-1', target: 'destination', requestId: null, answer: 'pending', rejectionId: null, rideVersion: 20 };
    expect(state(askedAgain, gated)).toMatchObject({ kind: 'waiting', target: 'destination', requestId: null });
    // The app closed and opened again: the row alone still says who is being waited for.
    expect(state(askedAgain)).toMatchObject({ kind: 'waiting', target: 'destination', requestId: null });
    // The request of the pickup, never answered, is not one of the destination.
    expect(state(legacy({ gps_override_requested_at: at(-1000) }))).toEqual({ kind: 'none' });
  });

  it.each([['with 00783', named, 'q-2'], ['without 00783', legacy, null]] as const)(
    '%s, the answer of «Llegué» is newer than the yes on a row read before it', (_server, row, requestId) => {
      // The yes ran out, the driver tapped again and the server asked again (version 21); the row on screen is still 20.
      const old = row({ gps_override_requested_at: at(-500), gps_override_confirmed_at: at(-400), version: 20 });
      const again: ArrivalWait = { rideId: 'ride-1', target: 'destination', requestId, answer: 'pending', rejectionId: null, rideVersion: 21 };
      expect(state(old, again)).toMatchObject({ kind: 'waiting', requestId });
      // The row catches up, still without an answer; then the yes to this request.
      const caught = { gps_override_requested_at: at(-4), version: 21, ...(requestId ? { gps_override_request_id: requestId } : {}) };
      expect(state(row({ ...caught, gps_override_confirmed_at: requestId ? null : at(-400) }), again)).toMatchObject({ kind: 'waiting', requestId });
      expect(state(row({ ...caught, version: 22, gps_override_confirmed_at: at(-1) }), again)).toMatchObject({ kind: 'confirmed', requestId });
    });
});
