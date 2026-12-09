import { beforeEach, describe, expect, it, vi } from 'vitest';

// The services under test talk to Supabase through getSupabaseClient(); this fake records the
// calls and answers what each test sets.
const sb = vi.hoisted(() => ({
  rpc: vi.fn(),
  invoke: vi.fn(),
  verifyOtp: vi.fn(),
  from: vi.fn(),
}));
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({
    rpc: sb.rpc,
    functions: { invoke: sb.invoke },
    auth: { verifyOtp: sb.verifyOtp },
    from: sb.from,
  }),
}));

import { driverService } from '../driver.service';
import { authService } from '../auth.service';
import { adminService } from '../admin.service';

/** What supabase-js returns for a non-2xx Edge Function answer. */
function httpError(status: number, body: unknown) {
  return {
    data: null,
    error: {
      message: 'Edge Function returned a non-2xx status code',
      context: new Response(JSON.stringify(body), { status }),
    },
  };
}

beforeEach(() => {
  sb.rpc.mockReset();
  sb.invoke.mockReset();
  sb.verifyOtp.mockReset();
  sb.from.mockReset();
});

describe('driverService.checkSignupConflicts', () => {
  it('reads the RPC answer', async () => {
    sb.rpc.mockResolvedValueOnce({
      data: { phone_taken: false, identity_taken: true, phone_suffix: '71', email_masked: 'ok…@x.com', recoverable: true },
      error: null,
    });
    await expect(driverService.checkSignupConflicts('+5355550134', '85010112345')).resolves.toEqual({
      phoneTaken: false, identityTaken: true, phoneSuffix: '71', emailMasked: 'ok…@x.com', recoverable: true,
    });
    expect(sb.rpc).toHaveBeenCalledWith('check_driver_signup_conflicts', { p_phone: '+5355550134', p_identity: '85010112345' });
  });

  it('passes the rate limit on', async () => {
    sb.rpc.mockResolvedValueOnce({ data: { error: 'rate_limited' }, error: null });
    await expect(driverService.checkSignupConflicts(null, null)).resolves.toBe('rate_limited');
  });

  it('answers null when the check cannot run, so the form goes on', async () => {
    sb.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'missing' } });
    await expect(driverService.checkSignupConflicts('+5355550134', null)).resolves.toBeNull();
    sb.rpc.mockRejectedValueOnce(new Error('offline'));
    await expect(driverService.checkSignupConflicts('+5355550134', null)).resolves.toBeNull();
  });
});

describe('authService e-mail codes', () => {
  it('sendEmailCode answers with the masked address', async () => {
    sb.invoke.mockResolvedValueOnce({ data: { success: true, email_masked: 'an…@example.com' }, error: null });
    await expect(authService.sendEmailCode('ana@example.com')).resolves.toEqual({ emailMasked: 'an…@example.com' });
    expect(sb.invoke).toHaveBeenCalledWith('email-code', { body: { action: 'send_confirm', email: 'ana@example.com' } });
  });

  it('a wrong code carries the attempts left', async () => {
    sb.invoke.mockResolvedValueOnce(httpError(400, { error: 'wrong_code', attempts_left: 2 }));
    await expect(authService.verifyEmailCode('000000')).rejects.toMatchObject({ code: 'wrong_code', attemptsLeft: 2 });
  });

  it('a cooldown carries the wait; the per-IP 429 is rate_limited', async () => {
    sb.invoke.mockResolvedValueOnce(httpError(429, { error: 'cooldown', retry_after_s: 40 }));
    await expect(authService.sendRecoveryCode('85010112345')).rejects.toMatchObject({ code: 'cooldown', retryAfterS: 40 });
    sb.invoke.mockResolvedValueOnce(httpError(429, { error: 'Too many requests' }));
    await expect(authService.sendRecoveryCode('85010112345')).rejects.toMatchObject({ code: 'rate_limited' });
  });
});

describe('authService.recoverDriverAccount', () => {
  it('signs into the old account with the one-time token', async () => {
    sb.invoke.mockResolvedValueOnce({ data: { success: true, token_hash: 'tok', phone_moved: true }, error: null });
    sb.verifyOtp.mockResolvedValueOnce({ data: { user: { id: 'old-user' } }, error: null });
    await expect(authService.recoverDriverAccount('85010112345', '123456')).resolves.toEqual({
      signedIn: true, phoneMoved: true, userId: 'old-user', hadLink: true,
    });
    expect(sb.invoke).toHaveBeenCalledWith('move-driver-phone', {
      body: { mode: 'recover', identity_number: '85010112345', code: '123456' },
    });
    expect(sb.verifyOtp).toHaveBeenCalledWith({ type: 'email', token_hash: 'tok' });
  });

  it('without a token the person signs in again with the number', async () => {
    sb.invoke.mockResolvedValueOnce({ data: { success: true, token_hash: null, phone_moved: true }, error: null });
    await expect(authService.recoverDriverAccount('85010112345', '123456')).resolves.toEqual({
      signedIn: false, phoneMoved: true, userId: null, hadLink: false,
    });
    expect(sb.verifyOtp).not.toHaveBeenCalled();
  });

  it('tries the one-time sign-in once more when the network drops it', async () => {
    sb.invoke.mockResolvedValueOnce({ data: { success: true, token_hash: 'tok', phone_moved: false }, error: null });
    sb.verifyOtp
      .mockResolvedValueOnce({ data: { user: null }, error: { message: 'Network request failed' } })
      .mockResolvedValueOnce({ data: { user: { id: 'old-user' } }, error: null });
    await expect(authService.recoverDriverAccount('85010112345', '123456')).resolves.toEqual({
      signedIn: true, phoneMoved: false, userId: 'old-user', hadLink: true,
    });
    expect(sb.verifyOtp).toHaveBeenCalledTimes(2);
  });

  it('says there was a link when both tries fail, so the app does not send the person to support', async () => {
    sb.invoke.mockResolvedValueOnce({ data: { success: true, token_hash: 'tok', phone_moved: false }, error: null });
    sb.verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: 'Network request failed' } });
    await expect(authService.recoverDriverAccount('85010112345', '123456')).resolves.toEqual({
      signedIn: false, phoneMoved: false, userId: null, hadLink: true,
    });
    sb.verifyOtp.mockReset();
  });

  it('a refusal keeps its code and blockers', async () => {
    sb.invoke.mockResolvedValueOnce(httpError(409, { error: 'target_not_empty', blockers: ['has_rides'] }));
    await expect(authService.recoverDriverAccount('85010112345', '123456')).rejects.toMatchObject({
      code: 'target_not_empty', blockers: ['has_rides'],
    });
  });
});

describe('adminService', () => {
  it('moveDriverToPhone throws an AppError with the server code and blockers', async () => {
    sb.invoke.mockResolvedValueOnce(httpError(409, { error: 'target_not_empty', blockers: ['has_balance'] }));
    await expect(adminService.moveDriverToPhone('u1', '55550199', 'cambió de número', 'u9')).rejects.toMatchObject({
      code: 'target_not_empty', details: { blockers: ['has_balance'] },
    });
  });

  it('previewDriverPhoneMove reads the holder and sends no reason', async () => {
    sb.invoke.mockResolvedValueOnce({
      data: { success: true, holder: { user_id: 'u9', full_name: 'Nuevo', created_at: '2026-11-22', blockers: [] } },
      error: null,
    });
    await expect(adminService.previewDriverPhoneMove('u1', '55550199')).resolves.toEqual({
      userId: 'u9', fullName: 'Nuevo', createdAt: '2026-11-22', blockers: [],
    });
    expect(sb.invoke).toHaveBeenCalledWith('move-driver-phone', {
      body: { mode: 'staff_preview', driver_user_id: 'u1', new_phone: '55550199' },
    });
  });

  it('previewDriverPhoneMove passes number_not_verified on', async () => {
    sb.invoke.mockResolvedValueOnce(httpError(409, { error: 'number_not_verified' }));
    await expect(adminService.previewDriverPhoneMove('u1', '55550199')).rejects.toMatchObject({ code: 'number_not_verified' });
  });

  it('moveDriverToPhone answers which account it deleted', async () => {
    sb.invoke.mockResolvedValueOnce({ data: { success: true, deleted_holder: 'u9' }, error: null });
    await expect(adminService.moveDriverToPhone('u1', '55550199', 'cambió de número', 'u9')).resolves.toEqual({ deletedHolder: 'u9' });
    expect(sb.invoke).toHaveBeenCalledWith('move-driver-phone', {
      body: { mode: 'staff', driver_user_id: 'u1', new_phone: '55550199', reason: 'cambió de número', expected_holder: 'u9' },
    });
  });

  it('getIdentityDuplicates does not query for a carnet that is not 11 digits', async () => {
    await expect(adminService.getIdentityDuplicates('p1', '123')).resolves.toEqual([]);
    expect(sb.from).not.toHaveBeenCalled();
  });

  it('getIdentityDuplicates maps the other profiles', async () => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.neq = () => Promise.resolve({
      data: [{ id: 'p2', user_id: 'u2', status: 'approved', users: { full_name: 'Dora Uno', phone: '+5355550171' } }],
      error: null,
    });
    sb.from.mockReturnValueOnce(chain);
    await expect(adminService.getIdentityDuplicates('p1', '85010112345')).resolves.toEqual([
      { id: 'p2', userId: 'u2', status: 'approved', fullName: 'Dora Uno', phone: '+5355550171' },
    ]);
  });
});
