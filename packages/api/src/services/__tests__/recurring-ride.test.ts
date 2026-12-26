import { describe, it, expect, vi, beforeEach, assert } from 'vitest';

// Mock the Supabase client
const mockFrom = vi.fn();
const mockRpc = vi.fn();
const mockSupabase = { from: mockFrom, rpc: mockRpc };

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Import after mock is set up
import { cubaTimeZone } from '@tricigo/utils';
import { recurringRideService } from '../recurring-ride.service';

const MOCK_RECURRING = {
  id: 'rr-1',
  customer_id: 'u-1',
  pickup_latitude: 23.11,
  pickup_longitude: -82.36,
  pickup_address: 'Casa',
  dropoff_latitude: 23.14,
  dropoff_longitude: -82.39,
  dropoff_address: 'Oficina',
  service_type: 'triciclo_basico',
  payment_method: 'tricicoin',
  days_of_week: [1, 2, 3, 4, 5],
  time_of_day: '08:00',
  status: 'active',
  next_occurrence_at: '2026-03-14T12:00:00Z',
  last_triggered_at: null,
  created_at: '2026-03-10T00:00:00Z',
  updated_at: '2026-03-10T00:00:00Z',
};

describe('recurringRideService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ==================== getRecurringRides ====================
  describe('getRecurringRides', () => {
    it('returns list of recurring rides', async () => {
      const mockOrder = vi.fn().mockResolvedValue({ data: [MOCK_RECURRING], error: null });
      const mockNeq = vi.fn(() => ({ order: mockOrder }));
      const mockEq = vi.fn(() => ({ neq: mockNeq }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      const result = await recurringRideService.getRecurringRides('u-1');

      expect(mockFrom).toHaveBeenCalledWith('recurring_rides');
      expect(mockEq).toHaveBeenCalledWith('customer_id', 'u-1');
      expect(mockNeq).toHaveBeenCalledWith('status', 'deleted');
      expect(result).toEqual([MOCK_RECURRING]);
    });

    it('returns empty array when none', async () => {
      const mockOrder = vi.fn().mockResolvedValue({ data: [], error: null });
      const mockNeq = vi.fn(() => ({ order: mockOrder }));
      const mockEq = vi.fn(() => ({ neq: mockNeq }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      const result = await recurringRideService.getRecurringRides('u-1');
      expect(result).toEqual([]);
    });
  });

  // ==================== createRecurringRide ====================
  describe('createRecurringRide', () => {
    it('inserts and returns recurring ride', async () => {
      // Count check
      const countResult = { count: 2, error: null };
      const mockCountNeq = vi.fn().mockResolvedValue(countResult);
      const mockCountEq = vi.fn(() => ({ neq: mockCountNeq }));
      const mockCountSelect = vi.fn(() => ({ eq: mockCountEq }));

      mockFrom.mockReturnValueOnce({ select: mockCountSelect });

      // RPC compute_next_occurrence
      mockRpc.mockResolvedValueOnce({ data: '2026-03-14T12:00:00Z', error: null });

      // Insert
      const mockSingle = vi.fn().mockResolvedValue({ data: MOCK_RECURRING, error: null });
      const mockInsertSelect = vi.fn(() => ({ single: mockSingle }));
      // Declared with the payload parameter the service actually passes:
      // as a zero-arg mock its `mock.calls` entries typed as an empty tuple,
      // so the regression guard below could not read the insert payload.
      const mockInsert = vi.fn((_payload: Record<string, unknown>) => ({
        select: mockInsertSelect,
      }));

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      const result = await recurringRideService.createRecurringRide({
        user_id: 'u-1',
        pickup_latitude: 23.11,
        pickup_longitude: -82.36,
        pickup_address: 'Casa',
        dropoff_latitude: 23.14,
        dropoff_longitude: -82.39,
        dropoff_address: 'Oficina',
        service_type: 'triciclo_basico',
        payment_method: 'tricicoin',
        days_of_week: [1, 2, 3, 4, 5],
        time_of_day: '08:00',
      });

      expect(mockRpc).toHaveBeenCalledWith('compute_next_occurrence', {
        p_days: [1, 2, 3, 4, 5],
        p_time: '08:00',
        // Cuba's clock: UTC-4 through 2027-11-07 (cubaTimeZone).
        p_tz: cubaTimeZone(),
      });
      // Regression guard: the insert must use the real lat/lng numeric
      // columns, NEVER pickup_location/dropoff_location/timezone (those
      // columns don't exist on recurring_rides → PGRST204).
      const insertCall = mockInsert.mock.calls[0];
      assert(insertCall);
      const payload = insertCall[0];
      expect(payload).toMatchObject({
        customer_id: 'u-1',
        pickup_latitude: 23.11,
        pickup_longitude: -82.36,
        dropoff_latitude: 23.14,
        dropoff_longitude: -82.39,
      });
      expect(payload).not.toHaveProperty('pickup_location');
      expect(payload).not.toHaveProperty('dropoff_location');
      expect(payload).not.toHaveProperty('timezone');
      expect(result).toEqual(MOCK_RECURRING);
    });

    it('throws MAX_RECURRING when limit reached', async () => {
      const countResult = { count: 10, error: null };
      const mockCountNeq = vi.fn().mockResolvedValue(countResult);
      const mockCountEq = vi.fn(() => ({ neq: mockCountNeq }));
      const mockCountSelect = vi.fn(() => ({ eq: mockCountEq }));

      mockFrom.mockReturnValueOnce({ select: mockCountSelect });

      await expect(
        recurringRideService.createRecurringRide({
          user_id: 'u-1',
          pickup_latitude: 23.11,
          pickup_longitude: -82.36,
          pickup_address: 'Casa',
          dropoff_latitude: 23.14,
          dropoff_longitude: -82.39,
          dropoff_address: 'Oficina',
          service_type: 'triciclo_basico',
          payment_method: 'tricicoin',
          days_of_week: [1, 2, 3, 4, 5],
          time_of_day: '08:00',
        }),
      ).rejects.toEqual({ message: 'Maximum recurring rides reached', code: 'MAX_RECURRING' });
    });
  });

  // ==================== pauseRecurringRide ====================
  describe('pauseRecurringRide', () => {
    it('sets status to paused and clears next_occurrence_at', async () => {
      const paused = { ...MOCK_RECURRING, status: 'paused', next_occurrence_at: null };
      const mockSingle = vi.fn().mockResolvedValue({ data: paused, error: null });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockNeq = vi.fn(() => ({ select: mockSelect }));
      const mockEq = vi.fn(() => ({ neq: mockNeq }));
      const mockUpdate = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ update: mockUpdate });

      const result = await recurringRideService.pauseRecurringRide('rr-1');

      expect(mockUpdate).toHaveBeenCalledWith({ status: 'paused', next_occurrence_at: null });
      // A deleted ride is not paused: that would bring it back.
      expect(mockNeq).toHaveBeenCalledWith('status', 'deleted');
      expect(result.status).toBe('paused');
      expect(result.next_occurrence_at).toBeNull();
    });
  });

  // ==================== resumeRecurringRide ====================
  describe('resumeRecurringRide', () => {
    it('recomputes next_occurrence_at and sets active', async () => {
      // Fetch current schedule
      const mockFetchSingle = vi.fn().mockResolvedValue({
        data: { days_of_week: [1, 2, 3, 4, 5], time_of_day: '08:00' },
        error: null,
      });
      const mockFetchEq = vi.fn(() => ({ single: mockFetchSingle }));
      const mockFetchSelect = vi.fn(() => ({ eq: mockFetchEq }));

      mockFrom.mockReturnValueOnce({ select: mockFetchSelect });

      // RPC
      mockRpc.mockResolvedValueOnce({ data: '2026-03-17T12:00:00Z', error: null });

      // Update
      const resumed = { ...MOCK_RECURRING, status: 'active', next_occurrence_at: '2026-03-17T12:00:00Z' };
      const mockSingle = vi.fn().mockResolvedValue({ data: resumed, error: null });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockNeq = vi.fn(() => ({ select: mockSelect }));
      const mockEq = vi.fn(() => ({ neq: mockNeq }));
      const mockUpdate = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ update: mockUpdate });

      const result = await recurringRideService.resumeRecurringRide('rr-1');
      expect(mockNeq).toHaveBeenCalledWith('status', 'deleted');

      expect(mockRpc).toHaveBeenCalledWith('compute_next_occurrence', {
        p_days: [1, 2, 3, 4, 5],
        p_time: '08:00',
        // Cuba's clock: UTC-4 through 2027-11-07 (cubaTimeZone).
        p_tz: cubaTimeZone(),
      });
      expect(mockUpdate).toHaveBeenCalledWith({
        status: 'active',
        next_occurrence_at: '2026-03-17T12:00:00Z',
      });
      expect(result.status).toBe('active');
    });
  });

  // ==================== deleteRecurringRide ====================
  describe('deleteRecurringRide', () => {
    it('soft deletes by setting status to deleted', async () => {
      const mockEq = vi.fn().mockResolvedValue({ error: null });
      const mockUpdate = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ update: mockUpdate });

      await recurringRideService.deleteRecurringRide('rr-1');

      expect(mockFrom).toHaveBeenCalledWith('recurring_rides');
      expect(mockUpdate).toHaveBeenCalledWith({ status: 'deleted', next_occurrence_at: null });
      expect(mockEq).toHaveBeenCalledWith('id', 'rr-1');
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Not found', code: 'PGRST116' };
      const mockEq = vi.fn().mockResolvedValue({ error: err });
      const mockUpdate = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ update: mockUpdate });

      await expect(recurringRideService.deleteRecurringRide('rr-999')).rejects.toEqual(err);
    });
  });
});
