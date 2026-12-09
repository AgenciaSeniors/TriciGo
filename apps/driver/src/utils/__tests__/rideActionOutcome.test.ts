import { describe, expect, it, vi } from 'vitest';
import {
  acceptErrorCode,
  describeError,
  isConnectionFailure,
  stepLanded,
  screenIsAhead,
  syncAnswerIsStale,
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
});

describe('isConnectionFailure', () => {
  it('is true for a dropped line and for our own time limits', () => {
    expect(isConnectionFailure(NETWORK_FAILURE)).toBe(true);
    expect(isConnectionFailure({ code: 'STEP_TIMEOUT' })).toBe(true);
    expect(isConnectionFailure({ code: 'FINISH_TIMEOUT' })).toBe(true);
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

describe('screenIsAhead', () => {
  it('is true when the screen shows a later step or a finished trip', () => {
    expect(screenIsAhead('in_progress', 'arrived_at_pickup')).toBe(true);
    expect(screenIsAhead('completed', 'in_progress')).toBe(true);
    expect(screenIsAhead('canceled', 'in_progress')).toBe(true);
  });
  it('is false when the answer is the same step or a later one', () => {
    expect(screenIsAhead('arrived_at_pickup', 'arrived_at_pickup')).toBe(false);
    expect(screenIsAhead('arrived_at_pickup', 'in_progress')).toBe(false);
    expect(screenIsAhead(null, 'accepted')).toBe(false);
  });
});

describe('syncAnswerIsStale', () => {
  const trip = (id: string, status: string) => ({ id, status });
  it('takes any answer when the screen did not change while it travelled', () => {
    expect(syncAnswerIsStale(false, trip('a', 'driver_en_route'), trip('a', 'accepted'))).toBe(false);
    expect(syncAnswerIsStale(false, null, trip('a', 'accepted'))).toBe(false);
    expect(syncAnswerIsStale(false, trip('a', 'accepted'), null)).toBe(false);
  });
  it('after a change, takes only the same ride at the same step or a later one', () => {
    expect(syncAnswerIsStale(true, trip('a', 'arrived_at_pickup'), trip('a', 'arrived_at_pickup'))).toBe(false);
    expect(syncAnswerIsStale(true, trip('a', 'arrived_at_pickup'), trip('a', 'in_progress'))).toBe(false);
    expect(syncAnswerIsStale(true, trip('a', 'in_progress'), trip('a', 'arrived_at_pickup'))).toBe(true);
    expect(syncAnswerIsStale(true, trip('a', 'completed'), trip('a', 'accepted'))).toBe(true);
    expect(syncAnswerIsStale(true, null, trip('a', 'accepted'))).toBe(true);
    expect(syncAnswerIsStale(true, trip('b', 'accepted'), trip('a', 'in_progress'))).toBe(true);
    expect(syncAnswerIsStale(true, trip('b', 'accepted'), null)).toBe(true);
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
