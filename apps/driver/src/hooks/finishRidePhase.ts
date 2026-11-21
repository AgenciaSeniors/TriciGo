import type { RideStatus } from '@tricigo/types';
import { isNetworkError } from '@tricigo/utils';

export type FinishRidePhase = 'idle' | 'confirm' | 'sending' | 'awaiting_rider' | 'no_proof' | 'rider_rejected' | 'needs_support' | 'error';
export type FinishRideFailure =
  | { action: 'notice'; key: 'trip.finish_offline' | 'trip.finish_retry' }
  | { action: 'close'; key: 'trip.finish_ride_closed' }
  | { action: 'retry'; status: RideStatus }
  | { action: 'wait'; retryAfterS: number }
  | { action: 'phase'; phase: 'no_proof' | 'rider_rejected' | 'needs_support' | 'error' };

const ACTIVE_STATUSES: RideStatus[] = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'];

/** Classify a refusal without changing UI state or hiding transport errors. */
export function finishRideFailure(error: unknown, alreadyRetried = false): FinishRideFailure {
  const record = error !== null && typeof error === 'object' ? error as Record<string, unknown> : {};
  const details = record.details !== null && typeof record.details === 'object'
    ? record.details as Record<string, unknown> : {};
  if (record.code === 'FINISH_RETRY') return { action: 'notice', key: 'trip.finish_retry' };
  if (isNetworkError(error)) return { action: 'notice', key: 'trip.finish_offline' };
  switch (record.code) {
    case 'FINISH_NO_TRAIL_PROOF': return { action: 'phase', phase: 'no_proof' };
    case 'FINISH_RIDER_REJECTED': return { action: 'phase', phase: 'rider_rejected' };
    case 'FINISH_TOO_SOON': return {
      action: 'wait',
      retryAfterS: typeof details.retry_after_s === 'number' && Number.isFinite(details.retry_after_s)
        ? Math.max(0, details.retry_after_s) : 60,
    };
    case 'FINISH_RIDE_CHANGED':
      if (ACTIVE_STATUSES.includes(details.status as RideStatus)) {
        return alreadyRetried
          ? { action: 'notice', key: 'trip.finish_retry' }
          : { action: 'retry', status: details.status as RideStatus };
      }
      return { action: 'close', key: 'trip.finish_ride_closed' };
    // The ride ended, or is no longer this driver's (released or reassigned): nothing to finish here.
    case 'FINISH_RIDE_NOT_ACTIVE':
    case 'FINISH_NOT_YOUR_RIDE':
    case 'FINISH_RIDE_NOT_FOUND': return { action: 'close', key: 'trip.finish_ride_closed' };
    case 'FINISH_NEEDS_RIDER':
    case 'FINISH_CARGO_NOT_SUPPORTED':
    case 'FINISH_SPLIT_NOT_SUPPORTED':
    case 'FINISH_CHARGE_FAILED': return { action: 'phase', phase: 'needs_support' };
    default: return { action: 'phase', phase: 'error' };
  }
}