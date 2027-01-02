// TG-91 (cross-review round A, TG91-2): a balance read that never reached the
// server. postgrest-js does not reject then: it resolves with
// { code: '', message: 'AbortError: This operation was aborted' } when our
// 30 s timeout fires, or 'TypeError: Network request failed' without
// internet. getBalance threw that object as is, and the booking sheet showed
// the English text "AbortError: This operation was aborted".
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getErrorMessage } from '@tricigo/utils';

const mockSingle = vi.fn();
const mockEq = vi.fn(() => ({ eq: mockEq, single: mockSingle }));
const mockSelect = vi.fn(() => ({ eq: mockEq }));
const mockFrom = vi.fn(() => ({ select: mockSelect }));

vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ from: mockFrom }),
}));

import { walletService } from '../wallet.service';
import { NetworkError } from '../../errors';

const NO_CONNECTION = 'Sin conexión a internet. Verifica tu red e intenta de nuevo.';

describe('walletService.getBalance without an answer from the server', () => {
  beforeEach(() => vi.clearAllMocks());

  it('our timeout (AbortError) is a NetworkError, shown as no connection', async () => {
    mockSingle.mockResolvedValueOnce({ data: null, error: { code: '', message: 'AbortError: This operation was aborted', details: '', hint: '' } });

    const err = await walletService.getBalance('user-1').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NetworkError);
    expect(getErrorMessage(err)).toBe(NO_CONNECTION);
  });

  it('no internet (Network request failed) is a NetworkError too', async () => {
    mockSingle.mockResolvedValueOnce({ data: null, error: { code: '', message: 'TypeError: Network request failed', details: '', hint: '' } });

    await expect(walletService.getBalance('user-1')).rejects.toBeInstanceOf(NetworkError);
  });

  it('an answer from the server is not a connection problem: thrown as is', async () => {
    const denied = { code: '42501', message: 'permission denied for table wallet_accounts', details: '', hint: '' };
    mockSingle.mockResolvedValueOnce({ data: null, error: denied });

    const err = await walletService.getBalance('user-1').catch((e: unknown) => e);

    expect(err).toBe(denied);
    expect(err).not.toBeInstanceOf(NetworkError);
  });

  it('no wallet row yet (PGRST116) is still a balance of 0', async () => {
    mockSingle.mockResolvedValueOnce({ data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } });

    await expect(walletService.getBalance('user-1')).resolves.toMatchObject({ available: 0, held: 0 });
  });
});
