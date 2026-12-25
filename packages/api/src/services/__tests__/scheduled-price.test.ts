// The price of a scheduled ride follows the forecast (00835): what the services read and send.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockRpc = vi.fn();
vi.mock('../../client', () => ({ getSupabaseClient: () => ({ rpc: mockRpc }) }));

import { scheduledPriceService } from '../scheduled-price.service';

const MISSING = { code: 'PGRST202', message: 'Could not find the function in the schema cache' };
beforeEach(() => { mockRpc.mockReset(); });

describe('scheduledPriceService.getMine', () => {
  it('gives the changes of the rider', async () => {
    const rows = [{ id: 'c', ride_id: 'r', status: 'asked', pays_before_cup: 1, pays_after_cup: 2 }];
    mockRpc.mockResolvedValue({ data: rows, error: null });
    expect(await scheduledPriceService.getMine()).toEqual(rows);
    expect(mockRpc).toHaveBeenCalledWith('get_my_scheduled_price_changes');
  });
  it('nothing on a server without the migration, and "not read" when it fails', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: MISSING });
    expect(await scheduledPriceService.getMine()).toEqual([]);
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '57014', message: 'timeout' } });
    expect(await scheduledPriceService.getMine()).toBeNull();
    mockRpc.mockRejectedValueOnce(new Error('offline'));
    expect(await scheduledPriceService.getMine()).toBeNull();
  });
});

describe('scheduledPriceService.answer', () => {
  it('sends the question and the answer, and gives what the rider pays', async () => {
    mockRpc.mockResolvedValue({ data: { status: 'accepted', pays_cup: 4187 }, error: null });
    expect(await scheduledPriceService.answer('c', true)).toBe(4187);
    expect(mockRpc).toHaveBeenCalledWith('answer_scheduled_price_change', { p_change_id: 'c', p_accept: true });
  });
  it.each(['question_gone', 'too_late', 'price_changed', 'rider_balance_too_low'])('a refusal keeps its code: %s', async (code) => {
    mockRpc.mockResolvedValue({ data: { error: code }, error: null });
    await expect(scheduledPriceService.answer('c', true)).rejects.toMatchObject({ code, statusCode: 409 });
  });
  it('an error of the server, or an answer without a price, is not a yes', async () => {
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'down' } });
    await expect(scheduledPriceService.answer('c', false)).rejects.toMatchObject({ code: 'XX000' });
    mockRpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(scheduledPriceService.answer('c', false)).rejects.toMatchObject({ statusCode: 500 });
  });
});

describe('scheduledPriceService.getHistory', () => {
  it('gives what the server has, and an empty list without the migration', async () => {
    mockRpc.mockResolvedValueOnce({ data: [{ id: 'c', status: 'declined' }], error: null });
    expect(await scheduledPriceService.getHistory('r')).toHaveLength(1);
    expect(mockRpc).toHaveBeenCalledWith('admin_scheduled_price_changes', { p_ride_id: 'r' });
    mockRpc.mockResolvedValueOnce({ data: null, error: MISSING });
    expect(await scheduledPriceService.getHistory('r')).toEqual([]);
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'forbidden' } });
    await expect(scheduledPriceService.getHistory('r')).rejects.toMatchObject({ code: '42501' });
  });
});
