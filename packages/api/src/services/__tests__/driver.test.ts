import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMockQueryChain, UUID } from './helpers/mockSupabase';

// Mock the Supabase client
const mockFrom = vi.fn(() => createMockQueryChain());
const mockRpc = vi.fn();
const mockStorageUpload = vi.fn();
const mockStorageFrom = vi.fn(() => ({ upload: mockStorageUpload }));
const mockStorage = { from: mockStorageFrom };
// Stub realtime broadcast chain used by updateLocation's best-effort broadcast.
const mockChannelSend = vi.fn(() => Promise.resolve({ error: null }));
const mockChannelBuilder = vi.fn(() => ({ send: mockChannelSend }));
// Stub functions.invoke used by the storage-upload calls and by
// uploadSelfieCheck's fire-and-forget verify-selfie call.
// The signature is declared explicitly: inferring it from the default
// implementation pinned `data` and `error` to the literal type `null`, so no
// test could stub a success payload ({ path }) or an EF failure
// ({ message, code }) without a type error.
type InvokeResult = {
  data: unknown;
  error: { message: string; code?: string } | null;
};
const mockFunctionsInvoke = vi.fn<
  (name: string, opts?: { body?: unknown }) => Promise<InvokeResult>
>(async () => ({ data: null, error: null }));
// setOnlineStatus disambiguates "no vehicle" from "no session" by reading the
// local session (the vehicles RLS policy keys on auth.uid(), so an anon
// fallback returns zero rows with NO error). Default: an authenticated driver.
const mockGetSession = vi.fn<() => Promise<{ data: { session: unknown | null } }>>(
  async () => ({ data: { session: { user: { id: 'u-1' } } } }),
);
const mockSupabase = {
  from: mockFrom,
  rpc: mockRpc,
  storage: mockStorage,
  channel: mockChannelBuilder,
  functions: { invoke: mockFunctionsInvoke },
  auth: { getSession: mockGetSession },
};

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Mock notification service
vi.mock('../notification.service', () => ({
  notificationService: {
    notifyUser: vi.fn().mockResolvedValue(undefined),
    sendPush: vi.fn(),
  },
}));

// Mock global fetch for uploadDocument
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Import after mock is set up
import { driverService, __resetVersionedRpcs } from '../driver.service';

describe('driverService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetVersionedRpcs();
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  // ==================== getProfile ====================
  describe('getProfile', () => {
    it('returns driver profile for user', async () => {
      const mockProfile = { id: 'd-1', user_id: 'u-1', status: 'active' };
      const chain = createMockQueryChain();
      chain.maybeSingle.mockResolvedValue({ data: mockProfile, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getProfile('u-1');

      expect(mockFrom).toHaveBeenCalledWith('driver_profiles');
      expect(chain.select).toHaveBeenCalledWith('*');
      expect(chain.eq).toHaveBeenCalledWith('user_id', 'u-1');
      expect(result).toEqual(mockProfile);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain();
      chain.maybeSingle.mockResolvedValue({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.getProfile('u-1')).rejects.toEqual(err);
    });
  });

  // ==================== getProfileResilient ====================
  // Distinguishes a genuine "no profile" (row absent) from a *failed* fetch
  // (network/timeout/transient DB error). The driver app must NOT treat a
  // failed fetch as "new user → onboarding", so this returns a discriminated
  // result and retries transient errors before giving up.
  describe('getProfileResilient', () => {
    it('returns { ok: true, profile } when the row exists', async () => {
      const mockProfile = { id: 'd-1', user_id: 'u-1', status: 'approved' };
      const chain = createMockQueryChain();
      chain.maybeSingle.mockResolvedValue({ data: mockProfile, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getProfileResilient('u-1', { retries: 2, delayMs: 0 });

      expect(result).toEqual({ ok: true, profile: mockProfile });
    });

    it('returns { ok: true, profile: null } when the row is genuinely absent', async () => {
      const chain = createMockQueryChain();
      chain.maybeSingle.mockResolvedValue({ data: null, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getProfileResilient('u-1', { retries: 2, delayMs: 0 });

      expect(result).toEqual({ ok: true, profile: null });
      // Genuine absence must NOT be retried — one fetch only.
      expect(mockFrom).toHaveBeenCalledTimes(1);
    });

    it('retries a transient error and then succeeds', async () => {
      const mockProfile = { id: 'd-1', user_id: 'u-1', status: 'approved' };
      const failChain = createMockQueryChain();
      failChain.maybeSingle.mockResolvedValue({ data: null, error: { message: 'timeout', code: '57014' } });
      const okChain = createMockQueryChain();
      okChain.maybeSingle.mockResolvedValue({ data: mockProfile, error: null });
      mockFrom.mockReturnValueOnce(failChain).mockReturnValueOnce(okChain);

      const result = await driverService.getProfileResilient('u-1', { retries: 3, delayMs: 0 });

      expect(result).toEqual({ ok: true, profile: mockProfile });
      expect(mockFrom).toHaveBeenCalledTimes(2);
    });

    it('returns { ok: false, error } after exhausting retries', async () => {
      const err = { message: 'network down', code: 'ECONN' };
      mockFrom.mockImplementation(() => {
        const chain = createMockQueryChain();
        chain.maybeSingle.mockResolvedValue({ data: null, error: err });
        return chain;
      });

      const result = await driverService.getProfileResilient('u-1', { retries: 2, delayMs: 0 });

      expect(result).toEqual({ ok: false, error: err });
      // initial attempt + 2 retries = 3 fetches
      expect(mockFrom).toHaveBeenCalledTimes(3);
    });
  });

  // ==================== createProfile ====================
  describe('createProfile', () => {
    it('inserts driver profile and returns it', async () => {
      const mockProfile = {
        id: 'd-1',
        user_id: 'u-1',
        status: 'pending_verification',
        is_online: false,
        rating_avg: 5.0,
        total_rides: 0,
        total_rides_completed: 0,
      };
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: mockProfile, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.createProfile('u-1');

      expect(mockFrom).toHaveBeenCalledWith('driver_profiles');
      expect(chain.insert).toHaveBeenCalledWith({
        user_id: 'u-1',
        status: 'pending_verification',
        is_online: false,
        rating_avg: 5.0,
        total_rides: 0,
        total_rides_completed: 0,
      });
      expect(result).toEqual(mockProfile);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Duplicate', code: '23505' };
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.createProfile('u-1')).rejects.toEqual(err);
    });
  });

  // ==================== uploadDocument ====================
  //
  // Upload now routes through the `storage-upload` Edge Function (service-role)
  // instead of a direct `supabase.storage.from().upload()`: since the
  // publishable-key migration the Storage service rejects the user JWT, so the
  // `uploadFileFromUri` helper posts a FormData body to the EF via
  // `functions.invoke('storage-upload')`. (See _storage-upload.ts / PR #430/#432.)
  describe('uploadDocument', () => {
    // Each upload gets its own object. With the bare file name as the key, a
    // re-upload of the same photo replaced the object behind a row the admin
    // had already approved (10 approved documents in prod, 2026-09-27).
    afterEach(() => {
      vi.useRealTimers();
    });

    /** The form sent to the EF on the n-th storage-upload call. */
    const uploadForm = (call = 0): FormData => {
      const args = mockFunctionsInvoke.mock.calls[call];
      if (!args) throw new Error(`storage-upload call ${call} was not made`);
      return (args[1] as { body: FormData }).body;
    };
    const uploadedPath = (call = 0) => uploadForm(call).get('path');

    it('uploads under a timestamped path and records that path', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(1760000000000);
      mockFunctionsInvoke.mockResolvedValueOnce({ data: { path: 'ignored' }, error: null });

      const mockDoc = {
        id: 'doc-1',
        driver_id: 'd-1',
        document_type: 'license',
        storage_path: 'driver-docs/d-1/license/1760000000000-license.jpg',
        file_name: 'license.jpg',
        mime_type: 'image/jpeg',
      };
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: mockDoc, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.uploadDocument(
        'd-1',
        'license',
        'file:///path/to/license.jpg',
        'license.jpg',
      );

      expect(mockFunctionsInvoke).toHaveBeenCalledWith(
        'storage-upload',
        expect.objectContaining({ body: expect.any(FormData) }),
      );
      expect(uploadedPath()).toBe('driver-docs/d-1/license/1760000000000-license.jpg');
      // A retry after a timed-out attempt that did land rewrites this same,
      // fresh object; without upsert it would fail with 409.
      expect(uploadForm().get('upsert')).toBe('true');
      expect(mockFrom).toHaveBeenCalledWith('driver_documents');
      expect(chain.insert).toHaveBeenCalledWith({
        driver_id: 'd-1',
        document_type: 'license',
        storage_path: 'driver-docs/d-1/license/1760000000000-license.jpg',
        file_name: 'license.jpg',
        mime_type: 'image/jpeg',
      });
      expect(result).toEqual(mockDoc);
    });

    it("cleans the picker's name in the key and keeps it whole in the row", async () => {
      // storage-upload refuses a key the request URL would rewrite (`#`, `?`, edge spaces…), and
      // the PDF picker passes the device's name as is (TG-25).
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(1760000000000);
      mockFunctionsInvoke.mockResolvedValueOnce({ data: { path: 'ignored' }, error: null });
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: { id: 'doc-1' }, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await driverService.uploadDocument('d-1', 'license', 'file:///x.pdf', 'Licencia #2 ñ?.pdf ', 'application/pdf');

      expect(uploadedPath()).toBe('driver-docs/d-1/license/1760000000000-Licencia_2_.pdf');
      expect(chain.insert).toHaveBeenCalledWith(expect.objectContaining({
        storage_path: 'driver-docs/d-1/license/1760000000000-Licencia_2_.pdf',
        file_name: 'Licencia #2 ñ?.pdf ',
      }));
    });

    it('never reuses a path when the same file name is uploaded again', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(1760000000000);
      mockFunctionsInvoke
        .mockResolvedValueOnce({ data: { path: 'ignored' }, error: null })
        .mockResolvedValueOnce({ data: { path: 'ignored' }, error: null });
      const first = createMockQueryChain();
      first.single.mockResolvedValue({ data: { id: 'doc-1' }, error: null });
      const second = createMockQueryChain();
      second.single.mockResolvedValue({ data: { id: 'doc-2' }, error: null });
      mockFrom.mockReturnValueOnce(first).mockReturnValueOnce(second);

      await driverService.uploadDocument('d-1', 'license', 'file:///a.jpg', 'license.jpg');
      vi.setSystemTime(1760000005000);
      await driverService.uploadDocument('d-1', 'license', 'file:///b.jpg', 'license.jpg');

      expect(uploadedPath(0)).not.toBe(uploadedPath(1));
      const firstRow = first.insert.mock.calls[0][0] as { storage_path: string };
      const secondRow = second.insert.mock.calls[0][0] as { storage_path: string };
      expect(firstRow.storage_path).toBe(uploadedPath(0));
      expect(secondRow.storage_path).toBe(uploadedPath(1));
      expect(firstRow.storage_path).not.toBe(secondRow.storage_path);
    });

    it('throws when the storage-upload EF returns an error', async () => {
      // uploadFileFromUri now normalizes the EF failure into an Error carrying the
      // real message/reason (see _storage-upload.ts) instead of rethrowing the raw
      // object — so the cause is diagnosable in the UI.
      const uploadErr = { message: 'Storage full', code: '507' };
      mockFunctionsInvoke.mockResolvedValueOnce({ data: null, error: uploadErr });

      await expect(
        driverService.uploadDocument('d-1', 'license', 'file:///path/to/license.jpg', 'license.jpg'),
      ).rejects.toThrow('Storage full');
    });
  });

  // ==================== uploadSelfieCheck ====================
  //
  // Same EF-routed upload as uploadDocument (functions.invoke('storage-upload')
  // via uploadFileFromUri), then a fire-and-forget verify-selfie invocation.
  describe('uploadSelfieCheck', () => {
    it('uploads selfie via the storage-upload EF and marks the check processing', async () => {
      // storage-upload then verify-selfie both resolve via the default
      // mockFunctionsInvoke ({ data: null, error: null }).
      const mockCheck = { id: 'chk-1', driver_id: 'd-1', status: 'processing' };
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: mockCheck, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.uploadSelfieCheck(
        'chk-1',
        'd-1',
        'file:///tmp/selfie.jpg',
        'selfie.jpg',
      );

      expect(mockFunctionsInvoke).toHaveBeenCalledWith(
        'storage-upload',
        expect.objectContaining({ body: expect.any(FormData) }),
      );
      expect(mockFrom).toHaveBeenCalledWith('selfie_checks');
      expect(result).toEqual(mockCheck);
    });

    it('cleans the file name in the key it records (TG-25)', async () => {
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: { id: 'chk-1' }, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await driverService.uploadSelfieCheck('chk-1', 'd-1', 'file:///tmp/s.jpg', 'selfie #1?.jpg');

      const form = (mockFunctionsInvoke.mock.calls[0]![1] as { body: FormData }).body;
      expect(form.get('path')).toBe('selfie-checks/d-1/chk-1/selfie_1_.jpg');
      expect(chain.update).toHaveBeenCalledWith(expect.objectContaining({
        storage_path: 'selfie-checks/d-1/chk-1/selfie_1_.jpg',
      }));
    });

    it('throws when the storage-upload EF returns an error', async () => {
      // Normalized to an Error with the real message (see uploadDocument test).
      const uploadErr = { message: 'Network request failed', code: '500' };
      mockFunctionsInvoke.mockResolvedValueOnce({ data: null, error: uploadErr });

      await expect(
        driverService.uploadSelfieCheck('chk-1', 'd-1', 'file:///tmp/selfie.jpg', 'selfie.jpg'),
      ).rejects.toThrow('Network request failed');
    });
  });

  // ==================== getDocuments ====================
  describe('getDocuments', () => {
    it('returns documents for a driver', async () => {
      const mockDocs = [
        { id: 'doc-1', driver_id: 'd-1', document_type: 'license' },
        { id: 'doc-2', driver_id: 'd-1', document_type: 'insurance' },
      ];
      const chain = createMockQueryChain({ data: mockDocs, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getDocuments('d-1');

      expect(mockFrom).toHaveBeenCalledWith('driver_documents');
      expect(chain.select).toHaveBeenCalledWith('*');
      expect(chain.eq).toHaveBeenCalledWith('driver_id', 'd-1');
      expect(chain.order).toHaveBeenCalledWith('uploaded_at', { ascending: false });
      expect(result).toEqual(mockDocs);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.getDocuments('d-1')).rejects.toEqual(err);
    });
  });

  // ==================== getVehicle ====================
  describe('getVehicle', () => {
    it('returns active vehicle for a driver', async () => {
      const mockVehicle = { id: 'v-1', driver_id: 'd-1', is_active: true };
      const chain = createMockQueryChain();
      chain.maybeSingle.mockResolvedValue({ data: mockVehicle, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getVehicle('d-1');

      expect(mockFrom).toHaveBeenCalledWith('vehicles');
      expect(chain.select).toHaveBeenCalledWith('*');
      expect(chain.eq).toHaveBeenCalledWith('driver_id', 'd-1');
      expect(chain.eq).toHaveBeenCalledWith('is_active', true);
      expect(chain.limit).toHaveBeenCalledWith(1);
      expect(result).toEqual(mockVehicle);
    });

    // 00856: "Editar vehículo" from the profile reads it here, and from "Mis vehículos" with getVehicles.
    it('says why the sport mark was refused, as the list does', async () => {
      const row = { id: 'v-1', driver_id: 'd-1', is_active: true, review_status: 'approved', sport_status: 'rejected' };
      const chain = createMockQueryChain();
      chain.maybeSingle.mockResolvedValue({ data: row, error: null });
      mockFrom.mockReturnValueOnce(chain).mockReturnValueOnce(createMockQueryChain({
        data: [{ vehicle_id: 'v-1', review_reason: null, sport_review_reason: 'Es una moto de 125' }], error: null,
      }));

      await expect(driverService.getVehicle('d-1')).resolves.toEqual({ ...row, sport_reason: 'Es una moto de 125' });
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain();
      chain.maybeSingle.mockResolvedValue({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.getVehicle('d-1')).rejects.toEqual(err);
    });
  });

  // ==================== registerVehicle ====================
  describe('registerVehicle', () => {
    it('inserts vehicle and returns it', async () => {
      const vehicleInput = {
        driver_id: 'd-1',
        plate_number: 'ABC-123',
        model: 'Bajaj RE',
        year: 2023,
        is_active: true,
      };
      const mockVehicle = { id: 'v-1', ...vehicleInput };
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: mockVehicle, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.registerVehicle(vehicleInput as any);

      expect(mockFrom).toHaveBeenCalledWith('vehicles');
      expect(chain.insert).toHaveBeenCalledWith(vehicleInput);
      expect(result).toEqual(mockVehicle);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Insert failed', code: '23505' };
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.registerVehicle({} as any)).rejects.toEqual(err);
    });

    it('surfaces the vehicle guard\'s Spanish reason as an AppError (00650)', async () => {
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({
        data: null,
        error: {
          code: 'P0001',
          message: 'Ya tienes un vehículo registrado. Para cambiarlo, edita el que tienes.',
          details: 'vehicle_add_after_approval',
        },
      });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.registerVehicle({} as any)).rejects.toMatchObject({
        name: 'AppError',
        code: 'VEHICLE_ADD_AFTER_APPROVAL',
        message: 'Ya tienes un vehículo registrado. Para cambiarlo, edita el que tienes.',
      });
    });
  });

  // ==================== updateVehicle ====================
  describe('updateVehicle', () => {
    it('updates the vehicle and returns it', async () => {
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: { id: 'v-1', type: 'confort' }, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.updateVehicle('v-1', { type: 'confort' });

      expect(chain.update).toHaveBeenCalledWith({ type: 'confort' });
      expect(chain.eq).toHaveBeenCalledWith('id', 'v-1');
      expect(result).toEqual({ id: 'v-1', type: 'confort' });
    });

    it('surfaces the vehicle guard\'s Spanish reason as an AppError (00650)', async () => {
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({
        data: null,
        error: {
          code: 'P0001',
          message: 'Termina el viaje en curso antes de cambiar el tipo o la placa del vehículo.',
          details: 'vehicle_change_during_ride',
        },
      });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.updateVehicle('v-1', { type: 'confort' })).rejects.toMatchObject({
        name: 'AppError',
        code: 'VEHICLE_CHANGE_DURING_RIDE',
        message: 'Termina el viaje en curso antes de cambiar el tipo o la placa del vehículo.',
      });
    });

    it('rethrows any other error unchanged', async () => {
      const err = { code: '42501', message: 'permission denied', details: null };
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.updateVehicle('v-1', { color: 'azul' })).rejects.toEqual(err);
    });
  });

  // ==================== submitForVerification ====================
  describe('submitForVerification', () => {
    it('updates driver profile status to under_review and returns the row it wrote', async () => {
      const sent = { id: 'd-1', status: 'under_review' };
      const chain = createMockQueryChain({ data: sent, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.submitForVerification('d-1')).resolves.toEqual(sent);

      expect(mockFrom).toHaveBeenCalledWith('driver_profiles');
      expect(chain.update).toHaveBeenCalledWith({ status: 'under_review' });
      expect(chain.eq).toHaveBeenCalledWith('id', 'd-1');
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Update failed', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.submitForVerification('d-1')).rejects.toEqual(err);
    });

    it('a write that reached no row is not a sent application', async () => {
      const err = { code: 'PGRST116', details: 'The result contains 0 rows', message: 'JSON object requested, multiple (or no) rows returned' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.submitForVerification('d-1', { termsAccepted: true })).rejects.toEqual(err);
      expect(chain.single).toHaveBeenCalled();
      expect(mockFrom).toHaveBeenCalledTimes(1);
    });

    it('stamps terms_accepted_at in the same update when termsAccepted is true', async () => {
      const chain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await driverService.submitForVerification('d-1', { termsAccepted: true });

      expect(chain.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: 'under_review',
          terms_accepted_at: expect.any(String),
        }),
      );
      expect(chain.eq).toHaveBeenCalledWith('id', 'd-1');
    });

    it('retries with status only when terms_accepted_at column is missing (00405 not applied)', async () => {
      const colErr = {
        message: 'column "terms_accepted_at" of relation "driver_profiles" does not exist',
        code: '42703',
      };
      const failing = createMockQueryChain({ data: null, error: colErr });
      const retrying = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(failing).mockReturnValueOnce(retrying);

      await driverService.submitForVerification('d-1', { termsAccepted: true });

      expect(retrying.update).toHaveBeenCalledWith({ status: 'under_review' });
      expect(retrying.eq).toHaveBeenCalledWith('id', 'd-1');
    });
  });

  // ==================== setOnlineStatus ====================
  describe('setOnlineStatus', () => {
    it('updates online status with location', async () => {
      // 00495: going online first pre-checks an active vehicle.
      // The update now ends in .select('id') and must report an affected row.
      const vehicleChain = createMockQueryChain({ data: { id: 'v-1' }, error: null });
      const chain = createMockQueryChain({ data: [{ id: 'd-1' }], error: null });
      mockFrom.mockReturnValueOnce(vehicleChain).mockReturnValueOnce(chain);

      await driverService.setOnlineStatus('d-1', true, { latitude: 4.6, longitude: -74.08 });

      expect(mockFrom).toHaveBeenCalledWith('vehicles');
      expect(mockFrom).toHaveBeenCalledWith('driver_profiles');
      expect(chain.update).toHaveBeenCalledWith({
        is_online: true,
        current_location: 'POINT(-74.08 4.6)',
      });
      expect(chain.eq).toHaveBeenCalledWith('id', 'd-1');
    });

    it('throws driver_has_no_active_vehicle_for_online when the driver has no active vehicle (00495)', async () => {
      const vehicleChain = createMockQueryChain({ data: null, error: null }); // no vehicle
      mockFrom.mockReturnValueOnce(vehicleChain);

      await expect(
        driverService.setOnlineStatus('d-1', true, { latitude: 4.6, longitude: -74.08 }),
      ).rejects.toThrow(/driver_has_no_active_vehicle_for_online/);
    });

    // Regression: the pre-check used to ignore the query error and treat any
    // null `data` as "no vehicle", so a flaky connection told drivers WITH a
    // vehicle to "register your vehicle". It must now fall through to the
    // UPDATE and let the authoritative 00495 trigger decide.
    it('falls through to the update when the vehicle pre-check query FAILS (does not misfire "no vehicle")', async () => {
      const vehicleChain = createMockQueryChain({
        data: null,
        error: { message: 'TypeError: Network request failed', code: '' },
      });
      const chain = createMockQueryChain({ data: [{ id: 'd-1' }], error: null });
      mockFrom.mockReturnValueOnce(vehicleChain).mockReturnValueOnce(chain);

      await driverService.setOnlineStatus('d-1', true, { latitude: 4.6, longitude: -74.08 });

      expect(mockFrom).toHaveBeenCalledWith('driver_profiles');
      expect(chain.update).toHaveBeenCalledWith({
        is_online: true,
        current_location: 'POINT(-74.08 4.6)',
      });
    });

    it('still surfaces the trigger error when the pre-check failed and the driver really has no vehicle', async () => {
      const vehicleChain = createMockQueryChain({
        data: null,
        error: { message: 'JWT expired', code: 'PGRST301' },
      });
      const chain = createMockQueryChain({
        data: null,
        error: {
          message:
            'driver_has_no_active_vehicle_for_online: register an active vehicle before going online (driver d-1)',
          code: 'P0001',
        },
      });
      mockFrom.mockReturnValueOnce(vehicleChain).mockReturnValueOnce(chain);

      await expect(
        driverService.setOnlineStatus('d-1', true),
      ).rejects.toThrow(/driver_has_no_active_vehicle/);
    });

    // The `vehicles` RLS policy keys on auth.uid(); with the session gone,
    // supabase-js falls back to the publishable key (role anon) and PostgREST
    // answers 200 with ZERO rows and NO error. That is an auth problem, not a
    // missing vehicle.
    // 2026-09-21: the session check now runs BEFORE any query. Without one every
    // request would leave as `anon` (a driver saw the raw RLS text "permission
    // denied for function current_user_role" in the toast), so nothing is sent
    // at all — no vehicle pre-check, no UPDATE — and the UI gets the one code it
    // can translate. Queueing a vehicle chain here would leak into the next test.
    it('throws session_expired before touching the DB when there is no session', async () => {
      mockGetSession.mockResolvedValueOnce({ data: { session: null } });

      await expect(
        driverService.setOnlineStatus('d-1', true),
      ).rejects.toThrow(/session_expired/);
      expect(mockFrom).not.toHaveBeenCalled();
    });

    it('reports the vehicle error when the session lookup itself throws', async () => {
      const vehicleChain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(vehicleChain);
      // Both lookups (before the query, and after the empty pre-check) fail.
      mockGetSession
        .mockRejectedValueOnce(new Error('storage unavailable'))
        .mockRejectedValueOnce(new Error('storage unavailable'));

      await expect(
        driverService.setOnlineStatus('d-1', true),
      ).rejects.toThrow(/driver_has_no_active_vehicle_for_online/);
    });

    // The dp_update_own RLS policy keys on auth.uid(). Under a degraded (anon)
    // session the UPDATE matches ZERO rows and PostgREST answers 204 with NO
    // error. Resolving here would leave the app showing "Estás en línea" while
    // the driver is offline in the DB and receives no offers at all.
    it('throws session_expired when the update affects zero rows (going online)', async () => {
      const vehicleChain = createMockQueryChain({ data: { id: 'v-1' }, error: null });
      const chain = createMockQueryChain({ data: [], error: null }); // RLS filtered it out
      mockFrom.mockReturnValueOnce(vehicleChain).mockReturnValueOnce(chain);

      await expect(
        driverService.setOnlineStatus('d-1', true),
      ).rejects.toThrow(/session_expired/);
    });

    it('throws session_expired when the update affects zero rows (going offline)', async () => {
      // No vehicle pre-check on the offline path — the update is the first call.
      const chain = createMockQueryChain({ data: [], error: null });
      mockFrom.mockReturnValueOnce(chain);

      await expect(
        driverService.setOnlineStatus('d-1', false),
      ).rejects.toThrow(/session_expired/);
    });

    it('resolves when the update reports an affected row', async () => {
      const chain = createMockQueryChain({ data: [{ id: 'd-1' }], error: null });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.setOnlineStatus('d-1', false)).resolves.toBeUndefined();
      expect(chain.select).toHaveBeenCalledWith('id');
    });

    // 00540: auto_offline_at marks an offline the cron made, and the server
    // restores it on the next heartbeat within 60 min. The shift-intent trigger
    // clears the mark only when is_online changes, so a driver who taps
    // Desconectar while the system already has him offline (false -> false)
    // kept the mark, and a heartbeat still in flight put him back online.
    it('going offline clears the mark of an offline the system made', async () => {
      const chain = createMockQueryChain({ data: [{ id: 'd-1' }], error: null });
      mockFrom.mockReturnValueOnce(chain);

      await driverService.setOnlineStatus('d-1', false);

      expect(chain.update).toHaveBeenCalledWith({ is_online: false, auto_offline_at: null });
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Update failed', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(
        driverService.setOnlineStatus('d-1', false),
      ).rejects.toThrow();
    });

    // DRV-002 (security audit 2026-05-23, Driver fraud kill chain):
    // Migration 00288 extends tg_driver_profiles_protect_admin_fields
    // with two new lockdowns:
    //   * is_online toggle to true requires status='approved' — the
    //     trigger RAISEs 'driver_not_approved_for_online' for unapproved
    //     drivers. This blocks the dispatch-loop entry path that DRV-001
    //     (00287) closes on the accept side.
    //   * custom_per_km_rate_cup is now admin-only; non-admin updates
    //     silently revert (NEW := OLD pattern) rather than raise, so
    //     this branch is harder to assert at the service layer — it's
    //     covered by manual verification in the PR (see PR-01 body).
    it('throws driver_not_approved_for_online when trigger blocks is_online toggle on unapproved driver (DRV-002)', async () => {
      const err = {
        message:
          "driver_not_approved_for_online: status=pending_verification — cannot go online until approved by admin",
        code: 'P0001',
      };
      // 00491: the service pre-checks an active vehicle first; mock one so the
      // flow reaches the update and the trigger error surfaces.
      const vehicleChain = createMockQueryChain({ data: { id: 'v-1' }, error: null });
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(vehicleChain).mockReturnValueOnce(chain);

      await expect(
        driverService.setOnlineStatus('d-1', true, { latitude: 4.6, longitude: -74.08 }),
      ).rejects.toThrow(/driver_not_approved_for_online/);
    });
  });

  // ==================== updateLocation ====================
  describe('updateLocation', () => {
    it('updates driver location with heading', async () => {
      const chain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await driverService.updateLocation('d-1', 4.6, -74.08, 180);

      expect(mockFrom).toHaveBeenCalledWith('driver_profiles');
      expect(chain.update).toHaveBeenCalledWith({
        current_location: 'POINT(-74.08 4.6)',
        current_heading: 180,
      });
      expect(chain.eq).toHaveBeenCalledWith('id', 'd-1');
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Update failed', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.updateLocation('d-1', 4.6, -74.08)).rejects.toThrow();
    });
  });

  // ==================== acceptRide ====================
  //
  // Migration 00142 collapsed the old multi-SELECT + `accept_ride` flow into
  // a single atomic RPC call to `accept_ride_v2`. Migration 00153 (wallet
  // floor gate) added the 'insufficient_balance' error branch. The tests
  // below cover the three real paths: RPC success, RPC business error, and
  // Supabase-level error.
  describe('acceptRide', () => {
    it('calls accept_ride_v2 RPC and returns the refreshed ride', async () => {
      mockRpc.mockResolvedValueOnce({
        data: { success: true, ride_id: 'r-1' },
        error: null,
      });

      // Post-RPC fetch: from('rides').select('*').eq('id', ...).single()
      const rideChain = createMockQueryChain();
      rideChain.single.mockResolvedValue({
        data: {
          id: 'r-1', driver_id: 'd-1', status: 'accepted', ride_mode: 'passenger',
          pickup_lat: 4.6, pickup_lng: -74.08, dropoff_lat: 4.7, dropoff_lng: -74.09,
        },
        error: null,
      });
      mockFrom.mockReturnValueOnce(rideChain);

      const result = await driverService.acceptRide('r-1', 'd-1');

      expect(mockRpc).toHaveBeenCalledWith('accept_ride_v2', {
        p_ride_id: 'r-1',
        p_driver_id: 'd-1',
      });
      expect(result).toBeDefined();
      expect(result.status).toBe('accepted');
    });

    it('throws an Error with rpcError/rpcPayload when RPC returns a business error', async () => {
      mockRpc.mockResolvedValueOnce({
        data: {
          error: 'insufficient_balance',
          balance_trc: -500,
          required_trc: 62,
          commission_rate: 0.15,
        },
        error: null,
      });

      try {
        await driverService.acceptRide('r-1', 'd-1');
        throw new Error('expected rejection');
      } catch (err) {
        expect((err as Error).message).toBe('insufficient_balance');
        const enriched = err as Error & { rpcError?: string; rpcPayload?: Record<string, unknown> };
        expect(enriched.rpcError).toBe('insufficient_balance');
        expect(enriched.rpcPayload).toMatchObject({ required_trc: 62, balance_trc: -500 });
      }
    });

    it('throws on supabase transport error', async () => {
      const err = { message: 'Network', code: 'PGRST000' };
      mockRpc.mockResolvedValueOnce({ data: null, error: err });

      await expect(driverService.acceptRide('r-1', 'd-1')).rejects.toEqual(err);
    });

    // DRV-001 (security audit 2026-05-23, kill chain Driver fraud):
    // Migration 00287 adds an `IF v_driver.status <> 'approved'` gate
    // before is_online / heartbeat / single-active-ride checks. A
    // driver in status='pending_verification' (or any other non-
    // approved status) must be rejected — this prevents an attacker
    // who only completed basic onboarding from accepting real rides.
    // Service contract: surface the rpcError + rpcPayload so the UI
    // can show "Tu cuenta aún no está aprobada — admin lo está
    // revisando" instead of a generic 'rpc_error'.
    it('throws driver_not_approved with status payload when RPC rejects unapproved driver (DRV-001)', async () => {
      mockRpc.mockResolvedValueOnce({
        data: {
          error: 'driver_not_approved',
          driver_status: 'pending_verification',
        },
        error: null,
      });

      try {
        await driverService.acceptRide('r-1', 'd-1');
        throw new Error('expected rejection');
      } catch (err) {
        expect((err as Error).message).toBe('driver_not_approved');
        const enriched = err as Error & {
          rpcError?: string;
          rpcPayload?: Record<string, unknown>;
        };
        expect(enriched.rpcError).toBe('driver_not_approved');
        expect(enriched.rpcPayload).toMatchObject({ driver_status: 'pending_verification' });
      }
    });
  });

  // ==================== updateRideStatus ====================
  //
  // BUG-244: routed through update_ride_status_v2 RPC for proximity gate
  // on arrived_at_pickup / arrived_at_destination. For the two steps a cargo
  // passenger is told about (arrived_at_pickup, in_progress) the service also
  // reads the ride for delivery-mode notifications, without waiting for it (TG-76).
  describe('updateRideStatus', () => {
    it('routes through update_ride_status_versioned for arrived_at_pickup', async () => {
      // RPC succeeds (not gated, no proximity issue)
      mockRpc.mockResolvedValueOnce({ data: { success: true }, error: null });

      // Follow-up SELECT for delivery notifications: select('customer_id, ride_mode').eq().single()
      const followUpChain = createMockQueryChain();
      followUpChain.single.mockResolvedValue({
        data: { customer_id: 'u-1', ride_mode: 'passenger' },
        error: null,
      });
      mockFrom.mockReturnValueOnce(followUpChain);

      await driverService.updateRideStatus('r-1', 'arrived_at_pickup' as any);

      expect(mockRpc).toHaveBeenCalledWith('update_ride_status_versioned', expect.objectContaining({
        p_ride_id: 'r-1',
        p_new_status: 'arrived_at_pickup',
      }));
    });

    it('returns the ride version and status the versioned step read after it (00731, TG-96)', async () => {
      mockRpc.mockResolvedValueOnce({ data: { success: true, ride_version: 4711, ride_status: 'in_progress' }, error: null });
      mockFrom.mockReturnValueOnce(createMockQueryChain());

      await expect(driverService.updateRideStatus('r-1', 'in_progress' as any))
        .resolves.toMatchObject({ success: true, ride_version: 4711, ride_status: 'in_progress' });
    });

    it('falls back to update_ride_status_v2 without 00731, and stops asking for the versioned one', async () => {
      mockRpc
        .mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })
        .mockResolvedValueOnce({ data: { success: true }, error: null })
        .mockResolvedValueOnce({ data: { success: true }, error: null });

      await driverService.updateRideStatus('r-1', 'driver_en_route' as any);
      await driverService.updateRideStatus('r-1', 'driver_en_route' as any);

      expect(mockRpc.mock.calls.map((c) => c[0])).toEqual([
        'update_ride_status_versioned', 'update_ride_status_v2', 'update_ride_status_v2',
      ]);
    });

    it('does not fall back on another error of the versioned step', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'Forbidden' } });

      await expect(driverService.updateRideStatus('r-1', 'driver_en_route' as any)).rejects.toThrow('Forbidden');
      expect(mockRpc).toHaveBeenCalledTimes(1);
    });

    it('returns as soon as the RPC answers, without waiting for the cargo read (TG-76)', async () => {
      mockRpc.mockResolvedValueOnce({ data: { success: true }, error: null });
      // The read for delivery notifications never answers (a stalled line).
      const stalled = createMockQueryChain();
      stalled.single.mockReturnValue(new Promise(() => {}));
      mockFrom.mockReturnValueOnce(stalled);

      await expect(driverService.updateRideStatus('r-1', 'arrived_at_pickup' as any))
        .resolves.toEqual({ success: true });
      expect(mockFrom).toHaveBeenCalledWith('rides');
    });

    it('still tells a cargo passenger the driver arrived', async () => {
      const { notificationService } = await import('../notification.service');
      mockRpc.mockResolvedValueOnce({ data: { success: true }, error: null });
      const cargo = createMockQueryChain();
      cargo.single.mockResolvedValue({ data: { customer_id: 'u-9', ride_mode: 'cargo' }, error: null });
      mockFrom.mockReturnValueOnce(cargo);

      await driverService.updateRideStatus('r-1', 'arrived_at_pickup' as any);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(notificationService.notifyUser).toHaveBeenCalledWith(
        'u-9',
        'Conductor en punto de recogida',
        expect.any(String),
        { ride_id: 'r-1', type: 'delivery_arrived_at_pickup' },
      );
    });

    it('throws when status is completed', async () => {
      await expect(
        driverService.updateRideStatus('r-1', 'completed' as any),
      ).rejects.toThrow('Use completeRide() for ride completion');
    });

    // 00537: the RPC signals machine-readable outcomes in DETAIL; the service
    // must surface them as typed AppError codes so the far-pin modal can
    // branch without string-matching the Spanish message.
    it('maps DETAIL too_far_for_bypass to AppError code TOO_FAR_FOR_BYPASS', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          message: 'Estás a 1650 m del destino. Acércate más para confirmar.',
          details: 'too_far_for_bypass',
        },
      });

      await expect(
        driverService.updateRideStatus('r-1', 'arrived_at_destination' as any, {
          driverLat: 23.127, driverLng: -82.3929,
        }),
      ).rejects.toMatchObject({ code: 'TOO_FAR_FOR_BYPASS' });
    });

    it('sends p_confirm_far only when confirmFar is true', async () => {
      mockRpc.mockResolvedValueOnce({
        data: { success: true, far_from_pin_override: true },
        error: null,
      });

      await driverService.updateRideStatus('r-1', 'arrived_at_destination' as any, {
        driverLat: 23.127, driverLng: -82.3929, confirmFar: true,
      });
      expect(mockRpc).toHaveBeenCalledWith('update_ride_status_versioned', expect.objectContaining({
        p_confirm_far: true,
      }));

      // Without confirmFar the param must be ABSENT (older backend signatures
      // keep resolving the 5-arg overload).
      mockRpc.mockResolvedValueOnce({ data: { success: true }, error: null });

      await driverService.updateRideStatus('r-1', 'arrived_at_destination' as any, {
        driverLat: 23.127, driverLng: -82.3929,
      });
      const lastCall = mockRpc.mock.calls[mockRpc.mock.calls.length - 1]!;
      expect(lastCall[1]).not.toHaveProperty('p_confirm_far');
    });
  });

  // ==================== completeRide ====================
  describe('completeRide', () => {
    it('calls rpc with correct parameters', async () => {
      const mockResult = { fare: 8500, status: 'completed' };
      mockRpc.mockResolvedValueOnce({ data: mockResult, error: null });

      const params = {
        rideId: 'r-1',
        driverId: 'd-1',
        actualDistanceM: 2500,
        actualDurationS: 600,
      };
      const result = await driverService.completeRide(params);

      expect(mockRpc).toHaveBeenCalledWith('complete_ride_and_pay_versioned', {
        p_ride_id: 'r-1',
        p_driver_id: 'd-1',
        p_actual_distance_m: 2500,
        p_actual_duration_s: 600,
      });
      expect(result).toEqual(mockResult);
    });

    it('throws on rpc error', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'RPC failed', code: '500' } });

      await expect(
        driverService.completeRide({
          rideId: 'r-1',
          driverId: 'd-1',
          actualDistanceM: 2500,
          actualDurationS: 600,
        }),
      ).rejects.toThrow('RPC failed');
    });

    // DRV-003 (security audit 2026-05-23, Driver fraud kill chain):
    // Migration 00289 adds trigger trg_rides_validate_actuals that
    // RAISEs when actual_distance_m / actual_duration_s exceed
    // absolute caps (200km / 8h) or relative caps (2x distance
    // estimate / 3x duration estimate). complete_ride_and_pay's
    // UPDATE of rides hits that trigger before the wallet debit,
    // so the entire RPC transaction rolls back. The error bubbles
    // up to the client as a generic supabase error with the RAISE
    // message in `message`.

    it('throws when complete_ride_and_pay UPDATE hits trg_rides_validate_actuals — distance > 200km absolute cap (DRV-003a)', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          message: 'actual_distance_m exceeds 200km absolute limit (got 999999 m)',
          code: 'P0001',
        },
      });

      await expect(
        driverService.completeRide({
          rideId: 'r-1',
          driverId: 'd-1',
          actualDistanceM: 999999,
          actualDurationS: 600,
        }),
      ).rejects.toThrow(/exceeds 200km absolute limit/);
    });

    it('throws when complete_ride_and_pay UPDATE hits trg_rides_validate_actuals — duration > 3x estimate (DRV-003b)', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          message:
            'actual_duration_s (3600) exceeds 3x estimate (600 s). Cap: 1800 s. Manual review required.',
          code: 'P0001',
        },
      });

      await expect(
        driverService.completeRide({
          rideId: 'r-1',
          driverId: 'd-1',
          actualDistanceM: 2500,
          actualDurationS: 3600,
        }),
      ).rejects.toThrow(/exceeds 3x estimate/);
    });
  });

  // ==================== getActiveTrip ====================
  describe('getActiveTrip', () => {
    it('returns active trip for driver', async () => {
      const mockRide = { id: 'r-1', driver_id: 'd-1', status: 'in_progress' };
      const chain = createMockQueryChain();
      chain.maybeSingle.mockResolvedValue({ data: mockRide, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getActiveTrip('d-1');

      expect(mockFrom).toHaveBeenCalledWith('rides');
      expect(chain.select).toHaveBeenCalledWith(expect.stringContaining('requester_rides_along'));
      expect(chain.select.mock.calls[0]?.[0]).not.toMatch(/\*|passenger_name|passenger_phone/);
      expect(chain.eq).toHaveBeenCalledWith('driver_id', 'd-1');
      expect(chain.in).toHaveBeenCalledWith('status', [
        'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination',
      ]);
      expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(chain.limit).toHaveBeenCalledWith(1);
      expect(result).toBeDefined();
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain();
      chain.maybeSingle.mockResolvedValue({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.getActiveTrip('d-1')).rejects.toEqual(err);
    });
  });

  // ==================== getTripHistory ====================
  describe('getTripHistory', () => {
    it('returns paginated trip history', async () => {
      const mockRides = [
        { id: 'r-1', status: 'completed' },
        { id: 'r-2', status: 'canceled' },
      ];
      const chain = createMockQueryChain({ data: mockRides, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getTripHistory('d-1', 2, 10);

      expect(mockFrom).toHaveBeenCalledWith('rides');
      expect(chain.select).toHaveBeenCalledWith(expect.stringContaining('driver_id'));
      expect(chain.select.mock.calls[0]?.[0]).not.toMatch(/\*|passenger_name|passenger_phone/);
      expect(chain.eq).toHaveBeenCalledWith('driver_id', 'd-1');
      // A disputed trip was completed and paid, and stays in the history
      // while the dispute is open (createDispute moves it to 'disputed').
      expect(chain.in).toHaveBeenCalledWith('status', ['completed', 'canceled', 'disputed']);
      expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(chain.range).toHaveBeenCalledWith(20, 29);
      expect(result).toBeDefined();
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.getTripHistory('d-1')).rejects.toEqual(err);
    });
  });

  // ==================== getTripHistoryFiltered ====================
  describe('getTripHistoryFiltered', () => {
    it('keeps a disputed trip in the default history', async () => {
      const chain = createMockQueryChain({ data: [{ id: 'r-1', status: 'disputed' }], error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getTripHistoryFiltered({ driverId: 'd-1' });

      expect(chain.eq).toHaveBeenCalledWith('driver_id', 'd-1');
      expect(chain.in).toHaveBeenCalledWith('status', ['completed', 'canceled', 'disputed']);
      expect(result.map((r) => r.id)).toEqual(['r-1']);
    });

    it('uses the statuses the caller asks for', async () => {
      const chain = createMockQueryChain({ data: [], error: null });
      mockFrom.mockReturnValueOnce(chain);

      await driverService.getTripHistoryFiltered({ driverId: 'd-1', status: ['completed', 'disputed'] });

      expect(chain.in).toHaveBeenCalledWith('status', ['completed', 'disputed']);
    });

    it("adds what the server paid for a partner-place discount (TG-109)", async () => {
      const rides = createMockQueryChain({
        data: [{
          id: 'a1090000-0000-4000-8000-000000000003', status: 'completed', final_fare_cup: 2300, discount_amount_cup: 300,
          shared_ride_discount_cup: 0,
          ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 345 }],
        }],
        error: null,
      });
      const ledger = createMockQueryChain({
        data: [{ idempotency_key: 'promo_subsidy:a1090000-0000-4000-8000-000000000003', ledger_entries: [{ amount: 255 }] }],
        error: null,
      });
      mockFrom.mockReturnValueOnce(rides).mockReturnValueOnce(ledger);

      const result = await driverService.getTripHistoryFiltered({ driverId: 'd-1' });

      expect((result[0] as unknown as { promo_subsidy_cup?: number }).promo_subsidy_cup).toBe(255);
    });
  });

  // ==================== getTripHistoryByDateRange ====================
  describe('getTripHistoryByDateRange', () => {
    it('counts a disputed trip as paid, with its final commission', async () => {
      const chain = createMockQueryChain({
        data: [
          {
            id: 'r-1',
            status: 'disputed',
            final_fare_cup: 2000,
            ride_pricing_snapshots: [
              { snapshot_type: 'estimate', commission_amount: 290 },
              { snapshot_type: 'final', commission_amount: 300 },
            ],
          },
        ],
        error: null,
      });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getTripHistoryByDateRange(
        'd-1',
        '2026-11-01T00:00:00.000Z',
        '2026-11-30T23:59:59.999Z',
      );

      // The earnings screen sums these rows: a disputed trip was paid when it
      // completed and a dispute refund comes out of platform_revenue, never
      // out of the driver's wallet, so it stays in the sum.
      expect(chain.in).toHaveBeenCalledWith('status', ['completed', 'disputed']);
      expect(chain.eq).not.toHaveBeenCalledWith('status', expect.anything());
      expect(chain.gte).toHaveBeenCalledWith('completed_at', '2026-11-01T00:00:00.000Z');
      expect(result).toHaveLength(1);
      expect((result[0] as unknown as { commission_amount: number }).commission_amount).toBe(300);
    });

    it('asks for the tip, which the earnings screen adds to each trip', async () => {
      const chain = createMockQueryChain({
        data: [
          {
            id: 'r-1',
            status: 'completed',
            final_fare_cup: 2000,
            tip_amount: 150,
            ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 300 }],
          },
        ],
        error: null,
      });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getTripHistoryByDateRange(
        'd-1',
        '2026-11-01T00:00:00.000Z',
        '2026-11-30T23:59:59.999Z',
      );

      // tripNetEarnings is fare - commission + tip_amount; without the column every tip counted as 0.
      const columns = String(chain.select.mock.calls[0]?.[0] ?? '').split(',').map((c) => c.trim());
      expect(columns).toContain('tip_amount');
      expect((result[0] as unknown as { tip_amount: number }).tip_amount).toBe(150);
    });

    it("adds what the server paid for a rider's discount, read from the ledger (TG-109)", async () => {
      const rides = createMockQueryChain({
        data: [
          {
            id: 'a1090000-0000-4000-8000-000000000001', status: 'completed', final_fare_cup: 1950, discount_amount_cup: 650,
            shared_ride_discount_cup: 0,
            ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 293 }],
          },
          {
            id: 'a1090000-0000-4000-8000-000000000002', status: 'completed', final_fare_cup: 2600, discount_amount_cup: 0,
            shared_ride_discount_cup: 0,
            ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 390 }],
          },
        ],
        error: null,
      });
      const ledger = createMockQueryChain({
        data: [{ idempotency_key: 'promo_subsidy:a1090000-0000-4000-8000-000000000001', ledger_entries: [{ amount: 553 }] }],
        error: null,
      });
      mockFrom.mockReturnValueOnce(rides).mockReturnValueOnce(ledger);

      const result = await driverService.getTripHistoryByDateRange(
        'd-1',
        '2026-12-01T00:00:00.000Z',
        '2026-12-31T23:59:59.999Z',
      );

      const columns = String(rides.select.mock.calls[0]?.[0] ?? '').split(',').map((c) => c.trim());
      expect(columns).toEqual(expect.arrayContaining(['discount_amount_cup', 'shared_ride_discount_cup']));
      expect(mockFrom).toHaveBeenNthCalledWith(2, 'ledger_transactions');
      expect(ledger.in).toHaveBeenCalledWith('idempotency_key', ['promo_subsidy:a1090000-0000-4000-8000-000000000001']);
      const subsidies = result.map((r) => (r as unknown as { promo_subsidy_cup?: number }).promo_subsidy_cup);
      expect(subsidies).toEqual([553, 0]);
    });
  });

  // ==================== getAcceptanceTrend ====================
  describe('getAcceptanceTrend', () => {
    it('reads the offers of the last 30 days', async () => {
      const days = [{ day: '2026-12-24', accepted_count: 1, counted_count: 2 }];
      mockRpc.mockResolvedValueOnce({ data: days, error: null });
      await expect(driverService.getAcceptanceTrend('d-1')).resolves.toEqual(days);
      expect(mockRpc).toHaveBeenCalledWith('get_driver_acceptance_trend', { p_driver_id: 'd-1', p_days: 30 });
    });

    it('is empty only while the function is not in the database', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      await expect(driverService.getAcceptanceTrend('d-1')).resolves.toEqual([]);
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'timeout' } });
      await expect(driverService.getAcceptanceTrend('d-1')).rejects.toMatchObject({ code: '57014' });
    });
  });

  // ==================== getDriverStats ====================
  describe('getDriverStats', () => {
    // Query order: profile, completed trips, trips he canceled, the exempt ones among them, this
    // week, this month, the dispatch TTL, his accepted offers. The cancellations are counted by the
    // server (cross-review R1): driverStats.rowsCap.test.ts runs them through a PostgREST with max_rows.
    function mockStats(opts: {
      completed?: number;
      canceled?: number;
      exempt?: number;
      week?: number;
      month?: number;
      ttl?: unknown;
      offers?: { offered_at: string; expires_at: string; responded_at: string }[];
      acceptance?: number | null;
    } = {}) {
      const profileChain = createMockQueryChain();
      profileChain.single.mockResolvedValue({
        data: { user_id: 'u-1', acceptance_rate: opts.acceptance === undefined ? 90 : opts.acceptance, total_rides_offered: 7, total_rides: 4, total_rides_completed: 4, rating_avg: 4.8, match_score: 60 },
        error: null,
      });
      const completedChain = createMockQueryChain({ data: null, error: null, count: opts.completed ?? 4 } as never);
      const canceledChain = createMockQueryChain({ data: null, error: null, count: opts.canceled ?? 1 } as never);
      const exemptChain = createMockQueryChain({ data: null, error: null, count: opts.exempt ?? 0 } as never);
      const weekChain = createMockQueryChain({ data: null, error: null, count: opts.week ?? 3 } as never);
      const monthChain = createMockQueryChain({ data: null, error: null, count: opts.month ?? 4 } as never);
      const ttlChain = createMockQueryChain({ data: opts.ttl === undefined ? null : { value: opts.ttl }, error: null });
      const offersChain = createMockQueryChain({ data: opts.offers ?? [], error: null });
      mockFrom
        .mockReturnValueOnce(profileChain)
        .mockReturnValueOnce(completedChain)
        .mockReturnValueOnce(canceledChain)
        .mockReturnValueOnce(exemptChain)
        .mockReturnValueOnce(weekChain)
        .mockReturnValueOnce(monthChain)
        .mockReturnValueOnce(ttlChain)
        .mockReturnValueOnce(offersChain);
      return { profileChain, completedChain, canceledChain, exemptChain, weekChain, monthChain, ttlChain, offersChain };
    }

    it('counts a disputed trip in "this week" and "this month", which count completed trips', async () => {
      const { weekChain, monthChain } = mockStats();

      const stats = await driverService.getDriverStats('d-1');

      for (const chain of [weekChain, monthChain]) {
        expect(chain.in).toHaveBeenCalledWith('status', ['completed', 'disputed']);
        expect(chain.eq).not.toHaveBeenCalledWith('status', 'completed');
        expect(chain.gte).toHaveBeenCalledWith('completed_at', expect.any(String));
      }
      expect(stats.ridesThisWeek).toBe(3);
      expect(stats.ridesThisMonth).toBe(4);
    });

    // TG-97: QA Triciclo had 4 completed trips and 3 canceled ones, and canceled only 1 himself:
    // the rider and an admin canceled the other two. The screen said "Cancelas 43 %" (3 / 7 offers).
    it('counts only the trips the driver canceled himself (rides.canceled_by)', async () => {
      const { profileChain, completedChain, canceledChain } = mockStats({ completed: 4, canceled: 1 });

      const stats = await driverService.getDriverStats('d-1');

      expect(profileChain.select).toHaveBeenCalledWith(expect.stringContaining('user_id'));
      expect(canceledChain.eq).toHaveBeenCalledWith('driver_id', 'd-1');
      expect(canceledChain.eq).toHaveBeenCalledWith('status', 'canceled');
      expect(canceledChain.eq).toHaveBeenCalledWith('canceled_by', 'u-1');
      expect(canceledChain.select).toHaveBeenCalledWith('id', { count: 'exact', head: true });
      expect(completedChain.eq).toHaveBeenCalledWith('driver_id', 'd-1');
      expect(completedChain.in).toHaveBeenCalledWith('status', ['completed', 'disputed']);
      expect(stats.totalRidesCanceled).toBe(1);
      expect(stats.cancellationRate).toBeCloseTo(0.2, 6);
      expect(stats.completionRate).toBeCloseTo(0.8, 6);
    });

    // cancel_ride does not penalize a no-show, a breakdown, safety or an emergency (00486), nor the
    // old app's 'passenger_no_show': "Cancelas" does not count them against him either.
    it('leaves out the cancellations cancel_ride exempts', async () => {
      const { exemptChain } = mockStats({ completed: 7, canceled: 4, exempt: 3 });

      const stats = await driverService.getDriverStats('d-1');

      expect(exemptChain.eq).toHaveBeenCalledWith('canceled_by', 'u-1');
      expect(exemptChain.or).toHaveBeenCalledWith(
        'cancellation_reason_code.in.(no_show,passenger_gone,breakdown,safety,emergency),'
        + 'cancellation_reason.in.(no_show,passenger_gone,breakdown,safety,emergency,passenger_no_show)',
      );
      expect(stats.totalRidesCanceled).toBe(1);
      expect(stats.cancellationRate).toBeCloseTo(1 / 8, 6);
    });

    // 00853: NULL is "too few offers to tell". It used to come out as 0 %.
    it.each([[null, null], [0, 0], [72.4, 0.724]])('an acceptance of %s in the profile is %s', async (acceptance, want) => {
      mockStats({ acceptance });
      const { acceptanceRate } = await driverService.getDriverStats('d-1');
      if (want === null) expect(acceptanceRate).toBeNull();
      else expect(acceptanceRate).toBeCloseTo(want, 6);
    });

    it('does not show a made-up rate when the counts cannot be read', async () => {
      const profileChain = createMockQueryChain();
      profileChain.single.mockResolvedValue({
        data: { user_id: 'u-1', acceptance_rate: 90, total_rides_offered: 7, total_rides: 4, total_rides_completed: 4, rating_avg: 4.8, match_score: 60 },
        error: null,
      });
      const failed = createMockQueryChain({ data: null, error: { message: 'timeout', code: '57014' } });
      mockFrom
        .mockReturnValueOnce(profileChain)
        .mockReturnValueOnce(createMockQueryChain({ data: null, error: null, count: 4 } as never))
        .mockReturnValueOnce(failed);

      await expect(driverService.getDriverStats('d-1')).rejects.toBeTruthy();
    });

    it('does not show a made-up rate when the exempt count cannot be read', async () => {
      const profileChain = createMockQueryChain();
      profileChain.single.mockResolvedValue({
        data: { user_id: 'u-1', acceptance_rate: 90, total_rides_offered: 7, total_rides: 4, total_rides_completed: 4, rating_avg: 4.8, match_score: 60 },
        error: null,
      });
      mockFrom
        .mockReturnValueOnce(profileChain)
        .mockReturnValueOnce(createMockQueryChain({ data: null, error: null, count: 4 } as never))
        .mockReturnValueOnce(createMockQueryChain({ data: null, error: null, count: 3 } as never))
        .mockReturnValueOnce(createMockQueryChain({ data: null, error: { message: 'timeout', code: '57014' } }));

      await expect(driverService.getDriverStats('d-1')).rejects.toBeTruthy();
    });

    // TG-97: "Respondes en 219s" counted from the ride's creation, so it included the time the ride
    // spent looking for other drivers.
    it('measures the response from the driver\'s own accepted offers', async () => {
      const { offersChain, ttlChain } = mockStats({
        ttl: 60,
        offers: [
          { offered_at: '2026-12-06T18:00:00Z', expires_at: '2026-12-06T18:01:00Z', responded_at: '2026-12-06T18:00:12Z' },
          { offered_at: '2026-12-06T19:00:00Z', expires_at: '2026-12-06T19:01:00Z', responded_at: '2026-12-06T19:00:30Z' },
          // Re-armed: offered at 20:00, answered the fresh window at 20:04:20. Not measurable.
          { offered_at: '2026-12-06T20:00:00Z', expires_at: '2026-12-06T20:05:00Z', responded_at: '2026-12-06T20:04:20Z' },
        ],
      });

      const stats = await driverService.getDriverStats('d-1');

      expect(mockFrom).toHaveBeenCalledWith('ride_offers');
      expect(offersChain.eq).toHaveBeenCalledWith('driver_profile_id', 'd-1');
      expect(offersChain.eq).toHaveBeenCalledWith('status', 'accepted');
      expect(ttlChain.eq).toHaveBeenCalledWith('key', 'offer_ttl_seconds');
      expect(stats.avgResponseTimeS).toBe(21);
    });

    it('uses the server\'s 30 s fallback when the TTL is not configured', async () => {
      mockStats({
        offers: [
          { offered_at: '2026-12-06T18:00:00Z', expires_at: '2026-12-06T18:00:30Z', responded_at: '2026-12-06T18:00:20Z' },
        ],
      });

      const stats = await driverService.getDriverStats('d-1');

      expect(stats.avgResponseTimeS).toBe(20);
    });
  });

  // ==================== getEligibilityStatus ====================
  describe('getEligibilityStatus', () => {
    it('returns eligibility status for driver', async () => {
      const mockData = {
        is_financially_eligible: false,
        negative_balance_since: '2026-01-15T00:00:00Z',
      };
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: mockData, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getEligibilityStatus('d-1');

      expect(mockFrom).toHaveBeenCalledWith('driver_profiles');
      expect(chain.select).toHaveBeenCalledWith('is_financially_eligible, negative_balance_since');
      expect(chain.eq).toHaveBeenCalledWith('id', 'd-1');
      expect(result).toEqual({
        is_eligible: false,
        negative_since: '2026-01-15T00:00:00Z',
      });
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.getEligibilityStatus('d-1')).rejects.toEqual(err);
    });
  });

  // ==================== acceptRideWithEligibility ====================
  describe('acceptRideWithEligibility', () => {
    it('runs the coarse eligibility precheck and then accept_ride_v2 when eligible', async () => {
      mockRpc
        .mockResolvedValueOnce({ data: true, error: null })                                // check_accept_ride_eligibility (coarse)
        .mockResolvedValueOnce({ data: { success: true, ride_id: 'r-1' }, error: null });  // accept_ride_v2

      const rideChain = createMockQueryChain();
      rideChain.single.mockResolvedValue({
        data: {
          id: 'r-1', driver_id: 'd-1', status: 'accepted', ride_mode: 'passenger',
          pickup_lat: 4.6, pickup_lng: -74.08, dropoff_lat: 4.7, dropoff_lng: -74.09,
        },
        error: null,
      });
      mockFrom.mockReturnValueOnce(rideChain);

      const result = await driverService.acceptRideWithEligibility('r-1', 'd-1');

      expect(mockRpc).toHaveBeenNthCalledWith(1, 'check_accept_ride_eligibility', { p_driver_id: 'd-1' });
      expect(mockRpc).toHaveBeenNthCalledWith(2, 'accept_ride_v2', { p_ride_id: 'r-1', p_driver_id: 'd-1' });
      expect(result).toBeDefined();
    });

    it('throws when the coarse precheck reports ineligible', async () => {
      mockRpc.mockResolvedValueOnce({ data: false, error: null });

      await expect(
        driverService.acceptRideWithEligibility('r-1', 'd-1'),
      ).rejects.toThrow('No puedes aceptar viajes: tu cuenta tiene un saldo negativo pendiente.');
    });

    it('falls through to accept_ride_v2 if the precheck RPC errors (real gate is inside the RPC)', async () => {
      mockRpc
        .mockResolvedValueOnce({ data: null, error: { message: 'precheck transient', code: 'X' } })
        .mockResolvedValueOnce({ data: { success: true, ride_id: 'r-1' }, error: null });

      const rideChain = createMockQueryChain();
      rideChain.single.mockResolvedValue({
        data: {
          id: 'r-1', driver_id: 'd-1', status: 'accepted', ride_mode: 'passenger',
          pickup_lat: 0, pickup_lng: 0, dropoff_lat: 0, dropoff_lng: 0,
        },
        error: null,
      });
      mockFrom.mockReturnValueOnce(rideChain);

      const result = await driverService.acceptRideWithEligibility('r-1', 'd-1');
      expect(result.status).toBe('accepted');
    });
  });

  // ==================== getCancellationPenalties ====================
  describe('getCancellationPenalties', () => {
    it('returns cancellation penalties for user', async () => {
      const mockPenalties = [
        { id: 'p-1', user_id: 'u-1', amount: 2000 },
        { id: 'p-2', user_id: 'u-1', amount: 3000 },
      ];
      const chain = createMockQueryChain({ data: mockPenalties, error: null });
      mockFrom.mockReturnValueOnce(chain);

      const result = await driverService.getCancellationPenalties('u-1', 5);

      expect(mockFrom).toHaveBeenCalledWith('cancellation_penalties');
      expect(chain.select).toHaveBeenCalledWith('*');
      expect(chain.eq).toHaveBeenCalledWith('user_id', 'u-1');
      expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(chain.limit).toHaveBeenCalledWith(5);
      expect(result).toEqual(mockPenalties);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'DB error', code: '42P01' };
      const chain = createMockQueryChain({ data: null, error: err });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.getCancellationPenalties('u-1')).rejects.toEqual(err);
    });
  });

  // ==================== updateMatchPreferences ====================
  describe('updateMatchPreferences', () => {
    it('merges into existing preferences instead of replacing them', async () => {
      // Migration 00257 backfilled keys the matching engine does not read
      // (music_preference, accepts_minors_alone). A blind overwrite would
      // silently destroy them, so the merge behavior is the point of this
      // method and is asserted here.
      const readChain = createMockQueryChain({
        data: { preferences: { music_preference: 'any', accepts_minors_alone: true } },
        error: null,
      });
      const writeChain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(readChain).mockReturnValueOnce(writeChain);

      const result = await driverService.updateMatchPreferences(UUID.DRIVER_1, {
        max_distance_km: 3,
      });

      expect(writeChain.update).toHaveBeenCalledWith({
        preferences: {
          music_preference: 'any',
          accepts_minors_alone: true,
          max_distance_km: 3,
        },
      });
      expect(writeChain.eq).toHaveBeenCalledWith('id', UUID.DRIVER_1);
      expect(result).toEqual({
        music_preference: 'any',
        accepts_minors_alone: true,
        max_distance_km: 3,
      });
    });

    it('removes the key when passed null, so the NULL-safe filter passes', async () => {
      // "Sin límite" must DELETE max_distance_km, not store 0 — the engine
      // checks `IS NULL`, and a 0 would filter out every ride.
      const readChain = createMockQueryChain({
        data: { preferences: { max_distance_km: 3, accepts_long_trips: false } },
        error: null,
      });
      const writeChain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(readChain).mockReturnValueOnce(writeChain);

      const result = await driverService.updateMatchPreferences(UUID.DRIVER_1, {
        max_distance_km: null,
      });

      expect(writeChain.update).toHaveBeenCalledWith({
        preferences: { accepts_long_trips: false },
      });
      expect(result).toEqual({ accepts_long_trips: false });
    });

    it('handles a driver whose preferences column is empty', async () => {
      const readChain = createMockQueryChain({ data: { preferences: {} }, error: null });
      const writeChain = createMockQueryChain({ data: null, error: null });
      mockFrom.mockReturnValueOnce(readChain).mockReturnValueOnce(writeChain);

      const result = await driverService.updateMatchPreferences(UUID.DRIVER_1, {
        accepts_long_trips: false,
      });

      expect(result).toEqual({ accepts_long_trips: false });
    });

    it('throws when the read fails', async () => {
      const err = { message: 'DB error', code: '42P01' };
      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: null, error: err }));

      await expect(
        driverService.updateMatchPreferences(UUID.DRIVER_1, { max_distance_km: 2 }),
      ).rejects.toEqual(err);
    });

    it('throws when the write fails', async () => {
      const err = { message: 'DB error', code: '42P01' };
      mockFrom
        .mockReturnValueOnce(createMockQueryChain({ data: { preferences: {} }, error: null }))
        .mockReturnValueOnce(createMockQueryChain({ data: null, error: err }));

      await expect(
        driverService.updateMatchPreferences(UUID.DRIVER_1, { max_distance_km: 2 }),
      ).rejects.toEqual(err);
    });
  });

  // ==================== a server that cannot run the call (TG-96) ====================
  describe('updateRideStatus when the API is up without its database, or the gateway has no answer', () => {
    it.each([
      [{ data: null, error: { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.' }, status: 503 }],
      [{ data: null, error: { message: 'error code: 522' }, status: 522 }],
      [{ data: null, error: { message: '<html>502 Bad Gateway</html>' }, status: 502 }],
    ])('says SERVER_UNAVAILABLE, not a refusal, and does not try the plain function', async (answer) => {
      mockRpc.mockResolvedValueOnce(answer);
      await expect(driverService.updateRideStatus('r-1', 'in_progress')).rejects.toMatchObject({
        name: 'AppError', code: 'SERVER_UNAVAILABLE',
      });
      expect(mockRpc).toHaveBeenCalledTimes(1);
    });

    it('a refusal keeps its own code and message', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null, error: { code: 'P0001', message: 'Estás a 900 m', details: 'too_far_for_bypass' }, status: 400,
      });
      await expect(driverService.updateRideStatus('r-1', 'arrived_at_destination')).rejects.toMatchObject({
        code: 'TOO_FAR_FOR_BYPASS', message: 'Estás a 900 m',
      });
    });
  });

  // ==================== getTripById (TG-96) ====================
  describe('getTripById', () => {
    it('reads the ride in one request, in any status', async () => {
      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: { id: 'r-1', status: 'completed', version: 9 }, error: null }));
      await expect(driverService.getTripById('r-1')).resolves.toMatchObject({ id: 'r-1', status: 'completed', version: 9 });
      expect(mockFrom).toHaveBeenCalledTimes(1);
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('null when the driver cannot read it; a failed read throws', async () => {
      const err = { message: 'TypeError: Network request failed', code: '' };
      mockFrom
        .mockReturnValueOnce(createMockQueryChain({ data: null, error: null }))
        .mockReturnValueOnce(createMockQueryChain({ data: null, error: err }));
      await expect(driverService.getTripById('r-1')).resolves.toBeNull();
      await expect(driverService.getTripById('r-1')).rejects.toEqual(err);
    });
  });

  // ==================== finishRide (00697) ====================
  describe('finishRide', () => {
    it('calls driver_finish_ride_versioned and returns a completed ride', async () => {
      mockRpc.mockResolvedValueOnce({
        data: {
          status: 'completed', finished_via: 'driver_trail', final_fare_cup: 2142,
          payment_method: 'cash', cash_amount_cup: 2142, wallet_amount_cup: 0,
        },
        error: null,
      });
      const result = await driverService.finishRide('r-1', 'accepted');
      expect(mockRpc).toHaveBeenCalledWith('driver_finish_ride_versioned', {
        p_ride_id: 'r-1', p_expected_status: 'accepted', p_cash_fallback: false,
      });
      expect(result).toMatchObject({ status: 'completed', cash_amount_cup: 2142 });
    });

    it('returns awaiting_rider as a result, not an error', async () => {
      mockRpc.mockResolvedValueOnce({
        data: { status: 'awaiting_rider', requested_at: '2026-11-20T10:00:00Z' },
        error: null,
      });
      await expect(driverService.finishRide('r-1', 'accepted')).resolves.toMatchObject({
        status: 'awaiting_rider', requested_at: '2026-11-20T10:00:00Z',
      });
    });

    it('maps an error answer to a typed AppError', async () => {
      mockRpc.mockResolvedValueOnce({ data: { error: 'no_trail_proof', reason: 'no_pickup_point' }, error: null });
      await expect(driverService.finishRide('r-1', 'accepted')).rejects.toMatchObject({
        name: 'AppError', code: 'FINISH_NO_TRAIL_PROOF', details: { reason: 'no_pickup_point' },
      });
    });

    it('keeps the details of a too_soon answer for the retry countdown', async () => {
      mockRpc.mockResolvedValueOnce({ data: { error: 'too_soon', retry_after_s: 42 }, error: null });
      await expect(driverService.finishRide('r-1', 'in_progress')).rejects.toMatchObject({
        code: 'FINISH_TOO_SOON', details: { retry_after_s: 42 },
      });
    });

    it('sends p_cash_fallback when asked', async () => {
      mockRpc.mockResolvedValueOnce({ data: { status: 'completed', finished_via: 'driver_trail_cash_fallback' }, error: null });
      await driverService.finishRide('r-1', 'accepted', { cashFallback: true });
      expect(mockRpc).toHaveBeenCalledWith('driver_finish_ride_versioned', expect.objectContaining({ p_cash_fallback: true }));
    });

    it('falls back to driver_finish_ride and complete_ride_and_pay without 00731', async () => {
      const missing = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
      mockRpc
        .mockResolvedValueOnce(missing)
        .mockResolvedValueOnce({ data: { status: 'completed', finished_via: 'driver_trail' }, error: null })
        .mockResolvedValueOnce(missing)
        .mockResolvedValueOnce({ data: { final_fare_cup: 2600 }, error: null });

      await driverService.finishRide('r-1', 'accepted');
      await driverService.completeRide({ rideId: 'r-2', driverId: 'd-1', actualDistanceM: 1, actualDurationS: 1 });

      expect(mockRpc.mock.calls.map((c) => c[0])).toEqual([
        'driver_finish_ride_versioned', 'driver_finish_ride',
        'complete_ride_and_pay_versioned', 'complete_ride_and_pay',
      ]);
    });

    it('throws the PostgREST error as is', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } });
      const err = await driverService.finishRide('r-1', 'accepted').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toHaveProperty('code');
      expect((err as Error).message).toBe('Failed to fetch');
    });

    it('turns a deadlock (40P01) into FINISH_RETRY so the app can say "try again"', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: '40P01', message: 'deadlock detected' } });
      await expect(driverService.finishRide('r-1', 'accepted')).rejects.toMatchObject({
        name: 'AppError', code: 'FINISH_RETRY', statusCode: 409,
      });
    });
  });
});

// ==================== several vehicles (00745) ====================
describe('driverService: several vehicles (00745)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFrom.mockImplementation(() => createMockQueryChain());
  });

  describe('getVehicles', () => {
    it('reads the vehicles that are not deleted, the chosen one first', async () => {
      const rows = [{ id: 'v-1', is_active: true }, { id: 'v-2', is_active: false }];
      const chain = createMockQueryChain({ data: rows, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.getVehicles('d-1')).resolves.toEqual(rows);
      expect(mockFrom).toHaveBeenCalledWith('vehicles');
      expect(chain.eq).toHaveBeenCalledWith('driver_id', 'd-1');
      expect(chain.is).toHaveBeenCalledWith('removed_at', null);
      expect(chain.order).toHaveBeenNthCalledWith(1, 'is_active', { ascending: false });
      expect(chain.order).toHaveBeenNthCalledWith(2, 'created_at', { ascending: true });
    });

    it('before 00745 is applied (no removed_at), falls back to the chosen vehicle', async () => {
      const missing = createMockQueryChain({
        data: null,
        error: { code: '42703', message: 'column vehicles.removed_at does not exist' },
      });
      const chosen = createMockQueryChain();
      chosen.maybeSingle.mockResolvedValue({ data: { id: 'v-1', is_active: true }, error: null });
      mockFrom.mockReturnValueOnce(missing).mockReturnValueOnce(chosen);

      await expect(driverService.getVehicles('d-1')).resolves.toEqual([{ id: 'v-1', is_active: true }]);
      expect(chosen.eq).toHaveBeenCalledWith('is_active', true);
    });

    it('and to no vehicle when there is no chosen one either', async () => {
      const missing = createMockQueryChain({ data: null, error: { code: '42703', message: 'x' } });
      const chosen = createMockQueryChain();
      chosen.maybeSingle.mockResolvedValue({ data: null, error: null });
      mockFrom.mockReturnValueOnce(missing).mockReturnValueOnce(chosen);

      await expect(driverService.getVehicles('d-1')).resolves.toEqual([]);
    });

    it('throws any other error', async () => {
      const err = { code: '57014', message: 'canceling statement due to statement timeout' };
      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: null, error: err }));

      await expect(driverService.getVehicles('d-1')).rejects.toEqual(err);
    });
    it("adds the reviewer's note to a rejected vehicle, from vehicle_review_notes", async () => {
      const rows = [
        { id: 'v-1', is_active: true, review_status: 'approved' },
        { id: 'v-2', is_active: false, review_status: 'rejected' },
      ];
      const notes = createMockQueryChain({
        data: [{ vehicle_id: 'v-2', review_reason: 'La foto no deja ver la chapa' }],
        error: null,
      });
      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: rows, error: null })).mockReturnValueOnce(notes);

      await expect(driverService.getVehicles('d-1')).resolves.toEqual([
        rows[0],
        { ...rows[1], review_reason: 'La foto no deja ver la chapa' },
      ]);
      expect(mockFrom).toHaveBeenNthCalledWith(2, 'vehicle_review_notes');
      expect(notes.in).toHaveBeenCalledWith('vehicle_id', ['v-2']);
    });

    // 00856: a moto whose sport mark was rejected gets that reason, and its own review stays as it was.
    it('adds the sport reason to a moto whose sport mark was rejected', async () => {
      const rows = [{ id: 'v-3', is_active: true, review_status: 'approved', sport_status: 'rejected' }];
      const notes = createMockQueryChain({
        data: [{ vehicle_id: 'v-3', review_reason: null, sport_review_reason: 'Es una moto de 125' }],
        error: null,
      });
      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: rows, error: null })).mockReturnValueOnce(notes);

      await expect(driverService.getVehicles('d-1')).resolves.toEqual([{ ...rows[0], sport_reason: 'Es una moto de 125' }]);
      expect(notes.select).toHaveBeenCalledWith('vehicle_id, review_reason, sport_review_reason');
    });

    it('does not read notes when no vehicle is rejected', async () => {
      const rows = [{ id: 'v-1', is_active: true, review_status: 'approved' }];
      mockFrom.mockReturnValueOnce(createMockQueryChain({ data: rows, error: null }));

      await expect(driverService.getVehicles('d-1')).resolves.toEqual(rows);
      expect(mockFrom).toHaveBeenCalledTimes(1);
    });

    it('still lists the vehicles when the notes cannot be read', async () => {
      const rows = [{ id: 'v-2', is_active: false, review_status: 'rejected' }];
      mockFrom
        .mockReturnValueOnce(createMockQueryChain({ data: rows, error: null }))
        .mockReturnValueOnce(createMockQueryChain({ data: null, error: { code: 'PGRST205', message: 'x' } }));

      await expect(driverService.getVehicles('d-1')).resolves.toEqual(rows);
    });
  });

  describe('setCurrentVehicle', () => {
    it('calls set_current_vehicle and returns its result', async () => {
      const result = { vehicle_id: 'v-2', changed: true, expired_offers: 1 };
      mockRpc.mockResolvedValueOnce({ data: result, error: null });

      await expect(driverService.setCurrentVehicle('v-2')).resolves.toEqual(result);
      expect(mockRpc).toHaveBeenCalledWith('set_current_vehicle', { p_vehicle_id: 'v-2' });
    });

    it("surfaces the server's reason as an AppError", async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { code: 'P0001', message: 'Desconéctate para cambiar de vehículo.', details: 'driver_online' },
      });

      await expect(driverService.setCurrentVehicle('v-2')).rejects.toMatchObject({
        name: 'AppError',
        code: 'DRIVER_ONLINE',
        message: 'Desconéctate para cambiar de vehículo.',
      });
    });

    it('tells a Moto Deportiva pilot why he cannot work with an auto', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: 'P0001',
          message: 'Como piloto de Moto Deportiva solo puedes trabajar con una moto.',
          details: 'pilot_needs_moto',
        },
      });

      await expect(driverService.setCurrentVehicle('v-2')).rejects.toMatchObject({
        name: 'AppError',
        code: 'PILOT_NEEDS_MOTO',
        message: 'Como piloto de Moto Deportiva solo puedes trabajar con una moto.',
      });
    });

    it('says the choice is not there yet when the function is missing', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function public.set_current_vehicle(p_vehicle_id)' },
      });

      await expect(driverService.setCurrentVehicle('v-2')).rejects.toMatchObject({
        name: 'AppError',
        code: 'VEHICLES_UNAVAILABLE',
      });
    });
  });

  describe('removeVehicle', () => {
    it('calls remove_my_vehicle', async () => {
      const result = { vehicle_id: 'v-2', removed: true, was_chosen: false };
      mockRpc.mockResolvedValueOnce({ data: result, error: null });

      await expect(driverService.removeVehicle('v-2')).resolves.toEqual(result);
      expect(mockRpc).toHaveBeenCalledWith('remove_my_vehicle', { p_vehicle_id: 'v-2' });
    });

    it("surfaces the server's reason as an AppError", async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { code: 'P0001', message: 'Termina el viaje en curso para eliminar este vehículo.', details: 'driver_on_ride' },
      });

      await expect(driverService.removeVehicle('v-2')).rejects.toMatchObject({ code: 'DRIVER_ON_RIDE' });
    });
  });

  describe('has_plate before 00745 is applied', () => {
    const missingHasPlate = {
      code: 'PGRST204',
      message: "Could not find the 'has_plate' column of 'vehicles' in the schema cache",
    };

    it('registerVehicle retries without has_plate', async () => {
      const first = createMockQueryChain();
      first.single.mockResolvedValue({ data: null, error: missingHasPlate });
      const second = createMockQueryChain();
      second.single.mockResolvedValue({ data: { id: 'v-9' }, error: null });
      mockFrom.mockReturnValueOnce(first).mockReturnValueOnce(second);
      const input = { driver_id: 'd-1', type: 'moto', plate_number: 'M481516', has_plate: true };

      await expect(driverService.registerVehicle(input as any)).resolves.toEqual({ id: 'v-9' });
      expect(first.insert).toHaveBeenCalledWith(input);
      expect(second.insert).toHaveBeenCalledWith({ driver_id: 'd-1', type: 'moto', plate_number: 'M481516' });
    });

    it('updateVehicle retries without has_plate', async () => {
      const first = createMockQueryChain();
      first.single.mockResolvedValue({ data: null, error: missingHasPlate });
      const second = createMockQueryChain();
      second.single.mockResolvedValue({ data: { id: 'v-1' }, error: null });
      mockFrom.mockReturnValueOnce(first).mockReturnValueOnce(second);

      await driverService.updateVehicle('v-1', { make: 'Nueva', has_plate: true });
      expect(first.update).toHaveBeenCalledWith({ make: 'Nueva', has_plate: true });
      expect(second.update).toHaveBeenCalledWith({ make: 'Nueva' });
    });

    it('does not retry when another column is missing', async () => {
      const err = { code: 'PGRST204', message: "Could not find the 'color' column of 'vehicles' in the schema cache" };
      const first = createMockQueryChain();
      first.single.mockResolvedValue({ data: null, error: err });
      mockFrom.mockReturnValueOnce(first);

      await expect(driverService.registerVehicle({ driver_id: 'd-1', has_plate: true } as any)).rejects.toEqual(err);
      expect(mockFrom).toHaveBeenCalledTimes(1);
    });

    it("surfaces the 00745 guard's reasons (the limit)", async () => {
      const first = createMockQueryChain();
      first.single.mockResolvedValue({
        data: null,
        error: {
          code: 'P0001',
          message: 'Puedes tener hasta 3 vehículos. Elimina uno para agregar otro.',
          details: 'vehicle_limit',
        },
      });
      mockFrom.mockReturnValueOnce(first);

      await expect(driverService.registerVehicle({} as any)).rejects.toMatchObject({
        name: 'AppError',
        code: 'VEHICLE_LIMIT',
        message: 'Puedes tener hasta 3 vehículos. Elimina uno para agregar otro.',
      });
    });
  });

  // The app chooses the id of a new vehicle or document and keeps it in every
  // retry: an insert that landed and whose answer got lost is found, not repeated.
  describe('a retry with the id the app chose', () => {
    const lost = { message: 'TypeError: Network request failed', details: '', hint: '', code: '' };
    const failedInsert = (error: unknown) => {
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: null, error });
      return chain;
    };
    const readBack = (data: unknown) => {
      const chain = createMockQueryChain();
      chain.maybeSingle.mockResolvedValue({ data, error: null });
      return chain;
    };

    it.each([
      ['the answer got lost', lost],
      ['the id is taken', { code: '23505', message: 'duplicate key value violates unique constraint "vehicles_pkey"' }],
      ['it filled the limit itself', { code: 'P0001', message: 'Puedes tener hasta 3 vehículos.', details: 'vehicle_limit' }],
    ])('registerVehicle returns the vehicle already registered (%s)', async (_why, error) => {
      const insert = failedInsert(error);
      const read = readBack({ id: 'v-9', color: 'Rojo' });
      mockFrom.mockReturnValueOnce(insert).mockReturnValueOnce(read);

      await expect(driverService.registerVehicle({ id: 'v-9', driver_id: 'd-1' } as any)).resolves.toEqual({ id: 'v-9', color: 'Rojo' });
      expect(insert.insert).toHaveBeenCalledWith({ id: 'v-9', driver_id: 'd-1' });
      expect(read.eq).toHaveBeenCalledWith('id', 'v-9');
    });

    it('registerVehicle throws the original reason when it was not saved', async () => {
      mockFrom
        .mockReturnValueOnce(failedInsert({ code: 'P0001', message: 'Puedes tener hasta 3 vehículos.', details: 'vehicle_limit' }))
        .mockReturnValueOnce(readBack(null));
      await expect(driverService.registerVehicle({ id: 'v-9' } as any)).rejects.toMatchObject({ code: 'VEHICLE_LIMIT' });
    });

    it('uploadDocument names the object and the row with the id, so a retry has the same path', async () => {
      mockFunctionsInvoke.mockResolvedValue({ data: { ok: true }, error: null });
      const first = failedInsert(lost);
      const second = createMockQueryChain();
      second.single.mockResolvedValue({ data: { id: 'doc-9' }, error: null });
      mockFrom.mockReturnValueOnce(first).mockReturnValueOnce(readBack(null)).mockReturnValueOnce(second);
      const upload = () => driverService.uploadDocument('d-1', 'vehicle_photo', 'file:///p.jpg', 'vehicle_photo.jpg', 'image/jpeg', 'v-2', 'doc-9');

      await expect(upload()).rejects.toEqual(lost);
      await expect(upload()).resolves.toEqual({ id: 'doc-9' });
      const row = { id: 'doc-9', vehicle_id: 'v-2', storage_path: 'driver-docs/d-1/vehicle_photo/doc-9-vehicle_photo.jpg' };
      expect(first.insert).toHaveBeenCalledWith(expect.objectContaining(row));
      expect(second.insert).toHaveBeenCalledWith(expect.objectContaining(row));
    });

    it('uploadDocument returns the document already saved when storage-upload says it is registered', async () => {
      mockFunctionsInvoke.mockResolvedValueOnce({ data: { error: 'document_locked' }, error: null });
      mockFrom.mockReturnValueOnce(readBack({ id: 'doc-9' }));

      await expect(
        driverService.uploadDocument('d-1', 'vehicle_photo', 'file:///p.jpg', 'p.jpg', 'image/jpeg', 'v-2', 'doc-9'),
      ).resolves.toEqual({ id: 'doc-9' });
    });

    it('without an id nothing is read back', async () => {
      mockFrom.mockReturnValueOnce(failedInsert(lost));
      await expect(driverService.registerVehicle({ driver_id: 'd-1' } as any)).rejects.toEqual(lost);
      expect(mockFrom).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateVehicleCargo', () => {
    it("surfaces the server's reason when the vehicle was deleted meanwhile", async () => {
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({
        data: null,
        error: { code: 'P0001', message: 'Ese vehículo fue eliminado.', details: 'vehicle_removed' },
      });
      mockFrom.mockReturnValueOnce(chain);

      await expect(driverService.updateVehicleCargo('v-2', { accepts_cargo: true })).rejects.toMatchObject({
        name: 'AppError',
        code: 'VEHICLE_REMOVED',
        message: 'Ese vehículo fue eliminado.',
      });
    });
  });

  describe('uploadDocument with a vehicle', () => {
    const insertedRows = () => {
      // the row inserted into driver_documents on each attempt
      return (mockFrom.mock.results as { value: Record<string, ReturnType<typeof vi.fn>> }[])
        .map((r) => r.value.insert?.mock.calls[0]?.[0] as Record<string, unknown> | undefined)
        .filter(Boolean);
    };

    it('records the vehicle of the document', async () => {
      mockFunctionsInvoke.mockResolvedValueOnce({ data: { path: 'p' }, error: null });
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: { id: 'doc-1' }, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await driverService.uploadDocument('d-1', 'vehicle_photo', 'file:///p.jpg', 'p.jpg', 'image/jpeg', 'v-2');
      expect(chain.insert).toHaveBeenCalledWith(expect.objectContaining({ vehicle_id: 'v-2' }));
    });

    it('retries without vehicle_id before 00745 is applied', async () => {
      mockFunctionsInvoke.mockResolvedValueOnce({ data: { path: 'p' }, error: null });
      const first = createMockQueryChain();
      first.single.mockResolvedValue({
        data: null,
        error: { code: 'PGRST204', message: "Could not find the 'vehicle_id' column of 'driver_documents' in the schema cache" },
      });
      const second = createMockQueryChain();
      second.single.mockResolvedValue({ data: { id: 'doc-1' }, error: null });
      mockFrom.mockReturnValueOnce(first).mockReturnValueOnce(second);

      await expect(
        driverService.uploadDocument('d-1', 'vehicle_photo', 'file:///p.jpg', 'p.jpg', 'image/jpeg', 'v-2'),
      ).resolves.toEqual({ id: 'doc-1' });
      const rows = insertedRows();
      expect(rows[0]).toEqual(expect.objectContaining({ vehicle_id: 'v-2' }));
      expect(rows[1]).not.toHaveProperty('vehicle_id');
      // The file is uploaded once.
      expect(mockFunctionsInvoke).toHaveBeenCalledTimes(1);
    });

    it('sends no vehicle_id without a vehicle (the onboarding and installed apps)', async () => {
      mockFunctionsInvoke.mockResolvedValueOnce({ data: { path: 'p' }, error: null });
      const chain = createMockQueryChain();
      chain.single.mockResolvedValue({ data: { id: 'doc-1' }, error: null });
      mockFrom.mockReturnValueOnce(chain);

      await driverService.uploadDocument('d-1', 'national_id', 'file:///p.jpg', 'p.jpg');
      expect(chain.insert.mock.calls[0][0]).not.toHaveProperty('vehicle_id');
    });
  });

  describe('setOnlineStatus', () => {
    it("surfaces the server's reason when the plate is online in another account", async () => {
      const vehicleChain = createMockQueryChain({ data: { id: 'v-1' }, error: null });
      const chain = createMockQueryChain({
        data: null,
        error: {
          code: 'P0001',
          message: 'Ese vehículo ya está conectado en otra cuenta. Si es tuyo y no lo prestaste, escríbenos a soporte.',
          details: 'vehicle_in_use_elsewhere',
        },
      });
      mockFrom.mockReturnValueOnce(vehicleChain).mockReturnValueOnce(chain);

      await expect(driverService.setOnlineStatus('d-1', true)).rejects.toMatchObject({
        name: 'AppError',
        code: 'VEHICLE_IN_USE_ELSEWHERE',
      });
    });
  });
});

describe('driverService arrival answers (TG-160, R5)', () => {
  it('has no copy of the rider answer method: the rider answers through rideService only', () => {
    expect('riderConfirmDriverArrival' in driverService).toBe(false);
  });
});
