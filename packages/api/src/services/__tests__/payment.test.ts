import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the Supabase client
const mockInvoke = vi.fn();
const mockSingle = vi.fn();
const mockSelect = vi.fn(() => ({ eq: vi.fn(() => ({ single: mockSingle })) }));
const mockFrom = vi.fn(() => ({ select: mockSelect }));
const mockLimit = vi.fn();
const mockRange = vi.fn();
const mockOrder = vi.fn(() => ({ range: mockRange, limit: mockLimit }));
const mockIn = vi.fn(() => ({ order: vi.fn(() => ({ limit: mockLimit })) }));
const mockRpc = vi.fn();
const mockSupabase = {
  rpc: mockRpc,
  from: mockFrom,
  functions: { invoke: mockInvoke },
};

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Import after mock
import { paymentService } from '../payment.service';

describe('paymentService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // TODO: Add tests for createRechargeIntent (NETOPIA path) — currently only
  // covered E2E via the sandbox dry-run, not via unit tests.

  // ─── getRechargeResult (00736, TG-133) ───
  describe('getRechargeResult', () => {
    const ID = 'e0000000-0000-4000-8000-000000000001';

    it.each(['processing', 'credited', 'confirming', 'declined', 'closed', 'unconfirmed', 'refunded'])('passes on %s', async (result) => {
      mockRpc.mockResolvedValue({ data: result, error: null });
      expect(await paymentService.getRechargeResult(ID)).toBe(result);
      expect(mockRpc).toHaveBeenCalledWith('get_recharge_result', { p_intent_id: ID });
    });

    it.each([
      ['the server fails', { data: null, error: { code: '57014', message: 'timeout' } }],
      ['the id is unknown', { data: null, error: null }],
      ['the answer is a word it does not know', { data: 'completed', error: null }],
    ])('is null when %s', async (_name, answer) => {
      mockRpc.mockResolvedValue(answer);
      expect(await paymentService.getRechargeResult(ID)).toBeNull();
    });

    it.each([
      ['completed', 'credited'], ['failed', 'confirming'], ['expired', 'unconfirmed'],
      ['refunded', 'refunded'], ['pending', 'processing'],
    ])('before 00736, reads the owner\'s row: %s is %s', async (status, result) => {
      mockRpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'not found' } });
      const read = vi.spyOn(paymentService, 'getPaymentIntent').mockResolvedValue({ status } as never);
      expect(await paymentService.getRechargeResult(ID)).toBe(result);
      read.mockResolvedValue(null);
      expect(await paymentService.getRechargeResult(ID)).toBeNull();
      read.mockRestore();
    });

    it('is null when the request throws', async () => {
      mockRpc.mockRejectedValue(new TypeError('Failed to fetch'));
      expect(await paymentService.getRechargeResult(ID)).toBeNull();
    });

    it('does not ask for something that is not an id', async () => {
      expect(await paymentService.getRechargeResult('success')).toBeNull();
      expect(mockRpc).not.toHaveBeenCalled();
    });
  });

  // ─── checkRecharge (check-netopia-payment, TG-133) ───
  describe('checkRecharge', () => {
    const ID = 'e0000000-0000-4000-8000-000000000001';

    it.each(['declined', 'closed', 'confirming', 'credited', 'not_started', 'unknown'])('passes on %s', async (result) => {
      mockInvoke.mockResolvedValue({ data: { result }, error: null });
      expect(await paymentService.checkRecharge(ID)).toBe(result);
      expect(mockInvoke).toHaveBeenCalledWith('check-netopia-payment', { body: { intent_id: ID } });
    });

    it.each([
      ['NETOPIA gave no answer (503) or too many tries (429)', () => mockInvoke.mockResolvedValue({ data: null, error: new Error('non-2xx') })],
      ['there is no connection', () => mockInvoke.mockRejectedValue(new TypeError('Failed to fetch'))],
      ['the answer is a word it does not know', () => mockInvoke.mockResolvedValue({ data: { result: 'paid' }, error: null })],
    ])('is unavailable, never a result, when %s', async (_why, arrange) => {
      arrange();
      expect(await paymentService.checkRecharge(ID)).toBe('unavailable');
    });

    it('stops waiting at 30 seconds', async () => {
      vi.useFakeTimers();
      mockInvoke.mockReturnValue(new Promise(() => {}));
      const asked = paymentService.checkRecharge(ID);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await asked).toBe('unavailable');
      vi.useRealTimers();
    });
  });

  // ─── getPaymentIntent ───
  describe('getPaymentIntent', () => {
    it('returns payment intent by ID', async () => {
      const mockIntent = {
        id: 'intent-123',
        user_id: 'user-1',
        status: 'completed',
        amount_trc: 144,
      };
      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: mockIntent, error: null }),
          }),
        }),
      });

      const result = await paymentService.getPaymentIntent('intent-123');
      expect(result).toEqual(mockIntent);
    });

    it('returns null when intent not found (PGRST116)', async () => {
      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: 'PGRST116', message: 'Not found' },
            }),
          }),
        }),
      });

      const result = await paymentService.getPaymentIntent('nonexistent');
      expect(result).toBeNull();
    });

    it('throws on other database errors', async () => {
      mockFrom.mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { code: 'UNEXPECTED', message: 'Database error' },
            }),
          }),
        }),
      });

      await expect(paymentService.getPaymentIntent('intent-123')).rejects.toEqual({
        code: 'UNEXPECTED',
        message: 'Database error',
      });
    });
  });
});
