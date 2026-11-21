import { describe, it, expect, vi } from 'vitest';
// Keep the real network classifier, without loading the package barrel's native storage.
vi.mock('@tricigo/utils', async () => {
  const { isNetworkError } = await import('../../../../../packages/utils/src/networkError');
  return { isNetworkError };
});

import { finishRideFailure, withFinishTimeout } from '../finishRidePhase';

// These decisions keep transient failures from hiding the current sheet or charging offline.
describe('finishRideFailure', () => {
  it('preserves the phase for network failures and deadlocks', () => {
    expect(finishRideFailure(new Error('Network request failed'))).toEqual({ action: 'notice', key: 'trip.finish_offline' });
    expect(finishRideFailure({ code: 'FINISH_RETRY' })).toEqual({ action: 'notice', key: 'trip.finish_retry' });
  });
  it('distinguishes missing proof, rejection and support refusals', () => {
    expect(finishRideFailure({ code: 'FINISH_NO_TRAIL_PROOF', details: { reason: 'no_pickup_point' } })).toEqual({ action: 'phase', phase: 'no_proof' });
    expect(finishRideFailure({ code: 'FINISH_RIDER_REJECTED' })).toEqual({ action: 'phase', phase: 'rider_rejected' });
    for (const code of ['FINISH_NEEDS_RIDER', 'FINISH_CARGO_NOT_SUPPORTED', 'FINISH_SPLIT_NOT_SUPPORTED', 'FINISH_CHARGE_FAILED']) {
      expect(finishRideFailure({ code })).toEqual({ action: 'phase', phase: 'needs_support' });
    }
  });
  it('uses the server wait instead of enabling cash immediately', () => {
    expect(finishRideFailure({ code: 'FINISH_TOO_SOON', details: { retry_after_s: 17 } })).toEqual({ action: 'wait', retryAfterS: 17 });
    expect(finishRideFailure({ code: 'FINISH_TOO_SOON' })).toEqual({ action: 'wait', retryAfterS: 60 });
    expect(finishRideFailure({ code: 'FINISH_TOO_SOON', details: { retry_after_s: -1 } })).toEqual({ action: 'wait', retryAfterS: 0 });
    expect(finishRideFailure({ code: 'FINISH_TOO_SOON', details: { retry_after_s: Number.NaN } })).toEqual({ action: 'wait', retryAfterS: 60 });
  });
  it('retries every active server status only once', () => {
    for (const status of ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination']) {
      const error = { code: 'FINISH_RIDE_CHANGED', details: { status } };
      expect(finishRideFailure(error)).toEqual({ action: 'retry', status });
      expect(finishRideFailure(error, true)).toEqual({ action: 'notice', key: 'trip.finish_retry' });
    }
  });
  it('closes for terminal or missing server state', () => {
    for (const code of ['FINISH_NOT_YOUR_RIDE', 'FINISH_RIDE_NOT_FOUND']) {
      expect(finishRideFailure({ code })).toEqual({ action: 'close', key: 'trip.finish_ride_closed' });
    }
    for (const code of ['FINISH_RIDE_CHANGED', 'FINISH_RIDE_NOT_ACTIVE']) {
      for (const status of ['completed', 'canceled', 'disputed', undefined]) {
        expect(finishRideFailure({ code, details: { status } })).toEqual({ action: 'close', key: 'trip.finish_ride_closed' });
      }
      expect(finishRideFailure({ code })).toEqual({ action: 'close', key: 'trip.finish_ride_closed' });
    }
  });
  it('treats a request that never answered as offline', () => {
    expect(finishRideFailure({ code: 'FINISH_TIMEOUT' })).toEqual({ action: 'notice', key: 'trip.finish_offline' });
  });
  it('shows the support-enabled error screen for unexpected failures', () => {
    for (const error of [null, undefined, new Error('Unexpected response'), { code: 'UNKNOWN' }]) {
      expect(finishRideFailure(error)).toEqual({ action: 'phase', phase: 'error' });
    }
  });
});

// Seen on the emulator on 2026-11-21: a poll reached the server, its answer never came back, and
// React Native's fetch has no timeout, so every later poll and the cash tap were ignored.
describe('withFinishTimeout', () => {
  it('gives up on a request that never answers', async () => {
    vi.useFakeTimers();
    try {
      const pending = withFinishTimeout(new Promise<never>(() => undefined), 25_000);
      const settled = expect(pending).rejects.toMatchObject({ code: 'FINISH_TIMEOUT' });
      await vi.advanceTimersByTimeAsync(25_000);
      await settled;
    } finally {
      vi.useRealTimers();
    }
  });
  it('returns the answer, or the error, of a request that answers in time', async () => {
    await expect(withFinishTimeout(Promise.resolve('ok'), 25_000)).resolves.toBe('ok');
    const refusal = { code: 'FINISH_NO_TRAIL_PROOF' };
    await expect(withFinishTimeout(Promise.reject(refusal), 25_000)).rejects.toBe(refusal);
  });
});
