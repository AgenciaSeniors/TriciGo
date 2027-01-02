import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';

// Mock the Supabase client
const mockAuth = {
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChange: vi.fn(),
  signInWithOAuth: vi.fn(),
  signInWithIdToken: vi.fn(),
  updateUser: vi.fn(),
  setSession: vi.fn(),
  signInWithPassword: vi.fn(),
  // What endSessionOf uses of supabase-js; endSessionOf.test.ts runs it with the real one.
  _removeSession: vi.fn(),
  _acquireLock: (_timeout: number, run: () => Promise<unknown>) => run(),
  headers: {},
  /** GoTrue's answer about a token's account, the one `getUser` is set to give. */
  fetch: async (_url: string, { headers }: { headers: Record<string, string> }) => {
    const { data, error } = await mockAuth.getUser(headers.Authorization!.replace('Bearer ', ''));
    if (error?.name === 'AuthRetryableFetchError') throw new TypeError('Network request failed');
    return error ? Response.json({ error_code: error.code }, { status: 403 }) : Response.json(data.user);
  },
  storage: { getItem: async () => JSON.stringify((await mockAuth.getSession()).data.session) },
};
const mockFunctions = {
  invoke: vi.fn(),
};
const mockFrom = vi.fn();
const mockRpc = vi.fn();
const mockStorageUpload = vi.fn();
const mockStorageGetPublicUrl = vi.fn();
const mockStorage = {
  from: vi.fn(() => ({
    upload: mockStorageUpload,
    getPublicUrl: mockStorageGetPublicUrl,
  })),
};
const mockSupabase = { auth: mockAuth, from: mockFrom, storage: mockStorage, functions: mockFunctions, rpc: mockRpc };

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Import after mock is set up
import { onAccountDeleted } from '../../accountDeletion';
import { authService, isAccountDeletionRefusal, isSmsPausedError, isForeignCodesUsedUp, isRateLimitError } from '../auth.service';
import { AppError } from '../../errors';

describe('authService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // ==================== sendOTP ====================
  describe('sendOTP', () => {
    it('calls supabase functions.invoke with the phone number', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { success: true }, error: null });

      await authService.sendOTP('+573001234567');

      expect(mockFunctions.invoke).toHaveBeenCalledWith('send-sms-otp', {
        body: { phone: '+573001234567' },
      });
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Rate limit exceeded', code: '429' };
      mockFunctions.invoke.mockResolvedValue({ data: null, error: err });

      await expect(authService.sendOTP('+573001234567')).rejects.toEqual(err);
    });

    // send-sms-otp answers 503 { reason: 'sms_paused' } while platform_config.sms_otp_paused
    // is on (00705): the UI needs a stable code to say so instead of a generic error.
    const pausedError = () => Object.assign(new Error('503'), {
      context: new Response(JSON.stringify({ success: false, error: 'Login codes by SMS are paused', reason: 'sms_paused' }), { status: 503 }),
    });

    it('turns the paused answer of send-sms-otp into sms_paused', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: null, error: pausedError() });

      const err = await authService.sendOTP('+5355512345').catch((e) => e);
      expect(isSmsPausedError(err)).toBe(true);
      expect(err).toMatchObject({ code: 'sms_paused' });
      expect(isRateLimitError(err)).toBe(false);
    });

    it('keeps any other 503 as the raw error', async () => {
      const raw = Object.assign(new Error('503'), {
        context: new Response(JSON.stringify({ error: 'SMS service not configured' }), { status: 503 }),
      });
      mockFunctions.invoke.mockResolvedValue({ data: null, error: raw });

      const err = await authService.sendOTP('+5355512345').catch((e) => e);
      expect(err).toBe(raw);
      expect(isSmsPausedError(err)).toBe(false);
    });

    it('keeps a 429 as rate_limited', async () => {
      const ctx = new Response(JSON.stringify({ error: 'Too many requests.', retryAfterSec: 120 }), { status: 429 });
      mockFunctions.invoke.mockResolvedValue({ data: null, error: Object.assign(new Error('429'), { context: ctx }) });

      const err = await authService.sendOTP('+5355512345').catch((e) => e);
      expect(isRateLimitError(err)).toBe(true);
      expect(isForeignCodesUsedUp(err)).toBe(false);
      expect(isSmsPausedError(err)).toBe(false);
    });

    it.each(['sendOTP', 'linkPhone'] as const)('%s tells the used-up codes for other countries from any other 429', async (send) => {
      const ctx = new Response(
        JSON.stringify({ error: 'Too many requests.', reason: 'foreign_daily_cap', retryAfterSec: 7200 }),
        { status: 429, headers: { 'Retry-After': '7200' } },
      );
      mockFunctions.invoke.mockResolvedValue({ data: null, error: Object.assign(new Error('429'), { context: ctx }) });

      const err = await authService[send]('+34612345678').catch((e) => e);
      expect(isRateLimitError(err)).toBe(true);
      expect(isForeignCodesUsedUp(err)).toBe(true);
      expect(err).toMatchObject({ retryAfterSec: 7200 });
    });

    it('linkPhone also turns the paused answer into sms_paused', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: null, error: pausedError() });

      const err = await authService.linkPhone('+5355512345').catch((e) => e);
      expect(isSmsPausedError(err)).toBe(true);
    });
  });

  // ==================== verifyOTP ====================
  describe('verifyOTP', () => {
    it('calls supabase functions.invoke with phone and code', async () => {
      const mockData = { session: { access_token: 'tok-123', refresh_token: 'ref-123' }, user: { id: 'u-1' } };
      mockFunctions.invoke.mockResolvedValue({ data: mockData, error: null });
      mockAuth.setSession.mockResolvedValue({ error: null });

      const result = await authService.verifyOTP('+573001234567', '123456');

      expect(mockFunctions.invoke).toHaveBeenCalledWith('verify-otp', {
        body: { phone: '+573001234567', code: '123456' },
      });
      expect(result).toEqual(mockData);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Invalid OTP', code: 'otp_expired' };
      mockFunctions.invoke.mockResolvedValue({ data: null, error: err });

      await expect(authService.verifyOTP('+573001234567', '000000')).rejects.toEqual(err);
    });

    it('surfaces the EF reason code (expired vs invalid) on .code', async () => {
      // supabase-js wraps non-2xx EF responses in a FunctionsHttpError with the raw
      // Response on `context`; verifyOTP parses its JSON body to expose `reason`.
      const err = {
        message: 'Edge Function returned a non-2xx status code',
        context: {
          clone: () => ({
            json: async () => ({ error: 'Code expired. Request a new one.', reason: 'expired' }),
          }),
        },
      };
      mockFunctions.invoke.mockResolvedValue({ data: null, error: err });

      await expect(
        authService.verifyOTP('+573001234567', '000000'),
      ).rejects.toMatchObject({ code: 'expired' });
    });
  });

  // ==================== getSession ====================
  describe('getSession', () => {
    it('returns the current session', async () => {
      const mockSession = { access_token: 'tok-abc', user: { id: 'u-1' } };
      mockAuth.getSession.mockResolvedValue({
        data: { session: mockSession },
        error: null,
      });

      const session = await authService.getSession();

      expect(mockAuth.getSession).toHaveBeenCalled();
      expect(session).toEqual(mockSession);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Session error', code: '500' };
      mockAuth.getSession.mockResolvedValue({ data: { session: null }, error: err });

      await expect(authService.getSession()).rejects.toEqual(err);
    });
  });

  // ==================== getConfirmedPhone ====================
  describe('getConfirmedPhone', () => {
    const PROVED = '2026-10-01T00:00:00Z';
    it.each([
      ['proved with a code', { id: 'u-1', phone: '12025550140', phone_confirmed_at: PROVED }, '+12025550140'],
      ['nobody proved', { id: 'u-1', phone: '12025550140', phone_confirmed_at: null }, null],
      ['without the mark', { id: 'u-1', phone: '12025550140' }, null],
      ['that is empty', { id: 'u-1', phone: '', phone_confirmed_at: PROVED }, null],
      ['of another account', { id: 'u-2', phone: '12025550140', phone_confirmed_at: PROVED }, null],
    ])('of a phone %s', async (_label, user, phone) => {
      mockAuth.getSession.mockResolvedValue({ data: { session: { access_token: 'tok', user } }, error: null });
      expect(await authService.getConfirmedPhone('u-1')).toBe(phone);
    });
    it('is null with no session', async () => {
      mockAuth.getSession.mockResolvedValue({ data: { session: null }, error: null });
      expect(await authService.getConfirmedPhone('u-1')).toBeNull();
    });
  });

  // ==================== getCurrentUser ====================
  describe('getCurrentUser', () => {
    it('returns user profile from users table when authenticated', async () => {
      const authUser = { id: 'u-1', email: 'test@example.com' };
      mockAuth.getUser.mockResolvedValue({
        data: { user: authUser },
      });

      const mockProfile = { id: 'u-1', full_name: 'Test User', phone: '+573001234567' };
      const mockSingle = vi.fn().mockResolvedValue({ data: mockProfile, error: null });
      const mockEq = vi.fn(() => ({ single: mockSingle }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      const user = await authService.getCurrentUser();

      expect(mockAuth.getUser).toHaveBeenCalled();
      expect(mockFrom).toHaveBeenCalledWith('users');
      expect(mockSelect).toHaveBeenCalledWith('*');
      expect(mockEq).toHaveBeenCalledWith('id', 'u-1');
      expect(user).toEqual(mockProfile);
    });

    it('returns null when no auth user exists', async () => {
      mockAuth.getUser.mockResolvedValue({
        data: { user: null },
      });

      const user = await authService.getCurrentUser();

      expect(user).toBeNull();
      expect(mockFrom).not.toHaveBeenCalled();
    });

    it('throws on supabase from error', async () => {
      const authUser = { id: 'u-1' };
      mockAuth.getUser.mockResolvedValue({
        data: { user: authUser },
      });

      const err = { message: 'DB error', code: '42P01' };
      const mockSingle = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockEq = vi.fn(() => ({ single: mockSingle }));
      const mockSelect = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ select: mockSelect });

      await expect(authService.getCurrentUser()).rejects.toEqual(err);
    });
  });

  // ==================== updateProfile ====================
  describe('updateProfile', () => {
    it('updates user profile and returns the updated record', async () => {
      const updated = { id: 'u-1', full_name: 'Updated Name' };
      const mockSingle = vi.fn().mockResolvedValue({ data: updated, error: null });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockEq = vi.fn(() => ({ select: mockSelect }));
      const mockUpdate = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ update: mockUpdate });

      const result = await authService.updateProfile('u-1', { full_name: 'Updated Name' } as any);

      expect(mockFrom).toHaveBeenCalledWith('users');
      expect(mockUpdate).toHaveBeenCalledWith({ full_name: 'Updated Name' });
      expect(mockEq).toHaveBeenCalledWith('id', 'u-1');
      expect(mockSelect).toHaveBeenCalled();
      expect(result).toEqual(updated);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Update failed', code: '23505' };
      const mockSingle = vi.fn().mockResolvedValue({ data: null, error: err });
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockEq = vi.fn(() => ({ select: mockSelect }));
      const mockUpdate = vi.fn(() => ({ eq: mockEq }));

      mockFrom.mockReturnValueOnce({ update: mockUpdate });

      await expect(
        authService.updateProfile('u-1', { full_name: 'Fail' } as any),
      ).rejects.toEqual(err);
    });
  });

  // ==================== setMarketingOptIn ====================
  describe('setMarketingOptIn', () => {
    function mockUsersUpdate(result: { data: unknown; error: unknown }) {
      const mockSingle = vi.fn().mockResolvedValue(result);
      const mockSelect = vi.fn(() => ({ single: mockSingle }));
      const mockEq = vi.fn(() => ({ select: mockSelect }));
      const mockUpdate = vi.fn(() => ({ eq: mockEq }));
      mockFrom.mockReturnValueOnce({ update: mockUpdate });
      return { mockUpdate, mockEq };
    }

    it('writes the choice and where it was made, and returns the updated user', async () => {
      const updated = { id: 'u-1', marketing_opt_in: true, marketing_opt_in_source: 'signup' };
      const { mockUpdate, mockEq } = mockUsersUpdate({ data: updated, error: null });

      const result = await authService.setMarketingOptIn('u-1', true, 'signup');

      expect(mockFrom).toHaveBeenCalledWith('users');
      expect(mockUpdate).toHaveBeenCalledWith({ marketing_opt_in: true, marketing_opt_in_source: 'signup' });
      expect(mockEq).toHaveBeenCalledWith('id', 'u-1');
      expect(result).toEqual(updated);
    });

    it('returns null while the consent columns do not exist yet (migration 00618 not applied)', async () => {
      mockUsersUpdate({
        data: null,
        error: { code: 'PGRST204', message: "Could not find the 'marketing_opt_in' column of 'users' in the schema cache" },
      });

      await expect(authService.setMarketingOptIn('u-1', false, 'prompt')).resolves.toBeNull();
    });

    it('throws any other error', async () => {
      const err = { code: '42501', message: 'permission denied for table users' };
      mockUsersUpdate({ data: null, error: err });

      await expect(authService.setMarketingOptIn('u-1', true, 'settings')).rejects.toEqual(err);
    });
  });

  // ==================== fillMarketingOptIn (TG-74) ====================
  describe('fillMarketingOptIn', () => {
    function mockUsersFill(result: { data: unknown; error: unknown }) {
      const mockSelect = vi.fn().mockResolvedValue(result);
      const mockIs = vi.fn(() => ({ select: mockSelect }));
      const mockEq = vi.fn(() => ({ is: mockIs }));
      const mockUpdate = vi.fn(() => ({ eq: mockEq }));
      mockFrom.mockReturnValueOnce({ update: mockUpdate });
      return { mockUpdate, mockEq, mockIs };
    }

    it('writes only where the consent is still empty', async () => {
      const filled = { id: 'u-1', marketing_opt_in: true, marketing_opt_in_source: 'signup' };
      const { mockUpdate, mockEq, mockIs } = mockUsersFill({ data: [filled], error: null });

      await expect(authService.fillMarketingOptIn('u-1', true, 'signup')).resolves.toEqual(filled);

      expect(mockUpdate).toHaveBeenCalledWith({ marketing_opt_in: true, marketing_opt_in_source: 'signup' });
      expect(mockEq).toHaveBeenCalledWith('id', 'u-1');
      expect(mockIs).toHaveBeenCalledWith('marketing_opt_in', null);
    });

    it('returns the answer the server already has when there is one', async () => {
      mockUsersFill({ data: [], error: null });
      const refused = { id: 'u-1', marketing_opt_in: false, marketing_opt_in_source: 'settings' };
      const mockSingle = vi.fn().mockResolvedValue({ data: refused, error: null });
      mockFrom.mockReturnValueOnce({ select: vi.fn(() => ({ eq: vi.fn(() => ({ single: mockSingle })) })) });

      await expect(authService.fillMarketingOptIn('u-1', true, 'signup')).resolves.toEqual(refused);
    });

    it.each([
      ['PGRST204', "Could not find the 'marketing_opt_in' column of 'users' in the schema cache"],
      ['42703', 'column users.marketing_opt_in does not exist'],
    ])('returns null while the consent columns do not exist (%s)', async (code, message) => {
      mockUsersFill({ data: null, error: { code, message } });
      await expect(authService.fillMarketingOptIn('u-1', true, 'signup')).resolves.toBeNull();
    });

    it('throws any other error', async () => {
      const err = { code: '42501', message: 'permission denied for table users' };
      mockUsersFill({ data: null, error: err });
      await expect(authService.fillMarketingOptIn('u-1', true, 'signup')).rejects.toEqual(err);
    });
  });

  // ==================== signOut ====================
  describe('signOut', () => {
    it('calls supabase auth.signOut', async () => {
      mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });
      mockAuth.signOut.mockResolvedValue({ error: null });

      await authService.signOut();

      expect(mockAuth.signOut).toHaveBeenCalled();
    });

    it('throws on supabase error', async () => {
      mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });
      const err = { message: 'Sign out failed', code: '500' };
      mockAuth.signOut.mockResolvedValue({ error: err });

      await expect(authService.signOut()).rejects.toEqual(err);
    });

    // CC-01 (security audit 2026-05-23, mig 00297): server-side
    // revocation via revoke_user_tokens RPC before local signOut.
    // RLS policies that consume is_session_revoked() will reject
    // subsequent requests carrying the pre-logout JWT.
    it('calls revoke_user_tokens RPC with current user id and signout reason (CC-01)', async () => {
      mockAuth.getUser.mockResolvedValue({
        data: { user: { id: 'u-42' } },
        error: null,
      });
      mockRpc.mockResolvedValue({ data: { success: true }, error: null });
      mockAuth.signOut.mockResolvedValue({ error: null });

      await authService.signOut();

      expect(mockRpc).toHaveBeenCalledWith('revoke_user_tokens', {
        p_user_id: 'u-42',
        p_reason: 'user_signout',
      });
      expect(mockAuth.signOut).toHaveBeenCalled();
    });

    it('completes signOut even when revoke RPC fails (CC-01 best-effort)', async () => {
      mockAuth.getUser.mockResolvedValue({
        data: { user: { id: 'u-42' } },
        error: null,
      });
      // Migration not yet applied → RPC error
      mockRpc.mockRejectedValue(new Error('function revoke_user_tokens does not exist'));
      mockAuth.signOut.mockResolvedValue({ error: null });

      await authService.signOut();

      // Local signOut still runs despite the revoke RPC failure
      expect(mockAuth.signOut).toHaveBeenCalled();
    });

    // The scope is the whole point of this method. supabase-js
    // defaults to `scope: 'global'`, which terminates every session
    // the user has — so an ordinary logout on the web used to kick
    // the phone too. If someone drops the option, this fails.
    it("signs out only this device (scope: 'local')", async () => {
      mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });
      mockAuth.signOut.mockResolvedValue({ error: null });

      await authService.signOut();

      expect(mockAuth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    });
  });

  // ==================== signOutAllDevices ====================
  describe('signOutAllDevices', () => {
    it("terminates every session (scope: 'global')", async () => {
      mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });
      mockAuth.signOut.mockResolvedValue({ error: null });

      await authService.signOutAllDevices();

      expect(mockAuth.signOut).toHaveBeenCalledWith({ scope: 'global' });
    });

    it('records the revocation with its own reason', async () => {
      mockAuth.getUser.mockResolvedValue({
        data: { user: { id: 'u-42' } },
        error: null,
      });
      mockRpc.mockResolvedValue({ data: { success: true }, error: null });
      mockAuth.signOut.mockResolvedValue({ error: null });

      await authService.signOutAllDevices();

      expect(mockRpc).toHaveBeenCalledWith('revoke_user_tokens', {
        p_user_id: 'u-42',
        p_reason: 'user_signout_all_devices',
      });
    });

    it('still signs out when the revoke RPC fails (best-effort)', async () => {
      mockAuth.getUser.mockResolvedValue({
        data: { user: { id: 'u-42' } },
        error: null,
      });
      mockRpc.mockRejectedValue(new Error('function revoke_user_tokens does not exist'));
      mockAuth.signOut.mockResolvedValue({ error: null });

      await authService.signOutAllDevices();

      expect(mockAuth.signOut).toHaveBeenCalledWith({ scope: 'global' });
    });

    it('throws on supabase error', async () => {
      mockAuth.getUser.mockResolvedValue({ data: { user: null }, error: null });
      const err = { message: 'Sign out failed', code: '500' };
      mockAuth.signOut.mockResolvedValue({ error: err });

      await expect(authService.signOutAllDevices()).rejects.toEqual(err);
    });
  });

  describe('onSessionChange', () => {
    it('tells of a change after GoTrue is done with it, and of none once it was stopped', () => {
      vi.useFakeTimers();
      try {
        const unsubscribe = vi.fn();
        mockAuth.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe } } });
        const changed = vi.fn();
        const stop = authService.onSessionChange(changed);
        const gotrue = mockAuth.onAuthStateChange.mock.calls.at(-1)![0] as () => void;
        gotrue();
        expect(changed).not.toHaveBeenCalled();
        vi.runAllTimers();
        expect(changed).toHaveBeenCalledTimes(1);
        // Said just before it stops: it was on its way.
        gotrue();
        stop();
        vi.runAllTimers();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
        expect(changed).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // ==================== onAuthStateChange ====================
  describe('onAuthStateChange', () => {
    it('registers callback and returns subscription', () => {
      const mockSubscription = { data: { subscription: { unsubscribe: vi.fn() } } };
      mockAuth.onAuthStateChange.mockReturnValue(mockSubscription);

      const callback = vi.fn();
      const result = authService.onAuthStateChange(callback);

      expect(mockAuth.onAuthStateChange).toHaveBeenCalledWith(callback);
      expect(result).toEqual(mockSubscription);
    });
  });

  // ==================== signInWithGoogle ====================
  describe('signInWithGoogle', () => {
    it('calls supabase auth.signInWithOAuth with google provider and options', async () => {
      const mockData = { url: 'https://accounts.google.com/o/oauth2/auth?...' };
      mockAuth.signInWithOAuth.mockResolvedValue({ data: mockData, error: null });

      const result = await authService.signInWithGoogle('https://app.tricigo.com/callback');

      expect(mockAuth.signInWithOAuth).toHaveBeenCalledWith({
        provider: 'google',
        options: {
          redirectTo: 'https://app.tricigo.com/callback',
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          },
        },
      });
      expect(result).toEqual(mockData);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'OAuth error', code: 'oauth_failed' };
      mockAuth.signInWithOAuth.mockResolvedValue({ data: null, error: err });

      await expect(authService.signInWithGoogle()).rejects.toEqual(err);
    });
  });

  // ==================== signInWithApple ====================
  describe('signInWithApple', () => {
    it('calls supabase auth.signInWithOAuth with apple provider and options', async () => {
      const mockData = { url: 'https://appleid.apple.com/auth/authorize?...' };
      mockAuth.signInWithOAuth.mockResolvedValue({ data: mockData, error: null });

      const result = await authService.signInWithApple('https://app.tricigo.com/callback');

      expect(mockAuth.signInWithOAuth).toHaveBeenCalledWith({
        provider: 'apple',
        options: {
          redirectTo: 'https://app.tricigo.com/callback',
        },
      });
      expect(result).toEqual(mockData);
    });

    it('throws on supabase error', async () => {
      const err = { message: 'Apple OAuth error', code: 'oauth_failed' };
      mockAuth.signInWithOAuth.mockResolvedValue({ data: null, error: err });

      await expect(authService.signInWithApple()).rejects.toEqual(err);
    });
  });

  // ==================== signInWithAppleIdToken ====================
  describe('signInWithAppleIdToken', () => {
    const APPLE_SESSION = {
      user: { id: 'u-apple' },
      session: { access_token: 'tok-apple' },
    };

    /** from('users').update({...}).eq('id', x).eq('full_name', '') */
    const stubGuardedUpdate = (result: { error: unknown } = { error: null }) => {
      const eqFullName = vi.fn().mockResolvedValue(result);
      const eqId = vi.fn(() => ({ eq: eqFullName }));
      const update = vi.fn(() => ({ eq: eqId }));
      mockFrom.mockReturnValueOnce({ update });
      return { update, eqId, eqFullName };
    };

    it('exchanges the identity token for a session', async () => {
      mockAuth.signInWithIdToken.mockResolvedValue({ data: APPLE_SESSION, error: null });

      const result = await authService.signInWithAppleIdToken('id-token-123');

      expect(mockAuth.signInWithIdToken).toHaveBeenCalledWith({
        provider: 'apple',
        token: 'id-token-123',
      });
      expect(result).toEqual(APPLE_SESSION);
    });

    it('does not touch the profile when Apple returned no name', async () => {
      mockAuth.signInWithIdToken.mockResolvedValue({ data: APPLE_SESSION, error: null });

      // Apple only returns fullName on the FIRST authorization; every later
      // sign-in gives us nothing, and that must stay a plain no-op.
      await authService.signInWithAppleIdToken('id-token-123', { fullName: '   ' });

      expect(mockAuth.updateUser).not.toHaveBeenCalled();
      expect(mockFrom).not.toHaveBeenCalled();
    });

    it('persists the name Apple returned, only while the row still has none', async () => {
      mockAuth.signInWithIdToken.mockResolvedValue({ data: APPLE_SESSION, error: null });
      mockAuth.updateUser.mockResolvedValue({ data: {}, error: null });
      const { update, eqId, eqFullName } = stubGuardedUpdate();

      await authService.signInWithAppleIdToken('id-token-123', {
        fullName: 'Ana María Pérez',
      });

      expect(mockAuth.updateUser).toHaveBeenCalledWith({
        data: { full_name: 'Ana María Pérez' },
      });
      expect(mockFrom).toHaveBeenCalledWith('users');
      expect(update).toHaveBeenCalledWith({ full_name: 'Ana María Pérez' });
      expect(eqId).toHaveBeenCalledWith('id', 'u-apple');
      // The guard: never overwrite a name the user already set themselves.
      expect(eqFullName).toHaveBeenCalledWith('full_name', '');
    });

    it('still signs the user in when persisting the name fails', async () => {
      mockAuth.signInWithIdToken.mockResolvedValue({ data: APPLE_SESSION, error: null });
      mockAuth.updateUser.mockResolvedValue({ data: {}, error: null });
      const eqFullName = vi.fn().mockRejectedValue(new Error('network down'));
      const eqId = vi.fn(() => ({ eq: eqFullName }));
      const update = vi.fn(() => ({ eq: eqId }));
      mockFrom.mockReturnValueOnce({ update });

      // Losing the name is a cosmetic loss; losing the session is a broken login.
      await expect(
        authService.signInWithAppleIdToken('id-token-123', { fullName: 'Ana Pérez' }),
      ).resolves.toEqual(APPLE_SESSION);
      expect(eqFullName).toHaveBeenCalled();
    });

    it('throws when the token exchange itself fails', async () => {
      const err = { message: 'Invalid token', code: 'invalid_grant' };
      mockAuth.signInWithIdToken.mockResolvedValue({ data: null, error: err });

      await expect(
        authService.signInWithAppleIdToken('bad-token', { fullName: 'Ana Pérez' }),
      ).rejects.toEqual(err);
      expect(mockFrom).not.toHaveBeenCalled();
    });
  });

  // ==================== linkPhone ====================
  // Phone-link OTP goes through the SAME D7 chain as the login OTP
  // (send-sms-otp EF). GoTrue's native phone_change SMS (Twilio,
  // auth.updateUser({ phone })) does not deliver to Cuba (+53).
  describe('linkPhone', () => {
    it('invokes the send-sms-otp edge function with the phone number (D7 chain)', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { success: true }, error: null });

      await authService.linkPhone('+5355598765');

      expect(mockFunctions.invoke).toHaveBeenCalledWith('send-sms-otp', {
        body: { phone: '+5355598765' },
      });
      // Must never fall back to the GoTrue/Twilio phone_change path.
      expect(mockAuth.updateUser).not.toHaveBeenCalled();
    });

    it('throws on edge function error', async () => {
      const err = { message: 'SMS provider failed', code: '502' };
      mockFunctions.invoke.mockResolvedValue({ data: null, error: err });

      await expect(authService.linkPhone('+5355598765')).rejects.toEqual(err);
    });

    it('throws when the edge function returns an error payload', async () => {
      mockFunctions.invoke.mockResolvedValue({
        data: { error: 'SMS service not configured' },
        error: null,
      });

      await expect(authService.linkPhone('+5355598765')).rejects.toThrow(
        'SMS service not configured',
      );
    });
  });

  // ==================== verifyPhoneLink ====================
  // Validates the code via the link-phone EF (otp_codes / verify_cuba_otp —
  // same source as verify-otp) and links the phone server-side. Replaces
  // auth.verifyOtp({ type: 'phone_change' }) which required a GoTrue SMS.
  describe('verifyPhoneLink', () => {
    it('invokes the link-phone edge function and resolves on success', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { success: true }, error: null });

      const result = await authService.verifyPhoneLink('+5355598765', '654321');

      expect(mockFunctions.invoke).toHaveBeenCalledWith('link-phone', {
        body: { phone: '+5355598765', code: '654321' },
      });
      expect(result).toEqual({ success: true });
      // Must never fall back to the GoTrue phone_change verification.
      expect(mockAuth.verifyOtp).not.toHaveBeenCalled();
    });

    it('throws a clear error when the code is invalid (INVALID_CODE)', async () => {
      // supabase-js surfaces non-2xx EF responses as a FunctionsHttpError
      // carrying the raw Response on `context` — replicate the EF's 400.
      const err = Object.assign(new Error('Edge Function returned a non-2xx status code'), {
        context: new Response(JSON.stringify({ error: 'INVALID_CODE' }), { status: 400 }),
      });
      mockFunctions.invoke.mockResolvedValue({ data: null, error: err });

      await expect(authService.verifyPhoneLink('+5355598765', '000000')).rejects.toThrow(
        'Invalid or expired code',
      );
    });

    it('throws when another active account owns the phone (PHONE_TAKEN)', async () => {
      const err = Object.assign(new Error('Edge Function returned a non-2xx status code'), {
        context: new Response(JSON.stringify({ error: 'PHONE_TAKEN' }), { status: 409 }),
      });
      mockFunctions.invoke.mockResolvedValue({ data: null, error: err });

      await expect(authService.verifyPhoneLink('+5355598765', '654321')).rejects.toThrow(
        /already in use/,
      );
    });

    it('throws when the response is not an explicit success', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { success: false }, error: null });

      await expect(authService.verifyPhoneLink('+5355598765', '654321')).rejects.toThrow(
        'Phone link failed',
      );
    });
  });

  // ==================== uploadAvatar ====================
  //
  // Upload routes through the `storage-upload` Edge Function (service-role) via
  // uploadFileFromUri; getPublicUrl + updateProfile stay client-side. (PR #430/#432.)
  describe('uploadAvatar', () => {
    it('uploads image via the storage-upload EF and updates profile', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { path: 'user-1/avatar.jpg' }, error: null });
      mockStorageGetPublicUrl.mockReturnValue({
        data: { publicUrl: 'https://storage.supabase.co/avatars/user-1/avatar.jpg' },
      });

      // Mock updateProfile chain
      mockFrom.mockReturnValue({
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: { id: 'user-1', avatar_url: 'https://storage.supabase.co/avatars/user-1/avatar.jpg' },
                error: null,
              }),
            }),
          }),
        }),
      });

      const result = await authService.uploadAvatar('user-1', 'file:///tmp/photo.jpg');

      expect(mockFunctions.invoke).toHaveBeenCalledWith(
        'storage-upload',
        expect.objectContaining({ body: expect.any(FormData) }),
      );
      expect(mockStorage.from).toHaveBeenCalledWith('avatars');
      expect(result).toContain('https://storage.supabase.co/avatars/user-1/avatar.jpg');
    });

    it('throws when the storage-upload EF returns an error', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: null, error: new Error('Storage full') });

      await expect(authService.uploadAvatar('user-1', 'file:///tmp/photo.jpg')).rejects.toThrow('Storage full');
    });
  });

  // ==================== addBackupEmail ====================
  // Promotes the profile email to a real auth identity so the account has a way
  // in when SMS is down (outage of 2026-08-15: 15 h with no codes delivered).
  describe('addBackupEmail', () => {
    it('invokes add-email-with-verification with the email', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { success: true }, error: null });

      await authService.addBackupEmail('damian@example.com');

      expect(mockFunctions.invoke).toHaveBeenCalledWith('add-email-with-verification', {
        body: { email: 'damian@example.com' },
      });
    });

    it('surfaces the EF error code so the UI can explain itself', async () => {
      mockFunctions.invoke.mockResolvedValue({
        data: { error: 'email_already_taken' },
        error: null,
      });

      await expect(authService.addBackupEmail('taken@example.com')).rejects.toMatchObject({
        code: 'email_already_taken',
      });
    });

    it('rejects when the EF answers without success', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { success: false }, error: null });

      await expect(authService.addBackupEmail('a@b.com')).rejects.toMatchObject({
        code: 'add_email_failed',
      });
    });

    it('turns the 429 of the Edge Function into rate_limited', async () => {
      // The EF's 429 body is a sentence, not a code: the UI needs a stable one.
      const ctx = new Response(JSON.stringify({ error: 'Too many requests. Try again later.', retryAfterSec: 600 }), {
        status: 429,
      });
      mockFunctions.invoke.mockResolvedValue({ data: null, error: Object.assign(new Error('429'), { context: ctx }) });

      await expect(authService.addBackupEmail('a@b.com')).rejects.toMatchObject({ code: 'rate_limited' });
    });

    it('keeps the code of a non-429 error body', async () => {
      const ctx = new Response(JSON.stringify({ error: 'email_already_taken' }), { status: 409 });
      mockFunctions.invoke.mockResolvedValue({ data: null, error: Object.assign(new Error('409'), { context: ctx }) });

      await expect(authService.addBackupEmail('a@b.com')).rejects.toMatchObject({ code: 'email_already_taken' });
    });
  });

  // ==================== getMyEmailStatus ====================
  describe('getMyEmailStatus', () => {
    it('maps the RPC row', async () => {
      mockRpc.mockResolvedValue({
        data: [{ email: 'a@x.test', status: 'unconfirmed', link_sent_at: '2026-10-08T10:00:00+00:00' }],
        error: null,
      });

      await expect(authService.getMyEmailStatus()).resolves.toEqual({
        email: 'a@x.test',
        status: 'unconfirmed',
        linkSentAt: '2026-10-08T10:00:00+00:00',
      });
      expect(mockRpc).toHaveBeenCalledWith('get_my_email_status');
    });

    it('maps an account without an address', async () => {
      mockRpc.mockResolvedValue({ data: [{ email: null, status: 'none', link_sent_at: null }], error: null });

      await expect(authService.getMyEmailStatus()).resolves.toEqual({ email: null, status: 'none', linkSentAt: null });
    });

    it('returns null when the RPC fails (migration not applied yet)', async () => {
      mockRpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'not found' } });

      await expect(authService.getMyEmailStatus()).resolves.toBeNull();
    });

    it('returns null when the call throws', async () => {
      mockRpc.mockRejectedValue(new Error('network'));

      await expect(authService.getMyEmailStatus()).resolves.toBeNull();
    });

    it('returns null without a row or with an unknown status', async () => {
      mockRpc.mockResolvedValue({ data: [], error: null });
      await expect(authService.getMyEmailStatus()).resolves.toBeNull();

      mockRpc.mockResolvedValue({ data: [{ email: 'a@x.test', status: 'weird', link_sent_at: null }], error: null });
      await expect(authService.getMyEmailStatus()).resolves.toBeNull();
    });
  });

  // ==================== sendEmailLoginLink ====================
  describe('sendEmailLoginLink', () => {
    it('passes the app so the redirect is resolved server-side', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { success: true }, error: null });

      await authService.sendEmailLoginLink('damian@example.com', 'driver');

      // The redirect URL must never travel from the client: a free redirect
      // would leak the tokens carried in the magic link's fragment.
      expect(mockFunctions.invoke).toHaveBeenCalledWith('send-login-email-link', {
        body: { email: 'damian@example.com', app: 'driver' },
      });
    });

    it('resolves for an unknown address (anti-enumeration contract)', async () => {
      // The EF answers success whether or not the account exists; the caller
      // must not be able to tell them apart.
      mockFunctions.invoke.mockResolvedValue({ data: { success: true }, error: null });

      await expect(
        authService.sendEmailLoginLink('nobody@example.com', 'driver'),
      ).resolves.toEqual({ success: true });
    });

    it('surfaces the rate-limit code', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { error: 'rate_limited' }, error: null });

      await expect(
        authService.sendEmailLoginLink('damian@example.com', 'driver'),
      ).rejects.toMatchObject({ code: 'rate_limited' });
    });
  });

  // ==================== deleteAccount ====================
  describe('deleteAccount', () => {
    const signedIn = (id: string) => ({ data: { session: { user: { id }, access_token: `token-${id}` } }, error: null });
    const GONE = { data: { user: null }, error: Object.assign(new Error('User from sub claim in JWT does not exist'), { code: 'user_not_found' }) };
    const OFFLINE = { data: { user: null }, error: Object.assign(new Error('fetch failed'), { name: 'AuthRetryableFetchError' }) };
    const NO_SESSION = { data: { session: null }, error: null };
    beforeEach(() => {
      mockAuth.getSession.mockReset().mockResolvedValue(signedIn('u-1'));
      mockAuth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'u-1' } }, error: null });
      mockAuth._removeSession.mockReset().mockImplementation(async () => { mockAuth.getSession.mockResolvedValue(NO_SESSION); });
      vi.useFakeTimers();
    });
    afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

    function httpError(status: number, body: unknown) {
      const res = new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
      return Object.assign(new Error('Edge Function returned a non-2xx status code'), { context: res });
    }

    it('ends the session here after the server deletes the account', async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { success: true }, error: null });

      await authService.deleteAccount();

      expect(mockFunctions.invoke).toHaveBeenCalledWith('delete-account', { method: 'POST', headers: { Authorization: 'Bearer token-u-1' }, body: {} });
      expect(mockAuth._removeSession).toHaveBeenCalled();
    });

    // What this device kept for later (chat, trip points) goes away with the account (TG-471, TG-477).
    describe('what the device keeps', () => {
      const forgotten: string[] = [];
      onAccountDeleted(async (userId) => { forgotten.push(userId); });
      onAccountDeleted(async () => { throw new Error('storage'); });
      beforeEach(() => {
        forgotten.length = 0;
      });

      it('goes away also when the session here cannot be ended after the server deleted it', async () => {
        mockFunctions.invoke.mockResolvedValue({ data: { success: true }, error: null });
        mockAuth._removeSession.mockRejectedValueOnce(new Error('storage'));
        const deletion = authService.deleteAccount();
        await vi.advanceTimersByTimeAsync(250);
        expect(await deletion).toEqual({ appleRevoked: false });
        expect(forgotten).toEqual(['u-1']);
        mockAuth.getUser.mockResolvedValue(GONE);
        await vi.advanceTimersByTimeAsync(3_600_000);
        expect(mockAuth._removeSession).toHaveBeenCalledTimes(2);
      });

      it('and when the answer was lost: GoTrue says the account is gone', async () => {
        mockFunctions.invoke.mockResolvedValue({ data: null, error: new Error('Failed to send a request to the Edge Function') });
        mockAuth.getUser.mockResolvedValue(GONE);
        await authService.deleteAccount();
        expect(forgotten).toEqual(['u-1']);
        expect(mockAuth._removeSession).toHaveBeenCalled();
      });

      it.each([
        ['is still there', { data: { user: { id: 'u-1' } }, error: null }],
        ['cannot be asked for', OFFLINE],
      ])('stays while the account %s', async (_, answer) => {
        const lost = new Error('Failed to send a request to the Edge Function');
        mockFunctions.invoke.mockResolvedValue({ data: null, error: lost });
        mockAuth.getUser.mockResolvedValue(answer);
        await expect(authService.deleteAccount()).rejects.toBe(lost);
        expect(mockAuth.getUser).toHaveBeenCalledWith('token-u-1');
        expect(forgotten).toEqual([]);
        expect(mockAuth._removeSession).not.toHaveBeenCalled();
      });

      // Codex, chat-queue-everywhere-v4, B1: the first read of the session failed, the deletion
      // went through with the next one, and what this device kept stayed on it.
      describe('when the session cannot be read', () => {
        beforeEach(() => {
          mockFunctions.invoke.mockResolvedValue({ data: { success: true }, error: null });
        });
        const deletion = async () => {
          const result = authService.deleteAccount().then(() => 'deleted' as const, (err: unknown) => err);
          await vi.advanceTimersByTimeAsync(5_000);
          return result;
        };

        it.each([
          ['brings nothing', () => mockAuth.getSession.mockResolvedValueOnce(NO_SESSION)],
          ['fails', () => mockAuth.getSession.mockRejectedValueOnce(new Error('storage'))],
        ])('one read %s: it is read again, and that account is the one deleted and forgotten', async (_, break_) => {
          break_();
          expect(await deletion()).toBe('deleted');
          expect(mockFunctions.invoke.mock.calls.map(([, options]) => options.headers)).toEqual([{ Authorization: 'Bearer token-u-1' }]);
          expect(forgotten).toEqual(['u-1']);
        });

        it.each([
          ['no read brings it', NO_SESSION, 'AUTH_ERROR'],
          ['its token could not be renewed without a connection', { ...NO_SESSION, error: OFFLINE.error }, 'NETWORK_ERROR'],
          ['it has no token', { data: { session: { user: { id: 'u-1' } } }, error: null }, 'AUTH_ERROR'],
        ])('%s: nothing is deleted, here or on the server', async (_, answer, code) => {
          mockAuth.getSession.mockResolvedValue(answer);
          expect(await deletion()).toMatchObject({ code });
          expect(mockFunctions.invoke).not.toHaveBeenCalled();
          expect(mockAuth._removeSession).not.toHaveBeenCalled();
          expect(forgotten).toEqual([]);
        });
      });

      it('another account takes the session meanwhile: the one that asked is deleted and forgotten', async () => {
        mockFunctions.invoke.mockImplementation(async () => {
          mockAuth.getSession.mockResolvedValue(signedIn('u-2'));
          return { data: null, error: new Error('Failed to send a request to the Edge Function') };
        });
        mockAuth.getUser.mockImplementation(async (token?: string) => (token === 'token-u-1'
          ? GONE
          : { data: { user: { id: 'u-2' } }, error: null }));
        await authService.deleteAccount();
        expect(forgotten).toEqual(['u-1']);
        // Its session is not ours to close.
        expect(mockAuth._removeSession).not.toHaveBeenCalled();
      });

      // The server deleted the account and the connection went away with the answer.
      it.each([
        ['the connection comes back', [OFFLINE, OFFLINE, GONE], ['u-1']],
        ['the server finishes later', [{ data: { user: { id: 'u-1' } }, error: null }, GONE], ['u-1']],
        ['its token is no longer good', [OFFLINE, { data: { user: null }, error: Object.assign(new Error('expired'), { code: 'bad_jwt' }) }], []],
        ['the account was never deleted', [], []],
      ])('the answer was lost and %s: it goes away only when GoTrue says so', async (_, answers, gone) => {
        mockFunctions.invoke.mockResolvedValue({ data: null, error: new Error('Failed to send a request to the Edge Function') });
        for (const answer of answers) mockAuth.getUser.mockResolvedValueOnce(answer);
        await expect(authService.deleteAccount()).rejects.toThrow();
        expect(forgotten).toEqual([]);
        await vi.advanceTimersByTimeAsync(3_600_000);
        expect(forgotten).toEqual(gone);
        expect(mockAuth._removeSession).toHaveBeenCalledTimes(gone.length);
        // It does not ask for ever.
        const asked = mockAuth.getUser.mock.calls.length;
        await vi.advanceTimersByTimeAsync(3_600_000);
        expect(mockAuth.getUser).toHaveBeenCalledTimes(asked);
      });
    });

    it("sends the code of Apple's sheet when there is one", async () => {
      mockFunctions.invoke.mockResolvedValue({ data: { success: true }, error: null });

      expect(await authService.deleteAccount({ code: 'c.0', app: 'driver' })).toEqual({ appleRevoked: false });
      mockFunctions.invoke.mockResolvedValue({ data: { success: true, apple: 'revoked' }, error: null });
      mockAuth.getSession.mockResolvedValue(signedIn('u-1'));
      expect(await authService.deleteAccount({ code: 'c.0', app: 'driver' })).toEqual({ appleRevoked: true });

      expect(mockFunctions.invoke).toHaveBeenCalledWith('delete-account', {
        method: 'POST',
        headers: { Authorization: 'Bearer token-u-1' },
        body: { apple: { code: 'c.0', app: 'driver' } },
      });
    });

    it('knows from the session whether the account has Apple', async () => {
      const hasApple = async () => {
        const answer = authService.hasAppleIdentity();
        await vi.advanceTimersByTimeAsync(5_000);
        return answer;
      };
      const session = (app_metadata: unknown) => ({ data: { session: { user: { id: 'u-1', app_metadata } } }, error: null });
      mockAuth.getSession.mockResolvedValueOnce(session({ provider: 'phone', providers: ['phone', 'apple'] }));
      expect(await hasApple()).toBe(true);
      mockAuth.getSession.mockResolvedValueOnce(session({ provider: 'google', providers: ['google'] }));
      expect(await hasApple()).toBe(false);
      // One read that fails is not an answer: the Apple step would be skipped.
      mockAuth.getSession.mockResolvedValueOnce(NO_SESSION)
        .mockResolvedValueOnce(session({ provider: 'apple', providers: ['apple'] }));
      expect(await hasApple()).toBe(true);
      mockAuth.getSession.mockResolvedValue(NO_SESSION);
      expect(await hasApple()).toBe(false);
      mockAuth.getSession.mockRejectedValue(new Error('storage'));
      expect(await hasApple()).toBe(false);
    });

    it('turns a refusal into an AppError carrying the server text', async () => {
      mockFunctions.invoke.mockResolvedValue({
        data: null,
        error: httpError(409, {
          error: 'deletion_debt',
          message: 'Tienes una deuda de 1200 CUP con TriciGo. Págala antes de eliminar tu cuenta.',
        }),
      });

      const err = await authService.deleteAccount().catch((e: unknown) => e);

      expect(err).toBeInstanceOf(AppError);
      expect(err).toMatchObject({
        code: 'DELETION_DEBT',
        statusCode: 409,
        message: 'Tienes una deuda de 1200 CUP con TriciGo. Págala antes de eliminar tu cuenta.',
      });
      expect(isAccountDeletionRefusal(err)).toBe(true);
      expect(mockAuth._removeSession).not.toHaveBeenCalled();
    });

    it('keeps the raw error when the server gives no text', async () => {
      const raw = httpError(500, { error: 'deletion_failed' });
      mockFunctions.invoke.mockResolvedValue({ data: null, error: raw });

      const err = await authService.deleteAccount().catch((e: unknown) => e);

      expect(err).toBe(raw);
      expect(isAccountDeletionRefusal(err)).toBe(false);
      expect(mockAuth._removeSession).not.toHaveBeenCalled();
    });

    it('keeps the raw error when the body is not JSON', async () => {
      const raw = Object.assign(new Error('boom'), { context: new Response('<html>', { status: 502 }) });
      mockFunctions.invoke.mockResolvedValue({ data: null, error: raw });

      await expect(authService.deleteAccount()).rejects.toBe(raw);
    });

    it('does not treat other AppErrors as deletion refusals', () => {
      expect(isAccountDeletionRefusal(new AppError('x', 'FARE_ABOVE_CEILING'))).toBe(false);
      expect(isAccountDeletionRefusal(new Error('x'))).toBe(false);
    });
  });
});
