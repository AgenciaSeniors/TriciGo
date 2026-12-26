import { describe, expect, it, vi } from 'vitest';
import {
  acceptErrorCode,
  describeError,
  isConnectionFailure,
  madeTheTrip,
  stepLanded,
  withActionTimeout,
} from '../rideActionOutcome';

// What supabase-js returns when fetch rejects (postgrest-js): a plain object, not an Error.
const NETWORK_FAILURE = {
  message: 'TypeError: Network request failed',
  details: 'TypeError: Network request failed\n    at XMLHttpRequest.onerror (fetch.js:1)',
  hint: '',
  code: '',
};

describe('describeError', () => {
  it('reads a PostgREST error object instead of printing [object Object]', () => {
    expect(String(NETWORK_FAILURE)).toBe('[object Object]');
    expect(describeError(NETWORK_FAILURE)).toBe('TypeError: Network request failed');
  });

  it('keeps the code, the details and the hint of a server error', () => {
    expect(describeError({ message: 'permission denied', code: '42501', details: 'row 1', hint: 'ask an admin' }))
      .toBe('permission denied | code=42501 | details=row 1 | hint=ask an admin');
  });

  it('names an Error by its class and message', () => {
    expect(describeError(new TypeError('Network request failed'))).toBe('TypeError: Network request failed');
    expect(describeError(new Error('ride_already_taken'))).toBe('ride_already_taken');
  });

  it('never returns an empty string', () => {
    expect(describeError({})).toBe('{}');
    expect(describeError(undefined)).toBe('undefined');
    expect(describeError('plain')).toBe('plain');
  });
});

describe('acceptErrorCode', () => {
  it('an empty PostgREST code is not a code (a dropped line)', () => {
    expect(acceptErrorCode(NETWORK_FAILURE)).toBe('TypeError: Network request failed');
  });

  it('takes accept_ride_v2 refusals from the Error message', () => {
    expect(acceptErrorCode(new Error('offer_not_found_or_expired'))).toBe('offer_not_found_or_expired');
  });

  it('takes a PostgREST code when there is one', () => {
    expect(acceptErrorCode({ code: 'PGRST301', message: 'JWT expired' })).toBe('PGRST301');
  });

  it('takes the reason a trigger gives when the vehicle no longer fits the ride (00861)', () => {
    expect(acceptErrorCode({ code: 'P0001', message: 'En el vehículo elegido no caben…', details: 'vehicle_cannot_carry' })).toBe('vehicle_cannot_carry');
  });
});

describe('isConnectionFailure', () => {
  it('is true for a dropped line and for our own time limits', () => {
    expect(isConnectionFailure(NETWORK_FAILURE)).toBe(true);
    expect(isConnectionFailure({ code: 'STEP_TIMEOUT' })).toBe(true);
    expect(isConnectionFailure({ code: 'FINISH_TIMEOUT' })).toBe(true);
  });

  it('is true when the API could not run the call', () => {
    expect(isConnectionFailure({ code: 'SERVER_UNAVAILABLE' })).toBe(true);
    expect(isConnectionFailure({ code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' })).toBe(true);
    expect(isConnectionFailure({ code: 'PGRST202', message: 'Could not find the function' })).toBe(false);
  });

  it('is false for a decision the server made', () => {
    expect(isConnectionFailure(new Error('Estás a 900 m del punto de recogida'))).toBe(false);
    expect(isConnectionFailure({ code: '42501', message: 'permission denied' })).toBe(false);
  });
});

describe('stepLanded', () => {
  it('is true when the server is at the step or past it', () => {
    expect(stepLanded('arrived_at_pickup', 'arrived_at_pickup')).toBe(true);
    expect(stepLanded('in_progress', 'arrived_at_pickup')).toBe(true);
  });

  it('is false when the server is behind, or the ride left the active steps', () => {
    expect(stepLanded('accepted', 'driver_en_route')).toBe(false);
    expect(stepLanded('driver_en_route', 'arrived_at_pickup')).toBe(false);
    expect(stepLanded('canceled', 'arrived_at_pickup')).toBe(false);
    expect(stepLanded(null, 'arrived_at_pickup')).toBe(false);
  });
});

describe('withActionTimeout', () => {
  it('rejects with the code after the limit', async () => {
    vi.useFakeTimers();
    try {
      const pending = withActionTimeout(new Promise(() => {}), 20_000);
      const caught = pending.catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await caught).toMatchObject({ code: 'STEP_TIMEOUT' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('passes the answer through when it comes in time', async () => {
    await expect(withActionTimeout(Promise.resolve(7), 1000)).resolves.toBe(7);
  });
});

describe('madeTheTrip', () => {
  const pickup = { latitude: 23.1352, longitude: -82.3597 };
  const dropoff = { latitude: 23.1436, longitude: -82.3815 };
  const trip = { status: 'arrived_at_pickup' as const, ride_mode: 'passenger' as const, pickup_location: pickup, dropoff_location: dropoff };

  it('is true at the dropoff, away from the pickup', () => {
    expect(madeTheTrip(trip, dropoff)).toBe(true);
  });

  it('is false at the pickup, on the way, or with no position', () => {
    expect(madeTheTrip(trip, pickup)).toBe(false);
    expect(madeTheTrip(trip, { latitude: 23.1390, longitude: -82.3700 })).toBe(false);
    expect(madeTheTrip(trip, { latitude: null, longitude: null })).toBe(false);
  });

  it('is false on a round trip that has not left: the dropoff is the pickup', () => {
    expect(madeTheTrip({ ...trip, dropoff_location: pickup }, pickup)).toBe(false);
  });
});
