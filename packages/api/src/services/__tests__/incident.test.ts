import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the Supabase client
const mockFrom = vi.fn();
const mockSupabase = { from: mockFrom };

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Import after mock is set up
import { incidentService } from '../incident.service';

describe('incidentService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ==================== createSOSReport ====================
  describe('createSOSReport', () => {
    it('inserts SOS report and returns it', async () => {
      const mockReport = {
        id: 'inc-1',
        ride_id: 'r-1',
        reported_by: 'u-1',
        type: 'sos',
        severity: 'critical',
        status: 'open',
      };
      const mockSingle = vi.fn().mockResolvedValue({ data: mockReport, error: null });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockInsert = vi.fn(() => ({ select: mockSelect }));

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      const result = await incidentService.createSOSReport({
        ride_id: 'r-1',
        reported_by: 'u-1',
        description: 'Emergency situation',
      });

      expect(mockFrom).toHaveBeenCalledWith('incident_reports');
      expect(mockInsert).toHaveBeenCalledWith({
        ride_id: 'r-1',
        reported_by: 'u-1',
        against_user_id: null,
        type: 'sos',
        severity: 'critical',
        description: 'Emergency situation',
        status: 'open',
      });
      expect(result).toEqual(mockReport);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Insert failed', code: '23505' };
      const mockSingle = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockInsert = vi.fn(() => ({ select: mockSelect }));

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      await expect(
        incidentService.createSOSReport({
          ride_id: 'r-1',
          reported_by: 'u-1',
          description: 'Emergency',
        }),
      ).rejects.toEqual(err);
    });
  });

  // ==================== createSafetyReport ====================
  describe('createSafetyReport', () => {
    it('inserts safety report with medium severity', async () => {
      const mockReport = {
        id: 'inc-3',
        ride_id: 'r-1',
        reported_by: 'u-1',
        type: 'safety_concern',
        severity: 'medium',
        status: 'open',
      };
      const mockSingle = vi.fn().mockResolvedValue({ data: mockReport, error: null });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockInsert = vi.fn(() => ({ select: mockSelect }));

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      const result = await incidentService.createSafetyReport({
        ride_id: 'r-1',
        reported_by: 'u-1',
        type: 'safety_concern',
        description: 'Unsafe driving behavior',
      });

      expect(mockInsert).toHaveBeenCalledWith({
        ride_id: 'r-1',
        reported_by: 'u-1',
        against_user_id: null,
        type: 'safety_concern',
        severity: 'medium',
        description: 'Unsafe driving behavior',
        status: 'open',
      });
      expect(result).toEqual(mockReport);
    });

    it('sent again with the same id brings the one that was already there', async () => {
      const insert = vi.fn(() => ({ select: () => ({ single: async () => ({ data: null, error: { code: '23505', message: 'duplicate key value' } }) }) }));
      const eq = vi.fn(() => ({ single: async () => ({ data: { id: 'inc-9', status: 'open' }, error: null }) }));
      mockFrom.mockReturnValueOnce({ insert }).mockReturnValueOnce({ select: () => ({ eq }) });
      await expect(incidentService.createSafetyReport({ id: 'inc-9', ride_id: 'r-1', reported_by: 'u-1', type: 'payment_dispute', description: 'x' }))
        .resolves.toMatchObject({ id: 'inc-9', repeated: true });
      expect(insert).toHaveBeenCalledWith(expect.objectContaining({ id: 'inc-9' }));
      expect(eq).toHaveBeenCalledWith('id', 'inc-9');
    });

    it('allows optional ride_id (null when not provided)', async () => {
      const mockReport = {
        id: 'inc-4',
        ride_id: null,
        reported_by: 'u-1',
        type: 'driver_behavior',
        severity: 'medium',
        status: 'open',
      };
      const mockSingle = vi.fn().mockResolvedValue({ data: mockReport, error: null });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockInsert = vi.fn(() => ({ select: mockSelect }));

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      const result = await incidentService.createSafetyReport({
        reported_by: 'u-1',
        type: 'driver_behavior',
        description: 'General concern',
      });

      expect(mockInsert).toHaveBeenCalledWith(
        expect.objectContaining({ ride_id: null }),
      );
      expect(result).toEqual(mockReport);
    });

    it('uses critical severity for SOS type', async () => {
      const mockReport = {
        id: 'inc-5',
        type: 'sos',
        severity: 'critical',
        status: 'open',
      };
      const mockSingle = vi.fn().mockResolvedValue({ data: mockReport, error: null });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockInsert = vi.fn(() => ({ select: mockSelect }));

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      await incidentService.createSafetyReport({
        ride_id: 'r-1',
        reported_by: 'u-1',
        type: 'sos',
        description: 'Emergency',
      });

      expect(mockInsert).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'sos', severity: 'critical' }),
      );
    });
  });

  // ==================== getIncidentsForRide ====================
  // ==================== reportRideDriver ====================
  // The rider reports their driver from the app's chat or the web's chat and
  // ride detail (TG-18): one payload for every surface.
  describe('reportRideDriver', () => {
    // clearAllMocks keeps a queued mockReturnValueOnce: reset it so a failing
    // case here cannot hand its insert chain to the next describe.
    beforeEach(() => mockFrom.mockReset());

    function mockInsertChain(result: { data: unknown; error: unknown }) {
      const mockSingle = vi.fn().mockResolvedValue(result);
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockInsert = vi.fn(() => ({ select: mockSelect }));
      mockFrom.mockReturnValueOnce({ insert: mockInsert });
      return mockInsert;
    }

    it('files a driver_behavior report against the driver, from the chat', async () => {
      const mockInsert = mockInsertChain({ data: { id: 'inc-9' }, error: null });
      const result = await incidentService.reportRideDriver({
        rideId: 'r-1',
        reporterId: 'rider-1',
        driverUserId: 'driver-user-1',
        origin: 'chat',
      });
      expect(mockFrom).toHaveBeenCalledWith('incident_reports');
      expect(mockInsert).toHaveBeenCalledWith({
        ride_id: 'r-1',
        reported_by: 'rider-1',
        against_user_id: 'driver-user-1',
        type: 'driver_behavior',
        severity: 'medium',
        description: 'Reportado por el pasajero desde el chat del viaje.',
        status: 'open',
      });
      expect(result).toEqual({ id: 'inc-9' });
    });

    it('says the report came from the ride detail', async () => {
      const mockInsert = mockInsertChain({ data: { id: 'inc-10' }, error: null });
      await incidentService.reportRideDriver({
        rideId: 'r-2',
        reporterId: 'rider-1',
        driverUserId: 'driver-user-2',
        origin: 'ride_detail',
      });
      expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({
        ride_id: 'r-2',
        against_user_id: 'driver-user-2',
        type: 'driver_behavior',
        description: 'Reportado por el pasajero desde el detalle del viaje.',
      }));
    });

    it('throws what the server answers', async () => {
      const err = { message: 'not a party of this ride', code: 'P0001' };
      mockInsertChain({ data: null, error: err });
      await expect(incidentService.reportRideDriver({
        rideId: 'r-3',
        reporterId: 'rider-1',
        driverUserId: 'driver-user-3',
        origin: 'chat',
      })).rejects.toEqual(err);
    });
  });

  describe('getIncidentsForRide', () => {
    it('returns incidents for a ride', async () => {
      const mockIncidents = [
        { id: 'inc-1', ride_id: 'r-1', type: 'sos' },
        { id: 'inc-2', ride_id: 'r-1', type: 'sos' },
      ];
      const mockOrder = vi.fn().mockResolvedValue({ data: mockIncidents, error: null });
      const mockEq = vi.fn(() => ({ order: mockOrder }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      const result = await incidentService.getIncidentsForRide('r-1');

      expect(mockFrom).toHaveBeenCalledWith('incident_reports');
      expect(mockSelect).toHaveBeenCalledWith('*');
      expect(mockEq).toHaveBeenCalledWith('ride_id', 'r-1');
      expect(mockOrder).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(result).toEqual(mockIncidents);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const mockOrder = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockEq = vi.fn(() => ({ order: mockOrder }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      await expect(incidentService.getIncidentsForRide('r-1')).rejects.toEqual(err);
    });
  });

  // ==================== getMyIncidents ====================
  describe('getMyIncidents', () => {
    it('returns incidents reported by user', async () => {
      const mockIncidents = [
        { id: 'inc-1', reported_by: 'u-1', type: 'sos' },
      ];
      const mockOrder = vi.fn().mockResolvedValue({ data: mockIncidents, error: null });
      const mockEq = vi.fn(() => ({ order: mockOrder }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      const result = await incidentService.getMyIncidents('u-1');

      expect(mockFrom).toHaveBeenCalledWith('incident_reports');
      expect(mockSelect).toHaveBeenCalledWith('*');
      expect(mockEq).toHaveBeenCalledWith('reported_by', 'u-1');
      expect(mockOrder).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(result).toEqual(mockIncidents);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const mockOrder = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockEq = vi.fn(() => ({ order: mockOrder }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      await expect(incidentService.getMyIncidents('u-1')).rejects.toEqual(err);
    });
  });
});
