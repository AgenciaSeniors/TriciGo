import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMockQueryChain } from './helpers/mockSupabase';
import { getErrorMessage } from '@tricigo/utils';

// Mock the Supabase client — default to a full chainable
const mockFrom = vi.fn(() => createMockQueryChain());
const mockRpc = vi.fn();
const mockCreateSignedUrl = vi.fn();
const mockCreateSignedUrls = vi.fn();
const mockStorage = {
  from: vi.fn(() => ({ createSignedUrl: mockCreateSignedUrl, createSignedUrls: mockCreateSignedUrls })),
};
const mockInvoke = vi.fn();
const mockSupabase = {
  from: mockFrom,
  rpc: mockRpc,
  storage: mockStorage,
  functions: { invoke: mockInvoke },
};

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Mock notification service (sendToUser is still used by other admin methods)
vi.mock('../notification.service', () => ({
  notificationService: {
    sendToUser: vi.fn().mockResolvedValue(undefined),
    sendPush: vi.fn(),
    notifyDriver: vi.fn(),
    notifyRider: vi.fn(),
  },
}));

// Mock exchange-rate service: pricing updates anchor CUP→USD via getUsdCupRate
// (00441). Stub it so it doesn't issue its own supabase calls during tests.
vi.mock('../exchange-rate.service', () => ({
  exchangeRateService: {
    getUsdCupRate: vi.fn().mockResolvedValue(680),
    getFreshUsdCupRate: vi.fn().mockResolvedValue(680),
  },
}));

// Import after mock is set up
import { adminService } from '../admin.service';
import { rideAssistService } from '../ride-assist.service';
import { exchangeRateService } from '../exchange-rate.service';

describe('adminService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks keeps the mockReturnValueOnce queues, so a test that leaves
    // once-values unconsumed would shift every later test. Reset the two mocks
    // that tests queue on (not resetAllMocks: it would wipe the factory defaults).
    mockFrom.mockReset();
    mockRpc.mockReset();
    // Restore default chainable after the reset
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  // ==================== Dashboard ====================
  describe('getDriverUtilization', () => {
    it.each([null, [], { online: 1, busy: null, idle: 1, offline: 0 }, { online: 1, busy: 0, idle: 1, offline: NaN }])(
      'rejects unavailable utilization rather than showing a measured zero: %j', async (data) => {
        mockRpc.mockResolvedValue({ data, error: null });
        await expect(adminService.getDriverUtilization()).rejects.toThrow();
      },
    );

    it('retains a measured all-zero snapshot', async () => {
      const row = { online: 0, busy: 0, idle: 0, offline: 0 };
      mockRpc.mockResolvedValue({ data: [row], error: null });
      await expect(adminService.getDriverUtilization()).resolves.toEqual(row);
    });

    it('passes the caller abort signal to the snapshot query', async () => {
      const signal = new AbortController().signal;
      const abortSignal = vi.fn().mockResolvedValue({ data: { online: 2, busy: 1, idle: 1, offline: 3 }, error: null });
      mockRpc.mockReturnValue({ abortSignal });
      await adminService.getDriverUtilization(signal);
      expect(abortSignal).toHaveBeenCalledWith(signal);
    });
  });

  describe('getPlatformEarnings', () => {
    const row = { platform_balance: 981, earnings_today: 888, earnings_this_week: 834, earnings_this_month: 1456, commission_rate: 0.15 };

    it('preserves the legacy eight-date commission and all other raw CUP amounts', async () => {
      mockRpc.mockResolvedValue({ data: [row], error: null });
      await expect(adminService.getPlatformEarnings()).resolves.toEqual(row);
      expect(mockRpc).toHaveBeenCalledWith('get_platform_earnings');
    });

    it.each([null, [], { ...row, earnings_this_week: null }, { ...row, earnings_this_month: 'invalid' }])(
      'rejects missing or invalid earnings instead of manufacturing amounts: %j', async (data) => {
        mockRpc.mockResolvedValue({ data, error: null });
        await expect(adminService.getPlatformEarnings()).rejects.toThrow();
      },
    );
  });

  describe('getDashboardMetrics', () => {
    // Two reads at once: the home's metrics (00737) and the vehicle queue's number (00745).
    function rpcAnswers(answers: Record<string, { data: unknown; error: unknown }>) {
      mockRpc.mockImplementation((name: string) =>
        Promise.resolve(answers[name] ?? { data: null, error: { code: 'PGRST202', message: `no ${name}` } }));
      openDisputes({ count: 2, error: null });
    }
    // The third one: the open disputes, a count on the view every role of the page reads (00865).
    function openDisputes(answer: { count: number | null; error: unknown }) {
      const eq = vi.fn(() => Promise.resolve(answer));
      const select = vi.fn(() => ({ eq }));
      mockFrom.mockReturnValue({ select });
      return { eq, select };
    }
    const metrics = {
      active_rides: 5, searching_rides: 2, total_rides_today: 42, open_incidents: 1, completed_today: 20,
      canceled_today: 15, online_with_signal: 9, commission_today: null, drivers_to_review: 5,
      unfinished_signups: 824, pending_businesses: 14, open_tickets: 6, pending_poi_submissions: 0,
    };

    it('returns metrics from rpc when data is an array, with the vehicle queue', async () => {
      rpcAnswers({
        get_admin_dashboard_metrics: { data: [metrics], error: null },
        ops_vehicles_to_review: { data: 3, error: null },
      });

      const result = await adminService.getDashboardMetrics();

      expect(mockRpc).toHaveBeenCalledWith('get_admin_dashboard_metrics');
      expect(mockRpc).toHaveBeenCalledWith('ops_vehicles_to_review');
      expect(result).toEqual({ ...metrics, vehicles_to_review: 3, open_disputes: 2, parcels_to_decide: 0 });
    });

    it('counts the undelivered parcels that wait for the team, and a read that failed is not a zero', async () => {
      const parcels = [{ state: 'support', return_status: null }, { state: 'held', return_status: 'failed' }, { state: 'support', return_status: 'authorized' }, { state: 'waiting', return_status: null }];
      rpcAnswers({ get_admin_dashboard_metrics: { data: [metrics], error: null }, admin_open_business_parcels: { data: parcels, error: null } });
      expect((await adminService.getDashboardMetrics()).parcels_to_decide).toBe(2);
      rpcAnswers({ get_admin_dashboard_metrics: { data: [metrics], error: null }, admin_open_business_parcels: { data: null, error: { code: '42501' } } });
      expect((await adminService.getDashboardMetrics()).parcels_to_decide).toBeNull();
    });

    it('before 00745, the vehicle queue is not known and the rest still shows', async () => {
      rpcAnswers({ get_admin_dashboard_metrics: { data: [metrics], error: null } });

      const result = await adminService.getDashboardMetrics();

      expect(result).toEqual({ ...metrics, vehicles_to_review: null, open_disputes: 2, parcels_to_decide: 0 });
    });

    it('counts the open disputes, and does not turn a failed count into 0', async () => {
      rpcAnswers({ get_admin_dashboard_metrics: { data: [metrics], error: null } });
      const { eq, select } = openDisputes({ count: 0, error: null });
      expect((await adminService.getDashboardMetrics()).open_disputes).toBe(0);
      expect(mockFrom).toHaveBeenCalledWith('panel_ride_disputes');
      expect(select).toHaveBeenCalledWith('id', { count: 'exact', head: true });
      expect(eq).toHaveBeenCalledWith('status', 'open');

      openDisputes({ count: null, error: { code: '57014', message: 'canceling statement' } });
      const failed = await adminService.getDashboardMetrics();
      expect(failed.open_disputes).toBeNull();
      expect(failed.open_incidents).toBe(1);
      openDisputes({ count: null, error: null });
      expect((await adminService.getDashboardMetrics()).open_disputes).toBeNull();
    });

    it('a marketing account gets no vehicle number (the server answers null)', async () => {
      rpcAnswers({
        get_admin_dashboard_metrics: { data: [metrics], error: null },
        ops_vehicles_to_review: { data: null, error: null },
      });

      expect((await adminService.getDashboardMetrics()).vehicles_to_review).toBeNull();
    });

    it('reads a count sent as text, and nothing else that is not a count', async () => {
      rpcAnswers({
        get_admin_dashboard_metrics: { data: [metrics], error: null },
        ops_vehicles_to_review: { data: '12', error: null },
      });
      expect((await adminService.getDashboardMetrics()).vehicles_to_review).toBe(12);

      rpcAnswers({
        get_admin_dashboard_metrics: { data: [metrics], error: null },
        ops_vehicles_to_review: { data: -1, error: null },
      });
      expect((await adminService.getDashboardMetrics()).vehicles_to_review).toBeNull();
    });

    it('before 00737, leaves as unknown what the old function counted wrong', async () => {
      rpcAnswers({
        get_admin_dashboard_metrics: {
          data: [{
            active_rides: 5, total_rides_today: 42, online_drivers: 14, total_revenue_today: 1565,
            pending_verifications: 829, open_incidents: 1, searching_rides: 2,
          }],
          error: null,
        },
        ops_vehicles_to_review: { data: 2, error: null },
      });

      const result = await adminService.getDashboardMetrics();

      expect(result).toMatchObject({ active_rides: 5, searching_rides: 2, total_rides_today: 42, open_incidents: 1 });
      expect([result.online_with_signal, result.commission_today, result.drivers_to_review, result.open_tickets])
        .toEqual([null, null, null, null]);
    });

    it('throws on rpc error', async () => {
      const err = { message: 'RPC failed', code: '500' };
      rpcAnswers({
        get_admin_dashboard_metrics: { data: null, error: err },
        ops_vehicles_to_review: { data: 3, error: null },
      });

      await expect(adminService.getDashboardMetrics()).rejects.toEqual(err);
    });
  });

  // ==================== Drivers ====================
  describe('getDriversByStatus', () => {
    it('returns drivers filtered by status with pagination', async () => {
      const drivers = [{ id: 'd-1', status: 'approved' }];
      const chain = createMockQueryChain({ data: drivers, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getDriversByStatus('approved' as any, 1, 10);

      expect(mockFrom).toHaveBeenCalledWith('driver_profiles');
      expect(chain.select).toHaveBeenCalledWith('*, users!inner(full_name, phone, email), vehicles(type, plate_number)');
      expect(chain.eq).toHaveBeenCalledWith('status', 'approved');
      expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(chain.range).toHaveBeenCalledWith(10, 19);
      expect(result).toEqual(drivers);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.getDriversByStatus('pending_verification' as any)).rejects.toEqual(err);
    });
  });

  describe('getAllDrivers', () => {
    it('returns all drivers with default pagination', async () => {
      const drivers = [{ id: 'd-1' }, { id: 'd-2' }];
      const chain = createMockQueryChain({ data: drivers, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getAllDrivers();

      expect(mockFrom).toHaveBeenCalledWith('driver_profiles');
      expect(chain.select).toHaveBeenCalledWith('*, users!inner(full_name, phone, email), vehicles(type, plate_number)');
      expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(chain.range).toHaveBeenCalledWith(0, 19);
      expect(result).toEqual(drivers);
    });

    it('applies status filter', async () => {
      const drivers = [{ id: 'd-1', status: 'approved' }];
      const chain = createMockQueryChain({ data: drivers, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getAllDrivers(0, 20, { status: 'approved' });

      expect(chain.eq).toHaveBeenCalledWith('status', 'approved');
      expect(result).toEqual(drivers);
    });

    it('applies search filter via ilike on users.full_name', async () => {
      const drivers = [{ id: 'd-1', users: { full_name: 'Carlos' } }];
      const chain = createMockQueryChain({ data: drivers, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getAllDrivers(0, 20, { search: 'Carlos' });

      expect(chain.ilike).toHaveBeenCalledWith('users.full_name', '%Carlos%');
      expect(result).toEqual(drivers);
    });

    it('applies rating filter via gte', async () => {
      const drivers = [{ id: 'd-1', rating_avg: 4.5 }];
      const chain = createMockQueryChain({ data: drivers, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getAllDrivers(0, 20, { ratingMin: 4.0 });

      expect(chain.gte).toHaveBeenCalledWith('rating_avg', 4.0);
      expect(result).toEqual(drivers);
    });

    it('filters by vehicle type server-side (inner join + eq before range)', async () => {
      // Server-side filtering: the old client-side .filter() ran AFTER
      // .range(), so each page shrank and pagination broke.
      const drivers = [{ id: 'd-1', vehicles: [{ type: 'moto', plate_number: 'M1' }] }];
      const chain = createMockQueryChain({ data: drivers, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getAllDrivers(0, 20, { vehicleType: 'moto' });

      expect(chain.select).toHaveBeenCalledWith(expect.stringContaining('vehicles!inner'));
      expect(chain.eq).toHaveBeenCalledWith('vehicles.type', 'moto');
      expect(result).toEqual(drivers);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.getAllDrivers()).rejects.toEqual(err);
    });
  });

  describe('getDriverDetail', () => {
    it('returns driver detail with profile, vehicle, documents, and score events', async () => {
      const profile = { id: 'd-1', users: { full_name: 'Juan', phone: '555', email: 'j@t.co' } };
      const vehicles = [{ id: 'v-1', type: 'moto' }];
      const documents = [{ id: 'doc-1', document_type: 'license' }];
      const scoreEvents = [{ id: 'se-1', event_type: 'ride_completed' }];

      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: profile, error: null });

      const chain2 = createMockQueryChain({ data: vehicles, error: null });
      const chain3 = createMockQueryChain({ data: documents, error: null });
      const chain4 = createMockQueryChain({ data: scoreEvents, error: null });

      mockFrom
        .mockReturnValueOnce(chain1)   // driver_profiles
        .mockReturnValueOnce(chain2)   // vehicles
        .mockReturnValueOnce(chain3)   // driver_documents
        .mockReturnValueOnce(chain4);  // driver_score_events

      const result = await adminService.getDriverDetail('d-1');

      expect(result.profile).toEqual(profile);
      expect(result.vehicle).toEqual(vehicles[0]);
      expect(result.documents).toEqual(documents);
      expect(result.scoreEvents).toEqual(scoreEvents);
    });

    it('reads the work wallet in the same request as the profile, not after it', async () => {
      const tricicoin = { account_type: 'tricicoin', balance: 500, held_balance: 0, is_active: true, is_frozen: false, frozen_reason: null };
      const profile = {
        id: 'd-1',
        user_id: 'u-1',
        users: {
          full_name: 'Juan', phone: '555', email: null,
          wallet_accounts: [{ ...tricicoin, account_type: 'customer_cash', balance: 9 }, tricicoin],
        },
      };
      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: profile, error: null });
      mockFrom
        .mockReturnValueOnce(chain1)
        .mockReturnValueOnce(createMockQueryChain({ data: [], error: null }))
        .mockReturnValueOnce(createMockQueryChain({ data: [], error: null }))
        .mockReturnValueOnce(createMockQueryChain({ data: [], error: null }));

      const result = await adminService.getDriverDetail('d-1');

      expect(chain1.select).toHaveBeenCalledWith(expect.stringContaining('wallet_accounts!wallet_accounts_user_id_fkey('));
      expect(chain1.eq).toHaveBeenCalledWith('users.wallet_accounts.account_type', 'tricicoin');
      expect(mockFrom).toHaveBeenCalledTimes(4);
      expect(result.wallet).toEqual({ balance: 500, held_balance: 0, is_active: true, is_frozen: false, frozen_reason: null });
      expect(result.profile.users).toEqual({ full_name: 'Juan', phone: '555', email: null });
    });

    it('returns a null wallet when the driver has no work wallet yet', async () => {
      const profile = { id: 'd-1', users: { full_name: 'Juan', phone: '555', email: null, wallet_accounts: [] } };
      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: profile, error: null });
      mockFrom
        .mockReturnValueOnce(chain1)
        .mockReturnValueOnce(createMockQueryChain({ data: [], error: null }))
        .mockReturnValueOnce(createMockQueryChain({ data: [], error: null }))
        .mockReturnValueOnce(createMockQueryChain({ data: [], error: null }));

      const result = await adminService.getDriverDetail('d-1');

      expect(result.wallet).toBeNull();
    });

    it('throws when profile query errors', async () => {
      const err = { message: 'Not found', code: 'PGRST116' };
      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: null, error: err });

      mockFrom.mockReturnValueOnce(chain1);
      // Remaining chains use default (from mockImplementation)

      await expect(adminService.getDriverDetail('d-1')).rejects.toEqual(err);
    });

    it('returns null vehicle when no active vehicle exists', async () => {
      const profile = { id: 'd-1', users: { full_name: 'Juan', phone: '555', email: null } };

      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: profile, error: null });

      const chain2 = createMockQueryChain({ data: [], error: null });
      const chain3 = createMockQueryChain({ data: [], error: null });
      const chain4 = createMockQueryChain({ data: [], error: null });

      mockFrom
        .mockReturnValueOnce(chain1)
        .mockReturnValueOnce(chain2)
        .mockReturnValueOnce(chain3)
        .mockReturnValueOnce(chain4);

      const result = await adminService.getDriverDetail('d-1');

      expect(result.vehicle).toBeNull();
    });

    it('returns empty arrays when documents and score events are null', async () => {
      const profile = { id: 'd-1', users: { full_name: 'Juan', phone: '555', email: null } };

      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: profile, error: null });

      const chain2 = createMockQueryChain({ data: null, error: null });
      const chain3 = createMockQueryChain({ data: null, error: null });
      const chain4 = createMockQueryChain({ data: null, error: null });

      mockFrom
        .mockReturnValueOnce(chain1)
        .mockReturnValueOnce(chain2)
        .mockReturnValueOnce(chain3)
        .mockReturnValueOnce(chain4);

      const result = await adminService.getDriverDetail('d-1');

      expect(result.documents).toEqual([]);
      expect(result.scoreEvents).toEqual([]);
    });
  });

  describe('getDocumentUrls', () => {
    it('signs every document in one request', async () => {
      mockCreateSignedUrls.mockResolvedValueOnce({
        data: [
          { path: 'a.jpg', signedUrl: 'https://s/a', error: null },
          { path: 'b.jpg', signedUrl: '', error: 'Object not found' },
        ],
        error: null,
      });

      const result = await adminService.getDocumentUrls(['a.jpg', 'b.jpg']);

      expect(mockStorage.from).toHaveBeenCalledWith('driver-documents');
      expect(mockCreateSignedUrls).toHaveBeenCalledTimes(1);
      expect(mockCreateSignedUrls).toHaveBeenCalledWith(['a.jpg', 'b.jpg'], 3600);
      expect(result).toEqual({ 'a.jpg': 'https://s/a', 'b.jpg': null });
    });

    it('makes no request without documents', async () => {
      expect(await adminService.getDocumentUrls([])).toEqual({});
      expect(mockCreateSignedUrls).not.toHaveBeenCalled();
    });

    it('throws when the request fails', async () => {
      const err = { message: 'denied' };
      mockCreateSignedUrls.mockResolvedValueOnce({ data: null, error: err });

      await expect(adminService.getDocumentUrls(['a.jpg'])).rejects.toEqual(err);
    });
  });

  describe('getDocumentUrl', () => {
    it('returns signed URL for document', async () => {
      mockCreateSignedUrl.mockResolvedValueOnce({
        data: { signedUrl: 'https://storage.example.com/signed/doc.pdf' },
        error: null,
      });

      const result = await adminService.getDocumentUrl('driver-docs/d-1/license.pdf');

      expect(mockStorage.from).toHaveBeenCalledWith('driver-documents');
      expect(mockCreateSignedUrl).toHaveBeenCalledWith('driver-docs/d-1/license.pdf', 3600);
      expect(result).toBe('https://storage.example.com/signed/doc.pdf');
    });

    it('throws on storage error', async () => {
      const err = { message: 'Not found', code: '404' };
      mockCreateSignedUrl.mockResolvedValueOnce({ data: null, error: err });

      await expect(adminService.getDocumentUrl('bad/path')).rejects.toEqual(err);
    });
  });

  describe('verifyDocument (00672: ops_review_driver_document)', () => {
    it('verifies through the ops function', async () => {
      mockRpc.mockResolvedValueOnce({ data: { success: true, is_verified: true }, error: null });

      await adminService.verifyDocument('doc-1', true);

      expect(mockRpc).toHaveBeenCalledWith('ops_review_driver_document', {
        p_document_id: 'doc-1',
        p_verified: true,
        p_message: null,
        p_reason_codes: [],
        p_note: null,
      });
      expect(mockFrom).not.toHaveBeenCalled();
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it('rejects with the composed message, the codes and the note', async () => {
      mockRpc.mockResolvedValueOnce({ data: { success: true, is_verified: false }, error: null });

      await adminService.verifyDocument('doc-1', false, '  Se ve movida ', ['blurry', '']);

      const args = mockRpc.mock.calls[0]![1];
      expect(args.p_reason_codes).toEqual(['blurry']);
      expect(args.p_note).toBe('Se ve movida');
      expect(args.p_message).toContain('Se ve movida');
    });

    it('refuses a rejection with no reason before calling the server', async () => {
      await expect(adminService.verifyDocument('doc-1', false, '  ', [])).rejects.toThrow('Rejection reason is required');
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it("throws the server's refusal with its code", async () => {
      mockRpc.mockResolvedValueOnce({ data: { error: 'self_action' }, error: null });
      await expect(adminService.verifyDocument('doc-1', true)).rejects.toMatchObject({ code: 'self_action' });
    });
  });


  // ==================== Users ====================
  describe('getUsers', () => {
    it('returns paginated users without filters', async () => {
      const users = [{ id: 'u-1', full_name: 'Juan' }];
      const chain = createMockQueryChain({ data: users, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getUsers(0, 20);

      expect(mockFrom).toHaveBeenCalledWith('users');
      expect(chain.select).toHaveBeenCalledWith('*');
      expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(chain.range).toHaveBeenCalledWith(0, 19);
      expect(result).toEqual(users);
    });

    it('applies role filter via eq', async () => {
      const users = [{ id: 'u-1', role: 'customer' }];
      const chain = createMockQueryChain({ data: users, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getUsers(0, 20, { role: 'customer' });

      expect(chain.eq).toHaveBeenCalledWith('role', 'customer');
      expect(result).toEqual(users);
    });

    it('applies search filter via or (name/phone)', async () => {
      const users = [{ id: 'u-1', full_name: 'Maria' }];
      const chain = createMockQueryChain({ data: users, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getUsers(0, 20, { search: 'Maria' });

      // Quoted operands, and no email arm: the notification picker keeps name and phone.
      expect(chain.or).toHaveBeenCalledWith('full_name.ilike."%Maria%",phone.ilike."%Maria%"');
      expect(result).toEqual(users);
    });

    it('applies date range filters', async () => {
      const users = [{ id: 'u-1' }];
      const chain = createMockQueryChain({ data: users, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getUsers(0, 20, { dateFrom: '2026-01-01', dateTo: '2026-01-31' });

      // Havana calendar days -> UTC instants (Jan = CST, UTC-5).
      expect(chain.gte).toHaveBeenCalledWith('created_at', '2026-01-01T05:00:00.000Z');
      expect(chain.lt).toHaveBeenCalledWith('created_at', '2026-02-01T05:00:00.000Z');
      expect(result).toEqual(users);
    });

    it('applies isActive filter', async () => {
      const users = [{ id: 'u-1', is_active: true }];
      const chain = createMockQueryChain({ data: users, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getUsers(0, 20, { isActive: true });

      expect(chain.eq).toHaveBeenCalledWith('is_active', true);
      expect(result).toEqual(users);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.getUsers()).rejects.toEqual(err);
    });
  });

  describe('getUserDetail', () => {
    it('returns user detail with wallet, transfers, and penalties', async () => {
      const user = { id: 'u-1', full_name: 'Maria', level: 'bronce' };
      const wallet = { id: 'w-1', balance: 5000, held_balance: 0, is_active: true };
      const transfers = [{ id: 't-1', amount: 1000 }];
      const penalties = [{ id: 'p-1', amount: 500 }];

      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: user, error: null });

      const chain2 = createMockQueryChain();
      chain2.maybeSingle.mockResolvedValue({ data: wallet, error: null });

      const chain3 = createMockQueryChain({ data: transfers, error: null });
      const chain4 = createMockQueryChain({ data: penalties, error: null });

      mockFrom
        .mockReturnValueOnce(chain1)  // users
        .mockReturnValueOnce(chain2)  // wallet_accounts
        .mockReturnValueOnce(chain3)  // wallet_transfers
        .mockReturnValueOnce(chain4); // cancellation_penalties

      const result = await adminService.getUserDetail('u-1');

      expect(result.user).toEqual(user);
      expect(result.wallet).toEqual(wallet);
      expect(result.transfers).toEqual(transfers);
      expect(result.penalties).toEqual(penalties);
    });

    it('throws when user query errors', async () => {
      const err = { message: 'Not found', code: 'PGRST116' };

      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: null, error: err });

      mockFrom.mockReturnValueOnce(chain1);
      // Remaining queries use default chain

      await expect(adminService.getUserDetail('u-1')).rejects.toEqual(err);
    });
  });

  // The panel used to write users.level / users.is_active with a plain UPDATE.
  // users has no admin UPDATE policy, so PostgREST touched 0 rows and the page
  // still said it worked; and is_active alone never stopped a login. Both go
  // through audited RPCs now (00629).
  describe('updateUserLevel', () => {
    it('calls admin_set_user_level', async () => {
      mockRpc.mockResolvedValueOnce({
        data: { user_id: 'u-1', level: 'oro', previous_level: 'bronce' },
        error: null,
      });

      await adminService.updateUserLevel('u-1', 'oro');

      expect(mockRpc).toHaveBeenCalledWith('admin_set_user_level', { p_user_id: 'u-1', p_level: 'oro' });
      expect(mockFrom).not.toHaveBeenCalled();
    });

    it('surfaces the server message when the caller is not a super admin', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: '42501',
          message: 'Solo un super admin puede cambiar el nivel de una cuenta.',
          details: 'not_super_admin',
        },
      });

      await expect(adminService.updateUserLevel('u-1', 'plata')).rejects.toMatchObject({
        code: 'not_super_admin',
        message: 'Solo un super admin puede cambiar el nivel de una cuenta.',
      });
    });
  });

  describe('toggleUserActive', () => {
    it('blocks through admin_set_user_active with the reason', async () => {
      mockRpc.mockResolvedValueOnce({
        data: { user_id: 'u-1', is_active: false, sessions_closed: 2 },
        error: null,
      });

      const res = await adminService.toggleUserActive('u-1', false, 'Fraude');

      expect(mockRpc).toHaveBeenCalledWith('admin_set_user_active', {
        p_user_id: 'u-1',
        p_active: false,
        p_reason: 'Fraude',
      });
      expect(res).toEqual({ isActive: false, sessionsClosed: 2 });
      // The function writes the audit row itself.
      expect(mockFrom).not.toHaveBeenCalled();
    });

    it('unblocks without a reason', async () => {
      mockRpc.mockResolvedValueOnce({
        data: { user_id: 'u-1', is_active: true, sessions_closed: 0 },
        error: null,
      });

      const res = await adminService.toggleUserActive('u-1', true);

      expect(mockRpc).toHaveBeenCalledWith('admin_set_user_active', {
        p_user_id: 'u-1',
        p_active: true,
        p_reason: null,
      });
      expect(res).toEqual({ isActive: true, sessionsClosed: 0 });
    });

    it('surfaces the server message and its code', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: '42501',
          message: 'Solo un super admin puede bloquear o desbloquear a otro administrador.',
          details: 'target_is_staff',
        },
      });

      const err = await adminService.toggleUserActive('u-2', false, 'x').catch((e: unknown) => e);
      expect(err).toMatchObject({
        code: 'target_is_staff',
        message: 'Solo un super admin puede bloquear o desbloquear a otro administrador.',
      });
      // What the panel's toast shows: the server message, not "Sesión expirada".
      expect(getErrorMessage(err)).toBe('Solo un super admin puede bloquear o desbloquear a otro administrador.');
    });

    it('says the database is not updated yet when the function is missing', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function public.admin_set_user_active', details: null },
      });

      const err = await adminService.toggleUserActive('u-1', false, 'x').catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'RPC_MISSING' });
      expect(getErrorMessage(err)).toMatch(/todavía no tiene esta función/);
    });
  });

  // ==================== Delete pending account ====================
  describe('checkPendingAccountDeletable', () => {
    it('returns the EF dry-run result', async () => {
      const dryRun = {
        deletable: true,
        blockers: [],
        summary: { user_id: 'u-1', rides_as_customer: 0, rides_as_driver: 0, wallet_balance_total: 0 },
      };
      mockInvoke.mockResolvedValueOnce({ data: dryRun, error: null });

      const result = await adminService.checkPendingAccountDeletable('u-1');

      expect(mockInvoke).toHaveBeenCalledWith('admin-delete-pending-account', {
        body: { user_id: 'u-1' },
      });
      expect(result).toEqual(dryRun);
    });

    it('surfaces the EF error body on failure', async () => {
      const ctx = new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 });
      mockInvoke.mockResolvedValueOnce({ data: null, error: { message: 'non-2xx', context: ctx } });

      await expect(adminService.checkPendingAccountDeletable('u-1')).rejects.toThrow('forbidden');
    });
  });

  describe('deletePendingAccount', () => {
    it('confirms deletion and returns the summary', async () => {
      const summary = { user_id: 'u-1', rides_as_customer: 0, rides_as_driver: 0, wallet_balance_total: 0 };
      mockInvoke.mockResolvedValueOnce({ data: { success: true, summary }, error: null });

      const result = await adminService.deletePendingAccount('u-1', 'stuck onboarding');

      expect(mockInvoke).toHaveBeenCalledWith('admin-delete-pending-account', {
        body: { user_id: 'u-1', confirm: true, reason: 'stuck onboarding' },
      });
      expect(result).toEqual(summary);
    });

    it('throws a typed error carrying blockers when the gate refuses (409)', async () => {
      const ctx = new Response(
        JSON.stringify({ error: 'not_deletable', blockers: ['has_balance', 'has_rides'] }),
        { status: 409 },
      );
      mockInvoke.mockResolvedValueOnce({ data: null, error: { message: 'non-2xx', context: ctx } });

      await expect(
        adminService.deletePendingAccount('u-1'),
      ).rejects.toMatchObject({ message: 'not_deletable', blockers: ['has_balance', 'has_rides'] });
    });
  });

  // ==================== Rides ====================
  describe('getRides', () => {
    it('returns rides without filter', async () => {
      const rides = [{ id: 'r-1', status: 'completed' }];
      const chain = createMockQueryChain({ data: rides, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getRides({});

      expect(mockFrom).toHaveBeenCalledWith('rides');
      expect(chain.select).toHaveBeenCalledWith(expect.stringContaining('customer_id'));
      expect(chain.select.mock.calls[0]?.[0]).not.toMatch(/\*|passenger_name|passenger_phone/);
      expect(chain.range).toHaveBeenCalledWith(0, 19);
      expect(result).toEqual(rides);
    });

    it('returns rides with status filter', async () => {
      const rides = [{ id: 'r-1', status: 'in_progress' }];
      const chain = createMockQueryChain({ data: rides, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getRides({ status: 'in_progress' });

      expect(chain.eq).toHaveBeenCalledWith('status', 'in_progress');
      expect(result).toEqual(rides);
    });

    it('applies serviceType filter', async () => {
      const rides = [{ id: 'r-1', service_type: 'moto_standard' }];
      const chain = createMockQueryChain({ data: rides, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getRides({ serviceType: 'moto_standard' });

      expect(chain.eq).toHaveBeenCalledWith('service_type', 'moto_standard');
      expect(result).toEqual(rides);
    });

    it('applies paymentMethod filter', async () => {
      const rides = [{ id: 'r-1', payment_method: 'cash' }];
      const chain = createMockQueryChain({ data: rides, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getRides({ paymentMethod: 'cash' });

      expect(chain.eq).toHaveBeenCalledWith('payment_method', 'cash');
      expect(result).toEqual(rides);
    });

    it('applies search filter via or (address)', async () => {
      const rides = [{ id: 'r-1' }];
      const chain = createMockQueryChain({ data: rides, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getRides({ search: 'Vedado' });

      expect(chain.or).toHaveBeenCalledWith('pickup_address.ilike."%Vedado%",dropoff_address.ilike."%Vedado%"');
      expect(result).toEqual(rides);
    });

    it('finds a ride by its 8-character code (with or without #, any case)', async () => {
      const rides = [{ id: 'f1a2b3c4-0000-4000-8000-000000000001' }];
      const chain = createMockQueryChain({ data: rides, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getRides({ search: ' #F1A2B3C4 ' });

      expect(chain.gte).toHaveBeenCalledWith('id', 'f1a2b3c4-0000-0000-0000-000000000000');
      expect(chain.lte).toHaveBeenCalledWith('id', 'f1a2b3c4-ffff-ffff-ffff-ffffffffffff');
      expect(chain.or).not.toHaveBeenCalled();
      expect(result).toEqual(rides);
    });

    it('applies date range filters', async () => {
      const rides = [{ id: 'r-1' }];
      const chain = createMockQueryChain({ data: rides, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getRides({ dateFrom: '2026-01-01', dateTo: '2026-01-31' });

      // Havana calendar days -> UTC instants (Jan = CST, UTC-5).
      expect(chain.gte).toHaveBeenCalledWith('created_at', '2026-01-01T05:00:00.000Z');
      expect(chain.lt).toHaveBeenCalledWith('created_at', '2026-02-01T05:00:00.000Z');
      expect(result).toEqual(rides);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.getRides()).rejects.toEqual(err);
    });
  });

  describe('getRideDetail', () => {
    it('returns ride detail with driver info when driver_id exists', async () => {
      const ride = { id: 'r-1', driver_id: 'd-1', customer_id: 'u-1' };
      const transitions = [{ id: 'rt-1', status: 'accepted' }];
      const pricing = { id: 'rps-1', base_fare: 3000 };

      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: ride, error: null });

      const chain2 = createMockQueryChain({ data: transitions, error: null });

      const chain3 = createMockQueryChain();
      chain3.maybeSingle.mockResolvedValue({ data: pricing, error: null });

      const chain4 = createMockQueryChain();
      chain4.single.mockResolvedValue({ data: { user_id: 'u-driver' }, error: null });

      const chain5 = createMockQueryChain();
      chain5.single.mockResolvedValue({ data: { full_name: 'Carlos', phone: '555-1' }, error: null });

      const chain6 = createMockQueryChain();
      chain6.single.mockResolvedValue({ data: { full_name: 'Maria', phone: '555-2' }, error: null });

      mockFrom
        .mockReturnValueOnce(chain1)  // rides
        .mockReturnValueOnce(chain2)  // ride_transitions
        .mockReturnValueOnce(chain3)  // ride_pricing_snapshots
        .mockReturnValueOnce(chain4)  // driver_profiles
        .mockReturnValueOnce(chain5)  // users (driver)
        .mockReturnValueOnce(chain6); // users (customer)

      const result = await adminService.getRideDetail('r-1');

      expect(result.ride).toEqual(ride);
      expect(result.transitions).toEqual(transitions);
      expect(result.pricing).toEqual(pricing);
      expect(result.driverInfo).toEqual({ name: 'Carlos', phone: '555-1' });
      expect(result.customerInfo).toEqual({ name: 'Maria', phone: '555-2' });
    });

    it('returns ride detail without driver info when no driver_id', async () => {
      const ride = { id: 'r-2', driver_id: null, customer_id: 'u-2' };

      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: ride, error: null });

      const chain2 = createMockQueryChain({ data: [], error: null });

      const chain3 = createMockQueryChain();
      chain3.maybeSingle.mockResolvedValue({ data: null, error: null });

      const chain4 = createMockQueryChain();
      chain4.single.mockResolvedValue({ data: { full_name: 'Ana', phone: '555-3' }, error: null });

      mockFrom
        .mockReturnValueOnce(chain1)  // rides
        .mockReturnValueOnce(chain2)  // ride_transitions
        .mockReturnValueOnce(chain3)  // ride_pricing_snapshots
        .mockReturnValueOnce(chain4); // users (customer only)

      const result = await adminService.getRideDetail('r-2');

      expect(result.ride).toEqual(ride);
      expect(result.driverInfo).toBeNull();
      expect(result.customerInfo).toEqual({ name: 'Ana', phone: '555-3' });
    });

    it('reads a cargo delivery through ops_delivery_details when delivery_details shows nothing (operator, 00668)', async () => {
      const ride = { id: 'r-3', driver_id: null, customer_id: 'u-3', ride_mode: 'cargo' };
      const opsRow = { ride_id: 'r-3', recipient_name: 'Rosa', delivery_otp_validated_at: null };

      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: ride, error: null });
      const chain2 = createMockQueryChain({ data: [], error: null });
      const chain3 = createMockQueryChain();
      chain3.maybeSingle.mockResolvedValue({ data: null, error: null });
      const chain4 = createMockQueryChain();
      chain4.single.mockResolvedValue({ data: { full_name: 'Carl', phone: '555-4' }, error: null });
      const chainDd = createMockQueryChain();
      chainDd.maybeSingle.mockResolvedValue({ data: null, error: null });
      const chainOps = createMockQueryChain();
      chainOps.maybeSingle.mockResolvedValue({ data: opsRow, error: null });
      const chainMsgs = createMockQueryChain({ data: [], error: null });

      mockFrom
        .mockReturnValueOnce(chain1)    // rides
        .mockReturnValueOnce(chain2)    // ride_transitions
        .mockReturnValueOnce(chain3)    // ride_pricing_snapshots
        .mockReturnValueOnce(chain4)    // users (customer)
        .mockReturnValueOnce(chainDd)   // delivery_details: nothing for an operator
        .mockReturnValueOnce(chainOps)  // ops_delivery_details
        .mockReturnValueOnce(chainMsgs); // ride_messages

      const result = await adminService.getRideDetail('r-3');

      expect(mockFrom).toHaveBeenCalledWith('ops_delivery_details');
      expect(chainOps.eq).toHaveBeenCalledWith('ride_id', 'r-3');
      expect(chainOps.maybeSingle).toHaveBeenCalled();
      expect(result.delivery).toEqual(opsRow);
    });

    it('does not read ops_delivery_details when delivery_details returns the row (admin)', async () => {
      const ride = { id: 'r-4', driver_id: null, customer_id: 'u-4', ride_mode: 'cargo' };
      const ddRow = { ride_id: 'r-4', recipient_name: 'Rosa', delivery_otp: '4821' };

      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: ride, error: null });
      const chain2 = createMockQueryChain({ data: [], error: null });
      const chain3 = createMockQueryChain();
      chain3.maybeSingle.mockResolvedValue({ data: null, error: null });
      const chain4 = createMockQueryChain();
      chain4.single.mockResolvedValue({ data: { full_name: 'Carl', phone: '555-4' }, error: null });
      const chainDd = createMockQueryChain();
      chainDd.maybeSingle.mockResolvedValue({ data: ddRow, error: null });
      const chainMsgs = createMockQueryChain({ data: [], error: null });

      mockFrom
        .mockReturnValueOnce(chain1)
        .mockReturnValueOnce(chain2)
        .mockReturnValueOnce(chain3)
        .mockReturnValueOnce(chain4)
        .mockReturnValueOnce(chainDd)
        .mockReturnValueOnce(chainMsgs);

      const result = await adminService.getRideDetail('r-4');

      expect(mockFrom).not.toHaveBeenCalledWith('ops_delivery_details');
      expect(result.delivery).toEqual(ddRow);
    });

    it('leaves delivery null when neither delivery_details nor ops_delivery_details has the row', async () => {
      const ride = { id: 'r-5', driver_id: null, customer_id: 'u-5', ride_mode: 'cargo' };

      const chain1 = createMockQueryChain();
      chain1.single.mockResolvedValue({ data: ride, error: null });
      const chain2 = createMockQueryChain({ data: [], error: null });
      const chain3 = createMockQueryChain();
      chain3.maybeSingle.mockResolvedValue({ data: null, error: null });
      const chain4 = createMockQueryChain();
      chain4.single.mockResolvedValue({ data: { full_name: 'Carl', phone: '555-5' }, error: null });
      const chainDd = createMockQueryChain();
      chainDd.maybeSingle.mockResolvedValue({ data: null, error: null });
      const chainOps = createMockQueryChain();
      chainOps.maybeSingle.mockResolvedValue({ data: null, error: null });
      const chainMsgs = createMockQueryChain({ data: [], error: null });

      mockFrom
        .mockReturnValueOnce(chain1)    // rides
        .mockReturnValueOnce(chain2)    // ride_transitions
        .mockReturnValueOnce(chain3)    // ride_pricing_snapshots
        .mockReturnValueOnce(chain4)    // users (customer)
        .mockReturnValueOnce(chainDd)   // delivery_details: no row
        .mockReturnValueOnce(chainOps)  // ops_delivery_details: no row either
        .mockReturnValueOnce(chainMsgs); // ride_messages

      const result = await adminService.getRideDetail('r-5');

      expect(mockFrom).toHaveBeenCalledWith('delivery_details');
      expect(mockFrom).toHaveBeenCalledWith('ops_delivery_details');
      expect(result.delivery).toBeNull();
    });
  });

  // ==================== Audit ====================
  describe('getAuditLog', () => {
    it('returns paginated audit log entries', async () => {
      const logs = [{ id: 'al-1', action: 'login' }];
      const chain = createMockQueryChain({ data: logs, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getAuditLog(0, 50);

      expect(mockFrom).toHaveBeenCalledWith('audit_log');
      expect(chain.select).toHaveBeenCalledWith('*');
      expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(chain.range).toHaveBeenCalledWith(0, 49);
      expect(result).toEqual(logs);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.getAuditLog()).rejects.toEqual(err);
    });
  });

  describe('getAdminActions', () => {
    it('returns admin actions without date filters', async () => {
      const actions = [{ id: 'aa-1', action: 'approve_driver' }];
      const chain = createMockQueryChain({ data: actions, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getAdminActions(0, 50, {});

      expect(mockFrom).toHaveBeenCalledWith('admin_actions');
      expect(chain.select).toHaveBeenCalledWith('*, actor:users!admin_actions_admin_id_fkey(full_name, phone, email, role)');
      expect(chain.range).toHaveBeenCalledWith(0, 49);
      expect(result).toEqual(actions);
    });

    it('applies date range filters when provided', async () => {
      const actions = [{ id: 'aa-1', action: 'approve_driver' }];
      const chain = createMockQueryChain({ data: actions, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getAdminActions(0, 50, {
        dateFrom: '2026-03-01',
        dateTo: '2026-03-10',
      });

      expect(chain.gte).toHaveBeenCalledWith('created_at', '2026-03-01T05:00:00.000Z');
      expect(chain.lt).toHaveBeenCalledWith('created_at', '2026-03-11T04:00:00.000Z');
      expect(result).toEqual(actions);
    });

    it.each([
      ['2026-12-08', '2026-12-08T04:00:00.000Z', '2026-12-09T04:00:00.000Z'],
      ['2026-01-08', '2026-01-08T05:00:00.000Z', '2026-01-09T05:00:00.000Z'],
      ['2026-12-31', '2026-12-31T04:00:00.000Z', '2027-01-01T04:00:00.000Z'],
      ['2027-11-07', '2027-11-07T04:00:00.000Z', '2027-11-08T05:00:00.000Z'],
    ])('shares Havana bounds and all predicates on %s', async (day, start, end) => {
      const filters = { dateFrom: day, dateTo: day, action: 'update_platform_config', adminId: 'person',
        targetType: 'platform_config', targetId: '  Mixed_Case  ' };
      const chains = Array.from({ length: 3 }, () => {
        const chain = createMockQueryChain({ data: Array(21).fill({ id: 'test' }), error: null });
        chain.abortSignal = vi.fn(() => chain);
        mockFrom.mockReturnValueOnce(chain);
        return chain;
      });
      const [legacy, page, count] = chains;
      await adminService.getAdminActions(1, 20, filters);
      expect(legacy!.gte).toHaveBeenCalledWith('created_at', start);
      expect(legacy!.limit).not.toHaveBeenCalled();
      const result = await adminService.getAdminActionsPage({ filters, page: 1, pageSize: 20,
        sort: { columnId: 'action', direction: 'asc' } });
      expect(result.rows).toHaveLength(20);
      expect(result.hasMore).toBe(true);
      expect(page!.order.mock.calls).toEqual([['created_at', { ascending: false, nullsFirst: false }], ['id', { ascending: true }]]);
      expect(page!.range).toHaveBeenCalledWith(20, 40);
      const { signal } = new AbortController();
      await adminService.getAdminActionsTotal(filters, signal);
      expect(count!.abortSignal).toHaveBeenCalledWith(signal);
      expect(count!.select).toHaveBeenCalledWith('id', { count: 'exact', head: true });
      for (const chain of chains) {
        expect(chain.gte).toHaveBeenCalledWith('created_at', start);
        expect(chain.lt).toHaveBeenCalledWith('created_at', end);
        expect(chain.eq.mock.calls).toEqual([
          ['admin_id', 'person'], ['action', filters.action], ['target_type', filters.targetType], ['target_id', 'Mixed_Case'],
        ]);
      }
    });

    it.each([{ dateTo: '2026-02-30' }, { dateFrom: 'invalid' }, { dateFrom: '2026-04-03', dateTo: '2026-04-02' }])(
      'rejects invalid audit filters %j before reading', async filters => {
        await expect(adminService.getAdminActions(0, 20, filters)).rejects.toThrow();
        expect(mockFrom).not.toHaveBeenCalled();
      });

    it('bounds audit suggestions without interpreting pattern characters or OR expressions', async () => {
      const chain = createMockQueryChain({ data: [], error: null });
      mockFrom.mockReturnValueOnce(chain);
      await adminService.searchAuditPeople('A%_\\,(x)');
      expect(chain.select).toHaveBeenCalledWith('id,full_name,role');
      expect(chain.ilike).toHaveBeenCalledWith('full_name', '%A\\%\\_\\\\,(x)%');
      expect(chain.or).not.toHaveBeenCalled();
      expect(chain.limit).toHaveBeenCalledWith(11);
      expect(chain.order.mock.calls.map(([key]: string[]) => key)).toEqual(['full_name', 'id']);
      await adminService.searchAuditPeople('**');
      await adminService.searchAuditPeople(' a ');
      expect(mockFrom).toHaveBeenCalledTimes(1);
    });

    it('never reads ledger data for an adjustment, a proposal or a malformed audit link', async () => {
      const target_id = '00000000-0000-4000-8000-000000000099';
      const payload = { refund_transaction_id: target_id, refund_amount_trc: 10 };
      const paid = { id: 'd', action: 'dispute_escalation_refunded', target_type: 'ride_dispute', target_id, new_values: payload };
      const invalid = [
        { ...paid, action: 'adjust_wallet', target_type: 'wallet_account' },
        { ...paid, action: 'dispute_escalated' },
        { ...paid, action: 'reverse_gift', target_type: 'wallet_transfer', target_id: 'bad' },
        { ...paid, action: 'approve_recharge', target_type: 'user' },
        { ...paid, new_values: { ...payload, redacted: true } },
        { ...paid, new_values: { ...payload, refund_transaction_id: 'bad' } },
        { ...paid, new_values: { refund_amount_trc: 10 } },
        { ...paid, new_values: { ...payload, refund_amount_trc: 0 } },
      ];
      expect((await adminService.getAuditMovements(invalid)).size).toBe(0);
      expect(mockFrom).not.toHaveBeenCalled();
    });

    it('preserves a valid recharge when another target in the audit batch is unreadable', async () => {
      const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
      const events = [1, 2].map(n => ({
        id: id(n + 10), action: 'approve_recharge', target_type: 'wallet_recharge_request', target_id: id(n), new_values: null,
        admin_id: id(9),
      }));
      const transactions = [1, 2].map(n => ({
        id: id(n + 20), idempotency_key: 'recharge:' + id(n), type: 'recharge', status: 'posted',
        reference_type: 'recharge_request', reference_id: id(n), created_by: id(9),
        ledger_entries: [{ account_id: id(4), amount: 50, balance_after: 70 }],
      }));
      const accounts = createMockQueryChain({ data: [{ id: id(4), user_id: id(3), account_type: 'customer_cash' }], error: null });
      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: transactions, error: null }))
        .mockReturnValueOnce(createMockQueryChain({ data: [{ id: id(1), user_id: id(3), amount: 50, status: 'approved' }], error: null }))
        .mockReturnValueOnce(accounts);
      const result = await adminService.getAuditMovements(events);
      expect(accounts.in).toHaveBeenCalledWith('user_id', [id(3)]);
      expect([...result]).toEqual([[id(11), [{ amount: 50, before: 20, after: 70 }]]]);
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('links a recharge movement only to the event of the admin who created the transaction', async () => {
      const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
      const events = [7, 8].map(admin => ({
        id: id(admin + 10), action: 'approve_recharge', target_type: 'wallet_recharge_request', target_id: id(1),
        new_values: null, admin_id: id(admin),
      }));
      const transaction = {
        id: id(21), idempotency_key: 'recharge:' + id(1), type: 'recharge', status: 'posted',
        reference_type: 'recharge_request', reference_id: id(1), created_by: id(7),
        ledger_entries: [{ account_id: id(4), amount: 50, balance_after: 70 }],
      };
      const transactions = createMockQueryChain({ data: [transaction], error: null });
      mockFrom.mockReturnValueOnce(transactions)
        .mockReturnValueOnce(createMockQueryChain({ data: [{ id: id(1), user_id: id(3), amount: 50, status: 'approved' }], error: null }))
        .mockReturnValueOnce(createMockQueryChain({ data: [{ id: id(4), user_id: id(3), account_type: 'customer_cash' }], error: null }));
      const result = await adminService.getAuditMovements(events);
      expect([...result.keys()]).toEqual([id(17)]);
      expect(transactions.in).toHaveBeenCalledWith('idempotency_key', ['recharge:' + id(1)]);
      expect(transactions.select.mock.calls[0][0]).toContain('created_by');
      expect(JSON.stringify(mockFrom.mock.results.map(r => r.value.eq?.mock?.calls ?? []))).not.toContain(id(7));
    });

    it('chunks visible audit targets and exact keys into groups of at most twenty', async () => {
      const rows = Array.from({ length: 41 }, (_, i) => ({
        id: String(i), action: 'approve_recharge', target_type: 'wallet_recharge_request',
        target_id: '00000000-0000-4000-8000-' + String(i).padStart(12, '0'), new_values: null,
      }));
      mockFrom.mockImplementation(() => createMockQueryChain({ data: [], error: null }));
      await adminService.getAuditMovements(rows);
      const calls = mockFrom.mock.results.map(r => r.value.in.mock.calls[0]);
      for (const key of ['id', 'idempotency_key']) {
        expect(calls.filter(c => c[0] === key).map(c => c[1].length)).toEqual([20, 20, 1]);
      }
    });
  });

  // ==================== Wallet ====================
  describe('getWalletStats', () => {
    it('returns wallet stats from rpc', async () => {
      const stats = { total_in_circulation: 100000, pending_redemptions_count: 5, pending_redemptions_amount: 25000 };
      mockRpc.mockResolvedValueOnce({ data: [stats], error: null });

      const result = await adminService.getWalletStats();

      expect(mockRpc).toHaveBeenCalledWith('get_admin_wallet_stats');
      expect(result).toEqual(stats);
    });

    it('throws on rpc error', async () => {
      const err = { message: 'RPC failed', code: '500' };
      mockRpc.mockResolvedValueOnce({ data: null, error: err });

      await expect(adminService.getWalletStats()).rejects.toEqual(err);
    });
  });

  describe('getAdminTransactions', () => {
    it('returns paginated ledger transactions with gross amount from entries', async () => {
      // PASS #3: ledger_transactions has no amount column; the service joins
      // ledger_entries and surfaces the gross magnitude (max abs of entries),
      // stripping the joined ledger_entries from the returned rows.
      const txns = [
        { id: 'lt-1', type: 'recharge', ledger_entries: [{ amount: -5000 }, { amount: 5000 }] },
      ];
      const chain = createMockQueryChain({ data: txns, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getAdminTransactions(0, 20);

      expect(mockFrom).toHaveBeenCalledWith('ledger_transactions');
      expect(chain.select).toHaveBeenCalledWith(
        '*, ledger_entries!ledger_entries_transaction_id_fkey(amount, account:wallet_accounts!ledger_entries_account_id_fkey(user_id, owner:users!wallet_accounts_user_id_fkey(full_name, phone, email)))',
      );
      expect(chain.range).toHaveBeenCalledWith(0, 19);
      expect(result).toEqual([{ id: 'lt-1', type: 'recharge', amount: 5000, participants: [] }]);
    });

    // The refund of a recharge (00467) writes one debit, which can be part of the amount (00639).
    it.each([
      ['a refund', 'refund', [-13600], -13600],
      ['a partial refund', 'refund', [-350], -350],
      ['several debits', 'adjustment', [-100, -20], -120],
      ['debits and credits', 'ride_payment', [-115, 100, 15], 115],
      ['no entries', 'adjustment', [], 0],
    ])('the amount of %s', async (_what, type, legs, amount) => {
      const ledger_entries = (legs as number[]).map((leg) => ({ amount: leg }));
      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: [{ id: 'lt-1', type, ledger_entries }], error: null }));
      const [row] = await adminService.getAdminTransactions(0, 20);
      expect(row!.amount).toBe(amount);
    });

    it('keeps distinct account owners, including unreadable users, without changing the amount', async () => {
      const sender = { user_id: 'sender', owner: { full_name: 'Test Sender' } };
      const recipient = { user_id: 'recipient', owner: null };
      const ledger_entries = [
        { amount: -100, account: sender },
        { amount: 60, account: recipient },
        { amount: 30, account: recipient },
        { amount: 10, account: null },
      ];
      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: [{ ledger_entries }], error: null }));

      expect(await adminService.getAdminTransactions()).toEqual([
        { amount: 100, participants: [sender, recipient] },
      ]);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.getAdminTransactions()).rejects.toEqual(err);
    });
  });

  describe('getPendingRecharges', () => {
    it('returns pending recharges with user names', async () => {
      const rawData = [
        { id: 'rr-1', amount: 10000, status: 'pending', users: { full_name: 'Luis' } },
      ];
      const chain = createMockQueryChain({ data: rawData, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getPendingRecharges();

      expect(mockFrom).toHaveBeenCalledWith('wallet_recharge_requests');
      // Service names the FK explicitly because wallet_recharge_requests
      // has TWO FKs to users (user_id + processed_by). The implicit
      // `users!inner(...)` returns PostgREST 300 ("Multiple Choices").
      expect(chain.select).toHaveBeenCalledWith(
        '*, users!wallet_recharge_requests_user_id_fkey!inner(full_name)',
      );
      expect(chain.eq).toHaveBeenCalledWith('status', 'pending');
      expect(result[0]!.user_name).toBe('Luis');
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.getPendingRecharges()).rejects.toEqual(err);
    });
  });

  describe('processRecharge', () => {
    it('processes an approved recharge via approve_wallet_recharge RPC', async () => {
      // BUG-116 + BUG-175: single atomic RPC call (idempotent via
      // ledger_transactions.idempotency_key). Replaces the old 5-call
      // client-side flow.
      mockRpc.mockResolvedValueOnce({ data: 'txn-1', error: null });

      // After RPC, service inserts admin_actions row
      const adminActionsChain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(adminActionsChain);

      await adminService.processRecharge('rr-1', 'admin-1', true);

      expect(mockRpc).toHaveBeenCalledWith('approve_wallet_recharge', {
        p_request_id: 'rr-1',
        p_admin_id: 'admin-1',
      });
      expect(adminActionsChain.insert).toHaveBeenCalledWith(expect.objectContaining({
        admin_id: 'admin-1',
        action: 'approve_recharge',
        target_id: 'rr-1',
      }));
    });

    it('processes a rejected recharge', async () => {
      const updateChain = createMockQueryChain({ data: [{ id: 'rr-1' }], error: null });
      const insertChain = createMockQueryChain({ data: null, error: null });

      mockFrom
        .mockReturnValueOnce(updateChain)
        .mockReturnValueOnce(insertChain);

      await adminService.processRecharge('rr-1', 'admin-1', false, 'Invalid receipt');

      expect(updateChain.update).toHaveBeenCalledWith(expect.objectContaining({
        status: 'rejected',
        processed_by: 'admin-1',
        rejection_reason: 'Invalid receipt',
      }));
      expect(updateChain.eq).toHaveBeenCalledWith('id', 'rr-1');
      expect(updateChain.eq).toHaveBeenCalledWith('status', 'pending');
      expect(insertChain.insert).toHaveBeenCalledWith(expect.objectContaining({
        action: 'reject_recharge',
        reason: 'Invalid receipt',
      }));
    });

    it('fails, and logs no action, when the request is no longer pending', async () => {
      // RLS (00627) touches 0 rows; PostgREST answers OK with an empty list.
      const updateChain = createMockQueryChain({ data: [], error: null });
      mockFrom.mockReturnValueOnce(updateChain);

      await expect(
        adminService.processRecharge('rr-1', 'admin-1', false, 'Invalid receipt'),
      ).rejects.toThrow('ya no está pendiente');
      expect(mockFrom).toHaveBeenCalledTimes(1);
    });
  });

  // ==================== Service Types ====================
  describe('getServiceTypeConfigs', () => {
    it('returns service type configs ordered by slug', async () => {
      const configs = [{ id: 'stc-1', slug: 'moto', name_es: 'Moto' }];
      const chain = createMockQueryChain({ data: configs, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getServiceTypeConfigs();

      expect(mockFrom).toHaveBeenCalledWith('service_type_configs');
      expect(chain.select).toHaveBeenCalledWith('*');
      expect(chain.order).toHaveBeenCalledWith('slug');
      expect(result).toEqual(configs);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.getServiceTypeConfigs()).rejects.toEqual(err);
    });
  });

  describe('updateServiceTypeConfig', () => {
    it('updates service type config with updated_at', async () => {
      const chain = createMockQueryChain({ data: [{ id: 'stc-1' }], error: null });
      mockFrom.mockReturnValueOnce(chain);

      await adminService.updateServiceTypeConfig('stc-1', { base_fare_cup: 5000 });

      expect(mockFrom).toHaveBeenCalledWith('service_type_configs');
      // 00441: CUP edit also persists the USD anchor (cup / rate).
      expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({
        base_fare_cup: 5000,
        base_fare_usd: 5000 / 680,
        updated_at: expect.any(String),
      }));
      expect(chain.eq).toHaveBeenCalledWith('id', 'stc-1');
    });

    it('does not add USD anchors when no CUP field changes', async () => {
      const chain = createMockQueryChain({ data: [{ id: 'stc-1' }], error: null });
      mockFrom.mockReturnValueOnce(chain);

      await adminService.updateServiceTypeConfig('stc-1', { is_active: false });

      const payload = chain.update.mock.calls[0][0];
      expect(payload).not.toHaveProperty('base_fare_usd');
      expect(payload).toMatchObject({ is_active: false });
    });

    it('says it was not saved when the server wrote no row', async () => {
      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: [], error: null }));

      await expect(adminService.updateServiceTypeConfig('stc-1', { is_active: false }))
        .rejects.toMatchObject({ code: 'NOTHING_WRITTEN' });
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Update failed', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.updateServiceTypeConfig('stc-1', {})).rejects.toEqual(err);
    });
  });

  // ==================== Pricing Rules ====================
  describe('getPricingRules', () => {
    it('returns the whole table, ordered by service', async () => {
      const rules = [{ id: 'pr-1', service_type: 'moto', base_fare_cup: 3000 }];
      const chain = createMockQueryChain({ data: rules, error: null });
      mockFrom.mockReturnValueOnce(chain);

      expect(await adminService.getPricingRules()).toEqual(rules);

      expect(mockFrom).toHaveBeenCalledWith('pricing_rules');
      expect(chain.order.mock.calls).toEqual([['service_type'], ['id']]);
      expect(chain.range).not.toHaveBeenCalled();
      expect(chain.eq).not.toHaveBeenCalled();
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.getPricingRules()).rejects.toEqual(err);
    });
  });

  describe('listGifts', () => {
    it.each([
      ['all', [], [], []],
      ['gift', [['kind', 'gift']], [['reversed_at', null]], []],
      ['reversed', [], [], [['reversed_at.not.is.null,kind.eq.gift_reversal']]],
    ] as const)('applies the %s tab on the server', async (filter, eqCalls, isCalls, orCalls) => {
      const chain = createMockQueryChain({ data: [], error: null });
      mockFrom.mockReturnValueOnce(chain);

      await adminService.listGifts(21, 40, filter);

      expect(mockFrom).toHaveBeenCalledWith('wallet_transfers');
      expect(chain.range).toHaveBeenCalledWith(40, 60);
      expect(chain.eq.mock.calls).toEqual(eqCalls);
      expect(chain.is.mock.calls).toEqual(isCalls);
      expect(chain.or.mock.calls).toEqual(orCalls);
    });
  });

  describe('createPricingRule', () => {
    it('inserts a pricing rule', async () => {
      const chain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await adminService.createPricingRule({ service_type: 'moto', base_fare_cup: 3000 } as any);

      expect(mockFrom).toHaveBeenCalledWith('pricing_rules');
      expect(chain.insert).toHaveBeenCalled();
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Insert failed', code: '23505' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.createPricingRule({} as any)).rejects.toEqual(err);
    });
  });

  describe('updatePricingRule', () => {
    it('updates a pricing rule', async () => {
      const chain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await adminService.updatePricingRule('pr-1', { base_fare_cup: 5000 });

      expect(mockFrom).toHaveBeenCalledWith('pricing_rules');
      // 00441: CUP edit also persists the USD anchor (cup / rate).
      expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({
        base_fare_cup: 5000,
        base_fare_usd: 5000 / 680,
      }));
      expect(chain.eq).toHaveBeenCalledWith('id', 'pr-1');
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Update failed', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.updatePricingRule('pr-1', {})).rejects.toEqual(err);
    });

    it('writes only while the band has what was checked, and says when it has not', async () => {
      const seen = { min_fare_cup: 781, is_active: false };
      const chain = createMockQueryChain({ data: [{ id: 'pr-1' }], error: null });
      mockFrom.mockReturnValueOnce(chain);
      await adminService.updatePricingRule('pr-1', { is_active: true }, seen);
      expect(chain.eq.mock.calls).toEqual([['id', 'pr-1'], ['min_fare_cup', 781], ['is_active', false]]);

      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: [], error: null }));
      await expect(adminService.updatePricingRule('pr-1', { is_active: true }, seen)).rejects.toMatchObject({ code: 'PRICING_RULE_CHANGED' });
    });
  });

  describe('deletePricingRule', () => {
    it('deletes a pricing rule', async () => {
      const chain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await adminService.deletePricingRule('pr-1');

      expect(mockFrom).toHaveBeenCalledWith('pricing_rules');
      expect(chain.delete).toHaveBeenCalled();
      expect(chain.eq).toHaveBeenCalledWith('id', 'pr-1');
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Delete failed', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.deletePricingRule('pr-1')).rejects.toEqual(err);
    });
  });

  // ==================== Platform Config ====================
  describe('getPlatformConfig', () => {
    it('returns platform config', async () => {
      const configs = [{ key: 'maintenance_mode', value: 'false' }];
      const chain = createMockQueryChain({ data: configs, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await adminService.getPlatformConfig();

      expect(mockFrom).toHaveBeenCalledWith('platform_config');
      expect(chain.select).toHaveBeenCalledWith('key, value');
      expect(result).toEqual(configs);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.getPlatformConfig()).rejects.toEqual(err);
    });
  });

  describe('updatePlatformConfig', () => {
    it.each([[10, 20, 30], []].map((value) => ({ value })))('stores a finite numeric list unchanged: $value', async ({ value }) => {
      const chain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await adminService.updatePlatformConfig('fare_raise_steps_pct', value);

      expect(chain.upsert).toHaveBeenCalledWith(
        { key: 'fare_raise_steps_pct', value },
        { onConflict: 'key' },
      );
    });

    it.each([{}, null, [1, 'a'], ['1'], [[1]], [NaN], [Infinity], [-Infinity], NaN, Infinity, -Infinity].map((value) => ({ value })))('rejects unsupported JSON before accessing the table: $value', async ({ value }) => {
      await expect(adminService.updatePlatformConfig('sample', value as never)).rejects.toThrow(TypeError);
      expect(mockFrom).not.toHaveBeenCalled();
    });

    it.each([0, 12.5, -3].map((value) => ({ value })))('stores a finite scalar number unchanged: $value', async ({ value }) => {
      const chain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await adminService.updatePlatformConfig('commission_rate', value);

      expect(chain.upsert).toHaveBeenCalledWith({ key: 'commission_rate', value }, { onConflict: 'key' });
    });

    it('updates platform config', async () => {
      const chain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await adminService.updatePlatformConfig('maintenance_mode', 'true');

      expect(mockFrom).toHaveBeenCalledWith('platform_config');
      expect(chain.upsert).toHaveBeenCalledWith(
        { key: 'maintenance_mode', value: 'true' },
        { onConflict: 'key' },
      );
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Update failed', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(adminService.updatePlatformConfig('k', 'v')).rejects.toEqual(err);
    });

    // ADM-002 (security audit 2026-05-23, Admin escalation kill chain):
    // Migration 00292 split pc_admin policy into super_admin write +
    // admin read. A regular admin (non-super) attempting to UPDATE
    // platform_config now gets RLS permission denied (Postgres
    // returns code 42501). The service surfaces the error verbatim
    // so the UI can show "Requires super_admin" via the
    // useIsSuperAdmin gate (apps/admin/src/hooks/useIsSuperAdmin.ts).
    it('throws RLS permission denied when regular admin tries to update commission_rate (ADM-002)', async () => {
      const err = {
        message: 'new row violates row-level security policy for table "platform_config"',
        code: '42501',
      };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(
        adminService.updatePlatformConfig('commission_rate', '0'),
      ).rejects.toEqual(err);
    });
  });

  // ==================== promoteUserRole (ADM-001) ====================
  //
  // ADM-001 (security audit 2026-05-23): direct UPDATE of users.role
  // is now blocked by tg_users_protect_admin_fields (mig 00291) for
  // non-super-admins. The promote_user_role RPC is the only
  // legitimate path; it requires super_admin caller + reason >=10
  // chars + logs to admin_actions.
  describe('promoteUserRole', () => {
    it('promotes a user to super_admin when caller is super_admin (ADM-001c)', async () => {
      mockRpc.mockResolvedValueOnce({
        data: {
          success: true,
          target_user_id: 'u-99',
          old_role: 'admin',
          new_role: 'super_admin',
          reason: 'founder transition Q2 — handover from previous CEO',
        },
        error: null,
      });

      const result = await adminService.promoteUserRole(
        'u-99',
        'super_admin',
        'founder transition Q2 — handover from previous CEO',
      );

      expect(mockRpc).toHaveBeenCalledWith('promote_user_role', {
        p_target_user_id: 'u-99',
        p_new_role: 'super_admin',
        p_reason: 'founder transition Q2 — handover from previous CEO',
      });
      expect(result.success).toBe(true);
      expect(result.old_role).toBe('admin');
      expect(result.new_role).toBe('super_admin');
    });

    it('throws forbidden when caller is not super_admin (ADM-001b)', async () => {
      const err = {
        message: 'forbidden: only super_admin can promote user roles',
        code: 'P0001',
      };
      mockRpc.mockResolvedValueOnce({ data: null, error: err });

      await expect(
        adminService.promoteUserRole('u-99', 'super_admin', 'attempted privilege escalation'),
      ).rejects.toEqual(err);
    });

    it('throws when reason is too short (ADM-001a)', async () => {
      const err = {
        message: 'reason required (min 10 chars): document why this role change is needed',
        code: 'P0001',
      };
      mockRpc.mockResolvedValueOnce({ data: null, error: err });

      await expect(
        adminService.promoteUserRole('u-99', 'admin', 'no'),
      ).rejects.toEqual(err);
    });
  });

  // ==================== Live fleet ====================
  // The vehicle of each driver on the live map is cached (the map refetches on every realtime
  // update). Since 00745 a driver can change the vehicle he works with, so an entry lasts a minute.
  // The cache is module-level: each test uses its own driver ids.
  describe('getOnlineFleet (vehicle cache)', () => {
    const T0 = new Date('2026-12-09T12:00:00Z').getTime();

    function fleetRow(driverId: string) {
      return {
        driver_id: driverId, user_id: `u-${driverId}`, full_name: 'Conductor', phone: '+5355550100',
        status: 'approved', is_online: true, is_on_break: false, last_heartbeat_at: null,
        lat: 23.13, lng: -82.36, current_heading: null, current_ride_id: null, current_ride_status: null,
      };
    }

    function vehiclesRead(rows: { driver_id: string; type: string; plate_number: string }[], error: unknown = null) {
      return createMockQueryChain({ data: error ? null : rows, error });
    }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(T0);
      // The "Solo mensajería" mark (TG-4) is its own read: these tests count the vehicle reads only.
      vi.spyOn(rideAssistService, 'getCargoOnlyFlags').mockResolvedValue({});
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('marks the drivers on "Solo mensajería" (TG-4)', async () => {
      const id = 'dp-fleet-cargo-only';
      mockRpc.mockResolvedValue({ data: [fleetRow(id)], error: null });
      mockFrom.mockImplementationOnce(() => vehiclesRead([{ driver_id: id, type: 'bicicleta', plate_number: 'Sin chapa' }]));
      vi.mocked(rideAssistService.getCargoOnlyFlags).mockResolvedValueOnce({ [id]: true });

      const fleet = await adminService.getOnlineFleet();
      expect(rideAssistService.getCargoOnlyFlags).toHaveBeenCalledWith([id]);
      expect(fleet[0]).toMatchObject({ driver_id: id, cargo_only: true, vehicle_type: 'bicicleta' });
    });

    it("keeps a driver's vehicle for a minute, then reads it again and shows the new one", async () => {
      const id = 'dp-fleet-ttl-1';
      mockRpc.mockResolvedValue({ data: [fleetRow(id)], error: null });
      mockFrom.mockImplementationOnce(() => vehiclesRead([{ driver_id: id, type: 'moto', plate_number: 'M100100' }]));

      const first = await adminService.getOnlineFleet();
      expect(mockFrom).toHaveBeenCalledWith('vehicles');
      expect(first[0]).toMatchObject({ driver_id: id, vehicle_type: 'moto', vehicle_plate: 'M100100' });

      vi.setSystemTime(T0 + 59_000);
      const second = await adminService.getOnlineFleet();
      expect(mockFrom).toHaveBeenCalledTimes(1);
      expect(second[0]).toMatchObject({ vehicle_type: 'moto', vehicle_plate: 'M100100' });

      // He chose his auto meanwhile: a minute after the read, the map reads it again.
      mockFrom.mockImplementationOnce(() => vehiclesRead([{ driver_id: id, type: 'auto', plate_number: 'P123450' }]));
      vi.setSystemTime(T0 + 60_000);
      const third = await adminService.getOnlineFleet();
      expect(mockFrom).toHaveBeenCalledTimes(2);
      expect(third[0]).toMatchObject({ vehicle_type: 'auto', vehicle_plate: 'P123450' });
    });

    it('reads again, after a minute, a driver who had no vehicle to show', async () => {
      const id = 'dp-fleet-ttl-2';
      mockRpc.mockResolvedValue({ data: [fleetRow(id)], error: null });
      mockFrom.mockImplementationOnce(() => vehiclesRead([]));

      const first = await adminService.getOnlineFleet();
      expect(first[0]).toMatchObject({ vehicle_type: null, vehicle_plate: null });

      await adminService.getOnlineFleet();
      expect(mockFrom).toHaveBeenCalledTimes(1);

      mockFrom.mockImplementationOnce(() => vehiclesRead([{ driver_id: id, type: 'triciclo', plate_number: 'Sin chapa' }]));
      vi.setSystemTime(T0 + 61_000);
      const third = await adminService.getOnlineFleet();
      expect(mockFrom).toHaveBeenCalledTimes(2);
      expect(third[0]).toMatchObject({ vehicle_type: 'triciclo', vehicle_plate: 'Sin chapa' });
    });

    it('reads only the drivers whose entry is missing or older than a minute', async () => {
      const old = 'dp-fleet-ttl-3';
      const fresh = 'dp-fleet-ttl-4';
      mockRpc.mockResolvedValueOnce({ data: [fleetRow(old)], error: null });
      mockFrom.mockImplementationOnce(() => vehiclesRead([{ driver_id: old, type: 'moto', plate_number: 'M200200' }]));
      await adminService.getOnlineFleet();

      vi.setSystemTime(T0 + 30_000);
      mockRpc.mockResolvedValueOnce({ data: [fleetRow(fresh)], error: null });
      mockFrom.mockImplementationOnce(() => vehiclesRead([{ driver_id: fresh, type: 'auto', plate_number: 'P300300' }]));
      await adminService.getOnlineFleet();

      vi.setSystemTime(T0 + 61_000);
      mockRpc.mockResolvedValueOnce({ data: [fleetRow(old), fleetRow(fresh)], error: null });
      const chain = vehiclesRead([{ driver_id: old, type: 'moto', plate_number: 'M200200' }]);
      mockFrom.mockImplementationOnce(() => chain);
      const result = await adminService.getOnlineFleet();

      expect(chain.in).toHaveBeenCalledWith('driver_id', [old]);
      expect(result.map((d) => d.vehicle_plate)).toEqual(['M200200', 'P300300']);
    });

    it('keeps showing the last vehicle it read when a refresh fails, and tries again a minute later', async () => {
      const id = 'dp-fleet-ttl-5';
      mockRpc.mockResolvedValue({ data: [fleetRow(id)], error: null });
      mockFrom.mockImplementationOnce(() => vehiclesRead([{ driver_id: id, type: 'moto', plate_number: 'M400400' }]));
      await adminService.getOnlineFleet();

      vi.setSystemTime(T0 + 60_000);
      mockFrom.mockImplementationOnce(() => vehiclesRead([], { code: '57014', message: 'canceling statement' }));
      const failed = await adminService.getOnlineFleet();
      expect(failed[0]).toMatchObject({ vehicle_type: 'moto', vehicle_plate: 'M400400' });

      // Not on every refetch: the failed read counts as a read for a minute.
      vi.setSystemTime(T0 + 90_000);
      await adminService.getOnlineFleet();
      expect(mockFrom).toHaveBeenCalledTimes(2);

      vi.setSystemTime(T0 + 120_000);
      mockFrom.mockImplementationOnce(() => vehiclesRead([{ driver_id: id, type: 'auto', plate_number: 'P500500' }]));
      const recovered = await adminService.getOnlineFleet();
      expect(mockFrom).toHaveBeenCalledTimes(3);
      expect(recovered[0]).toMatchObject({ vehicle_type: 'auto', vehicle_plate: 'P500500' });
    });
  });

});


describe('updateZone', () => {
  it('saves the row and refuses an answer that wrote none', async () => {
    const chain = createMockQueryChain({ data: [{ id: 'z1' }], error: null });
    mockFrom.mockReturnValueOnce(chain);
    await adminService.updateZone('z1', { is_active: false });
    expect(chain.update).toHaveBeenCalledWith({ is_active: false, updated_at: expect.any(String) });
    expect(chain.eq).toHaveBeenCalledWith('id', 'z1');

    mockFrom.mockReturnValueOnce(createMockQueryChain({ data: [], error: null }));
    await expect(adminService.updateZone('z1', { name: 'Centro' })).rejects.toMatchObject({ code: 'NOTHING_WRITTEN' });
  });
});

describe('TG-167 atomic price save on confirmed FX', () => {
  const rule = { service_type: 'moto_standard' as const, base_fare_cup: 1940,
    per_km_rate_cup: 970, per_minute_rate_cup: 0, min_fare_cup: 2910 };
  const saved = { data: [{ id: 'stc' }], error: null };
  const saves = [
    () => adminService.updateServiceTypeConfig('stc', { ...rule, per_wait_minute_rate_cup: 485 }),
    () => adminService.updatePricingRule('rule', rule),
    () => adminService.createPricingRule(rule),
  ];
  beforeEach(() => {
    vi.clearAllMocks();
    mockFrom.mockImplementation(() => createMockQueryChain(saved));
    vi.mocked(exchangeRateService.getFreshUsdCupRate).mockReset().mockResolvedValue(970);
  });
  afterEach(() => vi.useRealTimers());
  it.each(saves.map((save, i) => [i, save] as const))('save %s uses one fresh answer and exact anchors', async (_, save) => {
    const chain = createMockQueryChain(saved);
    mockFrom.mockReturnValue(chain);
    await save();
    const mutation = chain.update.mock.calls[0]?.[0] ?? chain.insert.mock.calls[0]?.[0];
    expect(mutation).toMatchObject({ base_fare_cup: 1940, base_fare_usd: 2, per_km_rate_usd: 1,
      per_minute_rate_cup: 0, per_minute_rate_usd: 0, min_fare_usd: 3 });
    expect(exchangeRateService.getFreshUsdCupRate).toHaveBeenCalledTimes(1);
    expect(exchangeRateService.getUsdCupRate).not.toHaveBeenCalled();
  });
  it.each([null, 0, NaN, Infinity, 99, 5001])('no price table mutation when fresh answer is %s', async (rate) => {
    vi.mocked(exchangeRateService.getFreshUsdCupRate).mockResolvedValue(rate);
    for (const save of saves) await expect(save()).rejects.toMatchObject({ code: 'FX_UNAVAILABLE' });
    expect(mockFrom).not.toHaveBeenCalled();
  });
  it('a rejected lookup fails the whole payload, then explicit retry saves once', async () => {
    const chain = createMockQueryChain(saved);
    mockFrom.mockReturnValue(chain);
    vi.mocked(exchangeRateService.getFreshUsdCupRate).mockRejectedValueOnce(new Error('offline'));
    await expect(saves[0]!()).rejects.toMatchObject({ code: 'FX_UNAVAILABLE' });
    expect(chain.update).not.toHaveBeenCalled();
    await saves[0]!();
    expect(chain.update).toHaveBeenCalledTimes(1);
    expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({ per_wait_minute_rate_cup: 485, per_wait_minute_rate_usd: 0.5 }));
  });
  it('no mutation before confirmation or after timeout, even with a successful late reply', async () => {
    vi.useFakeTimers();
    let resolve!: (rate: number) => void;
    vi.mocked(exchangeRateService.getFreshUsdCupRate).mockReturnValue(new Promise((r) => { resolve = r; }));
    const pendingSave = saves[0]!();
    const result = pendingSave.then(() => ({ code: 'SAVED' }), (error: { code: string }) => error);
    await vi.advanceTimersByTimeAsync(4999);
    expect(mockFrom).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({ code: 'FX_UNAVAILABLE' });
    resolve(970);
    await vi.advanceTimersByTimeAsync(1);
    expect(mockFrom).not.toHaveBeenCalled();
  });
  it('metadata and active toggles require no FX', async () => {
    await adminService.updateServiceTypeConfig('stc', { name_es: 'Nombre', is_active: false });
    await adminService.updatePricingRule('rule', { time_window_start: '06:00', is_active: true });
    expect(exchangeRateService.getFreshUsdCupRate).not.toHaveBeenCalled();
    expect(exchangeRateService.getUsdCupRate).not.toHaveBeenCalled();
  });
});
