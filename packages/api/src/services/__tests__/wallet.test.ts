import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the Supabase client
const mockSingle = vi.fn();
const mockMaybeSingle = vi.fn();
const mockRange = vi.fn(() => ({ data: [], error: null }));
const mockOrder = vi.fn(() => ({ range: mockRange, data: [], error: null }));
const mockEq = vi.fn(() => ({ order: mockOrder, single: mockSingle, maybeSingle: mockMaybeSingle, eq: mockEq, limit: vi.fn(() => ({ data: [], error: null })) }));
const mockOr = vi.fn(() => ({ order: mockOrder }));
const mockSelect = vi.fn(() => ({ eq: mockEq, or: mockOr, single: mockSingle, order: mockOrder }));
const mockInsert = vi.fn(() => ({ select: vi.fn(() => ({ single: mockSingle })) }));
const mockRpc = vi.fn();
const mockFrom = vi.fn(() => ({ select: mockSelect, insert: mockInsert }));
const mockSupabase = { from: mockFrom, rpc: mockRpc };

vi.mock('../../client', () => ({
  getSupabaseClient: () => mockSupabase,
}));

// Import after mock is set up
import { walletService } from '../wallet.service';

describe('walletService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getConfigValue', () => {
    it('returns parsed string value for existing key', async () => {
      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { value: '0.15' },
              error: null,
            }),
          }),
        }),
        insert: mockInsert,
      });

      const value = await walletService.getConfigValue('commission_rate');
      expect(value).toBe('0.15');
      expect(mockFrom).toHaveBeenCalledWith('platform_config');
    });

    it('returns null for missing key', async () => {
      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: null,
              error: null,
            }),
          }),
        }),
        insert: mockInsert,
      });

      const value = await walletService.getConfigValue('nonexistent_key');
      expect(value).toBeNull();
    });

    it('handles numeric JSONB value by converting to string', async () => {
      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { value: 0.15 },
              error: null,
            }),
          }),
        }),
        insert: mockInsert,
      });

      const value = await walletService.getConfigValue('commission_rate');
      expect(value).toBe('0.15');
    });

    it('throws on Supabase error', async () => {
      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            maybeSingle: vi.fn().mockResolvedValue({
              data: null,
              error: { message: 'DB error', code: '42P01' },
            }),
          }),
        }),
        insert: mockInsert,
      });

      await expect(walletService.getConfigValue('commission_rate')).rejects.toEqual({
        message: 'DB error',
        code: '42P01',
      });
    });
  });

  describe('getTransactions', () => {
    // TG-97: lt_select hides a transaction someone else created (the driver approval bonus, a gift
    // received, an admin adjustment, the FX revaluation), so the list did not add up to the totals.
    // get_my_wallet_transactions (00729) returns every movement of one of the caller's wallets.
    it('reads every movement of the wallet through get_my_wallet_transactions', async () => {
      const rows = [
        {
          id: 'tx-bonus',
          type: 'promo_credit',
          reference_type: 'driver_approval_bonus',
          description: '',
          metadata: null,
          created_at: '2026-12-06T18:00:00Z',
          ledger_entries: [{ account_id: 'acc-1', amount: 5000, balance_after: 5000 }],
        },
      ];
      mockRpc.mockResolvedValueOnce({ data: rows, error: null });

      const txns = await walletService.getTransactions('acc-1', 2, 10);

      expect(mockRpc).toHaveBeenCalledWith('get_my_wallet_transactions', {
        p_account_id: 'acc-1',
        p_limit: 10,
        p_offset: 20,
      });
      expect(mockFrom).not.toHaveBeenCalledWith('ledger_transactions');
      expect(txns).toEqual(rows);
    });

    it('throws when the function refuses (not the caller\'s wallet)', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'Esa billetera no es tuya.' } });

      await expect(walletService.getTransactions('acc-2')).rejects.toMatchObject({ code: '42501' });
      expect(mockFrom).not.toHaveBeenCalledWith('ledger_transactions');
    });

    // Until 00729 is applied the function does not exist (PGRST202): read the table as before.
    it('select includes ledger_entries amount', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      const mockTxRange = vi.fn().mockResolvedValue({
        data: [
          {
            id: 'tx-1',
            description: 'Pago de viaje',
            ledger_entries: [{ account_id: 'acc-1', amount: -5000 }],
          },
        ],
        error: null,
      });
      const mockTxOrder = vi.fn().mockReturnValue({ range: mockTxRange });
      const mockTxEqInner = vi.fn().mockReturnValue({ order: mockTxOrder });
      const mockTxSelect = vi.fn().mockReturnValue({ eq: mockTxEqInner });

      mockFrom.mockReturnValueOnce({ select: mockTxSelect, insert: mockInsert });

      const txns = await walletService.getTransactions('acc-1');

      // Verify select string includes ledger_entries amount
      const selectArg = mockTxSelect.mock.calls[0]?.[0] as string;
      expect(selectArg).toContain('ledger_entries!inner');
      expect(selectArg).toContain('amount');
      expect(selectArg).toContain('account_id');

      expect(txns).toHaveLength(1);
      expect((txns[0] as any).ledger_entries[0].amount).toBe(-5000);
    });

    it('respects pagination parameters', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
      const mockTxRange = vi.fn().mockResolvedValue({ data: [], error: null });
      const mockTxOrder = vi.fn().mockReturnValue({ range: mockTxRange });
      const mockTxEqInner = vi.fn().mockReturnValue({ order: mockTxOrder });
      const mockTxSelect = vi.fn().mockReturnValue({ eq: mockTxEqInner });

      mockFrom.mockReturnValueOnce({ select: mockTxSelect, insert: mockInsert });

      await walletService.getTransactions('acc-1', 2, 10);

      // page=2, pageSize=10 → from=20, to=29
      expect(mockTxRange).toHaveBeenCalledWith(20, 29);
    });
  });

  describe('getBalance', () => {
    // TG-97: the Credit tab says how much of the balance has a protected value, and the part that
    // does not (unbacked_cup, 00446) is what tells "all of it" from "part of it".
    it('returns the anchor and the unbacked part of the balance', async () => {
      const row = {
        balance: 5371, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null,
        migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: '148.0000', unbacked_cup: 3925,
      };
      const select = vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => ({ single: vi.fn().mockResolvedValue({ data: row, error: null }) })) })) }));
      mockFrom.mockReturnValueOnce({ select, insert: mockInsert } as never);

      const balance = await walletService.getBalance('u-1', 'tricicoin');

      expect(select).toHaveBeenCalledWith(expect.stringContaining('unbacked_cup'));
      expect(balance.anchorUsdCents).toBe(148);
      expect(balance.unbackedCup).toBe(3925);
    });
  });

  describe('getAccount', () => {
    it('returns account for user', async () => {
      const mockAccount = {
        id: 'wa-1',
        user_id: 'user-1',
        account_type: 'customer_cash',
        balance: 50000,
        held_balance: 0,
        currency: 'TRC',
      };

      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: mockAccount,
                error: null,
              }),
            }),
          }),
        }),
        insert: mockInsert,
      });

      const account = await walletService.getAccount('user-1');
      expect(account).toEqual(mockAccount);
      expect(mockFrom).toHaveBeenCalledWith('wallet_accounts');
    });

    it('returns null when no account exists', async () => {
      mockFrom.mockReturnValueOnce({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: null,
                error: { code: 'PGRST116', message: 'No rows' },
              }),
            }),
          }),
        }),
        insert: mockInsert,
      });

      const account = await walletService.getAccount('unknown-user');
      expect(account).toBeNull();
    });
  });

  describe('getSummary', () => {
    it('returns wallet summary from RPC', async () => {
      const mockSummary = {
        available_balance: 45000,
        held_balance: 5000,
        total_earned: 100000,
        total_spent: 50000,
        currency: 'TRC',
      };

      mockRpc.mockResolvedValueOnce({ data: [mockSummary], error: null });

      const summary = await walletService.getSummary('user-1');
      expect(summary.available_balance).toBe(45000);
      expect(summary.held_balance).toBe(5000);
      expect(mockRpc).toHaveBeenCalledWith('get_wallet_summary', { p_user_id: 'user-1', p_account_type: 'customer_cash' });
    });

    it('returns defaults when RPC returns null', async () => {
      mockRpc.mockResolvedValueOnce({ data: null, error: null });

      const summary = await walletService.getSummary('user-1');
      expect(summary.available_balance).toBe(0);
      expect(summary.currency).toBe('TRC');
    });
  });
});
