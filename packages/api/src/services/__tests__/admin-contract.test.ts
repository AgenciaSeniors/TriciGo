// TG-271: a failed contract read must not look like a driver without a contract.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockQueryChain } from './helpers/mockSupabase';

const mockFrom = vi.fn();
const mockInvoke = vi.fn();
vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ from: mockFrom, functions: { invoke: mockInvoke } }),
}));

import { adminService } from '../admin.service';
import { AppError, NetworkError } from '../../errors';

const row = { driver_id: 'profile-a', contract_no: 'QA-ALPHA', accepted_at: '2026-01-02T01:15:00Z' };

describe('adminService.getDriverContract', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockInvoke.mockReset();
  });

  it('returns the contract row of the profile', async () => {
    const chain = createMockQueryChain({ data: row, error: null });
    mockFrom.mockReturnValue(chain);
    await expect(adminService.getDriverContract('profile-a')).resolves.toEqual(row);
    expect(mockFrom).toHaveBeenCalledWith('driver_contracts');
    expect(chain.eq).toHaveBeenCalledWith('driver_id', 'profile-a');
  });

  it('returns null only when the read succeeds with no row', async () => {
    mockFrom.mockReturnValue(createMockQueryChain({ data: null, error: null }));
    await expect(adminService.getDriverContract('profile-a')).resolves.toBeNull();
  });

  it('throws when the server refuses the read', async () => {
    mockFrom.mockReturnValue(createMockQueryChain({
      data: null, error: { code: '42501', message: 'permission denied for table driver_contracts' },
    }));
    const err = await adminService.getDriverContract('profile-a').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('CONTRACT_READ_FAILED');
  });

  it('throws when the table is missing', async () => {
    mockFrom.mockReturnValue(createMockQueryChain({
      data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.driver_contracts'" },
    }));
    await expect(adminService.getDriverContract('profile-a')).rejects.toBeInstanceOf(AppError);
  });

  it('throws a network error when the request never reached the server', async () => {
    mockFrom.mockReturnValue(createMockQueryChain({
      data: null, error: { code: '', message: 'TypeError: Network request failed' },
    }));
    await expect(adminService.getDriverContract('profile-a')).rejects.toBeInstanceOf(NetworkError);
  });

  it('throws when the client itself fails', async () => {
    mockFrom.mockImplementation(() => { throw new Error('boom'); });
    await expect(adminService.getDriverContract('profile-a')).rejects.toBeInstanceOf(AppError);
  });
});

describe('adminService.generateDriverContract', () => {
  beforeEach(() => {
    mockFrom.mockReset();
    mockInvoke.mockReset();
  });

  it('returns null when the generated row cannot be read back', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true }, error: null });
    mockFrom.mockReturnValue(createMockQueryChain({ data: null, error: { code: '42501', message: 'denied' } }));
    await expect(adminService.generateDriverContract('profile-a')).resolves.toBeNull();
  });

  it('returns the generated row', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true }, error: null });
    mockFrom.mockReturnValue(createMockQueryChain({ data: row, error: null }));
    await expect(adminService.generateDriverContract('profile-a')).resolves.toEqual(row);
  });
});
