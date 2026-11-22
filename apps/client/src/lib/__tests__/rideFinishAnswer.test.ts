import { describe, expect, it } from 'vitest';
import { classifyRideFinishAnswerError } from '../rideFinishAnswer';

describe('classifyRideFinishAnswerError', () => {
  it.each([
    'FINISH_RESPONSE_NO_REQUEST',
    'FINISH_RESPONSE_RIDE_NOT_ACTIVE',
    'FINISH_RESPONSE_NOT_YOUR_RIDE',
  ])('dismisses %s without inviting a retry', (code) => {
    const error = Object.assign(new Error('stale question'), { code });
    expect(classifyRideFinishAnswerError(error)).toBe('obsolete');
  });

  it('keeps the question available after a network failure', () => {
    expect(classifyRideFinishAnswerError(new Error('Network request failed'))).toBe('retry');
  });

  it('allows retrying a PostgreSQL deadlock', () => {
    const error = Object.assign(new Error('deadlock detected'), { code: 'FINISH_RESPONSE_RETRY' });
    expect(classifyRideFinishAnswerError(error)).toBe('retry');
  });

  it('does not present invalid answers as a network failure', () => {
    const error = Object.assign(new Error('invalid answer'), { code: 'FINISH_RESPONSE_INVALID_ANSWER' });
    expect(classifyRideFinishAnswerError(error)).toBe('unexpected');
  });

  it.each([null, undefined, 'failure', { code: 'UNKNOWN_ERROR' }])('handles an unexpected rejection: %s', (error) => {
    expect(classifyRideFinishAnswerError(error)).toBe('unexpected');
  });
});
