// TG-64 (00726): the driver's cancellation with its reason and text, the preview of the pause, the
// active pause, and the panel service.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockRpc = vi.fn();
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ rpc: mockRpc }),
}));

import { rideService } from '../ride.service';
import { driverService } from '../driver.service';
import { driverCancellationService, DRIVER_CANCELLATIONS_UNAVAILABLE } from '../driver-cancellation.service';

const missing = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };

const cancelOk = {
  success: true,
  rating_penalized: false,
  is_grace: true,
  cancel_count_24h: 0,
  rating_value: null,
  stars_before: 5,
  stars_after: 5,
  driver_cancellation: {
    id: 'dc-1', kind: 'counted', counted: true, strike: 1, pause_minutes: 15,
    pause_until: '2026-12-05T16:15:00Z', needs_review: false,
  },
};

beforeEach(() => {
  mockRpc.mockReset();
});

describe('rideService.driverCancelRide', () => {
  it('sends the reason and the trimmed text, and returns the pause', async () => {
    mockRpc.mockResolvedValueOnce({ data: cancelOk, error: null });
    const r = await rideService.driverCancelRide('ride-1', 'other', '  se pinchó la goma  ');
    expect(mockRpc).toHaveBeenCalledWith('driver_cancel_ride', {
      p_ride_id: 'ride-1', p_reason: 'other', p_note: 'se pinchó la goma',
      p_expected_kind: null, p_expected_pause_minutes: null,
    });
    expect(r.driverCancellation).toEqual({
      kind: 'counted', counted: true, strike: 1, pause_minutes: 15,
      pause_until: '2026-12-05T16:15:00Z', needs_review: false,
    });
  });

  it('sends no text when it is blank', async () => {
    mockRpc.mockResolvedValueOnce({ data: cancelOk, error: null });
    await rideService.driverCancelRide('ride-1', 'too_far', '   ');
    expect(mockRpc).toHaveBeenCalledWith('driver_cancel_ride', {
      p_ride_id: 'ride-1', p_reason: 'too_far', p_note: null, p_expected_kind: null, p_expected_pause_minutes: null,
    });
  });

  it('sends the consequence the sheet showed, for the server to check with its own clock', async () => {
    mockRpc.mockResolvedValueOnce({ data: cancelOk, error: null });
    await rideService.driverCancelRide('ride-1', 'too_far', null, { kind: 'grace', pause_minutes: 0 });
    expect(mockRpc).toHaveBeenCalledWith('driver_cancel_ride', {
      p_ride_id: 'ride-1', p_reason: 'too_far', p_note: null, p_expected_kind: 'grace', p_expected_pause_minutes: 0,
    });
  });

  it('turns verdict_changed into DRIVER_CANCEL_VERDICT_CHANGED, with the verdict the server applies now', async () => {
    mockRpc.mockResolvedValueOnce({ data: { error: 'verdict_changed', kind: 'counted', pause_minutes: 15 }, error: null });
    await expect(rideService.driverCancelRide('ride-1', 'too_far', null, { kind: 'grace', pause_minutes: 0 }))
      .rejects.toMatchObject({ code: 'DRIVER_CANCEL_VERDICT_CHANGED', statusCode: 409,
        details: { kind: 'counted', pause_minutes: 15 } });
  });

  it('falls back to cancel_ride, without the text, before 00726 is deployed', async () => {
    mockRpc.mockResolvedValueOnce(missing);
    mockRpc.mockResolvedValueOnce({ data: { ...cancelOk, driver_cancellation: undefined }, error: null });
    const r = await rideService.driverCancelRide('ride-1', 'too_far', 'lejos');
    expect(mockRpc).toHaveBeenLastCalledWith('cancel_ride', { p_ride_id: 'ride-1', p_reason: 'too_far' });
    expect(r.driverCancellation).toBeNull();
  });

  it.each([
    ['note_required', 'DRIVER_CANCEL_NOTE_REQUIRED'],
    ['note_too_long', 'DRIVER_CANCEL_NOTE_TOO_LONG'],
    ['invalid_reason', 'DRIVER_CANCEL_INVALID_REASON'],
    ['ride_already_closed', 'RIDE_ALREADY_CLOSED'],
  ])('turns %s into %s', async (error, code) => {
    mockRpc.mockResolvedValueOnce({ data: { error, status: 'canceled' }, error: null });
    await expect(rideService.driverCancelRide('ride-1', 'other', null)).rejects.toMatchObject({ code });
  });

  it('cancelRide also returns the driver cancellation', async () => {
    mockRpc.mockResolvedValueOnce({ data: cancelOk, error: null });
    const r = await rideService.cancelRide('ride-1', 'u-1', 'changed_plans');
    expect(r?.driverCancellation?.pause_minutes).toBe(15);
  });
});

describe('rideService.previewDriverCancellation', () => {
  it('maps the preview', async () => {
    mockRpc.mockResolvedValueOnce({
      data: { kind: 'counted', counted: true, strike: 2, pause_minutes: 60, pause_until: '2026-12-05T17:00:00Z',
              grace_seconds: 120, window_days: 7, reason_exempt: false, changes_at: '2026-12-05T16:02:00Z',
              changes_in_ms: 42000 },
      error: null,
    });
    const p = await rideService.previewDriverCancellation('ride-1', 'too_far');
    expect(mockRpc).toHaveBeenCalledWith('preview_driver_cancellation', { p_ride_id: 'ride-1', p_reason: 'too_far' });
    expect(p).toEqual({ kind: 'counted', counted: true, strike: 2, pause_minutes: 60,
      pause_until: '2026-12-05T17:00:00Z', grace_seconds: 120, window_days: 7, changes_at: '2026-12-05T16:02:00Z',
      changes_in_ms: 42000 });
  });

  it('a missing or unreadable changes_in_ms is null', async () => {
    mockRpc.mockResolvedValueOnce({ data: { kind: 'counted', counted: true, pause_minutes: 15 }, error: null });
    expect((await rideService.previewDriverCancellation('ride-1', 'too_far'))?.changes_in_ms).toBeNull();
    mockRpc.mockResolvedValueOnce({ data: { kind: 'grace', counted: false, pause_minutes: 0, changes_in_ms: 'x' }, error: null });
    expect((await rideService.previewDriverCancellation('ride-1', 'too_far'))?.changes_in_ms).toBeNull();
  });

  it('is null when the server refuses or the function is missing', async () => {
    mockRpc.mockResolvedValueOnce({ data: { error: 'unauthorized' }, error: null });
    expect(await rideService.previewDriverCancellation('ride-1', 'too_far')).toBeNull();
    mockRpc.mockResolvedValueOnce(missing);
    expect(await rideService.previewDriverCancellation('ride-1', 'too_far')).toBeNull();
    mockRpc.mockRejectedValueOnce(new Error('offline'));
    expect(await rideService.previewDriverCancellation('ride-1', 'too_far')).toBeNull();
  });
});

describe('driverService.getMyOfferPause', () => {
  it('returns the active pause', async () => {
    mockRpc.mockResolvedValueOnce({ data: { paused_until: '2026-12-05T16:15:00Z', strike: 1 }, error: null });
    expect(await driverService.getMyOfferPause()).toEqual({ paused_until: '2026-12-05T16:15:00Z', strike: 1 });
    expect(mockRpc).toHaveBeenCalledWith('get_my_offer_pause');
  });

  it('is null without a pause, and undefined when it cannot be read', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await driverService.getMyOfferPause()).toBeNull();
    mockRpc.mockResolvedValueOnce(missing);
    expect(await driverService.getMyOfferPause()).toBeUndefined();
    mockRpc.mockRejectedValueOnce(new Error('offline'));
    expect(await driverService.getMyOfferPause()).toBeUndefined();
  });
});

describe('driverCancellationService', () => {
  it('lists with the filters and the total', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ id: 'dc-1', kind: 'counted', counted: true, strike: '1', pause_minutes: 15, needs_review: false,
               seconds_since_accept: '600', distance_to_pickup_m: null, total_count: '7' }],
      error: null,
    });
    const r = await driverCancellationService.list({ days: 30, reason: 'other', needsReview: true });
    expect(mockRpc).toHaveBeenCalledWith('admin_driver_cancellations', {
      p_days: 30, p_reason: 'other', p_driver_profile_id: null, p_needs_review: true, p_limit: 50, p_offset: 0,
    });
    expect(r.total).toBe(7);
    expect(r.rows[0]).toMatchObject({ strike: 1, seconds_since_accept: 600, distance_to_pickup_m: null });
  });

  it('an empty list has total 0', async () => {
    mockRpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await driverCancellationService.list({ days: 7 })).toEqual({ rows: [], total: 0 });
  });

  it('reads the summary', async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        days: 30,
        rides: { requested: 10, accepted: 6, completed: 3, canceled_by_driver: 2,
                 canceled_by_rider_after_accept: 1, canceled_by_rider_searching: 4 },
        cancellations: { total: 2, counted: 1, paused: 1, pending_review: 0, with_note: 1, drivers: 2 },
        by_reason: [{ reason_code: 'too_far', count: 2 }],
        by_status: [{ from_status: 'accepted', count: 2 }],
        by_kind: [{ kind: 'counted', count: 1 }],
        top_drivers: [{ driver_profile_id: 'dp-1', driver_name: 'Ana', cancellations: 2, accepted: 3, completed: 1 }],
      },
      error: null,
    });
    const s = await driverCancellationService.summary(30);
    expect(s.rides.canceled_by_driver).toBe(2);
    expect(s.by_reason).toEqual([{ reason_code: 'too_far', count: 2 }]);
    expect(s.top_drivers[0]).toEqual({ driver_profile_id: 'dp-1', driver_name: 'Ana', cancellations: 2, accepted: 3, completed: 1 });
  });

  it('is unavailable before 00726', async () => {
    mockRpc.mockResolvedValueOnce(missing);
    await expect(driverCancellationService.summary(30)).rejects.toMatchObject({ code: DRIVER_CANCELLATIONS_UNAVAILABLE });
  });

  it('reviews, lifting the pause, and turns a refusal into its code', async () => {
    mockRpc.mockResolvedValueOnce({ data: { ok: true, pause_lifted: true }, error: null });
    expect(await driverCancellationService.review('dc-1', true, '  hablé con él ')).toEqual({ pauseLifted: true });
    expect(mockRpc).toHaveBeenCalledWith('ops_review_driver_cancellation', { p_id: 'dc-1', p_lift_pause: true, p_note: 'hablé con él' });
    mockRpc.mockResolvedValueOnce({ data: { error: 'forbidden' }, error: null });
    await expect(driverCancellationService.review('dc-1', false)).rejects.toMatchObject({ code: 'forbidden' });
  });
});

// TG-65: the driver leaves a successful cancellation even while the rider searches again.
describe('driver redispatch result', () => {
  it('preserves the new status and the existing pause and rating fields', async () => {
    mockRpc.mockResolvedValueOnce({ data: { ...cancelOk, status: 'searching', redispatched: true }, error: null });
    const result = await rideService.driverCancelRide('ride-1', 'too_far');
    expect(result).toMatchObject({ status: 'searching', redispatched: true,
      driverCancellation: { pause_minutes: 15 }, ratingImpact: { is_grace: true } });
  });
  it.each(['no_show', 'rider_asked'] as const)('keeps %s terminal without redispatch metadata', async (reason) => {
    mockRpc.mockResolvedValueOnce({ data: cancelOk, error: null });
    const result = await rideService.driverCancelRide('ride-1', reason);
    expect(result.redispatched).not.toBe(true);
    expect(result.status).not.toBe('searching');
  });
});
