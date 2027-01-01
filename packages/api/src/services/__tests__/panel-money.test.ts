// The money of the panel goes with the id of its attempt (00864, TG-500). What the server does with the id
// is in supabase/tests/00864; how the windows keep it, in apps/admin (moneyOnce.screen.test.tsx).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getErrorMessage } from '@tricigo/utils';

const mockRpc = vi.fn();
const mockGetUser = vi.fn();
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ rpc: mockRpc, auth: { getUser: mockGetUser, getSession: async () => ({ data: { session: null } }) } }),
}));

import { MONEY_NO_ANSWER, adminService } from '../admin.service';

const ID = '11111111-1111-4111-8111-111111111111';
const WHO = '22222222-2222-4222-8222-222222222222';
const DONE = { transaction_id: 'tx-1', account_id: 'w-1', amount_cup: 500, new_balance: 1500 };
const MISSING = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 };
const LOST = { data: null, error: { code: '', message: 'TypeError: Failed to fetch' }, status: 0 };

const operations = [
  {
    name: 'an adjustment', rpc: 'admin_adjust_wallet', answer: DONE,
    args: { p_target_user_id: WHO, p_account_type: 'customer_cash', p_amount_cup: 500, p_reason: 'Se cobró de más' },
    send: () => adminService.adjustWallet(WHO, 'customer_cash', 500, 'Se cobró de más', ID),
  },
  {
    name: 'a gift', rpc: 'admin_send_gift', answer: { transfer_id: 'gift-1' },
    args: { p_to_user_id: WHO, p_amount: 1000, p_note: 'Promo bienvenida' },
    send: () => adminService.sendGift(WHO, 1000, 'Promo bienvenida', ID),
  },
  {
    name: 'a commission sent back', rpc: 'admin_refund_ride_commission', answer: undefined,
    args: { p_ride_id: WHO, p_reason: 'El viaje no se hizo' },
    send: () => adminService.refundRideCommission(WHO, 'El viaje no se hizo', ID),
  },
];

beforeEach(() => {
  mockRpc.mockReset();
  mockGetUser.mockReset().mockResolvedValue({ data: { user: { id: 'admin-1' } }, error: null });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
});

describe.each(operations)('$name', ({ rpc, answer, args, send }) => {
  it('goes with its id, and the server knows who asks', async () => {
    mockRpc.mockResolvedValueOnce({ data: answer ?? DONE, error: null, status: 200 });
    await expect(send()).resolves.toEqual(answer);
    expect(mockRpc.mock.calls).toEqual([[`${rpc}_keyed`, { p_request_id: ID, ...args }]]);
  });

  it('before 00864, goes to the function of until then', async () => {
    mockRpc.mockResolvedValueOnce(MISSING).mockResolvedValueOnce({ data: answer ?? DONE, error: null, status: 200 });
    await expect(send()).resolves.toEqual(answer);
    expect(mockRpc.mock.calls[1]).toEqual([rpc, { ...args, p_admin_user_id: 'admin-1' }]);
  });

  it('a copy says that it is one', async () => {
    mockRpc.mockResolvedValueOnce({ data: { ...(answer ?? DONE), repeated: true }, error: null, status: 200 });
    await expect(send()).resolves.toEqual(answer && { ...answer, repeated: true });
  });

  it('what the server refuses reaches the page as it is, and is not sent anywhere else', async () => {
    const error = { code: 'P0001', message: 'Este movimiento ya se hizo (500 TriciCoin).', details: 'money_key_reused' };
    mockRpc.mockResolvedValueOnce({ data: null, error, status: 400 });
    await expect(send()).rejects.toEqual(error);
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no connection', LOST],
    ['our own time limit', { ...LOST, error: { code: '', message: 'AbortError: This operation was aborted' } }],
    ['the words of another browser', { ...LOST, error: { code: '', message: 'TypeError: The network connection was lost.' } }],
    ['an answer cut halfway', { ...LOST, error: { code: '', message: 'SyntaxError: Unexpected end of JSON input' } }],
    ['a gateway without an answer', { data: null, error: { message: '<html>504</html>' }, status: 504 }],
    ['an error that is not of the database', { data: null, error: { message: 'An invalid response was received from the upstream server' }, status: 500 }],
    ['the database out of time', { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' }, status: 500 }],
  ])('%s: it may be done, and pressing again is safe', async (_why, result) => {
    mockRpc.mockResolvedValueOnce(result);
    const err = await send().catch((e: unknown) => e);
    expect(err).toMatchObject({ code: MONEY_NO_ANSWER });
    expect(getErrorMessage(err)).toBe('No llegó la respuesta y puede que ya esté hecho. Confirma otra vez: no se hace dos veces.');
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it('without an answer from the function of until then, it does not say that pressing again is safe', async () => {
    mockRpc.mockResolvedValueOnce(MISSING).mockResolvedValueOnce(LOST);
    const err = await send().catch((e: unknown) => e);
    expect(getErrorMessage(err)).toBe('No llegó la respuesta y puede que ya esté hecho. Revisa el saldo antes de repetirlo.');
  });

  it('without a session, or without internet to ask for it, nothing is sent and each one is said', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    expect(getErrorMessage(await send().catch((e: unknown) => e))).toContain('Sesión expirada');
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: { name: 'AuthRetryableFetchError' } });
    expect(getErrorMessage(await send().catch((e: unknown) => e))).toContain('Sin conexión');
    expect(mockRpc).not.toHaveBeenCalled();
  });
});

it('the gift function from before 00864 answers with the id alone', async () => {
  mockRpc.mockResolvedValueOnce(MISSING).mockResolvedValueOnce({ data: 'gift-1', error: null, status: 200 });
  await expect(adminService.sendGift(WHO, 1000, 'Promo bienvenida', ID)).resolves.toEqual({ transfer_id: 'gift-1' });
});
