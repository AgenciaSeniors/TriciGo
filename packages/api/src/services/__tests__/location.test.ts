import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the Supabase client
const mockFrom = vi.fn();
const mockRpc = vi.fn();
const mockSupabase = { from: mockFrom, rpc: mockRpc };

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Import after mock is set up
import { locationService } from '../location.service';

describe('locationService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ------------------------------------------------------------------
  // recordRideLocation
  // ------------------------------------------------------------------
  describe('recordRideLocation', () => {
    it('upserts a location event with correct POINT format and replay-safe conflict target', async () => {
      const mockUpsert = vi.fn().mockResolvedValue({ error: null });

      mockFrom.mockReturnValueOnce({ upsert: mockUpsert });

      await locationService.recordRideLocation({
        ride_id: 'ride-1',
        driver_id: 'driver-1',
        latitude: 19.4326,
        longitude: -99.1332,
        heading: 90,
        speed: 30,
      });

      expect(mockFrom).toHaveBeenCalledWith('ride_location_events');
      expect(mockUpsert).toHaveBeenCalledWith(
        {
          ride_id: 'ride-1',
          driver_id: 'driver-1',
          location: 'POINT(-99.1332 19.4326)',
          heading: 90,
          speed: 30,
          accuracy: null,
        },
        { onConflict: 'ride_id,recorded_at', ignoreDuplicates: true },
      );
    });

    it('00537: passes fix timestamp, accuracy and client_event_id when provided', async () => {
      const mockUpsert = vi.fn().mockResolvedValue({ error: null });

      mockFrom.mockReturnValueOnce({ upsert: mockUpsert });

      await locationService.recordRideLocation({
        ride_id: 'ride-1',
        driver_id: 'driver-1',
        latitude: 19.4326,
        longitude: -99.1332,
        accuracy: 3.5,
        recorded_at: '2026-08-01T12:00:00.000Z',
        client_event_id: 'evt-uuid-1',
      });

      expect(mockUpsert).toHaveBeenCalledWith(
        expect.objectContaining({
          accuracy: 3.5,
          recorded_at: '2026-08-01T12:00:00.000Z',
          client_event_id: 'evt-uuid-1',
        }),
        { onConflict: 'ride_id,recorded_at', ignoreDuplicates: true },
      );
    });

    it('throws on supabase error', async () => {
      const mockUpsert = vi.fn().mockResolvedValue({
        error: { message: 'Insert failed', code: '23505' },
      });

      mockFrom.mockReturnValueOnce({ upsert: mockUpsert });

      await expect(
        locationService.recordRideLocation({
          ride_id: 'ride-1',
          driver_id: 'driver-1',
          latitude: 19.4326,
          longitude: -99.1332,
        }),
      ).rejects.toEqual({ message: 'Insert failed', code: '23505' });
    });
  });

  // ------------------------------------------------------------------
  // calculateRideDistance
  // ------------------------------------------------------------------
  describe('calculateRideDistance', () => {
    it('calls rpc with correct parameters and returns distance data', async () => {
      const mockResult = [{ distance_m: 1500, point_count: 12 }];
      mockRpc.mockResolvedValueOnce({ data: mockResult, error: null });

      const result = await locationService.calculateRideDistance('ride-1');

      expect(mockRpc).toHaveBeenCalledWith('calculate_ride_distance', {
        p_ride_id: 'ride-1',
      });
      expect(result).toEqual({ distance_m: 1500, point_count: 12 });
    });

    it('throws on supabase error', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'RPC failed', code: '42883' },
      });

      await expect(
        locationService.calculateRideDistance('ride-1'),
      ).rejects.toEqual({ message: 'RPC failed', code: '42883' });
    });
  });

  // ------------------------------------------------------------------
  // getLatestLocation
  // ------------------------------------------------------------------
  describe('getLatestLocation', () => {
    it('returns the latest location for a ride', async () => {
      const mockLocation = {
        id: 'loc-1',
        ride_id: 'ride-1',
        driver_id: 'driver-1',
        location: 'POINT(-99.1332 19.4326)',
        recorded_at: '2025-01-01T10:00:00Z',
      };

      const mockMaybeSingle = vi.fn().mockResolvedValue({ data: mockLocation, error: null });
      const mockLimit = vi.fn(() => ({ maybeSingle: mockMaybeSingle }));
      const mockOrder = vi.fn(() => ({ limit: mockLimit }));
      const mockEq = vi.fn(() => ({ order: mockOrder }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      const result = await locationService.getLatestLocation('ride-1');

      expect(mockFrom).toHaveBeenCalledWith('ride_location_events');
      expect(mockSelect).toHaveBeenCalledWith('*');
      expect(mockEq).toHaveBeenCalledWith('ride_id', 'ride-1');
      expect(mockOrder).toHaveBeenCalledWith('recorded_at', { ascending: false });
      expect(mockLimit).toHaveBeenCalledWith(1);
      expect(mockMaybeSingle).toHaveBeenCalled();
      expect(result).toEqual(mockLocation);
    });

    it('throws on supabase error', async () => {
      const mockMaybeSingle = vi.fn().mockResolvedValue({
        data: null,
        error: { message: 'Query failed', code: '42P01' },
      });
      const mockLimit = vi.fn(() => ({ maybeSingle: mockMaybeSingle }));
      const mockOrder = vi.fn(() => ({ limit: mockLimit }));
      const mockEq = vi.fn(() => ({ order: mockOrder }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      await expect(
        locationService.getLatestLocation('ride-1'),
      ).rejects.toEqual({ message: 'Query failed', code: '42P01' });
    });
  });
});

// ------------------------------------------------------------------
// getRideLocationEvents (TG-82)
// ------------------------------------------------------------------
describe('locationService.getRideLocationEvents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function selectChain(rows: unknown[]) {
    const chain = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    return chain;
  }

  it('turns the geography column (EWKB hex) into latitude/longitude', async () => {
    mockFrom.mockReturnValueOnce(
      selectChain([
        {
          id: 'e1',
          ride_id: 'ride-1',
          driver_id: 'd1',
          location: '0101000020E6100000C2172653059754C0516B9A779C223740',
          heading: null,
          speed: null,
          accuracy: null,
          recorded_at: '2026-12-06T15:00:00Z',
        },
        {
          id: 'e2',
          ride_id: 'ride-1',
          driver_id: 'd1',
          location: '0101000020E6100000E3361AC05B9854C0A3923A014D243740',
          heading: 90,
          speed: 5,
          accuracy: 4,
          recorded_at: '2026-12-06T15:00:05Z',
        },
      ]),
    );

    const events = await locationService.getRideLocationEvents('ride-1');

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ id: 'e1', latitude: 23.1352, longitude: -82.3597 });
    expect(events[1]).toMatchObject({ id: 'e2', latitude: 23.1418, longitude: -82.3806, heading: 90 });
    expect(events[0]).not.toHaveProperty('location');
  });

  it('drops a row whose point cannot be read instead of handing undefined to the map', async () => {
    mockFrom.mockReturnValueOnce(
      selectChain([
        { id: 'bad', ride_id: 'ride-1', driver_id: 'd1', location: null, recorded_at: '2026-12-06T15:00:00Z' },
        { id: 'ok', ride_id: 'ride-1', driver_id: 'd1', location: 'POINT(-82.3597 23.1352)', recorded_at: '2026-12-06T15:00:05Z' },
      ]),
    );

    const events = await locationService.getRideLocationEvents('ride-1');

    expect(events.map((e) => e.id)).toEqual(['ok']);
  });
});
