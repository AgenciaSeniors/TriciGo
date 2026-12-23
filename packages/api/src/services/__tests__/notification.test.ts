import { describe, it, expect, vi, beforeEach, assert } from 'vitest';

// Mock the Supabase client
const mockUpsert = vi.fn();
const mockEq = vi.fn();
const mockNot = vi.fn();
const mockSelect = vi.fn();
const mockDelete = vi.fn();
const mockFrom = vi.fn();
const mockChannel = vi.fn();
const mockOn = vi.fn();
const mockSubscribe = vi.fn();
const mockRpc = vi.fn();
const mockSupabase = {
  from: mockFrom,
  channel: mockChannel,
  rpc: mockRpc,
};

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Mock global fetch for Expo push API tests
const mockFetch = vi.fn();
global.fetch = mockFetch;

// Import after mock is set up
import { PUSH_DETAIL_MAX_LEN } from '@tricigo/utils';
import { notificationService } from '../notification.service';

describe('notificationService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('selects the push recipient without dropping broadcasts', async () => {
    const range = vi.fn().mockResolvedValue({ data: [], error: null });
    const select = vi.fn(() => ({ order: () => ({ range }) }));
    mockFrom.mockReturnValueOnce({ select });
    await notificationService.getNotificationHistory();
    expect(select).toHaveBeenCalledWith('*, recipient:users!notification_log_target_user_id_fkey(full_name, phone, email)');
  });

  describe('registerPushToken', () => {
    it('calls supabase upsert with correct parameters', async () => {
      const mockUpsertFn = vi.fn().mockResolvedValue({ error: null });

      mockFrom.mockReturnValueOnce({
        upsert: (...args: unknown[]) => ({ abortSignal: () => mockUpsertFn(...args) }),
      });

      await notificationService.registerPushToken('user-1', 'ExponentPushToken[abc123]', 'android');

      expect(mockFrom).toHaveBeenCalledWith('user_devices');
      expect(mockUpsertFn).toHaveBeenCalledWith(
        { user_id: 'user-1', push_token: 'ExponentPushToken[abc123]', platform: 'android' },
        { onConflict: 'user_id,push_token' },
      );
    });

    it('throws on supabase error', async () => {
      mockFrom.mockReturnValueOnce({
        upsert: () => ({ abortSignal: vi.fn().mockResolvedValue({ error: { message: 'DB error', code: '23505' } }) }),
      });

      await expect(
        notificationService.registerPushToken('user-1', 'token', 'ios'),
      ).rejects.toEqual({ message: 'DB error', code: '23505' });
    });
  });

  it('R2 concurrent logout removals share the known token when Expo is unavailable', async () => {
    const userId = 'logout-reentrant';
    const token = 'ExponentPushToken[reentrant]';
    const rows = new Set<string>();
    const upsert = vi.fn(async () => { rows.add(token); return { error: null }; });
    const remove = vi.fn(async () => { rows.delete(token); return { error: null }; });
    const resolveToken = vi.fn(async () => undefined);
    mockFrom.mockReturnValue({
      upsert: () => ({ abortSignal: upsert }),
      delete: () => ({ eq: () => ({ eq: () => ({ abortSignal: remove }) }) }),
    });
    try {
      await notificationService.registerPushToken(userId, token, 'android');
      expect(rows.has(token)).toBe(true);
      await Promise.all([
        notificationService.removeDevicePushTokenForLogout(userId, resolveToken),
        notificationService.removeDevicePushTokenForLogout(userId, resolveToken),
      ]);
      expect(rows.has(token)).toBe(false);
      expect(remove).toHaveBeenCalledOnce();
      expect(resolveToken).not.toHaveBeenCalled();
      expect(upsert).toHaveBeenCalledOnce();
    } finally {
      mockFrom.mockReset();
    }
  });

  it('aborts outstanding registration and logout deletion at the shared deadline', async () => {
    vi.useFakeTimers();
    const userId = 'logout-deadline';
    let registrationSignal: AbortSignal | undefined;
    let deletionSignal: AbortSignal | undefined;
    mockFrom.mockReturnValue({
      upsert: () => ({
        abortSignal: (signal: AbortSignal) => {
          registrationSignal = signal;
          return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ error: new Error('aborted') })));
        },
      }),
      delete: () => ({ eq: () => ({ eq: () => ({
        abortSignal: (signal: AbortSignal) => {
          deletionSignal = signal;
          return new Promise((resolve) => signal.addEventListener('abort', () => resolve({ error: new Error('aborted') })));
        },
      }) }) }),
    });
    try {
      const registration = notificationService.registerPushToken(userId, 'token', 'android').catch(() => {});
      await vi.advanceTimersByTimeAsync(0);
      const pending = notificationService.removeDevicePushTokenForLogout(userId, async () => 'token');
      await vi.advanceTimersByTimeAsync(2999);
      expect(registrationSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(registrationSignal?.aborted).toBe(true);
      await registration;

      // A later attempt with a known token reaches DELETE and aborts it too.
      notificationService.resumePushRegistration(userId);
      mockFrom.mockReturnValueOnce({ upsert: () => ({ abortSignal: async () => ({ error: null }) }) });
      await notificationService.registerPushToken(userId, 'token', 'android');
      const deleting = notificationService.removeDevicePushTokenForLogout(userId, async () => 'token');
      await vi.advanceTimersByTimeAsync(2999);
      expect(deletionSignal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await deleting;
      expect(deletionSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
      mockFrom.mockReset();
    }
  });

  describe('recordPushRegistration', () => {
    it('upserts the outcome keyed by user and app', async () => {
      const mockUpsertFn = vi.fn().mockResolvedValue({ error: null });
      mockFrom.mockReturnValueOnce({ upsert: mockUpsertFn });

      await notificationService.recordPushRegistration({
        userId: 'user-1',
        app: 'driver',
        outcome: 'blocked',
        platform: 'android',
      });

      expect(mockFrom).toHaveBeenCalledWith('push_registration_status');
      expect(mockUpsertFn).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'user-1',
          app: 'driver',
          outcome: 'blocked',
          platform: 'android',
          detail: null,
        }),
        { onConflict: 'user_id,app' },
      );
    });

    it('never throws when the table is missing (migration not applied yet)', async () => {
      mockFrom.mockReturnValueOnce({
        upsert: vi.fn().mockResolvedValue({
          error: { code: 'PGRST205', message: "Could not find the table 'public.push_registration_status'" },
        }),
      });

      await expect(
        notificationService.recordPushRegistration({
          userId: 'user-1',
          app: 'client',
          outcome: 'registered',
          platform: 'ios',
        }),
      ).resolves.toBeUndefined();
    });

    it('never throws when the client itself blows up', async () => {
      // This runs INSIDE registerPushTokenForUser's try block. If it threw, a
      // successful registration would be reported as 'error' — the telemetry
      // would corrupt the very number it exists to measure.
      mockFrom.mockImplementationOnce(() => {
        throw new Error('network down');
      });

      await expect(
        notificationService.recordPushRegistration({
          userId: 'user-1',
          app: 'driver',
          outcome: 'registered',
          platform: 'android',
        }),
      ).resolves.toBeUndefined();
    });

    it('truncates detail at the DB limit so a stack trace cannot bloat the row', async () => {
      const mockUpsertFn = vi.fn().mockResolvedValue({ error: null });
      mockFrom.mockReturnValueOnce({ upsert: mockUpsertFn });

      await notificationService.recordPushRegistration({
        userId: 'user-1',
        app: 'driver',
        outcome: 'error',
        platform: 'android',
        detail: 'x'.repeat(PUSH_DETAIL_MAX_LEN + 500),
      });

      const detail = mockUpsertFn.mock.calls[0]![0].detail as string;
      expect(detail).toHaveLength(PUSH_DETAIL_MAX_LEN);
    });

    it('keeps a full Google Cloud 403 page intact', async () => {
      // The regression this cap exists for: at 300 the first `error` row ever
      // recorded was cut mid-sentence and the diagnosis had to be rebuilt from
      // the Expo source. A whole denial page must now survive.
      const body =
        '[ERR_NOTIFICATIONS_SERVER_ERROR] Error encountered while fetching Expo token, ' +
        'expected an OK response, received: 403 (body: "' +
        '<html><head><title>403 Forbidden</title></head>'.repeat(10) +
        '")';
      const mockUpsertFn = vi.fn().mockResolvedValue({ error: null });
      mockFrom.mockReturnValueOnce({ upsert: mockUpsertFn });

      await notificationService.recordPushRegistration({
        userId: 'user-1',
        app: 'driver',
        outcome: 'error',
        platform: 'android',
        detail: body,
      });

      const detail = mockUpsertFn.mock.calls[0]![0].detail as string;
      expect(detail).toBe(body);
      expect(detail).toContain('403 Forbidden');
      expect(detail).toContain('ERR_NOTIFICATIONS_SERVER_ERROR');
    });
  });

  describe('removePushToken', () => {
    it('calls supabase delete with correct eq chain', async () => {
      const mockSecondEq = vi.fn().mockResolvedValue({ error: null });
      const mockFirstEq = vi.fn(() => ({ eq: (...args: unknown[]) => ({ abortSignal: () => mockSecondEq(...args) }) }));
      const mockDeleteFn = vi.fn(() => ({ eq: mockFirstEq }));

      mockFrom.mockReturnValueOnce({
        delete: mockDeleteFn,
      });

      await notificationService.removePushToken('user-1', 'ExponentPushToken[abc123]');

      expect(mockFrom).toHaveBeenCalledWith('user_devices');
      expect(mockDeleteFn).toHaveBeenCalled();
      expect(mockFirstEq).toHaveBeenCalledWith('user_id', 'user-1');
      expect(mockSecondEq).toHaveBeenCalledWith('push_token', 'ExponentPushToken[abc123]');
    });

    it('throws on supabase error', async () => {
      const mockSecondEq = vi.fn().mockResolvedValue({
        error: { message: 'Delete failed', code: '42P01' },
      });
      const mockFirstEq = vi.fn(() => ({ eq: (...args: unknown[]) => ({ abortSignal: () => mockSecondEq(...args) }) }));
      const mockDeleteFn = vi.fn(() => ({ eq: mockFirstEq }));

      mockFrom.mockReturnValueOnce({
        delete: mockDeleteFn,
      });

      await expect(
        notificationService.removePushToken('user-1', 'token'),
      ).rejects.toEqual({ message: 'Delete failed', code: '42P01' });
    });
  });

  describe('getDeviceTokens', () => {
    it('returns array of push tokens for user', async () => {
      const mockNotFn = vi.fn().mockResolvedValue({
        data: [
          { push_token: 'ExponentPushToken[aaa]' },
          { push_token: 'ExponentPushToken[bbb]' },
        ],
        error: null,
      });
      const mockEqFn = vi.fn(() => ({ not: mockNotFn }));
      const mockSelectFn = vi.fn(() => ({ eq: mockEqFn }));

      mockFrom.mockReturnValueOnce({
        select: mockSelectFn,
      });

      const tokens = await notificationService.getDeviceTokens('user-1');

      expect(mockFrom).toHaveBeenCalledWith('user_devices');
      expect(mockSelectFn).toHaveBeenCalledWith('push_token');
      expect(mockEqFn).toHaveBeenCalledWith('user_id', 'user-1');
      expect(mockNotFn).toHaveBeenCalledWith('push_token', 'is', null);
      expect(tokens).toEqual(['ExponentPushToken[aaa]', 'ExponentPushToken[bbb]']);
    });

    it('returns empty array when user has no devices', async () => {
      const mockNotFn = vi.fn().mockResolvedValue({
        data: [],
        error: null,
      });
      const mockEqFn = vi.fn(() => ({ not: mockNotFn }));
      const mockSelectFn = vi.fn(() => ({ eq: mockEqFn }));

      mockFrom.mockReturnValueOnce({
        select: mockSelectFn,
      });

      const tokens = await notificationService.getDeviceTokens('user-no-devices');

      expect(tokens).toEqual([]);
    });

    it('returns empty array when data is null', async () => {
      const mockNotFn = vi.fn().mockResolvedValue({
        data: null,
        error: null,
      });
      const mockEqFn = vi.fn(() => ({ not: mockNotFn }));
      const mockSelectFn = vi.fn(() => ({ eq: mockEqFn }));

      mockFrom.mockReturnValueOnce({
        select: mockSelectFn,
      });

      const tokens = await notificationService.getDeviceTokens('user-null');

      expect(tokens).toEqual([]);
    });
  });

  describe('sendPushNotification', () => {
    it('sends one request per token with the correct shape', async () => {
      // One request per token avoids Expo's PUSH_TOO_MANY_EXPERIENCE_IDS 400
      // when a user has tokens from multiple Expo projects.
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'ok', id: 'ticket-1' } }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'ok', id: 'ticket-2' } }) });

      const result = await notificationService.sendPushNotification(
        ['ExponentPushToken[aaa]', 'ExponentPushToken[bbb]'],
        'Viaje aceptado',
        'Tu conductor esta en camino',
        { rideId: 'ride-123' },
      );

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://exp.host/--/api/v2/push/send',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      const body0 = JSON.parse(mockFetch.mock.calls[0]![1]!.body);
      const body1 = JSON.parse(mockFetch.mock.calls[1]![1]!.body);
      expect(body0).toEqual({
        to: 'ExponentPushToken[aaa]',
        title: 'Viaje aceptado',
        body: 'Tu conductor esta en camino',
        sound: 'default',
        data: { rideId: 'ride-123' },
      });
      expect(body1.to).toBe('ExponentPushToken[bbb]');

      expect(result.successCount).toBe(2);
      expect(result.errorCount).toBe(0);
    });

    it('returns zero counts for empty tokens array', async () => {
      const result = await notificationService.sendPushNotification(
        [],
        'Title',
        'Body',
      );

      expect(result).toEqual({ successCount: 0, errorCount: 0 });
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('handles network error gracefully', async () => {
      mockFetch
        .mockRejectedValueOnce(new Error('Network error'))
        .mockRejectedValueOnce(new Error('Network error'));

      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const result = await notificationService.sendPushNotification(
        ['ExponentPushToken[aaa]', 'ExponentPushToken[bbb]'],
        'Title',
        'Body',
      );

      expect(result).toEqual({ successCount: 0, errorCount: 2 });
      expect(consoleSpy).toHaveBeenCalled();

      consoleSpy.mockRestore();
    });

    it('handles non-ok HTTP response', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => '{"errors":[{"code":"PUSH_TOO_MANY_EXPERIENCE_IDS"}]}',
      });

      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const result = await notificationService.sendPushNotification(
        ['ExponentPushToken[aaa]'],
        'Title',
        'Body',
      );

      expect(result).toEqual({ successCount: 0, errorCount: 1 });
      expect(consoleSpy).toHaveBeenCalledWith(
        expect.stringContaining('Expo push API returned status 400'),
      );

      consoleSpy.mockRestore();
    });

    it('counts mixed success and error tickets across per-token requests', async () => {
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'ok', id: 'ticket-1' } }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'error', message: 'DeviceNotRegistered' } }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'ok', id: 'ticket-3' } }) });

      const consoleSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const result = await notificationService.sendPushNotification(
        ['token-a', 'token-b', 'token-c'],
        'Title',
        'Body',
      );

      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(result.successCount).toBe(2);
      expect(result.errorCount).toBe(1);

      consoleSpy.mockRestore();
    });

    it('omits data field from message when not provided', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: { status: 'ok', id: 'ticket-1' } }),
      });

      await notificationService.sendPushNotification(
        ['ExponentPushToken[aaa]'],
        'Title',
        'Body',
      );

      const fetchBody = JSON.parse(mockFetch.mock.calls[0]![1]!.body);
      expect(fetchBody).not.toHaveProperty('data');
      expect(fetchBody).toEqual({
        to: 'ExponentPushToken[aaa]',
        title: 'Title',
        body: 'Body',
        sound: 'default',
      });
    });
  });

  describe('notifyUser', () => {
    it('orchestrates getDeviceTokens and sendPushNotification', async () => {
      // Mock getDeviceTokens via supabase
      const mockNotFn = vi.fn().mockResolvedValue({
        data: [
          { push_token: 'ExponentPushToken[aaa]' },
          { push_token: 'ExponentPushToken[bbb]' },
        ],
        error: null,
      });
      const mockEqFn = vi.fn(() => ({ not: mockNotFn }));
      const mockSelectFn = vi.fn(() => ({ eq: mockEqFn }));

      mockFrom.mockReturnValueOnce({
        select: mockSelectFn,
      });

      // Mock fetch for sendPushNotification (one request per token)
      mockFetch
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'ok', id: 'ticket-1' } }) })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'ok', id: 'ticket-2' } }) });

      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

      await notificationService.notifyUser(
        'user-1',
        'Viaje completado',
        'Gracias por usar TriciGo',
        { rideId: 'ride-456' },
      );

      // Verify getDeviceTokens was called via supabase
      expect(mockFrom).toHaveBeenCalledWith('user_devices');
      expect(mockSelectFn).toHaveBeenCalledWith('push_token');
      expect(mockEqFn).toHaveBeenCalledWith('user_id', 'user-1');

      // Verify sendPushNotification fired one request per token
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch).toHaveBeenCalledWith(
        'https://exp.host/--/api/v2/push/send',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      // Verify each per-token body carries the correct token + message
      const body0 = JSON.parse(mockFetch.mock.calls[0]![1]!.body);
      const body1 = JSON.parse(mockFetch.mock.calls[1]![1]!.body);
      expect(body0.to).toBe('ExponentPushToken[aaa]');
      expect(body1.to).toBe('ExponentPushToken[bbb]');
      expect(body0.title).toBe('Viaje completado');
      expect(body0.body).toBe('Gracias por usar TriciGo');
      expect(body0.data).toEqual({ rideId: 'ride-456' });

      consoleSpy.mockRestore();
    });

    it('returns silently without calling push API when user has no tokens', async () => {
      // Mock getDeviceTokens returning empty array
      const mockNotFn = vi.fn().mockResolvedValue({
        data: [],
        error: null,
      });
      const mockEqFn = vi.fn(() => ({ not: mockNotFn }));
      const mockSelectFn = vi.fn(() => ({ eq: mockEqFn }));

      mockFrom.mockReturnValueOnce({
        select: mockSelectFn,
      });

      await notificationService.notifyUser(
        'user-no-devices',
        'Title',
        'Body',
      );

      // getDeviceTokens was called
      expect(mockFrom).toHaveBeenCalledWith('user_devices');

      // fetch should NOT have been called since there are no tokens
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  describe('updateSmsPreference', () => {
    it('updates sms_notifications_enabled for user', async () => {
      const mockUpdateEq = vi.fn().mockResolvedValue({ error: null });
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockUpdateEq });

      mockFrom.mockReturnValue({ update: mockUpdate });

      await notificationService.updateSmsPreference('user-1', true);
      expect(mockFrom).toHaveBeenCalledWith('users');
      expect(mockUpdate).toHaveBeenCalledWith({ sms_notifications_enabled: true });
      expect(mockUpdateEq).toHaveBeenCalledWith('id', 'user-1');
    });

    it('throws when update fails', async () => {
      const mockUpdateEq = vi.fn().mockResolvedValue({ error: { message: 'RLS denied' } });
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockUpdateEq });

      mockFrom.mockReturnValue({ update: mockUpdate });

      await expect(notificationService.updateSmsPreference('user-1', true)).rejects.toBeDefined();
    });
  });

  describe('getSmsPreference', () => {
    it('returns true when sms is enabled', async () => {
      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { sms_notifications_enabled: true },
              error: null,
            }),
          }),
        }),
      });

      const result = await notificationService.getSmsPreference('user-1');
      expect(result).toBe(true);
    });

    it('returns false when sms is disabled', async () => {
      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { sms_notifications_enabled: false },
              error: null,
            }),
          }),
        }),
      });

      const result = await notificationService.getSmsPreference('user-1');
      expect(result).toBe(false);
    });

    it('returns false when user not found', async () => {
      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: null,
              error: null,
            }),
          }),
        }),
      });

      const result = await notificationService.getSmsPreference('user-404');
      expect(result).toBe(false);
    });

    it('a failed read is not "off"', async () => {
      const failure = { code: 'XX000', message: 'connection failed' };
      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({ maybeSingle: vi.fn().mockResolvedValue({ data: null, error: failure }) }),
        }),
      });

      await expect(notificationService.getSmsPreference('user-1')).rejects.toBe(failure);
    });
  });

  describe('getPreferences', () => {
    it('returns the row, and a failed read is not "everything on"', async () => {
      const row = { user_id: 'user-1', ride_updates: false };
      mockRpc.mockResolvedValueOnce({ data: row, error: null });
      expect(await notificationService.getPreferences('user-1')).toBe(row);

      const failure = { code: 'XX000', message: 'connection failed' };
      mockRpc.mockResolvedValueOnce({ data: null, error: failure });
      await expect(notificationService.getPreferences('user-1')).rejects.toBe(failure);
    });
  });

  // ============================================================
  // In-App Notification Inbox
  // ============================================================

  describe('getInboxNotifications', () => {
    it('returns paginated notifications ordered by created_at desc', async () => {
      const mockNotifs = [
        { id: 'n-1', user_id: 'user-1', type: 'ride_completed', title: 'Viaje completado', body: 'Gracias', data: null, read: false, created_at: '2026-03-13T10:00:00Z' },
        { id: 'n-2', user_id: 'user-1', type: 'promo', title: 'Oferta', body: '50% off', data: null, read: true, created_at: '2026-03-12T10:00:00Z' },
      ];

      const mockRange = vi.fn().mockResolvedValue({ data: mockNotifs, error: null });
      const mockOrder: ReturnType<typeof vi.fn> = vi.fn(() => ({ order: mockOrder, range: mockRange }));
      const mockEqUser = vi.fn().mockReturnValue({ order: mockOrder });
      const mockSelectFn = vi.fn().mockReturnValue({ eq: mockEqUser });

      mockFrom.mockReturnValueOnce({ select: mockSelectFn });

      const result = await notificationService.getInboxNotifications('user-1');

      expect(mockFrom).toHaveBeenCalledWith('notifications');
      expect(mockSelectFn).toHaveBeenCalledWith('*');
      expect(mockEqUser).toHaveBeenCalledWith('user_id', 'user-1');
      // One order for the two of the same instant too, or a page could skip one.
      expect(mockOrder.mock.calls).toEqual([['created_at', { ascending: false }], ['id', { ascending: false }]]);
      expect(result).toHaveLength(2);
      const [firstNotif] = result;
      assert(firstNotif);
      expect(firstNotif.id).toBe('n-1');
    });

    it('filters by unread when unreadOnly is true', async () => {
      const mockRange = vi.fn().mockResolvedValue({ data: [], error: null });
      const mockOrder: ReturnType<typeof vi.fn> = vi.fn(() => ({ order: mockOrder, range: mockRange }));
      const mockEqRead = vi.fn().mockReturnValue({ order: mockOrder });
      const mockEqUser = vi.fn().mockReturnValue({ eq: mockEqRead });
      const mockSelectFn = vi.fn().mockReturnValue({ eq: mockEqUser });

      mockFrom.mockReturnValueOnce({ select: mockSelectFn });

      await notificationService.getInboxNotifications('user-1', { unreadOnly: true });

      expect(mockEqRead).toHaveBeenCalledWith('read', false);
    });

    it('returns empty array when no notifications', async () => {
      const mockRange = vi.fn().mockResolvedValue({ data: [], error: null });
      const mockOrder: ReturnType<typeof vi.fn> = vi.fn(() => ({ order: mockOrder, range: mockRange }));
      const mockEqUser = vi.fn().mockReturnValue({ order: mockOrder });
      const mockSelectFn = vi.fn().mockReturnValue({ eq: mockEqUser });

      mockFrom.mockReturnValueOnce({ select: mockSelectFn });

      const result = await notificationService.getInboxNotifications('user-1');
      expect(result).toEqual([]);
    });

    it('continues after the last one that was read, not from a position', async () => {
      const mockRange = vi.fn().mockResolvedValue({ data: [], error: null });
      const chain = { or: vi.fn(() => chain), order: vi.fn(() => chain), range: mockRange };
      mockFrom.mockReturnValueOnce({ select: () => ({ eq: () => chain }) });

      await notificationService.getInboxNotifications('user-1', { limit: 21, before: { id: 'n-2', created_at: '2026-03-12T10:00:00.123456+00:00' } });

      expect(chain.or.mock.calls).toEqual([[
        'created_at.lt."2026-03-12T10:00:00.123456+00:00",and(created_at.eq."2026-03-12T10:00:00.123456+00:00",id.lt."n-2")',
      ]]);
      expect(mockRange).toHaveBeenCalledWith(0, 20);
    });
  });

  describe('getUnreadCount', () => {
    it('returns count of unread notifications', async () => {
      const mockEqRead = vi.fn().mockResolvedValue({ count: 5, error: null });
      const mockEqUser = vi.fn().mockReturnValue({ eq: mockEqRead });
      const mockSelectFn = vi.fn().mockReturnValue({ eq: mockEqUser });

      mockFrom.mockReturnValueOnce({ select: mockSelectFn });

      const count = await notificationService.getUnreadCount('user-1');

      expect(mockFrom).toHaveBeenCalledWith('notifications');
      expect(mockSelectFn).toHaveBeenCalledWith('*', { count: 'exact', head: true });
      expect(mockEqUser).toHaveBeenCalledWith('user_id', 'user-1');
      expect(mockEqRead).toHaveBeenCalledWith('read', false);
      expect(count).toBe(5);
    });

    it('returns 0 when no unread notifications', async () => {
      const mockEqRead = vi.fn().mockResolvedValue({ count: 0, error: null });
      const mockEqUser = vi.fn().mockReturnValue({ eq: mockEqRead });
      const mockSelectFn = vi.fn().mockReturnValue({ eq: mockEqUser });

      mockFrom.mockReturnValueOnce({ select: mockSelectFn });

      const count = await notificationService.getUnreadCount('user-1');
      expect(count).toBe(0);
    });
  });

  describe('getUnreadSnapshot', () => {
    function unreadQuery(result: { data: unknown; count: number | null; error: unknown }) {
      const limit = vi.fn().mockResolvedValue(result);
      const order = vi.fn().mockReturnValue({ limit });
      const eqRead = vi.fn().mockReturnValue({ order });
      const eqUser = vi.fn().mockReturnValue({ eq: eqRead });
      const select = vi.fn().mockReturnValue({ eq: eqUser });
      mockFrom.mockReturnValueOnce({ select });
      return { select, eqUser, eqRead, order, limit };
    }

    it('brings the total and the ids of the newest unread notifications in one request', async () => {
      const query = unreadQuery({
        data: [{ id: 'n3', created_at: '2026-12-13T12:05:00+00:00' }, { id: 'n2', created_at: '2026-12-13T12:00:00+00:00' }],
        count: 7,
        error: null,
      });

      const snapshot = await notificationService.getUnreadSnapshot('user-1');

      expect(mockFrom).toHaveBeenCalledWith('notifications');
      expect(query.select).toHaveBeenCalledWith('id,created_at', { count: 'exact' });
      expect(query.eqUser).toHaveBeenCalledWith('user_id', 'user-1');
      expect(query.eqRead).toHaveBeenCalledWith('read', false);
      expect(query.order).toHaveBeenCalledWith('created_at', { ascending: false });
      expect(query.limit).toHaveBeenCalledWith(50);
      // More unread than ids: the ones up to the oldest id brought are in the total (review v6, R1).
      expect(snapshot).toEqual({ count: 7, ids: ['n3', 'n2'], countedBefore: '2026-12-13T12:00:00+00:00' });
    });

    it('has no time edge when the ids are all the unread ones', async () => {
      unreadQuery({ data: [{ id: 'n2', created_at: '2026-12-13T12:00:00+00:00' }], count: 1, error: null });
      expect(await notificationService.getUnreadSnapshot('user-1'))
        .toEqual({ count: 1, ids: ['n2'], countedBefore: null });
    });

    it('reads no rows and no count as nothing unread', async () => {
      unreadQuery({ data: null, count: null, error: null });
      expect(await notificationService.getUnreadSnapshot('user-1')).toEqual({ count: 0, ids: [], countedBefore: null });
    });

    it('throws the error', async () => {
      unreadQuery({ data: null, count: null, error: { message: 'Count unavailable' } });
      await expect(notificationService.getUnreadSnapshot('user-1')).rejects.toEqual({ message: 'Count unavailable' });
    });
  });

  describe('markAsRead', () => {
    it('updates notification to read=true', async () => {
      const mockUpdateEq = vi.fn().mockResolvedValue({ error: null });
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockUpdateEq });

      mockFrom.mockReturnValueOnce({ update: mockUpdate });

      await notificationService.markAsRead('n-123');

      expect(mockFrom).toHaveBeenCalledWith('notifications');
      expect(mockUpdate).toHaveBeenCalledWith({ read: true });
      expect(mockUpdateEq).toHaveBeenCalledWith('id', 'n-123');
    });

    it('throws on error', async () => {
      const mockUpdateEq = vi.fn().mockResolvedValue({ error: { message: 'Not found' } });
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockUpdateEq });

      mockFrom.mockReturnValueOnce({ update: mockUpdate });

      await expect(notificationService.markAsRead('n-bad')).rejects.toBeDefined();
    });
  });

  describe('markAllAsRead', () => {
    it('marks all unread notifications as read for user', async () => {
      const mockEqRead = vi.fn().mockResolvedValue({ error: null });
      const mockEqUser = vi.fn().mockReturnValue({ eq: mockEqRead });
      const mockUpdate = vi.fn().mockReturnValue({ eq: mockEqUser });

      mockFrom.mockReturnValueOnce({ update: mockUpdate });

      await notificationService.markAllAsRead('user-1');

      expect(mockFrom).toHaveBeenCalledWith('notifications');
      expect(mockUpdate).toHaveBeenCalledWith({ read: true });
      expect(mockEqUser).toHaveBeenCalledWith('user_id', 'user-1');
      expect(mockEqRead).toHaveBeenCalledWith('read', false);
    });
  });

  describe('createInboxNotification', () => {
    it('inserts notification with data', async () => {
      const notif = { id: 'n-new', user_id: 'user-1', type: 'ride_completed', title: 'Done', body: 'Trip done', data: { ride_id: 'r-1' }, read: false, created_at: '2026-03-13T10:00:00Z' };
      const mockSingle = vi.fn().mockResolvedValue({ data: notif, error: null });
      const mockSelectFn = vi.fn().mockReturnValue({ single: mockSingle });
      const mockInsert = vi.fn().mockReturnValue({ select: mockSelectFn });

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      const result = await notificationService.createInboxNotification(
        'user-1', 'ride_completed', 'Done', 'Trip done', { ride_id: 'r-1' },
      );

      expect(mockFrom).toHaveBeenCalledWith('notifications');
      expect(mockInsert).toHaveBeenCalledWith({
        user_id: 'user-1',
        type: 'ride_completed',
        title: 'Done',
        body: 'Trip done',
        data: { ride_id: 'r-1' },
      });
      expect(result.id).toBe('n-new');
    });

    it('inserts notification without data', async () => {
      const notif = { id: 'n-new2', user_id: 'user-1', type: 'system', title: 'Hi', body: 'Welcome', data: null, read: false, created_at: '2026-03-13T10:00:00Z' };
      const mockSingle = vi.fn().mockResolvedValue({ data: notif, error: null });
      const mockSelectFn = vi.fn().mockReturnValue({ single: mockSingle });
      const mockInsert = vi.fn().mockReturnValue({ select: mockSelectFn });

      mockFrom.mockReturnValueOnce({ insert: mockInsert });

      const result = await notificationService.createInboxNotification(
        'user-1', 'system', 'Hi', 'Welcome',
      );

      expect(mockInsert).toHaveBeenCalledWith({
        user_id: 'user-1',
        type: 'system',
        title: 'Hi',
        body: 'Welcome',
        data: null,
      });
      expect(result.data).toBeNull();
    });
  });

  describe('subscribeToNotifications', () => {
    it('sets up realtime subscription for user inbox', () => {
      const mockSubscribeFn = vi.fn().mockReturnValue({ unsubscribe: vi.fn() });
      const mockOnFn = vi.fn().mockReturnValue({ subscribe: mockSubscribeFn });
      mockChannel.mockReturnValue({ on: mockOnFn });

      const callback = vi.fn();
      notificationService.subscribeToNotifications('user-1', callback);

      expect(mockChannel).toHaveBeenCalledWith('inbox:user-1');
      expect(mockOnFn).toHaveBeenCalledWith(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: 'user_id=eq.user-1',
        },
        expect.any(Function),
      );
      expect(mockSubscribeFn).toHaveBeenCalled();
    });
  });
});

describe('admin saved inbox reads', () => {
  const start = '2026-12-15T04:00:00.000Z';
  const end = '2026-12-16T04:00:00.000Z';
  interface FixtureRow { id: string; user_id: string; type: string; created_at: string; read: boolean }
  let fixture: FixtureRow[];
  let unavailableCount: boolean;
  let shortTypes: boolean;
  let failTypes: boolean;
  let queries: { table: string; projection: string; order: string[]; from: number; to: number; predicates: [string, string, unknown][] }[];
  beforeEach(() => {
    fixture = [
      { id: 'before', user_id: 'recipient', type: 'excluded', created_at: '2026-12-15T03:59:59.999Z', read: false },
      ...Array.from({ length: 1001 }, (_, i) => ({ id: `n-${String(i).padStart(4, '0')}`, user_id: 'recipient', type: i === 1000 ? 'second-page' : 'system', created_at: start, read: i % 2 === 0 })),
      { id: 'end', user_id: 'recipient', type: 'excluded', created_at: end, read: true },
    ];
    unavailableCount = false; shortTypes = false; failTypes = false; queries = [];
    mockFrom.mockImplementation((table: string) => {
      const query = { table, projection: '', order: [] as string[], from: 0, to: Infinity, predicates: [] as [string, string, unknown][] };
      queries.push(query);
      const builder = {
        select: (projection: string) => { query.projection = projection; return builder; },
        order: (column: string) => { query.order.push(column); return builder; },
        range: (from: number, to: number) => { query.from = from; query.to = to; return builder; },
        eq: (key: string, value: unknown) => { query.predicates.push(['eq', key, value]); return builder; },
        gte: (key: string, value: unknown) => { query.predicates.push(['gte', key, value]); return builder; },
        lt: (key: string, value: unknown) => { query.predicates.push(['lt', key, value]); return builder; },
        in: () => builder,
        abortSignal: () => builder,
        then: (resolve: (value: unknown) => unknown) => {
          if (table === 'users') return Promise.resolve(resolve({ data: [{ id: 'recipient', full_name: 'Fixture User' }], error: null }));
          let matches = fixture.filter(row => query.predicates.every(([op, key, value]) => {
            const actual = row[key as keyof FixtureRow];
            return op === 'eq' ? actual === value : op === 'gte' ? String(actual) >= String(value) : String(actual) < String(value);
          }));
          const count = matches.length;
          matches = matches.slice(query.from, query.to + 1);
          if (shortTypes && query.projection.includes('type') && query.to > 100) matches = matches.slice(0, 10);
          return Promise.resolve(resolve({ data: matches, count: unavailableCount ? null : count, error: failTypes && query.projection.includes('type') ? new Error('projection failed') : null }));
        },
      };
      return builder;
    });
  });

  it('projects a stable inbox page with a batched public recipient lookup', async () => {
    const result = await notificationService.getInboxPage({ page: 1, pageSize: 20 });
    expect(result.rows).toHaveLength(20);
    expect(result.rows[0]?.recipient?.full_name).toBe('Fixture User');
    expect(queries[0]).toMatchObject({ table: 'notifications', projection: 'id,user_id,type,title,body,read,created_at', from: 20, to: 40, order: ['created_at', 'id'] });
    expect(queries.filter(q => q.table === 'users')).toHaveLength(1);
    expect(queries[1]?.projection).toBe('id,full_name,phone,email');
  });

  it('pages every type through the exact total with the same exclusive day bounds', async () => {
    const result = await notificationService.getInboxStats({ start, end });
    expect(result.totalToday).toBe(1001);
    expect(result.byType).toEqual({ system: 1000, 'second-page': 1 });
    expect(result.totalUnread).toBe(501);
    const types = queries.filter(q => q.projection === 'id,type,created_at');
    expect(types.map(q => [q.from, q.to])).toEqual([[0, 999], [1000, 1000]]);
    for (const query of types) {
      expect(query.predicates).toContainEqual(['gte', 'created_at', start]);
      expect(query.predicates).toContainEqual(['lt', 'created_at', end]);
      expect(query.order).toEqual(['created_at', 'id']);
    }
  });

  it('rejects missing counts rather than calling them zero', async () => {
    unavailableCount = true;
    await expect(notificationService.getInboxStats({ start, end })).rejects.toThrow('count');
  });

  it('rejects a partial types page rather than reporting a partial distribution', async () => {
    shortTypes = true;
    await expect(notificationService.getInboxStats({ start, end })).rejects.toThrow('Incomplete');
  });

  it('rejects a failed types page', async () => {
    failTypes = true;
    await expect(notificationService.getInboxStats({ start, end })).rejects.toThrow('projection failed');
  });
});
