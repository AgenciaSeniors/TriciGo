import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../errors';

const mockRpc = vi.fn();
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ rpc: mockRpc }),
}));

import { VEHICLES_UNAVAILABLE, vehicleReviewService, type VehicleReviewCard } from '../vehicle-review.service';

const ok = (data: unknown) => ({ data, error: null });

/** A card as ops_vehicles returns it (00745). */
function card(overrides: Partial<VehicleReviewCard> = {}): VehicleReviewCard {
  return {
    id: 'v-1',
    driver_id: 'dp-1',
    type: 'auto',
    make: 'Lada',
    model: '2107',
    year: 1988,
    color: 'Blanco',
    plate_number: 'P123450',
    has_plate: true,
    capacity: 4,
    photo_url: null,
    accepts_cargo: false,
    is_active: false,
    review_status: 'pending',
    review_reason: null,
    reviewed_at: null,
    removed_at: null,
    created_at: '2026-12-09T10:00:00Z',
    plate_confirmed: false,
    review_token: 'token-1',
    plate_to_confirm: false,
    driver: { id: 'dp-1', user_id: 'u-1', full_name: 'Ana Pérez', phone: '+5355550199', status: 'approved' },
    documents: [],
    license: null,
    same_plate: [],
    ...overrides,
  };
}

beforeEach(() => {
  mockRpc.mockReset();
});

describe('vehicleReviewService.getQueue', () => {
  it('asks ops_vehicles for the queue (no driver) and returns its cards', async () => {
    const cards = [card(), card({ id: 'v-2', review_token: 'token-2' })];
    mockRpc.mockResolvedValueOnce(ok({ vehicles: cards }));

    await expect(vehicleReviewService.getQueue()).resolves.toEqual(cards);
    expect(mockRpc).toHaveBeenCalledWith('ops_vehicles', { p_driver_id: null });
  });

  it('returns an empty list when the queue is empty', async () => {
    mockRpc.mockResolvedValueOnce(ok({ vehicles: [] }));
    await expect(vehicleReviewService.getQueue()).resolves.toEqual([]);
  });

  it("throws the server's refusal as an AppError with its code", async () => {
    mockRpc.mockResolvedValueOnce(ok({ error: 'forbidden' }));

    const err = await vehicleReviewService.getQueue().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('forbidden');
  });

  it('says the functions are not deployed when 00745 is missing', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });

    const err = await vehicleReviewService.getQueue().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(VEHICLES_UNAVAILABLE);
  });

  it('rethrows any other database error', async () => {
    const dbErr = { code: '57014', message: 'canceling statement' };
    mockRpc.mockResolvedValueOnce({ data: null, error: dbErr });

    await expect(vehicleReviewService.getQueue()).rejects.toBe(dbErr);
  });
});

describe('vehicleReviewService.getDriverVehicles', () => {
  it("asks ops_vehicles for one driver's vehicles, in the server's order", async () => {
    const chosen = card({ id: 'v-chosen', is_active: true, review_status: 'approved' });
    const removed = card({ id: 'v-removed', removed_at: '2026-12-01T00:00:00Z' });
    mockRpc.mockResolvedValueOnce(ok({ vehicles: [chosen, removed] }));

    await expect(vehicleReviewService.getDriverVehicles('dp-1')).resolves.toEqual([chosen, removed]);
    expect(mockRpc).toHaveBeenCalledWith('ops_vehicles', { p_driver_id: 'dp-1' });
  });

  it('says the functions are not deployed when 00745 is missing', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'Could not find the function public.ops_vehicles(p_driver_id) in the schema cache' } });

    const err = await vehicleReviewService.getDriverVehicles('dp-1').catch((e: unknown) => e);

    expect((err as AppError).code).toBe(VEHICLES_UNAVAILABLE);
  });

  it('returns no cards when the answer has no list', async () => {
    mockRpc.mockResolvedValueOnce(ok({}));
    await expect(vehicleReviewService.getDriverVehicles('dp-1')).resolves.toEqual([]);
  });
});

describe('vehicleReviewService.review', () => {
  it('approves the card the reviewer saw: its id and its review token, no reason', async () => {
    mockRpc.mockResolvedValueOnce(ok({ success: true, review_status: 'approved', chosen: false }));

    await expect(vehicleReviewService.review(card(), 'approve')).resolves.toEqual({ reviewStatus: 'approved', chosen: false });
    expect(mockRpc).toHaveBeenCalledWith('ops_review_vehicle', {
      p_vehicle_id: 'v-1',
      p_decision: 'approve',
      p_expected_token: 'token-1',
      p_reason: null,
    });
  });

  it('says when the approved vehicle became the one the driver works with', async () => {
    mockRpc.mockResolvedValueOnce(ok({ success: true, review_status: 'approved', chosen: true }));

    const result = await vehicleReviewService.review(card(), 'approve');

    expect(result.chosen).toBe(true);
  });

  it('rejects with the reason, without surrounding spaces', async () => {
    mockRpc.mockResolvedValueOnce(ok({ success: true, review_status: 'rejected', chosen: false }));

    await expect(vehicleReviewService.review(card(), 'reject', '  La foto no se ve  ')).resolves.toEqual({
      reviewStatus: 'rejected',
      chosen: false,
    });
    expect(mockRpc).toHaveBeenCalledWith('ops_review_vehicle', {
      p_vehicle_id: 'v-1',
      p_decision: 'reject',
      p_expected_token: 'token-1',
      p_reason: 'La foto no se ve',
    });
  });

  it('sends a blank reason as no reason (the server answers reason_required)', async () => {
    mockRpc.mockResolvedValueOnce(ok({ error: 'reason_required' }));

    const err = await vehicleReviewService.review(card(), 'reject', '   ').catch((e: unknown) => e);

    expect(mockRpc.mock.calls[0]![1].p_reason).toBeNull();
    expect((err as AppError).code).toBe('reason_required');
  });

  it.each([
    'vehicle_changed',
    'driver_in_review',
    'vehicle_documents_missing',
    'driver_license_missing',
    'plate_in_use_elsewhere',
    'invalid_transition',
    'self_action',
    'target_is_staff',
    'vehicle_not_found',
    'invalid_decision',
  ])('throws the refusal %s as an AppError with that code', async (code) => {
    mockRpc.mockResolvedValueOnce(ok({ error: code, review_status: 'pending' }));

    const err = await vehicleReviewService.review(card(), 'approve').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
  });

  it('says the function is not deployed when 00745 is missing', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });

    const err = await vehicleReviewService.review(card(), 'approve').catch((e: unknown) => e);

    expect((err as AppError).code).toBe(VEHICLES_UNAVAILABLE);
  });
});
